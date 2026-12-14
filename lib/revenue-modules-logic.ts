/**
 * Revenue-Fachmodule (OS v5) — reine, deterministische Domänenlogik.
 * Portiert aus modules/revenue-os/.../agents als Domänenmodell:
 * kein LLM, kein Random, keine DB-/Netz-Zugriffe, keine erfundenen Zahlen.
 */
import { evaluateCommercial } from "./revenue-os-v2-logic";

/** Die 7 Fachmodule in fester Ausführungsreihenfolge. */
export const REVENUE_MODULE_KEYS = [
  "sales", "funnel", "monetization", "hara",
  "revenueAnalyst", "trendAnalyst", "expansionScanner",
] as const;
export type RevenueModuleKey = (typeof REVENUE_MODULE_KEYS)[number];
export type RevenueModuleDefinition = { key: RevenueModuleKey; name: string; description: string; order: number };

export const REVENUE_MODULES: readonly RevenueModuleDefinition[] = [
  { key: "sales", name: "Sales", description: "Headline, CTA, Upsell und Einwandbehandlung aus Klick-/Conversion-/Umsatzkennzahlen bewerten.", order: 0 },
  { key: "funnel", name: "Funnel", description: "Lead-Magnet-zu-Produkt-Sequenz mit Landing, Checkout, Upsell und Retention planen.", order: 1 },
  { key: "monetization", name: "Monetization", description: "Produktangebot über die bestehende Commercial-Bewertung (revenue-os-v2) einordnen.", order: 2 },
  { key: "hara", name: "HARA", description: "4-Phasen-Revenue-Loop: Vorschläge mit ROI-/Speed-/Automation-Score priorisieren oder ablehnen.", order: 3 },
  { key: "revenueAnalyst", name: "Revenue Analyst", description: "Cross-Sell-/Pricing-Anomalien erkennen und Forecast-Abweichungen einordnen.", order: 4 },
  { key: "trendAnalyst", name: "Trend Analyst", description: "Plattform-/Topic-Trends nach Velocity, Engagement, Sättigung und EU-Relevanz ranken.", order: 5 },
  { key: "expansionScanner", name: "Expansion Scanner", description: "Kostenlose Affiliate-Chancen (Digistore24, Copecart, Amazon) nach ROI ranken.", order: 6 },
] as const;

export function isRevenueModuleKey(value: unknown): value is RevenueModuleKey {
  return typeof value === "string" && (REVENUE_MODULE_KEYS as readonly string[]).includes(value);
}
export function listRevenueModulesInOrder(): RevenueModuleDefinition[] {
  return [...REVENUE_MODULES].sort((a, b) => a.order - b.order);
}

// Hilfen: Zahlen sicher machen und begrenzen.
function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}
function clamp(n: number, min: number, max: number): number { return Math.min(max, Math.max(min, num(n))); }
function nonNeg(n: number): number { return Math.max(0, num(n)); }
function round2(n: number): number { return Number(n.toFixed(2)); }
// --- Sales: Conversion und Score aus Klicks/Conversions/Umsatz. ---
export type SalesOpportunityInput = { clicks: number; conversions: number; revenueCents: number };
export type SalesOpportunityScore = { conversionRatePct: number; score: number; headlineDirection: string; ctaDirection: string };

export function scoreSalesOpportunity(input: SalesOpportunityInput): SalesOpportunityScore {
  const clicks = nonNeg(input?.clicks);
  const conversions = nonNeg(input?.conversions);
  const revenueCents = nonNeg(input?.revenueCents);
  // 0 Klicks -> Rate 0 statt Division durch null.
  const conversionRatePct = clicks > 0 ? round2(clamp((conversions / clicks) * 100, 0, 100)) : 0;
  const revenuePart = revenueCents > 0 ? clamp(Math.log10(1 + revenueCents) * 8, 0, 40) : 0;
  const score = Math.round(clamp(Math.min(60, conversionRatePct * 3) + revenuePart, 0, 100));
  const headlineDirection = score >= 70
    ? "Bewaehrte Headline skalieren: staerkstes Nutzenversprechen weiterverwenden."
    : score >= 40
      ? "Headline testen: Nutzenversprechen schaerfen und Varianten vergleichen."
      : "Headline neu formulieren: Zielgruppe und Hauptversprechen praezisieren.";
  const ctaDirection = score >= 70
    ? "CTA beibehalten und prominenter platzieren."
    : score >= 40
      ? "CTA A/B-testen: konkreter, handlungsorientierter Text."
      : "CTA vereinfachen: ein klarer naechster Schritt statt mehrerer Optionen.";
  return { conversionRatePct, score, headlineDirection, ctaDirection };
}

