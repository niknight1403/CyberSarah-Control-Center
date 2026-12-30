import { desc, eq, gte, sql } from "drizzle-orm";
import { getDb } from "./db";
import { invokeLLM } from "./_core/llm";
import { collectRevenueAutopilotSnapshot } from "./revenue-autopilot";
import { runControlCenterAutopilot } from "./control-center-autopilot";
import { fetchTrendSignals } from "./trend-revenue-bridge";
import { draftQueue, revenueAttributionEvents, revenueCostEvents, revenueExperiments, revenueJobs, revenueOffers } from "../drizzle/schema";
import { INFLUENCER_PERSONAS } from "../lib/influencer-persona-logic";
import { allProviderCircuitsUnavailable, providerCircuitSnapshot } from "../lib/provider-circuit-breaker-logic";
import {
  allocatePersonaBudget, buildOneClickBusinessBrief, decideExperiment, deriveSystemState, evaluateCommercial, optimizeGrowthPortfolio, planContentFactory,
  profitGuard, summarizeAttribution, type AttributionEvent, type PersonaMetric,
} from "../lib/revenue-os-v2-logic";
import { compoundGrowthHealth, detectCreativeFatigue, diagnoseFunnel, prioritizeGrowthSignals } from "../lib/revenue-compounding-logic";

