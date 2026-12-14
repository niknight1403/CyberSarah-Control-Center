// Reach & Affinity Autopilot – reine Logik ohne DB-Zugriff.
import { planInfluencerCampaign, PLATFORM_EFFECTIVENESS } from "./influencer-reach-logic";
import { INFLUENCER_PERSONAS } from "./influencer-persona-logic";

// Die fünf Schritte des Autopiloten in fester Reihenfolge.
export const REACH_AUTOPILOT_STEPS = [
  "reach_plan",
  "affinity_score",
  "order_create",
  "publishing_request",
  "learn",
] as const;

export type ReachAutopilotStep = (typeof REACH_AUTOPILOT_STEPS)[number];

// Deutsche Anzeigetexte für jeden Schritt.
export const REACH_AUTOPILOT_LABELS: Record<ReachAutopilotStep, string> = {
  reach_plan: "Reichweite planen",
  affinity_score: "Affinität bewerten",
  order_create: "Aufträge erstellen",
  publishing_request: "Veröffentlichung anfragen",
  learn: "Lernen und optimieren",
};

// Text in einen URL-freundlichen Slug verwandeln.
export function slugifyReach(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Plan aufbauen; bei aktivem Kill-Switch ist alles blockiert.
export function buildReachPlan(input: { killSwitchActive?: boolean } = {}) {
  const blocked = Boolean(input.killSwitchActive);
  const blockReason = blocked ? "Kill-Switch aktiv: Autopilot ist blockiert." : null;
  const steps = REACH_AUTOPILOT_STEPS.map((key) => ({
    key,
    label: REACH_AUTOPILOT_LABELS[key],
    ready: !blocked,
    reason: blocked ? blockReason : "Bereit",
  }));
  return { steps, blocked, blockReason };
}

// Affinität als gewichteten Mittelwert auf 0..100 begrenzen.
export function scoreAffinity(input: {
  matchScore?: number;
  platformScore?: number;
  performanceBonus?: number;
}): number {
  const raw =
    (Number(input.matchScore) || 0) * 0.6 +
    (Number(input.platformScore) || 0) * 0.3 +
    (Number(input.performanceBonus) || 0) * 0.1;
  return Math.min(100, Math.max(0, Math.round(raw)));
}

// Aufträge aus Produkten und Personas planen (Dedupe + Cap).
export function planReachOrders(input: {
  products?: Array<{ name?: string; slug?: string; product?: string }>;
  personas?: string[];
  existingOrderKeys?: string[];
  maxPerRun?: number;
}) {
  const products = input.products ?? [];
  const personas = input.personas ?? INFLUENCER_PERSONAS.map(p => p.id);
  const known = new Set<string>(input.existingOrderKeys ?? []);
  const maxPerRun = Math.max(0, Math.min(20, Math.floor(input.maxPerRun ?? 20)));
  const orders: Array<{
    dedupeKey: string;
    persona: string;
    product: string;
    platform: string;
    goal: string;
    data: { persona: string; product: string; platform: string; goal: string };
  }> = [];
  for (const item of products) {
    const product = String(item.name ?? item.product ?? item.slug ?? "").trim();
    if (product.length < 3 || product.length > 500) continue;
    const productKey = slugifyReach(item.slug ?? product).slice(0, 100);
    if (!productKey) continue;
    // Kampagnenplan je Produkt ueber die bekannte Influencer-Logik ableiten.
    for (const persona of personas) {
      if (orders.length >= maxPerRun) break;
      const knownPersona = INFLUENCER_PERSONAS.find(p => p.id === persona);
      if (!knownPersona) continue;
      const slug = productKey;
      const dedupeKey = `reach-order:${persona}:${slug}`;
      if (known.has(dedupeKey)) continue;
      // known wird erst nach dem Push unten aktualisiert; der Check hier
      // schuetzt nur vor vorbestehenden Keys, Dedupe ueber seenDedupe nicht noetig,
      // weil known.add() den Key sofort registriert.
      known.add(dedupeKey);
      const campaign = planInfluencerCampaign(product, "wachstum", { personasPerDay: 4 });
      const slot = campaign.slots.find(s => s.persona === knownPersona.id);
      const platforms = Object.entries(PLATFORM_EFFECTIVENESS[knownPersona.id]).sort((a,b) => b[1] - a[1]);
      const platform = slot?.platform ?? platforms[0]![0];
      const goal = campaign.goal;
      orders.push({ dedupeKey, persona, product, platform, goal, data: { persona, product, platform, goal } });
    }
  }
  return orders;
}

// Lauf validieren: force und dryRun schließen sich gegenseitig aus.
export function validateReachRun(input: { force?: boolean; dryRun?: boolean } = {}) {
  if (input.force && input.dryRun) {
    return { ok: false, error: "force und dryRun sind unvereinbar." };
  }
  return { ok: true, error: null as string | null };
}

// Kennzahlen aus Aufträgen, Freigaben und Attributionsdaten summieren.
export function summarizeReach(input: {
  orders?: Array<{ affinity?: number; reachIndex?: number }>;
  publishingRequests?: Array<unknown>;
  attribution?: Array<{ affinity?: number; reachIndex?: number }>;
}) {
  const orders = input.orders ?? [];
  const publishingRequests = input.publishingRequests ?? [];
  const attribution = input.attribution ?? [];
  const scores = [...orders, ...attribution]
    .map((row) => Number(row.affinity ?? row.reachIndex ?? 0))
    .filter((value) => Number.isFinite(value));
  const totalReachIndex = scores.reduce((sum, value) => sum + value, 0);
  const avgAffinity = scores.length ? Math.round(totalReachIndex / scores.length) : 0;
  return {
    ordersCreated: orders.length,
    pendingApprovals: publishingRequests.length,
    totalReachIndex,
    avgAffinity,
  };
}