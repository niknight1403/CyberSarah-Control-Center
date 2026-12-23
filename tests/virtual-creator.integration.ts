import { verifyBinding, bind } from "../server/virtual/binding";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { Pool } from "pg";
import Stripe from "stripe";
import { verifyPayment } from "../server/virtual/http";
import {
  transition,
  canDeliver,
  settlement,
  digest,
  pseudonym,
} from "../server/virtual/policy";
import {
  row,
  settle,
  claim,
  generateForOrder,
  consume,
  limit,
} from "../server/virtual/service";
import { put } from "../server/virtual/images";

test("approval is explicit and terminal", () => {
  assert.throws(() => transition("pending_review", "approve", false));
  assert.throws(() => transition("rejected", "approve", true));
  assert.throws(() => transition("pending_review", "sent", true));
  assert.equal(transition("pending_review", "reject", false), "rejected");
  assert.equal(
    transition(transition("pending_review", "approve", true), "sent", true),
    "sent",
  );
  assert.equal(settlement("refunded", false), "ignore");
});
test("kill switches, age and custom gate", () => {
  const g = {
    is_active: true,
    status: "open",
    age_gate_status: "verified_18_plus",
    risk_score: 0,
    outbound_enabled: true,
    digital_delivery_enabled: true,
    custom_requests_enabled: true,
    offer_active: true,
    compliance_approved: true,
    offer_type: "photo_pack",
  };
  const a = {
    approval_status: "approved",
    reviewed_at: new Date(),
    age_rating: "18_plus",
  };
  assert.ok(canDeliver(g, a, false));
  for (const patch of [
    { status: "closed" },
    { risk_score: 100 },
    { digital_delivery_enabled: false },
    { compliance_approved: false },
    { age_gate_status: "unverified" },
    { offer_type: "custom_photo_request" },
  ])
    assert.ok(!canDeliver({ ...g, ...patch }, a, false));
  assert.ok(!canDeliver(g, { ...a, age_rating: "21_plus" }, true));
  assert.ok(!canDeliver(g, { ...a, reviewed_at: null }, true));
  assert.ok(canDeliver({ ...g, offer_type: "custom_photo_request" }, a, true));
});
test("signed fixtures only, no provider calls", () => {
  const secret = randomBytes(32).toString("hex");
  process.env.VC_D24_PASSPHRASE = secret;
  process.env.VC_STRIPE_WEBHOOK_SECRET = secret;
  const params = new URLSearchParams({
    api_mode: "live",
    event: "on_refund",
    order_id: "abc",
    transaction_id: "123",
    transaction_type: "refund",
  });
  const sum = createHash("sha512");
  for (const [k, v] of params) sum.update(k + "=" + v + secret);
  params.set("sha_sign", sum.digest("hex"));
  const d = Buffer.from(params.toString());
  assert.ok(verifyPayment("digistore24", d, "")?.refund);
  assert.throws(() =>
    verifyPayment("digistore24", Buffer.from(params + "&event=on_payment"), ""),
  );
  params.set("order_id", "changed");
  assert.throws(() =>
    verifyPayment("digistore24", Buffer.from(params.toString()), ""),
  );
  for (const livemode of [false, true]) {
    const payload = JSON.stringify({
      id: "evt_fixture",
      livemode,
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_fixture",
          metadata: { vc: "digital" },
          status: "succeeded",
          amount_received: 123,
          currency: "eur",
        },
      },
    });
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret,
    });
    const read = () => verifyPayment("stripe", Buffer.from(payload), header);
    if (livemode) assert.equal(read()?.amount, 123);
    else assert.throws(read);
    assert.throws(() =>
      verifyPayment("stripe", Buffer.from(payload + " "), header),
    );
  }
});
test(
  "PostgreSQL: duplicate, buyer binding, watermark, parallel quota and refund",
  { skip: !process.env.VC_TEST_PORT },
  async () => {
    const pool = new Pool({
      user: "postgres",
      host: "127.0.0.1",
      port: Number(process.env.VC_TEST_PORT),
      database: "postgres",
      options: "-c search_path=pg_catalog,vc",
    });
    const root = await mkdtemp(join(tmpdir(), "vc-"));
    for (const key of ["VC_MASTER_KEY", "VC_COPY_KEY", "VC_CHECKOUT_KEY"])
      process.env[key] = randomBytes(32).toString("hex");
    process.env.VC_HMAC_KEY = randomBytes(32).toString("hex");
    const db = await pool.connect();
    let created = false;
    try {
      await db.query(await readFile("server/virtual/schema.sql", "utf8"));
      created = true;
      const p = await row(
        db,
        "INSERT INTO creator_personas(slug,display_name,disclosure_mode,is_active,digital_delivery_enabled) VALUES('test','Test','synthetic_character',true,true) RETURNING id",
      );
      const t = await row(
        db,
        "INSERT INTO conversation_threads(persona_id,external_channel,fan_handle_hash,buyer_hash,age_gate_status,risk_score,status) VALUES($1,'in_app','hash',$2,'verified_18_plus',0,'open') RETURNING id",
        [p.id, pseudonym("buyer", "1")],
      );
      const f = await row(
        db,
        "INSERT INTO digital_offers(persona_id,code,title,offer_type,price_cents,is_active,compliance_approved) VALUES($1,'a','Pack','photo_pack',123,true,true) RETURNING id,title",
        [p.id],
      );
      const sharp = createRequire(join(process.cwd(), "package.json"))("sharp");
      const b = await sharp({
        create: { width: 720, height: 540, channels: 3, background: "black" },
      })
        .withExif({ IFD0: { Artist: "SECRET" } })
        .jpeg()
        .toBuffer();
      const a = await row(
        db,
        "INSERT INTO digital_assets(persona_id,offer_id,version,mime_type,sha256_hash,age_rating,approval_status,reviewed_by,reviewed_at) VALUES($1,$2,1,'image/jpeg',$3,'18_plus','approved','reviewer',now()) RETURNING *",
        [p.id, f.id, digest(b)],
      );
      await put(db, "masters", a.storage_key, b);

      assert.notDeepEqual(
        (await row(db, "SELECT ciphertext FROM private_objects")).ciphertext,
        b,
      );
      const proof = digest("proof");
      await db.query(
        "INSERT INTO provider_products VALUES('stripe','test',$1,123,'EUR',now()+interval '1 hour',$2)",
        [f.id, proof],
      );
      const rawBinding = Buffer.from(
        JSON.stringify({
          thread: t.id,
          buyer: pseudonym("buyer", "1"),
          provider: "stripe",
          reference: "pi",
          amount: 123,
          currency: "EUR",
          product: "test",
          timestamp: Math.floor(Date.now() / 1000),
        }),
      );
      assert.throws(() => verifyBinding(rawBinding, "0".repeat(64)));
      const input = verifyBinding(
        rawBinding,
        createHmac("sha256", process.env.VC_CHECKOUT_KEY!)
          .update(rawBinding)
          .digest("hex"),
      );
      await assert.rejects(bind(db, input));
      await db.query(
        "INSERT INTO clearances SELECT id,persona_id,external_channel,buyer_hash,fan_handle_hash,age_gate_status,$1,$1,$1,now()+interval '1 hour',null FROM conversation_threads",
        [proof],
      );
      await assert.rejects(bind(db, { ...input, amount: 124 }));
      await bind(db, input);
      await bind(db, input);
      process.env.DATABASE_URL =
        "postgres://postgres@127.0.0.1:" +
        process.env.VC_TEST_PORT +
        "/postgres?sslmode=disable";
      process.env.VC_ENABLED = "true";
      const { virtualRouter } = await import("../server/virtual/router");
      const caller = (id: number, role: string) =>
        virtualRouter.createCaller({
          user: { id, role },
          req: { headers: { cookie: "fixture" } },
          res: { set() {} },
        } as never);
      const admin = caller(3, "admin");
      await assert.rejects(caller(1, "user").generate({ threadId: t.id }));
      const draft = await admin.generate({ threadId: t.id });
      const msg = await row(db, "SELECT * FROM draft_messages WHERE id=$1", [
        draft,
      ]);
      const request = {
        id: draft,
        revision: digest(msg.proposed_body),
        channel: "in_app",
        disclosure: "KI-Figur · redaktionell geprüft: ",
      };
      await assert.rejects(admin.approveAndDispatch(request));
      assert.equal((await caller(1, "user").delivery.inbox()).length, 0);
      await db.query("UPDATE creator_personas SET outbound_enabled=true");
      assert.equal((await admin.approveAndDispatch(request)).sent, true);
      await assert.rejects(admin.approveAndDispatch(request));
      assert.equal((await caller(1, "user").delivery.inbox()).length, 1);
      assert.equal((await caller(2, "user").delivery.inbox()).length, 0);
      const event = {
        provider: "stripe" as const,
        event: "evt",
        reference: "pi",
        amount: 123,
        currency: "EUR",
        refund: false,
      };
      await db.query("BEGIN");
      await settle(db, event);
      await settle(db, event);
      await settle(db, { ...event, event: "other" });
      await db.query("COMMIT");
      const orders = await db.query("SELECT * FROM fulfillment_orders");
      assert.equal(orders.rowCount, 1);
      const id = orders.rows[0].id;
      await db.query("BEGIN");
      assert.equal(await generateForOrder(db, id), true);
      assert.equal(await generateForOrder(db, id), false);
      await db.query("COMMIT");
      const buyer = caller(1, "user").delivery;
      assert.deepEqual(await caller(2, "user").delivery.mine(), []);
      assert.deepEqual(await buyer.mine(), [{ id, title: f.title }]);
      await db.query("UPDATE clearances SET revoked_at=now()");
      assert.deepEqual(await buyer.mine(), []);
      assert.equal(Number((await admin.board()).personas[0].unverified), 1);
      await assert.rejects(claim(db, id, "1"));
      await db.query("UPDATE clearances SET revoked_at=null");
      assert.equal(Number((await admin.board()).personas[0].unverified), 0);
      await db.query("UPDATE creator_personas SET digital_delivery_enabled=false");
      assert.deepEqual(await buyer.mine(), []);
      await db.query("UPDATE creator_personas SET digital_delivery_enabled=true");
      await db.query("UPDATE digital_assets SET age_rating='21_plus'");
      assert.deepEqual(await buyer.mine(), []);
      await db.query("UPDATE digital_assets SET age_rating='18_plus'");
      assert.deepEqual(await buyer.mine(), [{ id, title: f.title }]);
      await assert.rejects(claim(db, id, "2"));
      const raw = (await claim(db, id, "1")).split("/").pop()!;
      await assert.rejects(claim(db, id, "1"));
      assert.deepEqual(await buyer.mine(), []);
      const orm = await (await import("../server/db")).getDb();
      await (orm!.$client as Pool).end();
      await db.query("UPDATE clearances SET revoked_at=now()");
      assert.equal(await consume(db, raw, "hash"), null);
      await db.query("UPDATE clearances SET revoked_at=null");
      const reads = await Promise.all(
        Array.from({ length: 8 }, async () => {
          const c = await pool.connect();
          try {
            await c.query("BEGIN");
            const out = await consume(c, raw, "hash");
            await c.query("COMMIT");
            return out;
          } finally {
            c.release(true);
          }
        }),
      );
      assert.equal(reads.filter(Boolean).length, 3);
      const img = sharp(reads.find(Boolean));
      const m = await img.metadata();
      assert.ok(m.exif.includes("CS-") && !m.exif.includes("SECRET"));
      assert.ok((await img.stats()).channels[0].max > 0);
      await settle(db, { ...event, event: "refund", refund: true });
      await settle(db, { ...event, event: "late" });
      assert.equal(
        (await row(db, "SELECT delivery_status FROM fulfillment_orders"))
          .delivery_status,
        "refunded",
      );
      assert.ok(
        (await row(db, "SELECT revoked_at FROM delivery_access_tokens"))
          .revoked_at,
      );
      assert.equal(await consume(db, raw, "hash"), null);
      assert.ok(await limit(db, "test", 1));
      assert.ok(!(await limit(db, "test", 1)));
    } finally {
      await db.query("ROLLBACK");
      if (created) await db.query("DROP SCHEMA vc CASCADE");
      db.release();
      await pool.end();
      await rm(root, { recursive: true, force: true });
    }
  },
);
