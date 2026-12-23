import express from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { digest, eligible } from "./virtual/policy";
import { tx, limit, row } from "./virtual/service";
import { campaign } from "./sprint-plan";
import { pool } from "./sprint-db";

const id = z.string().regex(/^[A-Za-z0-9_-]{3,128}$/);
const event = z
  .object({
    platform: z.enum(["ig", "tt"]),
    account: id,
    media: id,
    comment: id,
    thread: z.string().uuid(),
    code: z.enum(["BROT1", "SCHNITT1", "MASS1"]),
    requested: z.literal(true),
    privateReplyAllowed: z.literal(true),
    issuedAt: z.number().int(),
  })
  .strict();
type Item = {
  post_id: string;
  platform: string;
  trigger_code: string;
  persona: string;
  external_post_id: string | null;
  dm_funnel_template: { steps: string[] };
  reply_digest: string | null;
};
function config(platform: string) {
  const e = process.env;
  const account =
    platform === "ig"
      ? e.VC_DM_IG_ACCOUNT
      : platform === "tt"
        ? e.VC_DM_TT_ACCOUNT
        : undefined;
  if (
    e.VC_ENABLED !== "true" ||
    !account ||
    !id.safeParse(account).success ||
    !e.VC_DM_KEY ||
    e.VC_DM_KEY.length < 32 ||
    !e.VC_DM_SIGNING_KEY ||
    e.VC_DM_SIGNING_KEY.length < 32 ||
    e.VC_DM_SIGNING_KEY === e.VC_DM_KEY ||
    !e.VC_DM_BRIDGE?.startsWith("https://") ||
    !URL.canParse(e.VC_DM_BRIDGE)
  )
    return;
  return {
    account,
    key: e.VC_DM_KEY,
    sign: e.VC_DM_SIGNING_KEY,
    url: e.VC_DM_BRIDGE,
  };
}
export function replyInfo(i: Item) {
  if (
    !["ig", "tt"].includes(i.platform) ||
    !["BROT1", "SCHNITT1", "MASS1"].includes(i.trigger_code)
  )
    return null;
  const body =
    "CyberSarah · KI-Figur " +
    i.persona +
    " · automatische Antwort auf " +
    i.trigger_code +
    "\n" +
    i.dm_funnel_template.steps[1];
  const cfg = config(i.platform);
  const hash = digest(
    JSON.stringify([
      i.post_id,
      i.external_post_id,
      cfg?.account,
      cfg?.url,
      body,
    ]),
  );
  return {
    body,
    hash,
    configured: !!cfg,
    enabled: !!cfg && i.reply_digest === hash,
  };
}
export async function receive(
  raw: Buffer,
  signature: string,
  send: typeof fetch = fetch,
) {
  const e = event.parse(JSON.parse(raw.toString("utf8")));
  const cfg = config(e.platform);
  if (
    !cfg ||
    cfg.account !== e.account ||
    Math.abs(Date.now() / 1000 - e.issuedAt) > 300 ||
    !/^([a-f0-9]{64})$/.test(signature) ||
    !timingSafeEqual(
      createHmac("sha256", cfg.sign).update(raw).digest(),
      Buffer.from(signature, "hex"),
    )
  )
    throw Error();
  const key = digest([e.platform, e.account, e.comment].join(":"));
  const reservation = await tx(async (db) => {
    const i = await row(
      db,
      `SELECT i.*,p.is_active,p.outbound_enabled,t.status,t.age_gate_status,t.risk_score,t.fan_handle_hash,t.persona_id
 FROM public.sprint_daily_items i JOIN public.growth_sprints s ON s.id=i.sprint_id
 JOIN creator_personas p ON p.slug=i.persona JOIN cleared_threads t ON t.persona_id=p.id
 WHERE s.name=$1 AND s.status='active' AND i.platform=$2 AND i.external_post_id=$3 AND i.trigger_code=$4
 AND i.approval_status='published' AND i.approved_at IS NOT NULL AND i.published_at<=now()
 AND t.id=$5 AND t.external_channel=$6 AND p.disclosure_mode='synthetic_character' FOR UPDATE OF p,t,i,s`,
      [
        campaign,
        e.platform,
        e.media,
        e.code,
        e.thread,
        e.platform === "ig" ? "instagram" : "tiktok",
      ],
    );
    if (!i || !eligible(i) || !i.outbound_enabled) return;
    const info = replyInfo(i);
    if (!info?.enabled) return;
    const saved = await db.query(
      "INSERT INTO public.sprint_private_replies(event_key,post_id,recipient_key,reply_digest,status) VALUES($1,$2,$3,$4,'reserved') ON CONFLICT DO NOTHING",
      [key, i.post_id, digest(i.post_id + ":" + i.fan_handle_hash), info.hash],
    );
    if (!saved.rowCount) return;
    if (!(await limit(db, "dm:" + i.persona_id, 5))) throw Error();
    return info.body;
  });
  if (!reservation) return false;
  let confirmed = false;
  try {
    const result = await send(cfg.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
        Authorization: "Bearer " + cfg.key,
      },
      body: JSON.stringify({
        kind: "private_comment_reply",
        channel: e.platform === "ig" ? "instagram" : "tiktok",
        account: e.account,
        media: e.media,
        comment: e.comment,
        thread: e.thread,
        body: reservation,
      }),
    });
    confirmed =
      result.ok &&
      z.object({ sent: z.literal(true) }).safeParse(await result.json())
        .success;
  } catch {
    /* Ambiguous sends must not be replayed. */
  }
  await (
    await pool()
  ).query("UPDATE sprint_private_replies SET status=$2 WHERE event_key=$1", [
    key,
    confirmed ? "sent" : "unconfirmed",
  ]);
  return confirmed;
}
export function registerReplies(app: express.Express) {
  app.post(
    "/api/sprint/comment",
    express.raw({ type: "application/json", limit: "4kb", inflate: false }),
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        const sent = await receive(req.body, req.get("X-CS-Signature") ?? "");
        res.json({ sent });
      } catch {
        res.sendStatus(403);
      }
    },
  );
}
