import { verifyBinding, bind } from "./binding";
import express from "express";
import Stripe from "stripe";
import { verifyIpn } from "./digistore";
import { z } from "zod";
import { consume, limit, settle, tx, worker, type Payment } from "./service";
import { pseudonym } from "./policy";

export function verifyPayment(
  provider: string,
  body: Buffer,
  signature: string,
): Payment | null {
  if (provider === "stripe") {
    const secret = process.env.VC_STRIPE_WEBHOOK_SECRET;
    if (!secret) throw Error();
    const event = Stripe.webhooks.constructEvent(body, signature, secret, 300);
    if (!event.livemode) throw Error();
    if (event.type === "payment_intent.succeeded") {
      const p = event.data.object;
      if (p.status !== "succeeded" || p.metadata?.vc !== "digital") return null;
      return {
        provider,
        event: event.id,
        reference: p.id,
        refund: false,
        amount: p.amount_received,
        currency: p.currency.toUpperCase(),
      };
    }
    if (
      event.type === "charge.refunded" ||
      event.type === "charge.dispute.created"
    ) {
      const pi = event.data.object.payment_intent;
      if (!pi) throw Error();
      return {
        provider,
        event: event.id,
        reference: typeof pi === "string" ? pi : pi.id,
        refund: true,
      };
    }
    return null;
  }
  if (provider !== "digistore24") throw Error();
  return verifyIpn(body);
}
export function registerVirtual(app: express.Express) {
  if (process.env.VC_ENABLED !== "true") return;
  app.post(
    "/api/virtual/bind",
    express.raw({ type: "application/json", limit: "4kb" }),
    async (req, res) => {
      try {
        const i = verifyBinding(req.body, req.get("X-VC-Signature") ?? "");
        await tx((db) => bind(db, i));
        res.sendStatus(204);
      } catch {
        res.sendStatus(403);
      }
    },
  );
  app.post(
    "/api/virtual/payment/:provider",
    express.raw({
      type: ["application/json", "application/x-www-form-urlencoded"],
      limit: "256kb",
    }),
    async (req, res) => {
      let e;
      try {
        e = verifyPayment(
          req.params.provider,
          req.body,
          req.get("stripe-signature") ?? "",
        );
      } catch {
        res.sendStatus(400);
        return;
      }
      try {
        const payment = e;
        if (payment) await tx((db) => settle(db, payment));
        res.status(200).send("OK");
      } catch {
        res.sendStatus(503);
      }
    },
  );
  app.get("/api/delivery/:token", async (req, res) => {
    res.set({
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    try {
      if (req.method !== "GET" || !/^[\w-]{43}$/.test(req.params.token)) {
        res.sendStatus(404);
        return;
      }
      const ip = pseudonym("ip", req.ip ?? "unknown");
      if (!(await tx((db) => limit(db, ip, 30)))) {
        res.sendStatus(429);
        return;
      }
      const data = await tx((db) => consume(db, req.params.token, ip));
      if (!data) {
        res.sendStatus(404);
        return;
      }
      res.type("image/webp").set("Content-Disposition", "inline").end(data);
    } catch {
      res.sendStatus(503);
    }
  });
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await worker();
    } catch {
      console.error("VC worker unavailable");
    } finally {
      busy = false;
    }
  }, 10000);
}
