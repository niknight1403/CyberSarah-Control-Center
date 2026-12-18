import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import Stripe from "stripe";
import { calculateServiceContribution, canAdvanceGrowthPilot } from "../lib/service-sales-logic";
import { verifySalesMailSignature } from "../server/sales-mail";

describe("service sales gates", () => {
  it("allows qualified, proposal and documented delivery only in sequence", () => {
    expect(canAdvanceGrowthPilot("inquiry", "qualified")).toBe(true);
    expect(canAdvanceGrowthPilot("qualified", "proposal")).toBe(true);
    expect(canAdvanceGrowthPilot("proposal", "paid")).toBe(false);
    expect(canAdvanceGrowthPilot("invoiced", "in_delivery")).toBe(false);
    expect(canAdvanceGrowthPilot("paid", "in_delivery")).toBe(true);
    expect(canAdvanceGrowthPilot("in_delivery", "accepted")).toBe(true);
    expect(canAdvanceGrowthPilot("accepted", "in_delivery")).toBe(false);
  });

  it("uses explicit fees, cost, refunds and separate reserves and exposes missing inputs", () => {
    const input = {
      grossCents: 11900, refundsCents: 0, feesCents: 300, productionCents: 1000,
      toolsCents: 200, minutes: 60, hourlyCents: 1500, vatBps: 1900, taxReserveBps: 2500,
    };
    expect(calculateServiceContribution(input)).toMatchObject({
      vatReserveCents: 1900, contributionCents: 7000, incomeTaxReserveCents: 1750, afterReserveCents: 5250,
    });
    expect(calculateServiceContribution({ ...input, refundsCents: 11900 }).contributionCents).toBe(-3000);
    expect(calculateServiceContribution({ ...input, feesCents: null }).afterReserveCents).toBeNull();
  });

  it("validates the signed Resend bytes and rejects replay outside tolerance", () => {
    const key = randomBytes(32);
    const id = "test-message";
    const timestamp = "1798000000";
    const body = Buffer.from('{"type":"email.bounced"}');
    const signature = "v1," + createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64");
    const headers = { id, timestamp, signature };
    const secret = "whsec_" + key.toString("base64");
    const now = Number(timestamp) * 1000;
    expect(verifySalesMailSignature(body, headers, secret, now)).toBe(true);
    expect(verifySalesMailSignature(Buffer.concat([body, Buffer.from(" ")]), headers, secret, now)).toBe(false);
    expect(verifySalesMailSignature(body, headers, secret, now + 301000)).toBe(false);
  });

  it("rejects a modified Stripe payload using the Stripe SDK", () => {
    const stripe = new Stripe("unit-test");
    const secret = randomBytes(32).toString("hex");
    const payload = JSON.stringify({ id: "evt_fixture", type: "invoice.paid", livemode: false });
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
    expect(stripe.webhooks.constructEvent(Buffer.from(payload), header, secret).type).toBe("invoice.paid");
    expect(() => stripe.webhooks.constructEvent(Buffer.from(payload + " "), header, secret)).toThrow();
  });
});
