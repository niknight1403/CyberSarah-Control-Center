// lib/influencer-order-automation-logic.ts
// Reine, DB-freie Logik fuer die Influencer-Order-Automation.
// Regeln: nur echte B2B-Nodes, Opt-out niemals, keine externen Sends,
// externe Schritte nur ueber Human Approval, Kill-Switch, fail-closed.
import { prioritizeB2BNetwork } from "./b2b-influencer-network-logic";
import { AI_INFLUENZA_PACKAGES } from "./ai-influenza-team-logic";

export const INFLUENCER_ORDER_STEPS = [
  "lead_score",
  "order_create",
  "delivery_enqueue",
  "approval_gate",
  "learn",
] as const;

export type InfluencerOrderStep = (typeof INFLUENCER_ORDER_STEPS)[number];

export const INFLUENCER_ORDER_MIN_FIT = 60;
export const INFLUENCER_ORDER_MIN_INTENT = 50;
export const INFLUENCER_ORDER_DEFAULT_MAX_PER_RUN = 5;

// Deutsche Kommentare: Node-Modell spiegelt b2bNetworkNodes (ohne DB-Zugriff).
export type InfluencerOrderNode = {
  nodeKey: string;
  kind?: string | null;
  name?: string | null;
  fit?: number | null;
  intent?: number | null;
  trust?: number | null;
  optedOut?: boolean | null;
};

export type InfluencerOrderPlanItem = {
  nodeKey: string;
  customerNodeKey: string;
  packageId: string;
  dedupeKey: string;
  fit: number;
  intent: number;
  trust: number;
  requiresApproval: boolean;
  externalSend: boolean;
};

export type InfluencerOrderPlan = {
  killSwitchActive: boolean;
  steps: readonly string[];
  requiresHumanApproval: boolean;
  externalSendEnabled: boolean;
  externalStepsBlockedWithoutApproval: boolean;
};

// Paket-IDs aus den bekannten AI-Influenza-Paketen (defensiv, Form-unabhaengig).
export function getInfluencerPackageIds(): string[] {
  const pkgs: any = AI_INFLUENZA_PACKAGES as any;
  const out: string[] = [];
  const push = (v: any) => { if (typeof v === "string" && v) out.push(v); };
  if (Array.isArray(pkgs)) for (const p of pkgs) { push(p?.id ?? p?.packageId ?? p?.key ?? p?.name); }
  else if (pkgs && typeof pkgs === "object") for (const k of Object.keys(pkgs)) { const p = pkgs[k]; const id = typeof p === "string" ? p : (p?.id ?? p?.packageId ?? k); push(id); }
  return [...new Set(out)];
}

// DB-Verfuegbarkeit pruefen (fail-closed): ohne DB keine Automatik.
export function isDbAvailable(db: any): boolean {
  return !!db && typeof db.select === "function" && typeof db.insert === "function";
}

// Nur echte B2B-Nodes: Tabelle b2bNetworkNodes ist das B2B-Netzwerk.
// Bekannt nicht-B2B-Kinds (Influencer/Creator/Consumer) werden ausgeschlossen; Opt-out nie.
export function isEligibleB2BNode(node: InfluencerOrderNode | null | undefined): boolean {
  if (!node || typeof node.nodeKey !== "string" || !node.nodeKey.trim()) return false;
  if (node.optedOut) return false;
  const kind = String(node.kind ?? "").toLowerCase().trim();
  if (kind && /(influencer|creator|consumer|b2c|endkunde)/.test(kind)) return false;
  const fit = Number(node.fit ?? 0);
  const intent = Number(node.intent ?? 0);
  return fit >= INFLUENCER_ORDER_MIN_FIT && intent >= INFLUENCER_ORDER_MIN_INTENT;
}

export function buildDedupeKey(nodeKey: string, packageId: string): string {
  return `influencer-order:${String(nodeKey).trim()}:${String(packageId).trim()}`;
}

