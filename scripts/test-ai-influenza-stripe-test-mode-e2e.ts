/**
 * End-to-End im Stripe-TESTMODUS gegen eine echte Postgres-Datenbank.
 *
 * Bewusst testMode: der Key muss ein Test-Key sein, sonst bricht das Skript
 * vor dem ersten API-Aufruf ab. Es wird kein Live-Objekt erzeugt und keine
 * echte Zahlung ausgeloest.
 *
 * Ablauf: Kunde -> Auftrag -> Stripe-Testkunde -> Subscription mit
 * pm_card_visa -> bezahlte Invoice -> unsere Sync-Funktionen -> Pruefung in
 * der Datenbank -> Aufraeumen.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import Stripe from "stripe";

const STRIPE_KEY = (process.env.STRIPE_SECRET_KEY ?? "").trim();
const DB_URL = process.env.AI_INFLUENZA_INTEGRATION_DATABASE_URL ?? "";

const PACKAGE_ID = "elite" as const;

async function assertSafety(): Promise<void> {
  if (!/^(sk|rk)_test_[A-Za-z0-9_]+$/.test(STRIPE_KEY)) {
    throw new Error("Safety gate: Es wird ausschließlich ein Stripe-Test-Key akzeptiert.");
  }
  const target = new URL(DB_URL);
  if (
    target.protocol !== "postgresql:" ||
    !["127.0.0.1", "localhost"].includes(target.hostname) ||
    target.pathname !== "/influenza_stripe_ci"
  )
    throw new Error("Safety gate: PostgreSQL-Test nur gegen lokale influenza_stripe_ci.");
}

async function main(): Promise<void> {
  await assertSafety();
  console.log("Stripe-Testmodus: Elite");
  const { AI_INFLUENZA_PACKAGES, buildAiInfluenzaMonthlyPlan } = await import("../lib/ai-influenza-team-logic");
  const pkg = AI_INFLUENZA_PACKAGES[PACKAGE_ID];
  assert.equal(pkg.monthlyPriceCents, 499900);
  const pool = new Pool({ connectionString: DB_URL, max: 2 });
  const ddl = await readFile("tests/fixtures/ai-influenza-test-schema.sql", "utf8");
  for (const stmt of ddl.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean)) {
    await pool.query(stmt);
  }

  process.env.DATABASE_URL = DB_URL;
  const schema = await import("../drizzle/schema");
  const service = await import("../server/ai-influenza-team-service");
  const sync = await import("../server/ai-influenza-stripe-sync");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { eq } = await import("drizzle-orm");
  const conn = drizzle(pool, { schema });

  // 1) Kunde + Auftrag im echten Datenmodell
  await conn
    .insert(schema.b2bNetworkNodes)
    .values({ nodeKey: "stripe-e2e-customer", kind: "customer", name: "Stripe E2E Testkunde", optedOut: false })
    .onConflictDoNothing();
  const order = await service.createAiInfluenzaOrder({
    customerNodeKey: "stripe-e2e-customer",
    packageId: PACKAGE_ID,
    mode: "assisted",
    createdByOpenId: "ci-stripe-e2e",
  });
  const jobId = order.job.id;
  const orderId = order.payload.orderId;
  console.log(`Auftrag angelegt: ${orderId} (Schritt ${order.payload.step})`);

  // 2) Bis payment-pending freigeben (Freigaben werden hier explizit erteilt)
  let step = order.payload.step;
  for (let i = 0; i < 20 && step !== "payment-pending"; i++) {
    const advanced = await service.advanceAiInfluenzaOrder({ jobId, approved: true, estimatedCostCents: 0 });
    step = advanced.order.step;
  }
  assert.equal(step, "payment-pending", "Auftrag muss vor der Zahlung bei payment-pending stehen");
  console.log("Auftrag steht bei payment-pending");

  // 3) Stripe-TESTOBJEKTE
  const stripe = new Stripe(STRIPE_KEY, { maxNetworkRetries: 2 });
  let customerId: string | undefined;
  let priceId: string | undefined;
  let productId: string | undefined;
  let subscriptionId: string | undefined;
  try {
    const customer = await stripe.customers.create({
      email: `e2e+${Date.now()}@cybersarah.test`,
      name: "Stripe E2E Testkunde",
      metadata: { businessUnit: "ai-influenza-team" },
    });
    customerId = customer.id;
    const price = await stripe.prices.create({
      currency: "eur",
      unit_amount: pkg.monthlyPriceCents,
      recurring: { interval: "month" },
      product_data: { name: "AI Influenza Elite (Test)" },
    });
    priceId = price.id;
    productId = typeof price.product === "string" ? price.product : price.product.id;
    // Zahlungsmittel direkt am Abo hinterlegen: Stripe zieht die erste Rechnung
    // im Testmodus sofort ein. Neue API-Versionen liefern kein payment_intent
    // mehr auf der Invoice, deshalb dieser Weg statt PaymentIntent-Confirm.
    const paymentMethod = await stripe.paymentMethods.create({ type: "card", card: { token: "tok_visa" } });
    await stripe.paymentMethods.attach(paymentMethod.id, { customer: customer.id });
    const subscription = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id }],
      default_payment_method: paymentMethod.id,
      payment_behavior: "allow_incomplete",
      expand: ["latest_invoice"],
      metadata: { businessUnit: "ai-influenza-team", packageId: PACKAGE_ID, orderId },
    });
    subscriptionId = subscription.id;
    assert.equal(customer.livemode, false);
    assert.equal(price.livemode, false);
    assert.equal(subscription.livemode, false);
    const latest = subscription.latest_invoice;
    const invoiceId = typeof latest === "string" ? latest : latest?.id;
    assert.ok(invoiceId, "Subscription braucht eine Invoice");
    const invoiceStatus = typeof latest === "object" && latest ? (latest as { status?: string }).status : undefined;
    if (invoiceStatus !== "paid") {
      await stripe.invoices.pay(invoiceId as string);
    }
    const paidInvoice = await stripe.invoices.retrieve(invoiceId as string, { expand: ["parent.subscription_details"] });
    const activeSub = await stripe.subscriptions.retrieve(subscription.id, { expand: ["latest_invoice.parent.subscription_details"] });
    assert.equal(paidInvoice.livemode, false);
    assert.equal(paidInvoice.status, "paid", "Test-Invoice muss bezahlt sein");
    assert.equal(activeSub.status, "active", "Test-Subscription muss aktiv sein");
    console.log(`Stripe-Testobjekte bezahlt: Invoice ${paidInvoice.id} ueber ${(paidInvoice.amount_paid / 100).toFixed(2)} EUR`);

    // 4) Unsere Verarbeitung mit den ECHTEN Stripe-Objekten
    const subSync = (await sync.syncAiInfluenzaSubscription(activeSub)) as { handled: boolean; orderUpdated?: boolean };
    assert.equal(subSync.handled, true);
    assert.equal(subSync.orderUpdated, true, "Auftrag muss durch das Abo aktualisiert werden");
    const invSync = (await sync.recordAiInfluenzaInvoice(paidInvoice)) as { handled: boolean; recognizedRevenueCents?: number };
    assert.equal(invSync.handled, true);
    assert.equal(invSync.recognizedRevenueCents, pkg.monthlyPriceCents);

    // 5) Datenbank pruefen
    const [row] = await conn
      .select()
      .from(schema.revenueJobs)
      .where(eq(schema.revenueJobs.dedupeKey, `ai-influenza-order:${orderId}`))
      .limit(1);
    const payload = row.payload as { step?: string; paymentStatus?: string };
    assert.equal(payload.step, "paid", "Auftrag muss nach verifiziertem Stripe-Event auf paid stehen");
    assert.equal(payload.paymentStatus, "paid");
    // Der Monatsplan nennt Task-Arten und Stueckzahlen; beides wird geprueft,
    // damit "3 Zeilen" nicht mit "33 Einheiten" verwechselt wird.
    const plan = buildAiInfluenzaMonthlyPlan(PACKAGE_ID);
    const taskRows = await conn.select().from(schema.revenueJobs).where(eq(schema.revenueJobs.kind, "ai-influenza-task"));
    const mine = taskRows.filter(
      (row) => (row.payload as { orderId?: string }).orderId === orderId,
    ) as { payload: { taskKind?: string; quantity?: number } }[];
    assert.equal(mine.length, plan.length, `Elite braucht ${plan.length} Task-Zeilen, gefunden: ${mine.length}`);
    const units = mine.reduce((sum, row) => sum + (row.payload.quantity ?? 0), 0);
    const plannedUnits = plan.reduce((sum, item) => sum + item.quantity, 0);
    assert.equal(units, plannedUnits, `Task-Einheiten muessen ${plannedUnits} sein, gefunden: ${units}`);
    const kinds = mine.map((row) => row.payload.taskKind).sort();
    assert.deepEqual(kinds, plan.map((item) => item.taskKind).sort(), "Task-Arten muessen dem Monatsplan entsprechen");
    assert.ok(mine.every((row) => row.payload.quantity === plan.find((item) => item.taskKind === row.payload.taskKind)?.quantity), "Je Task-Art muss die Elite-Menge stimmen");
    assert.ok(mine.every((row) => (row.payload as { deliveryVerified?: boolean }).deliveryVerified !== true), "Bezahlte Warteschlange ist keine verifizierte Kundenauslieferung");
    const [attr] = await conn
      .select()
      .from(schema.revenueAttributionEvents)
      .where(eq(schema.revenueAttributionEvents.eventKey, `ai-influenza:stripe-invoice:${paidInvoice.id}`))
      .limit(1);
    assert.equal(attr.valueCents, pkg.monthlyPriceCents);
    assert.equal(attr.platform, "stripe");
    console.log(`DB-Beleg: Auftrag paid, ${mine.length} Task-Zeilen / ${units} Einheiten, Attribution ${(attr.valueCents / 100).toFixed(2)} EUR`);

  } finally {
    const cleanup: string[] = [];
    async function clean(label: string, action: () => Promise<unknown>) {
      try { await action(); } catch { cleanup.push(label); }
    }
    if (subscriptionId) await clean("Test-Abo", () => stripe.subscriptions.cancel(subscriptionId!));
    if (customerId) await clean("Testkunde", () => stripe.customers.del(customerId!));
    if (priceId) await clean("Testpreis", () => stripe.prices.update(priceId!, { active: false }));
    if (productId) await clean("Testprodukt", () => stripe.products.update(productId!, { active: false }));
    await clean("Test-DB-Verbindung", () => pool.end());
    if (cleanup.length) throw new Error(`Bereinigung fehlgeschlagen: ${cleanup.join(", ")}`);
  }
  console.log("PASS: Elite im Stripe-Testmodus bezahlt; 34 Einheiten eingereiht. Keine Kundenauslieferung nachgewiesen.");
}

main().catch((error) => {
  const cause = (error as { cause?: { message?: string } })?.cause?.message;
  const details = [error instanceof Error ? error.message : "Testfehler", cause].filter(Boolean).join(" | ");
  console.error("FAIL:", details.replace(/(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+/g, "[redacted]"));
  process.exit(1);
});