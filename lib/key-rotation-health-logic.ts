/**
 * Sprint 32 — API Key Rotation Health, reine Logik (kein I/O, keine Keys).
 * Vorbild: detectConfiguredProviders (lib/model-router-logic.ts) — ENV-Namen
 * nur, niemals Key-Werte. Kategorisiert Provider in healthy/degraded/
 * exhausted/missing/rotationDue und waehlt Rotation-Kandidaten (nur Plan).
 */
export type KeyProviderLike = {
  key: string;
  label?: string;
  configured: boolean;
  healthStatus?: string | null;
  envVar?: string | null;
  keyAgeDays?: number | null;
  lastRotatedAt?: string | number | null;
  rotationDue?: boolean;
};
export type KeyHealthReport = {
  healthy: string[];
  degraded: string[];
  exhausted: string[];
  missing: string[];
  rotationDue: string[];
};
export const DEFAULT_ROTATION_DUE_DAYS = 90;
const EXHAUSTED = ["exhausted", "quota", "rate_limited", "rate-limited", "429", "no_quota", "limit_reached"];
const DEGRADED = ["degraded", "down", "cooldown", "failed", "error", "unhealthy", "timeout", "unknown"];
export function validateKeyHealthInput(input: { providers?: readonly KeyProviderLike[]; rotationDueDays?: number }): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(input.providers)) return { ok: false, error: "providers muss eine Liste sein." };
  if (input.providers.some((p) => !p || typeof p.key !== "string" || !p.key)) return { ok: false, error: "Jeder Provider braucht einen gueltigen Key." };
  if (input.rotationDueDays !== undefined && (!Number.isFinite(input.rotationDueDays) || input.rotationDueDays <= 0)) return { ok: false, error: "rotationDueDays muss > 0 sein." };
  return { ok: true };
}
function isRotationDue(p: KeyProviderLike, days: number, now: number): boolean {
  if (!p.configured) return false;
  if (p.rotationDue === true) return true;
  if (typeof p.keyAgeDays === "number" && Number.isFinite(p.keyAgeDays)) return p.keyAgeDays >= days;
  const t = typeof p.lastRotatedAt === "string" ? Date.parse(p.lastRotatedAt) : typeof p.lastRotatedAt === "number" ? p.lastRotatedAt : NaN;
  return Number.isFinite(t) ? now - (t as number) >= days * 86400000 : false;
}
export function buildKeyHealthReport(input: { providers: readonly KeyProviderLike[]; rotationDueDays?: number; now?: number }): KeyHealthReport {
  const report: KeyHealthReport = { healthy: [], degraded: [], exhausted: [], missing: [], rotationDue: [] };
  if (!validateKeyHealthInput(input).ok) return report;
  const days = input.rotationDueDays ?? DEFAULT_ROTATION_DUE_DAYS;
  const now = input.now ?? Date.now();
  for (const p of input.providers) {
    if (!p.configured) { report.missing.push(p.key); continue; }
    const s = (p.healthStatus ?? "unknown").toLowerCase();
    if (EXHAUSTED.some((x) => s.includes(x))) report.exhausted.push(p.key);
    else if (DEGRADED.some((x) => s.includes(x))) report.degraded.push(p.key);
    else report.healthy.push(p.key);
    if (isRotationDue(p, days, now)) report.rotationDue.push(p.key);
  }
  return report;
}
export function selectRotationCandidate(providers: readonly KeyProviderLike[]): KeyProviderLike | null {
  if (!Array.isArray(providers)) return null;
  const report = buildKeyHealthReport({ providers });
  const urgent = new Set([...report.exhausted, ...report.missing]);
  return providers.find((p) => urgent.has(p.key) && Boolean(p.envVar)) ?? null;
}
