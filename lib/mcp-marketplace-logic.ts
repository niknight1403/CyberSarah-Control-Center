/**
 * Sprint 31 — MCP Marketplace (reine Funktionen, keine DB).
 * KEINE Tool-Ausfuehrung. Live-Wechsel nur mit approved=true.
 * Discovery-Cache ist keine Live-Wahrheit.
 */
export interface MarketplaceServer { id: number; serverKey?: string | null; name?: string | null; enabled?: boolean | null; healthStatus?: string | null; governanceMode?: string | null; costProfile?: string | null; permissions?: string[] | null; tools?: unknown[] | null; credentialEnvVar?: string | null; }
export interface MarketplaceToolGovernance { toolName?: string | null; riskLevel?: string | null; decision?: string | null; }
const RISK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
export function riskRank(r: string | null | undefined): number { return RISK[String(r ?? "unknown").toLowerCase()] ?? 1; }
export function isMarketplaceReady(s: MarketplaceServer): boolean {
  return s.enabled === true && String(s.healthStatus ?? "").toLowerCase() === "healthy" && Boolean(s.serverKey) && Array.isArray(s.tools) && s.tools.length > 0;
}
export function canEnableServer(s: MarketplaceServer, approved = false): boolean {
  if (!approved) return false; if (String(s.healthStatus ?? "").toLowerCase() === "unreachable") return false; return Boolean(s.serverKey);
}

export function assessMarketplaceServer(s: MarketplaceServer, gov: MarketplaceToolGovernance[] = [], appr: Array<{ status?: string | null }> = []) {
  const reasons: string[] = []; const pendingApprovals = appr.filter((a) => a.status === "pending").length;
  if (!s.serverKey) reasons.push("serverKey fehlt"); if (s.enabled !== true) reasons.push("nicht enabled");
  if (String(s.healthStatus ?? "").toLowerCase() !== "healthy") reasons.push("Health nicht healthy (Cache, keine Live-Wahrheit)");
  if (!Array.isArray(s.tools) || s.tools.length === 0) reasons.push("keine Tools im Discovery-Cache");
  if (gov.length === 0) reasons.push("keine Tool-Governance vorhanden"); if (pendingApprovals > 0) reasons.push(`${pendingApprovals} pending Approvals`);
  const maxRisk = gov.reduce((m, g) => Math.max(m, riskRank(g.riskLevel)), 0);
  return { serverKey: s.serverKey ?? null, name: s.name ?? null, ready: isMarketplaceReady(s), blocked: reasons.length > 0, reasons, pendingApprovals, maxRisk, governanceMode: s.governanceMode ?? null, costProfile: s.costProfile ?? null, toolCount: Array.isArray(s.tools) ? s.tools.length : 0, secretValuesExposed: false };
}
export function summarizeMarketplace(items: Array<{ blocked: boolean; ready: boolean; pendingApprovals: number }>) {
  return { total: items.length, ready: items.filter((i) => i.ready).length, blocked: items.filter((i) => i.blocked).length, pendingApprovals: items.reduce((s, i) => s + i.pendingApprovals, 0) };
}
