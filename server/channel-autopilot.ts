import { runIndustryDay } from "./industry-agent";
import { and, desc, eq, gte, or, sql } from "drizzle-orm";
import { draftQueue,publishingJobs,revenueAttributionEvents,revenueExperiments,users } from "../drizzle/schema";
import { DRAFT_MAX_PENDING_BY_KIND, type RevenueLoopDraftPayload } from "../lib/draft-engine-logic";
import { buildChannelContentDraft,buildChannelExperimentDraft,channelAutopilotHealth,channelAutopilotDraftGate,channelDraftEvidenceGate,channelEvidenceFingerprint,decideChannelAutopilot,type ChannelAutopilotSnapshot } from "../lib/channel-autopilot-logic";
import { getDb } from "./db";
import { mergeChannelReach, reachInsightEvidenceAt } from "../lib/channel-metric-source";
import { latestGrowthEvidence } from "../lib/growth-evidence-freshness";
import { SUPPORTED_PUBLISHING_PLATFORMS } from "../lib/publishing-platforms";
import { materializeProductionSystem } from "./faceless-multichannel-service";
import { enqueueApprovedContentDraft } from "./publishing-service";

const PERSONA="automationsklar-editorial";
const INTERVAL_MS=15*60_000;
let timer:ReturnType<typeof setInterval>|null=null;
let busy=false;

export async function collectChannelAutopilotSnapshot(days=30):Promise<ChannelAutopilotSnapshot>{
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  const since=new Date(Date.now()-Math.min(90,Math.max(1,days))*86_400_000);
  const [eventRows,jobs,experiments,pending]=await Promise.all([
    db.select({
      lastReachAt:sql<Date | null>`max(${revenueAttributionEvents.occurredAt}) filter (where ${revenueAttributionEvents.eventType} in ('impression','view','click'))`,
      impressions:sql<number>`count(*) filter (where ${revenueAttributionEvents.eventType}='impression')`,
      views:sql<number>`count(*) filter (where ${revenueAttributionEvents.eventType}='view')`,
      clicks:sql<number>`count(*) filter (where ${revenueAttributionEvents.eventType}='click')`,
      leads:sql<number>`count(*) filter (where ${revenueAttributionEvents.eventType}='lead')`,
      purchases:sql<number>`count(*) filter (where ${revenueAttributionEvents.eventType}='purchase')`,
      refunds:sql<number>`count(*) filter (where ${revenueAttributionEvents.eventType}='refund')`,
      purchaseCents:sql<number>`coalesce(sum(case when ${revenueAttributionEvents.eventType}='purchase' then ${revenueAttributionEvents.valueCents} else 0 end),0)`,
      refundCents:sql<number>`coalesce(sum(case when ${revenueAttributionEvents.eventType}='refund' then ${revenueAttributionEvents.valueCents} else 0 end),0)`,
    }).from(revenueAttributionEvents).where(and(eq(revenueAttributionEvents.personaId,PERSONA),gte(revenueAttributionEvents.occurredAt,since))),
    db.select().from(publishingJobs).where(and(eq(publishingJobs.persona,PERSONA),gte(publishingJobs.createdAt,since))).orderBy(desc(publishingJobs.createdAt)).limit(5000),
    db.select({active:sql<number>`count(*) filter (where ${revenueExperiments.name} like 'CHANNEL AUTO%')`}).from(revenueExperiments).where(eq(revenueExperiments.status,"learning")),
    db.select({content:sql<number>`count(*) filter (where ${draftQueue.kind}='content')`,revenue:sql<number>`count(*) filter (where ${draftQueue.kind}='revenue-loop')`}).from(draftQueue).where(eq(draftQueue.status,"pending")),
  ]);
  const events=eventRows[0]??{lastReachAt:null,impressions:0,views:0,clicks:0,leads:0,purchases:0,refunds:0,purchaseCents:0,refundCents:0};
  const purchaseCents=Number(events.purchaseCents??0);
  const refundCents=Number(events.refundCents??0);
  const reach = mergeChannelReach(events.impressions, events.views,
    jobs.map(j => (j.insights ?? {}) as Record<string, unknown>));
  return {
    impressions:reach.impressions,
    views:reach.views,
    reachSource:reach.impressionsSource,
    latestEvidenceAt:latestGrowthEvidence(events.lastReachAt,
      ...reachInsightEvidenceAt(jobs.map(j => ({insights:j.insights,fetchedAt:j.insightsFetchedAt})))),
    invalidInsightValues:reach.discardedValues,
    clicks:Number(events.clicks??0),leads:Number(events.leads??0),purchases:Number(events.purchases??0),refunds:Number(events.refunds??0),
    confirmedRevenueCents:purchaseCents-refundCents,
    published:jobs.filter(j=>j.status==="veroeffentlicht").length,
    failed:jobs.filter(j=>j.status==="fehlgeschlagen").length,
    activeExperiments:Number(experiments[0]?.active??0),
    pendingContentDrafts:Number(pending[0]?.content??0),
    pendingRevenueDrafts:Number(pending[0]?.revenue??0),
    jobsTruncated:jobs.length>=5000,
  };
}

