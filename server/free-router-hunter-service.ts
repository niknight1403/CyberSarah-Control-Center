/**
 * Free Router Hunter — Service (liest ENV/Router-Health, gibt nie Keys zurueck).
 *
 * Vereint die Hunter-Logik mit dem bestehenden Modell-Router: Health aus
 * getRouterHealth(), konfigurierte Provider aus getRouterConfiguredProviders().
 * Cerebras kennt der Model-Router nicht zuverlaessig — sein Status bleibt
 * ehrlich "unknown". Keine LLM-Calls.
 */
import {
  buildFailoverOrder,
  detectFreeRouterConfigured,
  summarizeHunter,
  validateHunterEnv,
  FREE_ROUTER_PROVIDERS,
  type FreeRouterConfigured,
  type FreeRouterProviderId,
} from "../lib/free-router-hunter-logic";
import { buildProviderOrder, type Complexity, type TaskType } from "../lib/model-router-logic";
import { getRouterConfiguredProviders, getRouterHealth, probeLocalProviders } from "./model-router";

export type HunterProviderStatus = {
  key: FreeRouterProviderId;
  label: string;
  local: boolean;
  configured: boolean;
  envVar: string | null;
  healthStatus: string;
};

/** ENV-Sicht (prozessweit) — Keys bleiben hier, sie werden nie serialisiert. */
function hunterEnv(): Record<string, string | undefined> {
  return process.env as Record<string, string | undefined>;
}

/** Health je Hunter-Provider; Cerebras bleibt ehrlich "unknown". */
function healthFor(key: FreeRouterProviderId): string {
  const health = getRouterHealth() as Record<string, { status?: string } | undefined>;
  return health[key]?.status ?? "unknown";
}

/** Vollstaendiger Hunter-Status: Erkennung + Health + Failover + Summary. */
export function getHunterStatus(env: Record<string, string | undefined> = hunterEnv()) {
  const detected: FreeRouterConfigured[] = detectFreeRouterConfigured(env);
  const providers: HunterProviderStatus[] = detected.map((entry) => {
    const meta = FREE_ROUTER_PROVIDERS.find((p) => p.key === entry.key)!;
    return {
      key: entry.key,
      label: meta.label,
      local: meta.local,
      configured: entry.configured,
      envVar: entry.envVar,
      healthStatus: entry.configured ? healthFor(entry.key) : "unconfigured",
    };
  });
  const order = buildFailoverOrder({ configured: detected.filter((d) => d.configured).map((d) => d.key) });
  return { providers, order, summary: summarizeHunter(detected), validation: validateHunterEnv(env) };
}

/**
 * Failover-Plan: nutzt buildProviderOrder mit den real konfigurierten
 * Providern, gefiltert auf die Free-Provider. Fail-Closed: leer, wenn nichts
 * verfuegbar ist — kein stilles Fallback auf bezahlte Provider.
 */
export function getFailoverPlan(taskType: TaskType = "chat", complexity: Complexity = "light") {
  const order = buildProviderOrder({
    taskType,
    complexity,
    health: getRouterHealth(),
    configuredProviders: getRouterConfiguredProviders(),
    now: Date.now(),
  });
  const free = order.filter((entry) => FREE_ROUTER_PROVIDERS.some((p) => p.key === entry.provider));
  const available = free.filter((entry) => entry.available).map((entry) => entry.provider);
  return {
    taskType,
    complexity,
    plan: available.length > 0 ? available : buildFailoverOrder({ configured: available }),
    scored: free,
    ready: available.length > 0,
  };
}

/** Lesender Probe nur fuer lokale Provider (ollama) — keine LLM-Calls. */
export async function probeHunterLocal() {
  const results = await probeLocalProviders();
  return results.filter((r) => r.provider === "ollama");
}

