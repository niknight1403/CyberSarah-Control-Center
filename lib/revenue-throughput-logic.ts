export type RevenueThroughputInput={
  currentMrrEur:number|null;
  activeSubscriptions:number|null;
  landingViews:number|null;
  signups:number|null;
  checkoutStarts:number|null;
  upgrades:number|null;
  stripeCheckoutSuccessRate:number|null;
  invoiceSuccessRate:number|null;
  recent7RevenueCents:number;
  previous7RevenueCents:number;
  recent7Conversions:number;
  previous7Conversions:number;
  stripeConnected:boolean;
  stripeWebhookConfigured:boolean;
  digistoreIpnConfigured:boolean;
  digistoreApiConfigured:boolean;
  databaseReady:boolean;
  providerCircuitsOpen:number;
  providerCircuitsTotal:number;
  stripeWebhookConsecutiveFailures:number;
  digistoreWebhookConsecutiveFailures:number;
};

const pct=(n:number,d:number)=>d>0?Number((n/d*100).toFixed(2)):null;
const change=(now:number,before:number)=>before>0?Number(((now-before)/before*100).toFixed(2)):now>0?100:null;

export function buildRevenueThroughputSnapshot(input:RevenueThroughputInput){
  const funnel=[
    {key:"landing-signup",entrants:input.landingViews,completions:input.signups},
    {key:"signup-checkout",entrants:input.signups,completions:input.checkoutStarts},
    {key:"checkout-upgrade",entrants:input.checkoutStarts,completions:input.upgrades},
  ].map(stage=>{
    const measurable=stage.entrants!==null&&stage.completions!==null;
    const rate=measurable?pct(stage.completions!,stage.entrants!):null;
    return {...stage,ratePct:rate,dropOffPct:rate===null?null:Number((100-rate).toFixed(2))};
  });

  const measured=funnel.filter(x=>x.ratePct!==null&&x.entrants!>=10);
  const bottleneck=measured.sort((a,b)=>(a.ratePct??100)-(b.ratePct??100))[0]??null;
  const recentDaily=input.recent7RevenueCents/7;
  const monthlyRunRateEur=Number((recentDaily*30/100).toFixed(2));
  const revenueVelocityPct=change(input.recent7RevenueCents,input.previous7RevenueCents);
  const conversionVelocityPct=change(input.recent7Conversions,input.previous7Conversions);

  const blockers:string[]=[];
  /**
   * Sprint 388: Fehlende Konfiguration eines OPTIONALEN Zahlungskanals ist kein
   * Defekt des Systems, sondern ein offener Konfigurationspunkt (der Betreiber
   * muss einen Schluessel setzen). Frueher machte "Digistore24-IPN nicht
   * konfiguriert" den gesamten 2h-Autopilot-Lauf rot, obwohl Stripe live ist und
   * kein Fehler vorlag. Echte Ausfaelle (IPN-Fehler in Folge) bleiben Blocker.
   */
  const configurationGaps:string[]=[];
  if(!input.databaseReady)blockers.push("Revenue-Datenbank nicht verfügbar");
  if(!input.stripeConnected)blockers.push("Stripe-Katalog/API nicht verbunden");
  if(!input.stripeWebhookConfigured)blockers.push("Stripe-Webhook-Secret fehlt oder ist ungültig");
  if(!input.digistoreIpnConfigured) {
    if(input.digistoreApiConfigured) blockers.push("Digistore24-IPN nicht konfiguriert");
    else configurationGaps.push("Digistore24-IPN nicht konfiguriert (optionaler Kanal, Stripe bleibt live)");
  }
  if(!input.digistoreApiConfigured)configurationGaps.push("Digistore24-API-Key fehlt (optionaler Kanal, Polling faellt aus)");
  if(input.providerCircuitsTotal>0&&input.providerCircuitsOpen===input.providerCircuitsTotal)blockers.push("Alle LLM-Provider-Circuits offen");
  if(input.stripeWebhookConsecutiveFailures>=3)blockers.push(`Stripe-Webhook ${input.stripeWebhookConsecutiveFailures} Fehler in Folge`);
  if(input.digistoreWebhookConsecutiveFailures>=3)blockers.push(`Digistore24-IPN ${input.digistoreWebhookConsecutiveFailures} Fehler in Folge`);
  if(bottleneck&&bottleneck.dropOffPct!==null&&bottleneck.dropOffPct>=50)blockers.push(`Funnel-Engpass ${bottleneck.key}: ${bottleneck.dropOffPct}% Drop-off`);
  if(input.invoiceSuccessRate!==null&&input.invoiceSuccessRate<95)blockers.push(`Invoice-Erfolgsrate nur ${input.invoiceSuccessRate.toFixed(1)}%`);

  const priorities=[
    ...blockers.map((detail,index)=>({rank:index+1,kind:"repair" as const,detail})),
    ...(!blockers.length
      ?[{rank:1,kind:"scale" as const,detail:configurationGaps.length
          ? `Kein Defekt: optionaler Kanal wartet auf Konfiguration (${configurationGaps.length}). Bestes gemessenes B2B-/Funnel-Experiment skalieren`
          : "Kein kritischer Revenue-Blocker: bestes gemessenes B2B-/Funnel-Experiment skalieren"}]
      :[]),
  ];

  return {
    currentMrrEur:input.currentMrrEur,
    activeSubscriptions:input.activeSubscriptions,
    mrrVelocity:{
      available:false as const,
      projectedMrrEur:null,
      reason:"Historische MRR- und Churn-Snapshots fehlen; keine MRR-Prognose wird erfunden.",
    },
    revenueVelocity:{
      recent7RevenueEur:Number((input.recent7RevenueCents/100).toFixed(2)),
      previous7RevenueEur:Number((input.previous7RevenueCents/100).toFixed(2)),
      changePct:revenueVelocityPct,
      monthlyRunRateEur,
      recent7Conversions:input.recent7Conversions,
      previous7Conversions:input.previous7Conversions,
      conversionChangePct:conversionVelocityPct,
    },
    funnel,
    bottleneck,
    payments:{
      stripeConnected:input.stripeConnected,
      stripeWebhookConfigured:input.stripeWebhookConfigured,
      digistoreIpnConfigured:input.digistoreIpnConfigured,
      digistoreApiConfigured:input.digistoreApiConfigured,
      stripeCheckoutSuccessRate:input.stripeCheckoutSuccessRate,
      invoiceSuccessRate:input.invoiceSuccessRate,
      stripeWebhookConsecutiveFailures:input.stripeWebhookConsecutiveFailures,
      digistoreWebhookConsecutiveFailures:input.digistoreWebhookConsecutiveFailures,
    },
    infrastructure:{
      databaseReady:input.databaseReady,
      providerCircuitsOpen:input.providerCircuitsOpen,
      providerCircuitsTotal:input.providerCircuitsTotal,
    },
    blockers,
    configurationGaps,
    priorities,
    status:blockers.length?"repair" as const:"scale" as const,
  };
}
