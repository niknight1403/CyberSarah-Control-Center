/**
 * CyberSarah OS v5 — Router Health Service (Sprint 23).
 * Nutzt getHunterStatus + getFailoverPlan aus free-router-hunter-service.
 * Keine LLM-Calls, keine Keys (Keys bleiben im ENV). Ehrlich not-configured.
 */
import { buildRouterHealthReport } from "../lib/router-health-logic";
import type { TaskType } from "../lib/model-router-logic";
import { getFailoverPlan, getHunterStatus } from "./free-router-hunter-service";

const TASK_TYPES: readonly TaskType[] = ["chat", "code", "reasoning", "ui"];

export function getRouterHealthReport() {
  const status = getHunterStatus();
  const report = buildRouterHealthReport({
    providers: status.providers.map((p) => ({
      key: p.key,
      label: p.label,
      configured: p.configured,
      healthStatus: p.healthStatus,
    })),
    preferredOrder: status.order,
  });
  return {
    ...report,
    providers: status.providers.map((p) => ({
      key: p.key,
      label: p.label,
      configured: p.configured,
      envVar: p.envVar,
      healthStatus: report.healthByProvider[p.key] ?? p.healthStatus,
    })),
    summary: status.summary,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Failover-Check je TaskType (chat/code/reasoning/ui): nutzt den
 * Failover-Plan aus dem Hunter-Service. Ohne konfigurierte Provider
 * bleibt ready=false und der Plan leer (not-configured, Fail-Closed).
 * Schreibt nichts, ruft keine LLMs auf.
 */
export function runFailoverCheck() {
  const plans = TASK_TYPES.map((taskType) => {
    const plan = getFailoverPlan(taskType);
    return {
      taskType,
      ready: plan.ready,
      plan: plan.plan,
      scored: plan.scored.map((entry) => ({
        provider: entry.provider,
        available: entry.available,
        blockedReason: entry.blockedReason,
      })),
    };
  });
  return {
    plans,
    ready: plans.some((p) => p.ready),
    generatedAt: new Date().toISOString(),
  };
}

