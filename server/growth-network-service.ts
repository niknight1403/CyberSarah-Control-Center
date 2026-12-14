import { and, desc, gte, lte, or, sql } from "drizzle-orm";
import { b2bNetworkEdges,b2bNetworkNodes,influencerLearningStates,publishingJobs,revenueAttributionEvents } from "../drizzle/schema";
import { INFLUENCER_PERSONAS } from "../lib/influencer-persona-logic";
import { buildAlwaysOnInfluencerPlan,buildB2BNetworkHealth,evolveInfluencerFromEvidence,prioritizeB2BNetwork } from "../lib/b2b-influencer-network-logic";
import { assignPersonasToB2B,buildB2BExpansionQueue,buildSaaSLoopEngineeringPlan } from "../lib/b2b-saas-loop-engineering-logic";
import {buildB2BSalesReadiness} from "../lib/b2b-sales-readiness-logic";
import { getDb } from "./db";
import { buildCreatorGrowthFeedback } from "../lib/creator-growth-feedback";

const clamp=(n:number)=>Math.max(0,Math.min(100,Math.round(Number.isFinite(n)?n:0)));

export async function upsertB2BNode(input:{nodeKey:string;kind:"lead"|"customer"|"partner"|"creator"|"company";name:string;domain?:string;fit:number;intent:number;trust:number;relationshipStrength:number;estimatedValueCents?:number;optedOut?:boolean;metadata?:Record<string,unknown>}){
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const values={...input,fit:clamp(input.fit),intent:clamp(input.intent),trust:clamp(input.trust),relationshipStrength:clamp(input.relationshipStrength),estimatedValueCents:input.estimatedValueCents??null,optedOut:input.optedOut??false,metadata:input.metadata??{},lastActivityAt:new Date(),updatedAt:new Date()};
  const [row]=await db.insert(b2bNetworkNodes).values(values).onConflictDoUpdate({target:b2bNetworkNodes.nodeKey,set:values}).returning();
  return row;
}

export async function upsertB2BEdge(input:{edgeKey:string;fromNodeKey:string;toNodeKey:string;relation:string;stage:"discovered"|"qualified"|"engaged"|"customer"|"partner"|"paused";strength:number;evidence?:Record<string,unknown>}){
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  if(input.fromNodeKey===input.toNodeKey)throw new Error("B2B-Kante benötigt zwei unterschiedliche Knoten.");
  const values={...input,strength:clamp(input.strength),evidence:input.evidence??{},updatedAt:new Date()};
  const [row]=await db.insert(b2bNetworkEdges).values(values).onConflictDoUpdate({target:b2bNetworkEdges.edgeKey,set:values}).returning();
  return row;
}

export async function b2bNetworkOverview(){
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const [nodes,edges]=await Promise.all([
    db.select().from(b2bNetworkNodes).orderBy(desc(b2bNetworkNodes.updatedAt)).limit(1000),
    db.select().from(b2bNetworkEdges).orderBy(desc(b2bNetworkEdges.updatedAt)).limit(2000),
  ]);
  const now=Date.now();
  const priorities=prioritizeB2BNetwork(nodes.map(n=>({key:n.nodeKey,kind:n.kind as "lead"|"customer"|"partner"|"creator"|"company",fit:n.fit,intent:n.intent,trust:n.trust,relationshipStrength:n.relationshipStrength,estimatedValueCents:n.estimatedValueCents,lastActivityDays:n.lastActivityAt?Math.max(0,(now-n.lastActivityAt.getTime())/86_400_000):null,optedOut:n.optedOut})));
  const health=buildB2BNetworkHealth(
    nodes.map(n=>({key:n.nodeKey,kind:n.kind as "lead"|"customer"|"partner"|"creator"|"company",fit:n.fit,intent:n.intent,trust:n.trust,relationshipStrength:n.relationshipStrength,estimatedValueCents:n.estimatedValueCents,lastActivityDays:n.lastActivityAt?Math.max(0,(now-n.lastActivityAt.getTime())/86_400_000):null,optedOut:n.optedOut})),
    edges.map(e=>({stage:e.stage,strength:e.strength})),
  );
  const personaAssignments=assignPersonasToB2B(priorities,50);
  const expansionQueue=buildB2BExpansionQueue(priorities,personaAssignments,20);
  const saasLoop=buildSaaSLoopEngineeringPlan(health,priorities,personaAssignments);
  const salesReadiness=buildB2BSalesReadiness(priorities,50);
  return {
    counts:{nodes:nodes.length,edges:edges.length,qualified:edges.filter(e=>e.stage==="qualified").length,customers:nodes.filter(n=>n.kind==="customer").length,partners:nodes.filter(n=>n.kind==="partner").length,optedOut:nodes.filter(n=>n.optedOut).length},
    health,
    priorities:priorities.slice(0,50),edges:edges.slice(0,100),
    personaAssignments,
    expansionQueue,
    saasLoop,
    salesReadiness,
    autonomy:{
      discoveryAndScoring:true,
      personaAssignment:true,
      saasLoopEngineering:true,
      draftNextActions:true,
      unsolicitedOutreach:false,
      externalSendRequiresApproval:true,
    },
  };
}

