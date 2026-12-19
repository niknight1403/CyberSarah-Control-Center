import { z } from "zod";
import { router, protectedProcedure } from "../_core/trpc";
import {
  tx,
  row,
  audit,
  limit,
  claim,
  generateForOrder,
  revokeByOrder,
} from "./service";
import { eligible, sellable, transition, digest, pseudonym } from "./policy";
import { master, inspect, put, watermark } from "./images";

const id = z.string().uuid();
const byId = z.object({ id });
const body = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .refine(
    (v) =>
      !/(?:https?:|www\.|bearer\s|sk[_-]|whsec_|BEGIN .*KEY|\/api\/delivery|[\w-]{40,})/i.test(
        v,
      ),
  );
const enabled = protectedProcedure.use(({ ctx, next }) => {
  if (
    process.env.VC_ENABLED !== "true" ||
    (ctx.user as { apiKeyScope?: string }).apiKeyScope
  )
    throw Error("Disabled");
  ctx.res.set("Cache-Control", "private, no-store");
  return next({ ctx });
});
const admin = enabled.use(({ ctx, next }) => {
  if (
    ctx.user.role !== "admin" ||
    (!ctx.req.headers.cookie && !ctx.req.headers.authorization)
  )
    throw Error("Forbidden");
  return next({ ctx });
});
const thread = `SELECT t.*,p.display_name,p.is_active,p.outbound_enabled,p.disclosure_mode,p.custom_requests_enabled,
 f.offer_type,f.is_active AS offer_active,f.compliance_approved FROM cleared_threads t
 JOIN creator_personas p ON p.id=t.persona_id LEFT JOIN digital_offers f ON f.persona_id=p.id AND f.code=$2
 WHERE t.id=$1 FOR UPDATE OF p,t`;
const prefix = (mode: string) =>
  mode === "synthetic_character"
    ? "KI-Figur · redaktionell geprüft: "
    : "KI-assistiert · redaktionell geprüft: ";
const review = z.object({ id, revision: z.string().length(64) });
function approveAsset() {
  return admin
    .input(
      z.object({
        id,
        hash: z.string().length(64),
        identity: z.literal(true),
        rating: z.literal(true),
        quality: z.literal(true),
      }),
    )
    .mutation(({ ctx, input }) =>
      tx(async (db) => {
        if (
          !(await row(
            db,
            "SELECT id FROM audit_logs WHERE entity_id=$1 AND actor_type=$2 AND action='preview' AND created_at>now()-interval '30 minutes'",
            [input.id, "admin:" + ctx.user.id],
          ))
        )
          throw Error();
        const a = await row(
          db,
          `UPDATE digital_assets SET approval_status=$3,reviewed_by=$4,reviewed_at=now()
    WHERE id=$1 AND sha256_hash=$2 AND approval_status='pending_review' RETURNING id`,
          [input.id, input.hash, "approved", String(ctx.user.id)],
        );
        if (!a) throw Error();
        await audit(db, "admin:" + ctx.user.id, "asset_approved", a.id);
      }),
    );
}