// Plan: Kill-Switch leert die Schritte; externe Schritte nur ueber Human Approval.
export function buildOrderPlan(input: { killSwitchActive?: boolean } = {}): InfluencerOrderPlan {
  const kill = !!input.killSwitchActive;
  return {
    killSwitchActive: kill,
    steps: kill ? [] : [...INFLUENCER_ORDER_STEPS],
    requiresHumanApproval: true,
    externalSendEnabled: false,
    externalStepsBlockedWithoutApproval: true,
  };
}

// Bestell-Input validieren: NodeKey + gueltiges Paket, sonst kein Auftrag.
export function validateOrderInput(input: { customerNodeKey?: string | null; packageId?: string | null }): { ok: boolean; error: string | null } {
  const nodeKey = String(input?.customerNodeKey ?? "").trim();
  const packageId = String(input?.packageId ?? "").trim();
  if (!nodeKey) return { ok: false, error: "customerNodeKey fehlt" };
  if (!packageId) return { ok: false, error: "packageId fehlt" };
  const valid = getInfluencerPackageIds();
  if (valid.length && !valid.includes(packageId)) return { ok: false, error: "packageId ungueltig" };
  return { ok: true, error: null };
}

// Auftraege planen: nur fit>=60 && intent>=50 && !optedOut, Dedupe, Hitze-Sortierung
// via prioritizeB2BNetwork (nur echte B2B-Nodes), kein externer Send.
export function planInfluencerOrders(input: { nodes?: InfluencerOrderNode[]; maxPerRun?: number; existingOrderKeys?: Set<string> | string[] }): InfluencerOrderPlanItem[] {
  const nodes = Array.isArray(input?.nodes) ? input.nodes : [];
  const max = Number(input?.maxPerRun ?? INFLUENCER_ORDER_DEFAULT_MAX_PER_RUN);
  if (!max || max <= 0) return [];
  const existing = input?.existingOrderKeys instanceof Set ? input.existingOrderKeys : new Set(
    Array.isArray(input?.existingOrderKeys) ? input.existingOrderKeys : []
  );
  const packages = getInfluencerPackageIds();
  if (!packages.length) return [];
  const packageId = packages[0];
  const eligible = nodes.filter(isEligibleB2BNode);
  let ranked: InfluencerOrderNode[] = eligible;
  try {
    const prio: any = prioritizeB2BNetwork(eligible as any);
    const list = Array.isArray(prio) ? prio : (prio?.nodes ?? prio?.items ?? null);
    if (Array.isArray(list) && list.length) ranked = list.map((n: any) => n?.node ?? n).filter((n: any) => n && isEligibleB2BNode(n));
  } catch {}
  const items: InfluencerOrderPlanItem[] = [];
  for (const node of ranked) {
    if (items.length >= max) break;
    const dedupeKey = buildDedupeKey(node.nodeKey, packageId);
    if (existing.has(dedupeKey)) continue;
    items.push({
      nodeKey: node.nodeKey,
      customerNodeKey: node.nodeKey,
      packageId,
      dedupeKey,
      fit: Number(node.fit ?? 0),
      intent: Number(node.intent ?? 0),
      trust: Number(node.trust ?? 0),
      requiresApproval: true,
      externalSend: false,
    });
  }
  return items;
}

// Zusammenfassung: erstellte Aufträge, queued Jobs, offene Approvals, Opt-out-Blocks.
export function summarizeOrders(input: { orders?: any[]; jobs?: any[]; approvals?: any[]; blockedOptOut?: number } = {}) {
  const orders = Array.isArray(input.orders) ? input.orders : [];
  const jobs = Array.isArray(input.jobs) ? input.jobs : [];
  const approvals = Array.isArray(input.approvals) ? input.approvals : [];
  return {
    created: orders.length,
    queued: jobs.filter((j: any) => String(j?.status ?? "").toLowerCase() === "queued").length,
    pendingApprovals: approvals.filter((a: any) => {
      const s = String(a?.status ?? "").toLowerCase();
      return s === "pending" || s === "awaiting" || s === "awaiting_approval";
    }).length,
    blockedOptOut: Number(input.blockedOptOut ?? 0) || 0,
  };
}