function pillarFor(personaId:string,product:string){
  const persona=INFLUENCER_PERSONAS.find(p=>p.id===personaId);
  if(!persona)return "general";
  const lower=product.toLowerCase();
  return persona.contentPillars.find(p=>lower.includes(p.toLowerCase()))??"general";
}

const CREATOR_FEEDBACK_WINDOW_MS = 30 * 86_400_000;
const CREATOR_FEEDBACK_LIMIT = 10_000;

export async function creatorGrowthFeedbackOverview(now = new Date()){
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfügbar.");
  const since = new Date(now.getTime() - CREATOR_FEEDBACK_WINDOW_MS);
  const [jobs, attributionRows] = await Promise.all([
    db.select({
      id:publishingJobs.id, persona:publishingJobs.persona, platform:publishingJobs.platform,
      product:publishingJobs.product, mode:publishingJobs.mode, status:publishingJobs.status,
      externalId:publishingJobs.externalId, insightsFetchedAt:publishingJobs.insightsFetchedAt,
      publishedAt:publishingJobs.publishedAt, insights:publishingJobs.insights,
    }).from(publishingJobs).where(or(
      and(gte(publishingJobs.createdAt,since),lte(publishingJobs.createdAt,now)),
      and(gte(publishingJobs.publishedAt,since),lte(publishingJobs.publishedAt,now)),
    ))
      .orderBy(desc(publishingJobs.createdAt),desc(publishingJobs.id)).limit(CREATOR_FEEDBACK_LIMIT + 1),
    db.select({count:sql<number>`count(*)`}).from(revenueAttributionEvents).where(
      and(gte(revenueAttributionEvents.occurredAt,since), lte(revenueAttributionEvents.occurredAt,now)),
    ),
  ]);
  return buildCreatorGrowthFeedback(jobs.slice(0, CREATOR_FEEDBACK_LIMIT), now, since,
    Number(attributionRows[0]?.count ?? 0), jobs.length > CREATOR_FEEDBACK_LIMIT);
}

function creatorEvolutions(feedback: Awaited<ReturnType<typeof creatorGrowthFeedbackOverview>>) {
  return evolveInfluencerFromEvidence(feedback.live.channels.filter(channel => channel.ready).map(channel => {
    const pillarCounts = new Map<string, number>();
    for (const product of channel.products) {
      const pillar = pillarFor(channel.personaId, product);
      pillarCounts.set(pillar, (pillarCounts.get(pillar) ?? 0) + 1);
    }
    const pillar = [...pillarCounts.entries()].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "general";
    return {
      personaId: channel.personaId, platform: channel.platform, pillar, impressions: channel.impressions ?? 0,
      clicks: channel.measuredLinkClicks ?? 0, leads: 0, conversions: 0, revenueCents: 0,
      // The measured-post cohort is not a reliability sample, so use the neutral reliability input.
      published: 0, failed: 0,
    };
  }));
}

export async function refreshInfluencerLearning(){
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const now = new Date();
  const feedback = await creatorGrowthFeedbackOverview(now);
  const evolutions = creatorEvolutions(feedback);
  for(const e of evolutions){
    const values={personaId:e.personaId,observations:Math.min(2_147_483_647,e.observations),score:Math.round(e.score),platformWeights:e.platformWeights,pillarWeights:e.pillarWeights,nextExperiments:e.nextExperiments,learnedAt:now,updatedAt:now};
    await db.insert(influencerLearningStates).values(values).onConflictDoUpdate({target:influencerLearningStates.personaId,set:{...values,version:sql`${influencerLearningStates.version} + 1`}});
  }
  return {evolutions,plan:buildAlwaysOnInfluencerPlan(evolutions),windowDays:30,feedback};
}

export async function influencerLearningOverview(){
  const feedback = await creatorGrowthFeedbackOverview();
  // Historical learning states have no evidence kind. Do not relabel them as verified live data.
  const states = creatorEvolutions(feedback);
  return {states,plan:buildAlwaysOnInfluencerPlan(states),feedback};
}