export const virtualRouter = router({
  board: admin.query(() =>
    tx(async (db) => ({
      threads: (
        await db.query(
          "SELECT t.id,p.display_name,t.external_channel,t.age_gate_status FROM cleared_threads t JOIN creator_personas p ON p.id=t.persona_id WHERE t.status='open' AND p.is_active AND t.risk_score<50 AND t.age_gate_status!='unverified' ORDER BY p.display_name",
        )
      ).rows,
      personas: (
        await db.query(`SELECT p.id,p.display_name,p.disclosure_mode,p.is_active,p.outbound_enabled,p.digital_delivery_enabled,p.custom_requests_enabled,
    count(t.id) FILTER(WHERE age_gate_status='unverified') AS unverified,count(t.id) AS total FROM creator_personas p
    LEFT JOIN conversation_threads t ON t.persona_id=p.id GROUP BY p.id ORDER BY p.display_name`)
      ).rows,
      drafts: (
        await db.query(`SELECT d.id,d.thread_id,d.proposed_body,d.approval_status,d.suggested_offer_code,p.display_name,p.disclosure_mode,t.external_channel,t.age_gate_status
    FROM draft_messages d JOIN cleared_threads t ON t.id=d.thread_id JOIN creator_personas p ON p.id=t.persona_id
    WHERE d.approval_status IN ('pending_review','approved') ORDER BY d.created_at`)
      ).rows.map((d) => ({
        ...d,
        revision: digest(d.proposed_body),
        prefix: prefix(d.disclosure_mode),
      })),
      assets: (
        await db.query(`SELECT a.id,a.sha256_hash,a.age_rating,a.is_synthetic,a.version,a.custom_order,f.title,p.display_name FROM digital_assets a
    JOIN digital_offers f ON f.id=a.offer_id JOIN creator_personas p ON p.id=a.persona_id WHERE a.approval_status='pending_review'`)
      ).rows,
      orders: (
        await db.query(`SELECT o.id,o.order_type,o.delivery_status,f.title,t.age_gate_status,a.id AS asset,a.version FROM fulfillment_orders o
    JOIN digital_offers f ON f.id=o.offer_id JOIN conversation_threads t ON t.id=o.thread_id LEFT JOIN digital_assets a ON a.offer_id=f.id
    AND a.approval_status='approved' AND (a.custom_order=o.id OR (a.custom_order IS NULL AND o.order_type='digital_pack'))
    WHERE o.delivery_status IN ('manual_review','queued')`)
      ).rows,
    })),
  ),
  flags: admin
    .input(
      z.object({
        id,
        outbound: z.boolean(),
        custom: z.boolean(),
        delivery: z.boolean(),
      }),
    )
    .mutation(({ ctx, input: i }) =>
      tx(async (db) => {
        await db.query(
          "UPDATE creator_personas SET outbound_enabled=$2,custom_requests_enabled=$3,digital_delivery_enabled=$4 WHERE id=$1",
          [i.id, i.outbound, i.custom, i.delivery],
        );
        await audit(
          db,
          "admin:" + ctx.user.id,
          "switches:" + [i.outbound, i.custom, i.delivery].join(","),
          i.id,
        );
      }),
    ),
  generate: admin
    .input(
      z.object({
        threadId: id,
        offer: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,48}$/)
          .optional(),
      }),
    )
    .mutation(({ ctx, input: i }) =>
      tx(async (db) => {
        const g = await row(db, thread, [i.threadId, i.offer ?? null]);
        if (
          !g ||
          !(await limit(db, "draft:" + i.threadId, 3)) ||
          !eligible(g) ||
          (i.offer && !sellable(g))
        )
          throw Error();
        const msg = i.offer
          ? "Möchtest du Einzelheiten zum digitalen Angebot " +
            i.offer +
            " erhalten?"
          : "Welche Fragen hast du zu den digitalen Inhalten?";
        const d = await row(
          db,
          "INSERT INTO draft_messages(thread_id,proposed_body,suggested_offer_code) VALUES($1,$2,$3) RETURNING id",
          [i.threadId, msg, i.offer ?? null],
        );
        await audit(db, "admin:" + ctx.user.id, "draft_created", d.id);
        return d.id as string;
      }),
    ),
  edit: admin.input(review.extend({ body })).mutation(({ ctx, input: i }) =>
    tx(async (db) => {
      const d = await row(
        db,
        "SELECT * FROM draft_messages WHERE id=$1 FOR UPDATE",
        [i.id],
      );
      if (
        d?.approval_status !== "pending_review" ||
        digest(d.proposed_body) !== i.revision
      )
        throw Error();
      await db.query("UPDATE draft_messages SET proposed_body=$2 WHERE id=$1", [
        i.id,
        i.body,
      ]);
      await audit(db, "admin:" + ctx.user.id, "edit", i.id);
    }),
  ),
  reject: admin.input(review).mutation(({ ctx, input: i }) =>
    tx(async (db) => {
      const d = await row(
        db,
        "SELECT * FROM draft_messages WHERE id=$1 FOR UPDATE",
        [i.id],
      );
      if (!d || digest(d.proposed_body) !== i.revision) throw Error();
      await db.query(
        "UPDATE draft_messages SET approval_status=$2,reviewed_by=$3,reviewed_at=now() WHERE id=$1",
        [
          i.id,
          transition(d.approval_status, "reject", false),
          String(ctx.user.id),
        ],
      );
      await audit(db, "admin:" + ctx.user.id, "reject", i.id);
    }),
  ),
  approveAndDispatch: admin
    .input(review.extend({ disclosure: z.string(), channel: z.string() }))
    .mutation(async ({ ctx, input: i }) => {
      const actor = "admin:" + ctx.user.id;
      const result = await tx(async (db) => {
        const d = await row(
          db,
          "SELECT * FROM draft_messages WHERE id=$1 FOR UPDATE",
          [i.id],
        );
        if (!d || digest(d.proposed_body) !== i.revision) throw Error();
        if (d.suggested_offer_code)
          await db.query(
            "SELECT id FROM digital_offers WHERE code=$1 FOR UPDATE",
            [d.suggested_offer_code],
          );
        const g = await row(db, thread, [d.thread_id, d.suggested_offer_code]);
        if (
          !g ||
          !eligible(g) ||
          g.external_channel !== i.channel ||
          prefix(g.disclosure_mode) !== i.disclosure ||
          (d.suggested_offer_code && !sellable(g)) ||
          !(await limit(db, "dm:" + g.persona_id, 5))
        )
          throw Error();
        const state = transition(
          d.approval_status,
          "approve",
          g.outbound_enabled,
        );
        await db.query(
          "UPDATE draft_messages SET approval_status=$2,reviewed_by=$3,reviewed_at=now() WHERE id=$1",
          [i.id, state, String(ctx.user.id)],
        );
        await audit(db, actor, "approved", i.id);
        try {
          if (g.external_channel === "in_app") {
            await db.query(
              "INSERT INTO inbox(draft_id,thread_id,buyer_hash,body) VALUES($1,$2,$3,$4)",
              [
                i.id,
                g.id,
                g.buyer_hash,
                i.disclosure + body.parse(d.proposed_body),
              ],
            );
          } else {
            const endpoint = z
              .string()
              .url()
              .startsWith("https://")
              .parse(process.env.VC_DM_BRIDGE);
            const key = z.string().min(32).parse(process.env.VC_DM_KEY);
            const response = await fetch(endpoint, {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(5000),
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": i.id,
                Authorization: "Bearer " + key,
              },
              body: JSON.stringify({
                thread: g.id,
                channel: g.external_channel,
                body: i.disclosure + body.parse(d.proposed_body),
              }),
            });
            if (
              !response.ok ||
              !z
                .object({ sent: z.literal(true) })
                .safeParse(await response.json()).success
            )
              throw Error();
          }
        } catch {
          await audit(db, actor, "delivery_uncertain", i.id);
          return false;
        }
        await db.query(
          "UPDATE draft_messages SET approval_status=$2 WHERE id=$1",
          [i.id, transition(state, "sent", true)],
        );
        await audit(db, actor, "sent", i.id);
        return true;
      });
      return { sent: result };
    }),
  assets: router({
    upload: admin
      .input(
        z.object({
          offer: id,
          order: id.optional(),
          version: z.number().int().positive(),
          rating: z.enum(["18_plus", "21_plus"]),
          synthetic: z.boolean(),
          data: z.string().max(11000000).base64(),
        }),
      )
      .mutation(({ ctx, input: i }) =>
        tx(async (db) => {
          const b = Buffer.from(i.data, "base64"),
            m = await inspect(b);
          const f = await row(db, "SELECT * FROM digital_offers WHERE id=$1", [
            i.offer,
          ]);
          if (
            !f ||
            (f.offer_type === "custom_photo_request") !== !!i.order ||
            (i.order &&
              !(await row(
                db,
                "SELECT id FROM fulfillment_orders WHERE id=$1 AND offer_id=$2 AND delivery_status='manual_review'",
                [i.order, i.offer],
              )))
          )
            throw Error();
          const a = await row(
            db,
            `INSERT INTO digital_assets(persona_id,offer_id,custom_order,version,mime_type,sha256_hash,width_px,height_px,is_synthetic,age_rating)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,storage_key`,
            [
              f.persona_id,
              i.offer,
              i.order ?? null,
              i.version,
              m.mime,
              digest(b),
              m.width,
              m.height,
              i.synthetic,
              i.rating,
            ],
          );
          await put(db, "masters", a.storage_key, b);
          await audit(db, "admin:" + ctx.user.id, "upload", a.id);
          return a.id as string;
        }),
      ),
    preview: admin.input(byId).mutation(({ ctx, input }) =>
      tx(async (db) => {
        const a = await row(
          db,
          "SELECT * FROM digital_assets WHERE id=$1 AND approval_status='pending_review'",
          [input.id],
        );
        await audit(db, "admin:" + ctx.user.id, "preview", a.id);
        return (
          await watermark(
            await master(db, a.storage_key, a.sha256_hash),
            "CyberSarah",
            "REVIEW",
            true,
          )
        ).toString("base64");
      }),
    ),
    approve: approveAsset(),
    reject: admin.input(byId).mutation(({ input, ctx }) =>
      tx(async (db) => {
        if (
          !(await row(
            db,
            "UPDATE digital_assets SET approval_status='rejected',reviewed_by=$2,reviewed_at=now() WHERE id=$1 AND approval_status='pending_review' RETURNING id",
            [input.id, String(ctx.user.id)],
          ))
        )
          throw Error();
        await audit(db, "admin:" + ctx.user.id, "asset_rejected", input.id);
      }),
    ),
  }),
  delivery: router({
    generateForOrder: admin
      .input(byId.extend({ asset: id }))
      .mutation(({ ctx, input }) =>
        tx((db) =>
          generateForOrder(db, input.id, String(ctx.user.id), input.asset),
        ),
      ),
    revokeByOrder: admin
      .input(byId)
      .mutation(({ ctx, input }) =>
        tx((db) => revokeByOrder(db, input.id, "admin:" + ctx.user.id)),
      ),
    inbox: enabled.query(({ ctx }) =>
      tx(
        async (db) =>
          (
            await db.query(
              `SELECT i.draft_id,i.body FROM inbox i JOIN cleared_threads t ON t.id=i.thread_id AND t.buyer_hash=i.buyer_hash JOIN creator_personas p ON p.id=t.persona_id WHERE i.buyer_hash=$1 AND t.external_channel='in_app' AND t.status='open' AND t.risk_score<50 AND p.is_active ORDER BY i.created_at DESC LIMIT 50`,
              [pseudonym("buyer", String(ctx.user.id))],
            )
          ).rows,
      ),
    ),
    mine: enabled.query(({ ctx }) =>
      tx(
        async (db) =>
          (
            await db.query(
              `SELECT o.id,f.title FROM fulfillment_orders o
   JOIN digital_offers f ON f.id=o.offer_id JOIN asset_deliveries d ON d.order_id=o.id
   WHERE o.buyer_hash=$1 AND o.delivery_status='delivered' AND d.status='ready'
   AND NOT EXISTS(SELECT 1 FROM delivery_access_tokens WHERE delivery_id=d.id)`,
              [pseudonym("buyer", String(ctx.user.id))],
            )
          ).rows,
      ),
    ),
    claim: enabled
      .input(byId)
      .mutation(({ ctx, input }) =>
        tx((db) => claim(db, input.id, String(ctx.user.id))),
      ),
  }),
});