export async function channelAutopilotOverview(){
  const snapshot=await collectChannelAutopilotSnapshot();
  const decision=decideChannelAutopilot(snapshot);
  return {mode:"24/7-observe-diagnose-draft-learn",snapshot,health:channelAutopilotHealth(snapshot),decision,
    evidence:channelDraftEvidenceGate(snapshot),externalActionsExecuted:0,generatedAt:new Date().toISOString()};
}

export async function reconcileApprovedContentDrafts(limit=50){
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  const rows=await db.select({id:draftQueue.id,payload:draftQueue.payload,decidedBy:draftQueue.decidedBy})
    .from(draftQueue).where(and(eq(draftQueue.kind,"content"),eq(draftQueue.status,"approved")))
    .orderBy(sql`${draftQueue.decidedAt} ASC NULLS FIRST`,sql`${draftQueue.id} ASC`).limit(Math.min(Math.max(limit,1),200));
  let inserted=0,reused=0,invalid=0;
  for(const row of rows){
    const p=row.payload&&typeof row.payload==="object"
      ? row.payload as {personaId?:unknown;platform?:unknown;topic?:unknown;content?:unknown}
      : {};
    const personaId=typeof p.personaId==="string"?p.personaId.trim():"";
    const platform=typeof p.platform==="string"?p.platform.trim().toLowerCase():"";
    const topic=typeof p.topic==="string"?p.topic.trim():"";
    const content=typeof p.content==="string"?p.content.trim():"";
    const supported=SUPPORTED_PUBLISHING_PLATFORMS;
    // Legacy approved rows may predate the current publishing contract.
    // Quarantine them from this reconciliation pass without changing their
    // human approval state or repeatedly throwing from the 15-minute loop.
    if(!row.decidedBy?.trim()||!Number.isSafeInteger(row.id)||row.id<1||
      !personaId||!supported.has(platform)||!topic||content.length<10){
      invalid++;
      continue;
    }
    // Older builds stored email as decidedBy; resolve it to the canonical OAuth openId.
    const [owner]=await db.select({openId:users.openId}).from(users)
      .where(or(eq(users.openId,row.decidedBy),eq(users.email,row.decidedBy))).limit(1);
    if(!owner?.openId){invalid++;continue;}
    const result=await enqueueApprovedContentDraft(owner.openId,{id:row.id,personaId,platform,topic,content});
    result.inserted?inserted++:reused++;
  }
  return {scanned:rows.length,inserted,reused,invalid};
}

