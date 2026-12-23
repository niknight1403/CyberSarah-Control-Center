import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import type Stripe from "stripe";
import { pool } from "../server/sprint-db";
import { plans } from "../server/sprint-plan";
import { board, review, approveDay } from "../server/sprint-router";
import {
  recordVisit,
  attribution,
  checkoutStart,
  sprintPayment,
  sprintRefunds,
} from "../server/sprint-events";

test("isolated PostgreSQL sprint, review race, signed-event downstream ledger", async () => {
  assert.equal(process.env.VC_TEST_PORT, "54837");
  process.env.DATABASE_URL =
    "postgres://postgres@127.0.0.1:54837/postgres?sslmode=disable";
  const db = await pool();
  try {
    assert.equal(
      (await db.query("select to_regclass('growth_sprints') as existing"))
        .rows[0].existing,
      null,
      "Requires an empty local test database",
    );
    const migrate = readFileSync("drizzle/0045_growth_sprints.sql", "utf8");
    await db.query(migrate);
    const seed = () =>
      execFileSync(process.execPath, [
        "--import",
        "tsx",
        "scripts/seed-sprint-cs2026.ts",
      ]);
    seed();
    const p = plans[0],
      post = p.post_id;
    const races = await Promise.allSettled(
      [1, 2].map(() =>
        review(
          { post, revision: 0, operation: { type: "regenerate" } },
          "admin",
        ),
      ),
    );
    assert.equal(
      races.filter((x) => x.status === "fulfilled").length,
      1,
      JSON.stringify(races),
    );
    seed();
    const b = await board();
    assert.equal(b.days.length, 14);
    assert.equal(b.items.length, 27);
    const item = b.items.find((x) => x.post_id === post)!;
    assert.equal(item.approval_status, "needs_edit");
    assert.notEqual(item.script_json.beats[0][1], p.script.beats[0][1]);
    await assert.rejects(
      review({ post, revision: 0, operation: { type: "approve" } }, "admin"),
    );
    // Fix the date of the fixture relative to the runner, even after the sprint ends.
    await db.query(`with d as (update sprint_days set scheduled_date=(now() at time zone 'Europe/Berlin')::date where day_number=3 returning *)
    update sprint_daily_items i set scheduled_date=d.scheduled_date from d where i.day_number=d.day_number and i.sprint_id=d.sprint_id`);
    const entries = b.items
      .filter((x) => x.day_number === 3)
      .map((x) => ({ post: x.post_id, revision: x.revision }));
    await assert.rejects(
      approveDay(
        { day: 3, entries: entries.map((x) => ({ ...x, revision: 0 })) },
        "admin",
      ),
    );
    assert.equal(
      (await board()).items.filter((x) => x.approval_status === "approved")
        .length,
      0,
    );
    await approveDay({ day: 3, entries }, "admin");
    assert.equal(
      (await board()).items.filter((x) => x.approval_status === "approved")
        .length,
      3,
    );
    await assert.rejects(approveDay({ day: 3, entries }, "admin"));
    await review(
      {
        post,
        revision: 2,
        operation: { type: "published", external: "fixture-post" },
      },
      "admin",
    );
    await review(
      {
        post,
        revision: 3,
        operation: {
          type: "metrics",
          views: 400,
          comments: 0,
          r3: 70,
          r15: 50,
        },
      },
      "admin",
    );
    assert.deepEqual((await board()).items[0].flags, ["sharpen_comment_cta"]);
    const v = await recordVisit(p.utm);
    assert.ok(v);
    assert.equal(await recordVisit(p.utm, v), v);
    assert.notEqual(await recordVisit(plans[1].utm, v), v);
    const metadata = { ...(await attribution(v)), orderId: "order" };
    const session = {
      metadata,
      mode: "subscription",
      livemode: true,
      client_reference_id: "order",
      id: "cs_fixture",
      created: Math.floor(Date.now() / 1000),
    } as unknown as Stripe.Checkout.Session;
    await checkoutStart({ ...session, livemode: false });
    assert.equal((await board()).items[0].starts, 0);
    await checkoutStart(session);
    await checkoutStart(session);
    const invoice = {
      id: "in_fixture",
      parent: { subscription_details: { metadata } },
      status: "paid",
      currency: "eur",
      amount_paid: 29900,
      livemode: true,
      billing_reason: "subscription_create",
    } as unknown as Stripe.Invoice;
    const charge = {
      id: "ch_fixture",
      livemode: true,
      captured: true,
      paid: true,
      status: "succeeded",
      currency: "eur",
      amount_captured: 29900,
      amount_refunded: 100,
    } as Stripe.Charge;
    await sprintPayment({ ...invoice, livemode: false }, charge);
    assert.equal((await board()).items[0].payments, 0);
    await sprintPayment(invoice, charge);
    await sprintPayment(invoice, charge);
    await sprintPayment(
      { ...invoice, id: "in_2", billing_reason: "subscription_cycle" },
      { ...charge, id: "ch_2" },
    );
    const stub = {
      refunds: {
        list: () => [
          {
            charge: charge.id,
            id: "re_1",
            status: "succeeded",
            currency: "eur",
            amount: 100,
          },
        ],
      },
    } as unknown as Stripe;
    await sprintRefunds(stub, charge);
    await sprintRefunds(stub, charge);
    const k = (await board()).items[0];
    assert.deepEqual(
      [k.starts, k.visits, k.initial, k.renewals, k.gross, k.refunds],
      [1, 1, 1, 1, 59800, 100],
    );
    await db.query(
      "update attribution_events set created_at=now()-interval '8 days'",
    );
    assert.equal(await attribution(v), undefined);
  } finally {
    await db.end();
  }
});
