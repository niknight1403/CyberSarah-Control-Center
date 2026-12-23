import { replyInfo } from "./sprint-replies";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, adminProcedure, publicProcedure } from "./_core/trpc";
import { pool } from "./sprint-db";
import { recordVisit } from "./sprint-events";
import { campaign, plans } from "./sprint-plan";
import { decideSprint, type Metrics } from "../services/sprintDecisionAgent";
const admin = adminProcedure.use(({ ctx, next }) => {
  if (
    (ctx.user as { apiKeyScope?: string }).apiKeyScope ||
    !(ctx.req.headers.cookie || ctx.req.headers.authorization)
  )
    throw new TRPCError({ code: "FORBIDDEN" });
  ctx.res.setHeader("Cache-Control", "private, no-store");
  return next({ ctx });
});
type Plan = (typeof plans)[number];
type Row = Metrics & {
  post_id: string;
  day_number: number;
  persona: string;
  platform: string;
  trigger_code: string;
  script_json: Plan["script"];
  dm_funnel_template: Plan["dm"];
  comment_reply_template: string;
  tracking_url: string;
  approval_status: string;
  revision: number;
  renewals: number;
  payments: number;
  gross: number;
  refunds: number;
  reply_digest: string | null;
  external_post_id: string | null;
};
export async function board() {
  const db = await pool();
  const days = (
    await db.query<{
      day_number: number;
      date: string;
      task_json: string[];
      today: boolean;
      past: boolean;
      status: string;
    }>(
      `select day_number,scheduled_date::text as date,task_json,status,scheduled_date=(now() at time zone 'Europe/Berlin')::date as today, scheduled_date<(now() at time zone 'Europe/Berlin')::date as past from sprint_days d join growth_sprints s on s.id=d.sprint_id where s.name=$1 order by day_number`,
      [campaign],
    )
  ).rows;
  const items = (
    await db.query<Row>(
      `select i.*,
count(e.id) filter(where event_type='page_view')::int visits,
count(e.id) filter(where event_type='checkout_start')::int starts,
count(e.id) filter(where event_type='payment_succeeded' and payment_kind='initial')::int initial,
count(e.id) filter(where event_type='payment_succeeded' and payment_kind='renewal')::int renewals,
count(e.id) filter(where event_type='payment_succeeded')::int payments,
coalesce(sum(amount_cents) filter(where event_type='payment_succeeded'),0)::float8 gross,
coalesce(sum(amount_cents) filter(where event_type='refund'),0)::float8 refunds
from sprint_daily_items i join growth_sprints s on s.id=i.sprint_id left join attribution_events e using(post_id) where s.name=$1 group by i.id order by i.day_number,i.platform`,
      [campaign],
    )
  ).rows;
  return {
    days,
    items: items.map((i) => ({
      ...i,
      reply: replyInfo(i),
      flags: decideSprint(i),
    })),
  };
}
const count = z.number().int().min(0).max(2147483647);
const pct = z.number().min(0).max(100).nullable();
const action = z.object({
  post: z.string().max(100),
  revision: count,
  operation: z.discriminatedUnion("type", [
    z.object({ type: z.literal("approve") }),
    z.object({ type: z.literal("regenerate") }),
    z.object({ type: z.literal("reject") }),
    z.object({
      type: z.literal("published"),
      external: z.string().regex(/^[A-Za-z0-9_-]{3,128}$/),
    }),
    z.object({
      type: z.literal("metrics"),
      views: count,
      comments: count,
      r3: pct,
      r15: pct,
    }),
  ]),
});
export async function review(input: z.infer<typeof action>, actor: string) {
  const op = input.operation;
  const changes = {
    approve: "approval_status='approved',approved_at=now()",
    reject: "approval_status='rejected'",
    regenerate: `approval_status='needs_edit', script_json=jsonb_set(script_json,'{beats,0,1}',script_json->'alternatives'->((array_position(array(select jsonb_array_elements_text(script_json->'alternatives')),script_json#>>'{beats,0,1}'))%jsonb_array_length(script_json->'alternatives')))`,
    published:
      "approval_status='published',published_at=now(),external_post_id=$5",
    metrics:
      "views=$5,comments=$6,retention3=$7,retention15=$8,measured_at=now()",
  };
  const gate =
    op.type === "metrics"
      ? "approval_status='published'"
      : op.type === "published"
        ? "approval_status='approved' and scheduled_date<=(now() at time zone 'Europe/Berlin')::date"
        : `approval_status in ('pending_approval','needs_edit') and s.status='active' ` +
          (op.type === "approve"
            ? "and scheduled_date>=(now() at time zone 'Europe/Berlin')::date"
            : "");
  const extra =
    op.type === "published"
      ? [op.external]
      : op.type === "metrics"
        ? [op.views, op.comments, op.r3, op.r15]
        : [];
  const result = await (
    await pool()
  ).query(
    `with changed as (update sprint_daily_items i set ${changes[op.type]},revision=revision+1 from growth_sprints s where i.sprint_id=s.id and s.name=$1 and post_id=$2 and revision=$3 and ${gate} returning post_id,revision)
insert into sprint_reviews(post_id,revision,actor,action) select post_id,revision,$4,$${5 + extra.length} from changed`,
    [campaign, input.post, input.revision, actor, ...extra, op.type],
  );
  if (!result.rowCount)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Status oder Datum geändert. Neu laden.",
    });
}
const dayRequest = z.object({
  day: z.number().int().min(1).max(14),
  entries: z
    .array(z.object({ post: z.string().max(100), revision: count }))
    .length(3),
});
export async function approveDay(
  input: z.infer<typeof dayRequest>,
  actor: string,
) {
  const db = await pool();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `with changed as (
 update sprint_daily_items i set approval_status='approved',approved_at=now(),revision=i.revision+1
 from growth_sprints s,jsonb_to_recordset($3::jsonb) as requested(post text, revision int)
 where s.name=$1 and s.id=i.sprint_id and s.status='active' and i.day_number=$2
 and i.scheduled_date>=(now() at time zone 'Europe/Berlin')::date
 and i.post_id=requested.post and i.revision=requested.revision
 and i.approval_status in ('pending_approval','needs_edit')
 returning i.post_id,i.revision)
 insert into sprint_reviews(post_id,revision,actor,action)
 select post_id,revision,$4,'approve_day' from changed`,
      [campaign, input.day, JSON.stringify(input.entries), actor],
    );
    if (result.rowCount !== 3)
      throw new TRPCError({
        code: "CONFLICT",
        message: "Tagesplan geändert. Bitte erneut prüfen.",
      });
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
const permission = z.object({
  post: z.string().max(100),
  revision: count,
  hash: z.string().length(64),
  enable: z.boolean(),
});
export async function permitReply(
  input: z.infer<typeof permission>,
  actor: string,
) {
  const db = await pool();
  const item = (
    await db.query<Row>(
      "select * from sprint_daily_items where post_id=$1 and revision=$2 and approval_status='published'",
      [input.post, input.revision],
    )
  ).rows[0];
  const info = item && replyInfo(item);
  if (!info || info.hash !== input.hash || (input.enable && !info.configured))
    throw new TRPCError({ code: "PRECONDITION_FAILED" });
  const r = await db.query(
    `with changed as (update sprint_daily_items set reply_digest=$3,revision=revision+1 where post_id=$1 and revision=$2 and approval_status='published' returning post_id,revision)
 insert into sprint_reviews(post_id,revision,actor,action) select post_id,revision,$4,$5 from changed`,
    [
      input.post,
      input.revision,
      input.enable ? info.hash : null,
      actor,
      input.enable ? "allow_reply:" + info.hash : "stop_reply",
    ],
  );
  if (!r.rowCount) throw new TRPCError({ code: "CONFLICT" });
}
export const sprintRouter = router({
  permitReply: admin
    .input(permission)
    .mutation(({ input, ctx }) => permitReply(input, String(ctx.user.id))),
  approveDay: admin
    .input(dayRequest)
    .mutation(({ input, ctx }) => approveDay(input, String(ctx.user.id))),
  visit: publicProcedure
    .input(
      z.object({
        tags: z.object({
          topic: z.string().max(32),
          interest: z.literal("starter"),
          utm_campaign: z.literal(campaign),
          utm_content: z.string().max(100),
          utm_medium: z.literal("organic_social"),
          utm_source: z.enum(["instagram", "tiktok", "youtube"]),
          utm_term: z.string().max(16),
        }),
        previous: z.string().uuid().optional(),
      }),
    )
    .mutation(({ input }) => recordVisit(input.tags, input.previous)),
  board: admin.query(board),
  review: admin
    .input(action)
    .mutation(({ input, ctx }) => review(input, String(ctx.user.id))),
});