// --- Funnel: feste 5-Phasen-Sequenz Lead-Magnet -> Retention. ---
export type FunnelPhaseKey = "leadMagnet" | "landing" | "checkout" | "upsell" | "retention";
export type FunnelPhase = { key: FunnelPhaseKey; name: string; deliverables: string[] };
export type FunnelPlan = { audience: string; offer: string; phases: FunnelPhase[] };

export function buildFunnelPlan(input: { audience?: string; offer?: string }): FunnelPlan {
  const audience = String(input?.audience ?? "").trim() || "Zielgruppe aus Briefing ableiten (Hypothese).";
  const offer = String(input?.offer ?? "").trim() || "Angebot aus Briefing ableiten (Hypothese).";
  return { audience, offer, phases: [
    { key: "leadMagnet", name: "Lead-Magnet", deliverables: [
      `Kostenloser Lead-Magnet fuer: ${audience}`, "Klarer Nutzen in einem Satz, ohne erfundene Ergebnisse", "Opt-in-Formular mit Datenschutz-Hinweis"] },
    { key: "landing", name: "Landingpage", deliverables: [
      `Landingpage fuer Angebot: ${offer}`, "Problem, Nutzen und Vertrauenssignale (nur echte Angaben)", "Genau ein primaerer CTA"] },
    { key: "checkout", name: "Checkout", deliverables: ["Preis und Lieferumfang transparent darstellen", "Zahlwege anbieten, Abbruchgruende minimieren"] },
    { key: "upsell", name: "Upsell", deliverables: ["Passendes ergaenzendes Angebot direkt nach dem Kauf anbieten", "Upsell ablehnbar machen, keine Dark Patterns"] },
    { key: "retention", name: "Retention", deliverables: ["Willkommens- und Aktivierungs-Sequenz per E-Mail", "Bindung ueber echten Mehrwert statt erfundener Rabatte"] },
  ] };
}
// --- Monetization: delegiert an evaluateCommercial (revenue-os-v2). ---
export type MonetizationOfferInput = {
  priceCents: number; marginPct: number; conversionProbability: number;
  effortScore: number; riskScore: number; expectedReach: number;
};
export type MonetizationEvaluation = ReturnType<typeof evaluateCommercial> & { verdict: "attraktiv" | "pruefen" | "zurueckstellen" };

export function evaluateMonetizationOffer(input: MonetizationOfferInput): MonetizationEvaluation {
  // Bestehende Bewertung wiederverwenden, nicht neu erfinden.
  const result = evaluateCommercial({
    priceCents: nonNeg(input?.priceCents), marginPct: clamp(input?.marginPct, 0, 100),
    conversionProbability: clamp(input?.conversionProbability, 0, 1),
    effortScore: nonNeg(input?.effortScore), riskScore: clamp(input?.riskScore, 0, 100),
    expectedReach: nonNeg(input?.expectedReach),
  });
  const verdict = result.score >= 70 ? "attraktiv" : result.score >= 40 ? "pruefen" : "zurueckstellen";
  return { ...result, verdict };
}

// --- HARA: gewichteter Score, Schwellen 40/70. ---
export type HaraProposalInput = { estimatedMonthlyRevenueCents: number; roiScore: number; speedScore: number; automationScore: number };
export type HaraProposalScore = { totalScore: number; action: "propose" | "prioritize" | "reject" };

export function haraProposalScore(input: HaraProposalInput): HaraProposalScore {
  const roi = clamp(input?.roiScore, 0, 100), speed = clamp(input?.speedScore, 0, 100), auto = clamp(input?.automationScore, 0, 100);
  const revenuePart = nonNeg(input?.estimatedMonthlyRevenueCents) > 0
    ? clamp(Math.log10(1 + nonNeg(input?.estimatedMonthlyRevenueCents)) * 6, 0, 20) : 0;
  // Gewichtung: ROI 50 %, Speed 25 %, Automation 25 %, plus Umsatz-Anteil (max. 20).
  const totalScore = Math.round(clamp(roi * 0.5 + speed * 0.25 + auto * 0.25 + revenuePart - 20, 0, 100));
  // Hinweis: -20 verankert, damit schwache Vorschlaege unter 40 bleiben.
  const action = totalScore >= 70 ? "propose" : totalScore >= 40 ? "prioritize" : "reject";
  return { totalScore, action };
}

