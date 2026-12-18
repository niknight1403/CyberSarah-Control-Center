import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, or, lt, sql } from "drizzle-orm";
import { salesMailEvents, salesMailOutbox } from "../drizzle/schema";
import { resolveResendConfig } from "../lib/email-logic";
import { checkEmailDomain } from "./email-domain-health";
import { getDb } from "./db";

const RETRY_WINDOW = 23 * 60 * 60 * 1000;

export async function dispatchSalesMail() {
  const db = await getDb();
  const config = resolveResendConfig(process.env);
  if (!db || !config.configured || !process.env.RESEND_WEBHOOK_SECRET ||
      (await checkEmailDomain()).domainVerified !== true || process.env.MAIL_PROVIDER === "gmail") return 0;
  const cutoff = new Date(Date.now() - RETRY_WINDOW);
  const retryBefore = new Date(Date.now() - 60_000);
  const jobs = await db.select().from(salesMailOutbox).where(and(
    or(eq(salesMailOutbox.status, "pending"), and(eq(salesMailOutbox.status, "sending"), lt(salesMailOutbox.updatedAt, retryBefore))),
  )).orderBy(salesMailOutbox.createdAt).limit(10);
  let sent = 0;
  for (const job of jobs) {
    // Limit automatic retries to the provider idempotency window.
    if (job.attempts > 0 && job.createdAt < cutoff) {
      await db.update(salesMailOutbox).set({ status: "review", updatedAt: new Date() })
        .where(and(eq(salesMailOutbox.key, job.key), eq(salesMailOutbox.attempts, job.attempts)));
      continue;
    }
    const now = new Date();
    const [claimed] = await db.update(salesMailOutbox).set({
      status: "sending", updatedAt: now, attempts: job.attempts + 1,
    }).where(and(eq(salesMailOutbox.key, job.key), eq(salesMailOutbox.status, job.status),
      eq(salesMailOutbox.attempts, job.attempts))).returning();
    if (!claimed) continue;
    try {
      const [suppressed] = await db.select({ key: salesMailOutbox.key }).from(salesMailOutbox)
        .where(sql`lower(${salesMailOutbox.recipient}) = lower(${job.recipient})
          and ${salesMailOutbox.status} in ('bounced','complained')`).limit(1);
      if (suppressed) {
        await db.update(salesMailOutbox).set({ status: "suppressed", updatedAt: new Date() })
          .where(and(eq(salesMailOutbox.key, job.key), eq(salesMailOutbox.attempts, claimed.attempts)));
        continue;
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": job.key },
        body: JSON.stringify({ from: config.from, to: [job.recipient], subject: job.subject, text: job.body }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json() as { id?: string };
      if (!result.id) throw new Error("provider_id_missing");
      await db.update(salesMailOutbox).set({ status: "sent", providerId: result.id, updatedAt: new Date() })
        .where(and(eq(salesMailOutbox.key, job.key), eq(salesMailOutbox.attempts, claimed.attempts)));
      await reconcileSalesMail(result.id);
      sent++;
    } catch (error) {
      console.error("[sales-mail] Zustellung fehlgeschlagen", { key: job.key, code: error instanceof Error && /^HTTP [0-9]+$/.test(error.message) ? error.message : "dispatch_failed" });
    }
  }
  return sent;
}

export function verifySalesMailSignature(body: Buffer, headers: { id?: string; timestamp?: string; signature?: string }, secret: string, now = Date.now()) {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp) ||
      Math.abs(now / 1000 - Number(timestamp)) > 300 || !secret.startsWith("whsec_")) return false;
  const key = Buffer.from(secret.slice(6), "base64");
  if (!key.length) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest();
  return signature.split(" ").some(entry => {
    const [version, value] = entry.split(",");
    if (version !== "v1" || !value) return false;
    const candidate = Buffer.from(value, "base64");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}

async function reconcileSalesMail(providerId: string) {
  const db = await getDb();
  if (!db) throw new Error("sales_mail_database_unavailable");
  await db.update(salesMailOutbox).set({ status: sql`case
    when exists(select 1 from sales_mail_events where provider_id = ${providerId} and kind = 'email.complained') then 'complained'
    when exists(select 1 from sales_mail_events where provider_id = ${providerId} and kind = 'email.bounced') then 'bounced'
    when exists(select 1 from sales_mail_events where provider_id = ${providerId} and kind = 'email.delivered') then 'delivered'
    else ${salesMailOutbox.status} end`, updatedAt: new Date() }).where(eq(salesMailOutbox.providerId, providerId));
}

export async function recordSalesMailEvent(eventId: string, body: Buffer) {
  const event = JSON.parse(body.toString("utf8")) as { type?: string; data?: { email_id?: string } };
  const id = event.data?.email_id;
  if (typeof id !== "string" || !event.type || !["email.delivered", "email.bounced", "email.complained"].includes(event.type)) return;
  const db = await getDb();
  if (!db) throw new Error("sales_mail_database_unavailable");
  await db.insert(salesMailEvents).values({ eventId, providerId: id, kind: event.type }).onConflictDoNothing();
  await reconcileSalesMail(id);
}