const jsonObject=(text:string):Record<string,unknown>|null=>{
  const clean=text.trim().replace(/^\`\`\`(?:json)?\s*/i,"").replace(/\`\`\`\s*$/,"");
  const start=clean.indexOf("{"),end=clean.lastIndexOf("}");
  if(start<0||end<=start)return null;
  try{const value=JSON.parse(clean.slice(start,end+1));return value&&typeof value==="object"&&!Array.isArray(value)?value:null;}catch{return null;}
};
const llmJson=async(prompt:string,maxTokens=2200)=>{
  const result=await invokeLLM({messages:[{role:"system",content:prompt},{role:"user",content:"Antworte ausschließlich als valides JSON-Objekt ohne Markdown."}],maxTokens,responseFormat:{type:"json_object"}});
  const text=result.choices[0]?.message?.content;
  if(typeof text!=="string") throw new Error("LLM lieferte keinen strukturierten Inhalt.");
  const parsed=jsonObject(text);
  if(!parsed) throw new Error("LLM-Ausgabe war kein valides JSON.");
  return parsed;
};

export async function revenueOsV2Overview(){
  const db=await getDb();
  if(!db) throw new Error("Datenbank nicht verfügbar.");
  const since=new Date(Date.now()-30*86_400_000);
  const [snapshot,jobs,offers,experiments,events,trends,costs]=await Promise.all([
    collectRevenueAutopilotSnapshot(),
    db.select().from(revenueJobs).orderBy(desc(revenueJobs.createdAt)).limit(20),
    db.select().from(revenueOffers).orderBy(desc(revenueOffers.updatedAt)).limit(100),
    db.select().from(revenueExperiments).orderBy(desc(revenueExperiments.updatedAt)).limit(30),
    db.select().from(revenueAttributionEvents).where(gte(revenueAttributionEvents.occurredAt,since)).limit(5000),
    fetchTrendSignals(),
    db.select().from(revenueCostEvents).where(gte(revenueCostEvents.occurredAt,since)).limit(5000),
  ]);
  const attrEvents:AttributionEvent[]=events.flatMap(e=>{
    if(!["impression","click","lead","purchase","refund"].includes(e.eventType)) return [];
    return [{personaId:e.personaId,contentId:e.contentId,platform:e.platform,eventType:e.eventType as AttributionEvent["eventType"],valueCents:e.valueCents}];
  });
  const attribution=summarizeAttribution(attrEvents);
  const personaMetrics:PersonaMetric[]=INFLUENCER_PERSONAS.map(p=>{
    const own=attrEvents.filter(e=>e.personaId===p.id);
    return {personaId:p.id,impressions:own.filter(e=>e.eventType==="impression").length,engagements:0,clicks:own.filter(e=>e.eventType==="click").length,leads:own.filter(e=>e.eventType==="lead").length,conversions:own.filter(e=>e.eventType==="purchase").length,revenueCents:own.reduce((s,e)=>s+(e.eventType==="purchase"?(e.valueCents??0):e.eventType==="refund"?-(e.valueCents??0):0),0)};
  });
  const budget=allocatePersonaBudget(personaMetrics);
  const channelKeys=[...new Set(attrEvents.map(e=>`${e.personaId}:${e.platform}`))];
  const growthPortfolio=optimizeGrowthPortfolio(channelKeys.map(channelKey=>{
    const [personaId,platform]=channelKey.split(":",2);
    const own=attrEvents.filter(e=>e.personaId===personaId&&e.platform===platform);
    const matchedCosts=costs.filter(costEvent=>{
      const metadata=costEvent.metadata;
      if(!metadata||typeof metadata!=="object"||Array.isArray(metadata)) return false;
      const record=metadata as Record<string,unknown>;
      return record.personaId===personaId&&record.platform===platform;
    });
    const costCents=matchedCosts.length
      ? matchedCosts.reduce((sum,costEvent)=>sum+Math.max(0,costEvent.amountCents),0)
      : null;
    return {
      channelKey,
      impressions:own.filter(e=>e.eventType==="impression").length,
      clicks:own.filter(e=>e.eventType==="click").length,
      leads:own.filter(e=>e.eventType==="lead").length,
      conversions:own.filter(e=>e.eventType==="purchase").length,
      revenueCents:own.reduce((sum,e)=>sum+(e.eventType==="purchase"?(e.valueCents??0):e.eventType==="refund"?-(e.valueCents??0):0),0),
      costCents,
    };
  }));
  const funnelIntelligence=diagnoseFunnel([
    {key:"landing-signup",entrants:snapshot.landingViews??0,completions:snapshot.signups??0},
    {key:"signup-checkout",entrants:snapshot.signups??0,completions:snapshot.checkoutStarts??0},
    {key:"checkout-upgrade",entrants:snapshot.checkoutStarts??0,completions:snapshot.upgrades??0},
  ]);
  const midpoint=new Date(Date.now()-15*86_400_000);
  const creativeKeys=[...new Set(events.map(e=>e.contentId).filter(Boolean))];
  const creativeHealth=detectCreativeFatigue(creativeKeys.map(creativeKey=>{
    const current=events.filter(e=>e.contentId===creativeKey&&e.occurredAt>=midpoint);
    const previous=events.filter(e=>e.contentId===creativeKey&&e.occurredAt<midpoint);
    const metric=(rows:typeof events)=>{
      const impressions=rows.filter(e=>e.eventType==="impression").length;
      const clicks=rows.filter(e=>e.eventType==="click").length;
      const conversions=rows.filter(e=>e.eventType==="purchase").length;
      return {impressions,clicks,conversions,ctrPct:impressions?clicks/impressions*100:null,conversionRatePct:clicks?conversions/clicks*100:null};
    };
    const now=metric(current),before=metric(previous);
    return {creativeKey,impressions:now.impressions,clicks:now.clicks,conversions:now.conversions,previousCtrPct:before.ctrPct,previousConversionRatePct:before.conversionRatePct};
  })).sort((a,b)=>(b.fatiguePct??-1)-(a.fatiguePct??-1));
  const activeOffers=offers.filter(o=>o.status==="active");
  const blockedJobs=jobs.filter(j=>j.status==="blocked");
  const deferredJobs=jobs.filter(j=>j.status==="deferred");
  const circuits=providerCircuitSnapshot();
  const measurable=Object.values(snapshot).some(value=>value!==null);
  const allCircuitsOpen=allProviderCircuitsUnavailable(circuits);
  const system=deriveSystemState([
    {name:"database",required:true,ok:true},
    {name:"revenue-data",required:true,ok:measurable,detail:measurable?undefined:"Keine messbare Revenue-Datenquelle erreichbar"},
    {name:"autopilot-jobs",required:true,ok:blockedJobs.length===0,detail:blockedJobs[0]?.lastError??undefined},
    {name:"provider-capacity",required:true,ok:deferredJobs.length===0&&!allCircuitsOpen,deferred:deferredJobs.length>0||allCircuitsOpen,detail:allCircuitsOpen?"Alle Provider-Circuits aktuell nicht anfragbar":deferredJobs.length?"Provider-Limit aktiv":undefined},
  ]);
  const revenueCents=attribution.revenueCents+Math.round((snapshot.mrrEur??0)*100);
  const cost=(category:string)=>costs.filter(e=>e.category===category).reduce((sum,e)=>sum+Math.max(0,e.amountCents),0);
  const guard=profitGuard({revenueCents,variableCostCents:cost("variable")+cost("ads"),apiCostCents:cost("api"),refundsCents:Math.abs(attrEvents.filter(e=>e.eventType==="refund").reduce((s,e)=>s+(e.valueCents??0),0))+cost("refund"),customers:attribution.purchases,leads:attribution.leads});
  const measuredFunnel=funnelIntelligence.filter(item=>item.entrants>=20);
  const funnelHealthPct=measuredFunnel.length?Number((measuredFunnel.reduce((sum,item)=>sum+(item.conversionRatePct??0),0)/measuredFunnel.length).toFixed(2)):null;
  const growthPriorities=prioritizeGrowthSignals([
    ...funnelIntelligence.filter(item=>item.action==="FIX"||item.action==="TEST").map(item=>({key:`funnel.${item.key}`,impact:item.severity,confidence:Math.min(1,item.entrants/200),effort:25,risk:10,evidence:`${item.lost} measured drop-offs`})),
    ...creativeHealth.filter(item=>item.action==="REFRESH"||item.action==="ITERATE").map(item=>({key:`creative.${item.creativeKey}`,impact:item.fatiguePct??20,confidence:Math.min(1,item.impressions/1000),effort:20,risk:5,evidence:`fatigue ${item.fatiguePct??"unknown"}%`})),
    ...growthPortfolio.filter(item=>item.action==="SCALE"||item.action==="HOLD").map(item=>({key:`channel.${item.channelKey}`,impact:item.score,confidence:item.confidence,effort:15,risk:item.action==="HOLD"?85:15,evidence:`${item.action} from measured reach/profit`,requiresApproval:true})),
  ]);
  const compoundingHealth=compoundGrowthHealth({netProfitCents:guard.netProfitCents,retentionRatePct:null,incrementalLiftPct:null,funnelHealthPct,organicSharePct:null});
  return {system,snapshot,attribution,budget,growthPortfolio,growthIntelligence:{funnel:funnelIntelligence,creativeHealth,growthPriorities,compoundingHealth,measurementGaps:{retention:"customer cohort/cancellation history required",incrementality:"exposed + holdout cohorts required",referral:"invite/referral events required"}},providerCircuits:circuits,profitGuard:guard,opportunityRadar:{ok:trends.ok,detail:trends.detail,trends:trends.trends.slice(0,10)},offers:{total:offers.length,active:activeOffers.length,items:offers},experiments:{total:experiments.length,active:experiments.filter(e=>e.status==="learning").length,items:experiments},jobs};
}

export async function recordRevenueAttribution(input:{eventKey:string;personaId:string;contentId:string;platform:string;eventType:AttributionEvent["eventType"];valueCents?:number}){
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  if(input.personaId!=="automationsklar-editorial"&&!INFLUENCER_PERSONAS.some(p=>p.id===input.personaId)) throw new Error("Unbekannte Persona.");
  const [row]=await db.insert(revenueAttributionEvents).values({...input,valueCents:Math.max(0,input.valueCents??0)}).onConflictDoNothing({target:revenueAttributionEvents.eventKey}).returning();
  return {stored:Boolean(row),id:row?.id??null};
}

export async function upsertRevenueOffer(input:{id?:number;kind:"affiliate"|"digital"|"subscription"|"b2b"|"lead-magnet";name:string;status:"draft"|"active"|"paused";priceCents?:number;marginPct?:number;targetUrl?:string;metadata?:Record<string,unknown>}){
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  const values={kind:input.kind,name:input.name.trim(),status:input.status,priceCents:input.priceCents??null,marginPct:input.marginPct??null,targetUrl:input.targetUrl??null,metadata:input.metadata??{},updatedAt:new Date()};
  if(input.id){const [row]=await db.update(revenueOffers).set(values).where(eq(revenueOffers.id,input.id)).returning();if(!row)throw new Error("Angebot nicht gefunden.");return row;}
  const [row]=await db.insert(revenueOffers).values(values).returning();return row;
}

export async function createRevenueExperiment(input:{name:string;dimension:"hook"|"visual"|"time"|"persona"|"cta"|"price";variants:Array<Record<string,unknown>>}){
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  if(input.variants.length<2) throw new Error("Experiment benötigt mindestens zwei Varianten.");
  const [row]=await db.insert(revenueExperiments).values({...input,status:"learning"}).returning();return row;
}

export async function enqueueRevenueJob(kind:string,payload:Record<string,unknown>,dedupeKey:string){
  const db=await getDb(); if(!db) throw new Error("Datenbank nicht verfügbar.");
  const [created]=await db.insert(revenueJobs).values({kind,payload,dedupeKey,status:"queued"}).onConflictDoNothing({target:revenueJobs.dedupeKey}).returning();
  if(created)return created;
  const [existing]=await db.select().from(revenueJobs).where(eq(revenueJobs.dedupeKey,dedupeKey)).limit(1);
  if(!existing) throw new Error("Job konnte nicht idempotent geladen werden.");
  return existing;
}

async function finishJob(id:number,status:"completed"|"deferred"|"blocked",result?:Record<string,unknown>,error?:string){
  const db=await getDb();if(!db)return;
  await db.update(revenueJobs).set({status,result:result??null,lastError:error??null,attempts:sql`${revenueJobs.attempts} + 1`,updatedAt:new Date()}).where(eq(revenueJobs.id,id));
}

export async function runRevenueMission(input:{command:string;dedupeKey?:string}){
  const command=input.command.trim(); if(command.length<4)throw new Error("Command zu kurz.");
  const key=input.dedupeKey?.trim()||`mission:${new Date().toISOString().slice(0,13)}:${command.toLowerCase().replace(/[^a-z0-9äöüß]+/gi,"-").slice(0,80)}`;
  const job=await enqueueRevenueJob("mission",{command},key);
  if(job.status==="completed")return {job,reused:true};
  try{
    const autopilot=await runControlCenterAutopilot();
    const campaign=/kampagne|funnel|business|angebot/i.test(command)
      ? await createOneClickBusiness({idea:command,goal:"Messbare Kampagne aus dem Mission-Control-Command"})
      : null;
    const status=autopilot.ok?"completed":autopilot.deferred.length&&!autopilot.blocked.length?"deferred":"blocked";
    const result={command,autopilot,...(campaign?{campaign}:{}),executedAt:new Date().toISOString()};
    await finishJob(job.id,status,result,status==="blocked"?autopilot.blocked.join("; "):undefined);
    return {job:{...job,status,result},reused:false};
  }catch(error){
    const message=error instanceof Error?error.message:"Mission fehlgeschlagen";
    const deferred=/429|quota|rate.?limit|resource_exhausted/i.test(message);
    await finishJob(job.id,deferred?"deferred":"blocked",undefined,message);
    throw error;
  }
}

export async function createOneClickBusiness(input:{idea:string;audience?:string;goal?:string}){
  const brief=buildOneClickBusinessBrief(input);
  const data=await llmJson(brief+"\nJSON-Felder: audience, positioning, personaId, contentPlan(array), leadMagnet, offer, landingPage(array), measurementPlan(array), risks(array).",2600);
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const note=`One-Click Business: ${input.idea.trim()}`.slice(0,300);
  const [row]=await db.insert(draftQueue).values({kind:"idea",title:note.slice(0,120),payload:{note,rationale:"KI-generierter Business-Funnel auf Basis des Nutzerbriefings; Prognosen bleiben Hypothesen.",businessPlan:data},status:"pending",createdBy:"revenue-os-v2"}).returning();
  return {draftId:row.id,plan:data,status:"pending"};
}

export async function createContentFactory(input:{personaId:string;topic:string;maxAssets?:number}){
  const persona=INFLUENCER_PERSONAS.find(p=>p.id===input.personaId);if(!persona)throw new Error("Unbekannte Persona.");
  const plan=planContentFactory(input.maxAssets??30);
  const prompt=[
    `Du bist ${persona.name}, transparente KI-Persönlichkeit für ${persona.niche}.`,
    `Thema: ${input.topic.trim()}. Zielgruppe: ${persona.audience}. Tonalität: ${persona.tonality}.`,
    `Erzeuge exakt ${plan.length} hochwertige Assets gemäß diesem Formatplan: ${JSON.stringify(plan)}.`,
    "Keine erfundenen Reichweiten, Umsätze, Erfahrungen oder Testimonials. KI-Offenlegung muss bei personenbezogenem Auftreten sichtbar bleiben.",
    'JSON: {"assets":[{"format":"reel|tiktok|carousel|story|social|newsletter|landing|cta","variant":1,"title":"...","content":"...","cta":"...","qualityReason":"..."}]}'
  ].join("\n");
  const data=await llmJson(prompt,7000);
  const raw=Array.isArray(data.assets)?data.assets:[];
  const assets=raw.filter((x):x is Record<string,unknown>=>Boolean(x&&typeof x==="object"&&typeof (x as Record<string,unknown>).content==="string"&&String((x as Record<string,unknown>).content).trim().length>=20)).slice(0,plan.length);
  if(!assets.length)throw new Error("Content Factory lieferte keine validen Assets.");
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const [row]=await db.insert(draftQueue).values({kind:"content",title:input.topic.trim().slice(0,120),payload:{personaId:persona.id,platform:"multi-format",topic:input.topic.trim(),content:String(assets[0].content),assets,assetCount:assets.length,disclosure:persona.disclosure},status:"pending",createdBy:"content-factory-v2"}).returning();
  return {draftId:row.id,personaId:persona.id,assets,status:"pending"};
}


export async function recordRevenueCost(input:{eventKey:string;category:"api"|"ads"|"variable"|"refund";amountCents:number;metadata?:Record<string,unknown>}){
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const [row]=await db.insert(revenueCostEvents).values({...input,metadata:input.metadata??{}}).onConflictDoNothing({target:revenueCostEvents.eventKey}).returning();
  return {stored:Boolean(row),id:row?.id??null};
}


export async function evaluateRevenueExperiment(input:{id:number;metrics:Array<{variantId:string;exposures:number;conversions:number;revenueCents:number}>}){
  const db=await getDb();if(!db)throw new Error("Datenbank nicht verfügbar.");
  const decision=decideExperiment(input.metrics);
  const status=decision.action==="SCALE"?"scale":decision.action==="KILL"?"killed":"learning";
  const [row]=await db.update(revenueExperiments).set({decision:{...decision,metrics:input.metrics,evaluatedAt:new Date().toISOString()},status,updatedAt:new Date()}).where(eq(revenueExperiments.id,input.id)).returning();
  if(!row)throw new Error("Experiment nicht gefunden.");
  return {experiment:row,decision};
}

export function commercialEvaluation(input:{priceCents:number;marginPct:number;conversionProbability:number;effortScore:number;riskScore:number;expectedReach:number}){
  return evaluateCommercial(input);
}
