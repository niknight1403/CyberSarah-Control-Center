/**
 * Sprint 32 — Key Rotation Health Service (keine Rotation, nur Plan).
 * Quellen: getHunterStatus (free-router-hunter-service) + getRouterHealth
 * (model-router). Keys bleiben im ENV — nur EnvVar-Namen werden ausgegeben.
 * Ohne konfigurierte Cloud-Provider ehrlich not-configured. Keine LLM-Calls.
 */
import { buildKeyHealthReport, selectRotationCandidate } from "../lib/key-rotation-health-logic";
import { getHunterStatus } from "./free-router-hunter-service";
import { getRouterHealth } from "./model-router";
export function getKeyHealthReport() {
  const status = getHunterStatus();
  const health = getRouterHealth() as Record<string, { status?: string } | undefined>;
  const providers = status.providers.map((p) => ({
    key: p.key, label: p.label, configured: p.configured, envVar: p.envVar,
    healthStatus: p.configured ? (health[p.key]?.status ?? p.healthStatus) : "not-configured",
  }));
  const report = buildKeyHealthReport({ providers });
  const candidate = selectRotationCandidate(providers);
  const anyConfigured = providers.some((p) => p.configured && p.key !== "ollama");
  return {
    ...report,
    providers,
    candidate: candidate ? { key: candidate.key, envVar: candidate.envVar } : null,
    configured: anyConfigured,
    status: anyConfigured ? "configured" : "not-configured",
    generatedAt: new Date().toISOString(),
  };
}
/** Rotations-Plan: Kandidatenliste (exhausted/missing mit EnvVar). Fuehrt KEINE Rotation aus. */
export function runRotationCheck() {
  const report = getKeyHealthReport();
  const candidates = report.providers
    .filter((p) => [...report.exhausted, ...report.missing, ...report.rotationDue].includes(p.key) && Boolean(p.envVar))
    .map((p) => ({ key: p.key, envVar: p.envVar, reason: report.exhausted.includes(p.key) ? "exhausted" : report.missing.includes(p.key) ? "missing" : "rotation-due", action: "rotate-manually" }));
  return { candidates, executed: false, status: report.status, generatedAt: new Date().toISOString() };
}