export async function runChannelAutopilot(){
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  const reconciliation=await reconcileApprovedContentDrafts();
  const snapshot=await collectChannelAutopilotSnapshot();
  const decision=decideChannelAutopilot(snapshot);
  const evidence=channelDraftEvidenceGate(snapshot);
  if(!evidence.allowed){
    return {snapshot,health:channelAutopilotHealth(snapshot),decision,generated:0,
      skipped:`measurement-review: ${evidence.reason}`,reconciliation,externalActionsExecuted:0};
  }
  const cooldownBucket=Math.floor(Date.now()/(6*60*60_000));
  const evidenceFingerprint=channelEvidenceFingerprint(snapshot);
  const experiment=buildChannelExperimentDraft(decision,String(cooldownBucket),evidenceFingerprint);
  const content=buildChannelContentDraft(decision,evidenceFingerprint);
  const result=await db.transaction(async tx=>{
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('cybersarah-channel-autopilot'))`);
    const pending=await tx.select({kind:draftQueue.kind,payload:draftQueue.payload}).from(draftQueue).where(eq(draftQueue.status,"pending"));
    const actualSnapshot={
      ...snapshot,
      pendingContentDrafts:pending.filter(x=>x.kind==="content").length,
      pendingRevenueDrafts:pending.filter(x=>x.kind==="revenue-loop").length,
    };
    const draftGate=channelAutopilotDraftGate(actualSnapshot);
    if(!draftGate.allowed){
      return {generated:0,skipped:draftGate.reason};
    }
    const recent=await tx.select({kind:draftQueue.kind,payload:draftQueue.payload}).from(draftQueue)
      .where(and(eq(draftQueue.createdBy,"channel-autopilot"),gte(draftQueue.createdAt,new Date(Date.now()-6*60*60_000))));
    const history=await tx.select({payload:draftQueue.payload}).from(draftQueue)
      .where(eq(draftQueue.createdBy,"channel-autopilot")).orderBy(desc(draftQueue.createdAt)).limit(50);
    const seenEvidence=new Set(history.map(x=>(x.payload as {evidenceFingerprint?:string}).evidenceFingerprint).filter(Boolean));
    if(seenEvidence.has(evidenceFingerprint)){
      return {generated:0,skipped:"no-material-new-evidence" as const};
    }
    const revenueKeys=new Set([...pending,...recent].filter(x=>x.kind==="revenue-loop").map(x=>(x.payload as RevenueLoopDraftPayload).autopilotKey).filter(Boolean));
    const contentKeys=new Set([...pending,...recent].filter(x=>x.kind==="content").map(x=>(x.payload as {autopilotKey?:string}).autopilotKey).filter(Boolean));
    let generated=0;
    if(!revenueKeys.has(experiment.autopilotKey)&&pending.filter(x=>x.kind==="revenue-loop").length<DRAFT_MAX_PENDING_BY_KIND["revenue-loop"]){
      const inserted = await tx.insert(draftQueue).values({kind:"revenue-loop",title:experiment.name,payload:experiment,status:"pending",createdBy:"channel-autopilot",dedupeKey:`channel-autopilot:revenue:${decision.lever}:${cooldownBucket}`}).onConflictDoNothing({target:draftQueue.dedupeKey}).returning({id:draftQueue.id});
      generated += inserted.length;
    }
    if(!contentKeys.has(content.autopilotKey)&&pending.filter(x=>x.kind==="content").length<DRAFT_MAX_PENDING_BY_KIND.content){
      const inserted = await tx.insert(draftQueue).values({kind:"content",title:`Channel Autopilot · ${decision.lever}`,payload:content,status:"pending",createdBy:"channel-autopilot",dedupeKey:`channel-autopilot:content:${decision.lever}:${cooldownBucket}`}).onConflictDoNothing({target:draftQueue.dedupeKey}).returning({id:draftQueue.id});
      generated += inserted.length;
    }
    return {generated,skipped:null as string|null};
  });
  return {snapshot,health:channelAutopilotHealth(snapshot),decision,...result,reconciliation,externalActionsExecuted:0};
}

async function tick(){
  if(busy)return; busy=true;
  try{
    const result=await runChannelAutopilot();
    await runIndustryDay(result.snapshot).catch(() => console.warn("[Branchen] Lauf unvollständig, Freigaben und Produktzuordnung prüfen."));
    if(result.generated>0) console.log(`[Channel-Autopilot] ${result.decision.lever}: ${result.generated} neue Pending-Drafts, 0 externe Aktionen.`);
  }catch(error){console.error("[Channel-Autopilot] Tick-Fehler:",error instanceof Error?error.message:error);}
  finally{busy=false;}
}

export function startChannelAutopilot(){
  if(timer)return;
  if(String(process.env.CHANNEL_AUTOPILOT??"on").toLowerCase()==="off"){console.log("[Channel-Autopilot] Deaktiviert via CHANNEL_AUTOPILOT=off.");return;}
  console.log("[Channel-Autopilot] Aktiv — 15-Minuten Observe→Diagnose→Draft→Learn Loop.");
  void materializeProductionSystem().catch(error=>console.error("[Channel-Autopilot] Produktionssystem konnte nicht materialisiert werden:",error instanceof Error?error.message:error));
  void tick();
  timer=setInterval(()=>void tick(),INTERVAL_MS);
}

export async function runChannelAutopilotTickOnce(){await tick();}
