import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { pool } from "./sprint-db";
import { campaign, matchTags, sprintMetadata } from "./sprint-plan";

export async function attribution(visit?: string) {
  if (!visit) return;
  const r = await (
    await pool()
  ).query(
    `select e.post_id from attribution_events e join sprint_daily_items i using(post_id)
where visit_id=$1 and event_type='page_view' and e.created_at>now()-interval '7 days' and i.approval_status!='rejected'`,
    [visit],
  );
  if (r.rowCount) return sprintMetadata(r.rows[0].post_id, visit);
}
export async function recordVisit(
  tags: Record<string, string>,
  previous?: string,
) {
  const p = matchTags(tags);
  if (!p) return null;
  if (previous && (await attribution(previous))?.post_id === p.post_id)
    return previous;
  const id = randomUUID();
  const r = await (
    await pool()
  ).query(
    `insert into attribution_events(visit_id,post_id,event_type,event_key)
select $1,post_id,'page_view',$2 from sprint_daily_items where post_id=$3 and approval_status!='rejected'`,
    [id, "view:" + id, p.post_id],
  );
  return r.rowCount ? id : null;
}
export async function checkoutStart(session: Stripe.Checkout.Session) {
  const m = session.metadata;
  if (
    !session.livemode ||
    session.mode !== "subscription" ||
    m?.campaign !== campaign ||
    !m.visit_id ||
    !m.orderId ||
    m.orderId !== session.client_reference_id ||
    m.offer !== "starter"
  )
    return;
  await (
    await pool()
  ).query(
    `insert into attribution_events(visit_id,post_id,event_type,event_key,stripe_session_id,order_key)
select visit_id,post_id,'checkout_start',$3,$4,$5 from attribution_events
where event_type='page_view' and visit_id=$1 and post_id=$2 and created_at+interval '7 days'>to_timestamp($6)
on conflict do nothing`,
    [
      m.visit_id,
      m.post_id,
      "session:" + session.id,
      session.id,
      m.orderId,
      session.created,
    ],
  );
}
export async function sprintPayment(invoice: Stripe.Invoice, c: Stripe.Charge) {
  const m = invoice.parent?.subscription_details?.metadata;
  if (
    m?.campaign !== campaign ||
    m.offer !== "starter" ||
    !m.orderId ||
    !m.visit_id ||
    !invoice.livemode ||
    invoice.status !== "paid" ||
    invoice.currency !== "eur" ||
    invoice.amount_paid <= 0 ||
    !c.livemode ||
    !c.captured ||
    !c.paid ||
    c.status !== "succeeded" ||
    c.currency !== "eur" ||
    c.amount_captured !== invoice.amount_paid
  )
    return;
  const kind =
    invoice.billing_reason === "subscription_create"
      ? "initial"
      : invoice.billing_reason === "subscription_cycle"
        ? "renewal"
        : "other";
  const db = await pool();
  const result = await db.query(
    `insert into attribution_events(visit_id,post_id,event_type,event_key,stripe_session_id,order_key,charge_id,payment_kind,amount_cents)
select visit_id,post_id,'payment_succeeded',$4,stripe_session_id,order_key,$5,$6,$7 from attribution_events where event_type='checkout_start' and order_key=$1 and visit_id=$2 and post_id=$3 on conflict do nothing`,
    [
      m.orderId,
      m.visit_id,
      m.post_id,
      "invoice:" + invoice.id,
      c.id,
      kind,
      invoice.amount_paid,
    ],
  );
  if (
    !result.rowCount &&
    !(
      await db.query("select 1 from attribution_events where event_key=$1", [
        "invoice:" + invoice.id,
      ])
    ).rowCount
  )
    throw Error("Sprint checkout pending");
}
export async function sprintRefunds(stripe: Stripe, c: Stripe.Charge) {
  if (!c.livemode || !c.amount_refunded || c.currency !== "eur") return;
  const db = await pool();
  if (
    !(
      await db.query(
        "select 1 from attribution_events where charge_id=$1 and event_type='payment_succeeded'",
        [c.id],
      )
    ).rowCount
  )
    return;
  for await (const r of stripe.refunds.list({ charge: c.id, limit: 100 })) {
    await recordConfirmedRefund(r, c.id);
  }
}
// Invoked from a verified live webhook or a live charge reconciliation.
export async function recordConfirmedRefund(
  r: Stripe.Refund,
  chargeId: string,
) {
  if (
    r.status !== "succeeded" ||
    r.currency !== "eur" ||
    r.amount <= 0 ||
    (typeof r.charge === "string" ? r.charge : r.charge?.id) !== chargeId
  )
    return;
  await (
    await pool()
  ).query(
    `insert into attribution_events(visit_id,post_id,event_type,event_key,stripe_session_id,order_key,charge_id,payment_kind,amount_cents)
select visit_id,post_id,'refund',$2,stripe_session_id,order_key,charge_id,payment_kind,$3 from attribution_events where charge_id=$1 and event_type='payment_succeeded' on conflict do nothing`,
    [chargeId, "refund:" + r.id, r.amount],
  );
}