// --- Revenue Analyst: Anomalie gegen bisherigen Durchschnitt. ---
export type RevenueAnomalyInput = { currentCents: number; previousAvgCents: number };
export type RevenueAnomalyResult = { anomaly: boolean; deviationPct: number | null; action: "investigate" | "celebrate" | "monitor" };

export function detectRevenueAnomaly(input: RevenueAnomalyInput): RevenueAnomalyResult {
  const current = nonNeg(input?.currentCents), prev = nonNeg(input?.previousAvgCents);
  // Ohne Durchschnitt keine Aussage -> kein erfundener Prozentsatz.
  if (prev <= 0) return { anomaly: false, deviationPct: null, action: "monitor" };
  const deviationPct = round2(clamp(((current - prev) / prev) * 100, -1000, 1000));
  const anomaly = Math.abs(deviationPct) >= 30;
  const action = deviationPct >= 30 ? "celebrate" : deviationPct <= -30 ? "investigate" : "monitor";
  return { anomaly, deviationPct, action };
}
// --- Trend Analyst: Score aus Velocity/Engagement/Saettigung/EU-Relevanz. ---
export type TrendSignalInput = { topic: string; velocity: number; engagement: number; saturation: number; euRelevance: number };
export type RankedTrendSignal = TrendSignalInput & { score: number };

export function rankTrendSignals(signals: TrendSignalInput[]): RankedTrendSignal[] {
  if (!Array.isArray(signals)) return [];
  return signals
    .map((s) => {
      const velocity = nonNeg(s?.velocity), engagement = nonNeg(s?.engagement);
      const saturation = clamp(s?.saturation, 0, 100), eu = clamp(s?.euRelevance, 0, 100);
      // Sättigung drückt den Score, EU-Relevanz hebt ihn.
      const score = Math.round(clamp(Math.log10(1 + velocity) * 10 + Math.log10(1 + engagement) * 8 + eu * 0.3 - saturation * 0.3, 0, 100));
      return { topic: String(s?.topic ?? "").trim(), velocity, engagement, saturation, euRelevance: eu, score };
    })
    .filter((s) => s.topic.length > 0)
    .sort((a, b) => b.score - a.score || b.velocity - a.velocity || a.topic.localeCompare(b.topic));
}

// --- Expansion Scanner: ROI-Sortierung, kostenlos zuerst. ---
export type ExpansionOpportunityInput = { title: string; estimatedRevenueCents: number; costCents: number; sofortStartbar?: boolean };
export type RankedExpansionOpportunity = ExpansionOpportunityInput & { roi: number | null; netCents: number };

export function rankExpansionOpportunities(chancen: ExpansionOpportunityInput[]): RankedExpansionOpportunity[] {
  if (!Array.isArray(chancen)) return [];
  return chancen
    .map((c) => {
      const revenue = nonNeg(c?.estimatedRevenueCents), cost = nonNeg(c?.costCents);
      const netCents = revenue - cost;
      // ROI null wenn keine Kostenbasis (kostenlos) -> wird ueber kostenlose Prioritaet eingeordnet.
      const roi = cost > 0 ? round2((netCents / cost) * 100) : null;
      return { title: String(c?.title ?? "").trim(), estimatedRevenueCents: revenue, costCents: cost, sofortStartbar: Boolean(c?.sofortStartbar), roi, netCents };
    })
    .filter((c) => c.title.length > 0)
    .sort((a, b) => {
      const aFree = a.costCents === 0 ? 0 : 1, bFree = b.costCents === 0 ? 0 : 1;
      if (aFree !== bFree) return aFree - bFree; // kostenlos zuerst
      const aSofort = a.sofortStartbar ? 0 : 1, bSofort = b.sofortStartbar ? 0 : 1;
      if (aSofort !== bSofort) return aSofort - bSofort;
      if ((a.roi ?? 0) !== (b.roi ?? 0)) return (b.roi ?? 0) - (a.roi ?? 0);
      return b.netCents - a.netCents || a.title.localeCompare(b.title);
    });
}

export const REVENUE_MODULE_AFFILIATE_PLATFORMS = ["Digistore24", "Copecart", "Amazon"] as const;
