/**
 * CyberSarah OS v5 — Router Health, reine Logik (keine DB, kein I/O).
 * Baut Health-Reports aus Provider-Status, waehlt Failover ohne Keys
 * und ohne LLM-Calls. Ohne konfigurierte Provider: ehrlich not-configured.
 */

export type RouterProviderLike = {
  key: string;
  label?: string;
  configured: boolean;
  healthStatus?: string | null;
};

export type RouterHealthReport = {
  ready: boolean;
  failedOver: boolean;
  order: string[];
  healthByProvider: Record<string, string>;
};

function isReady(provider: RouterProviderLike): boolean {
  if (!provider.configured) return false;
  const status = (provider.healthStatus ?? "unknown").toLowerCase();
  return status === "ok" || status === "ready" || status === "healthy" || status === "available";
}

export function validateRouterHealthInput(input: {
  providers?: readonly RouterProviderLike[];
  preferredOrder?: readonly string[];
}): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(input.providers)) {
    return { ok: false, error: "providers muss eine Liste sein." };
  }
  if (input.providers.some((p) => !p || typeof p.key !== "string" || !p.key)) {
    return { ok: false, error: "Jeder Provider braucht einen gueltigen Key." };
  }
  if (
    input.preferredOrder !== undefined &&
    (!Array.isArray(input.preferredOrder) || input.preferredOrder.some((k) => typeof k !== "string"))
  ) {
    return { ok: false, error: "preferredOrder muss eine Liste von Keys sein." };
  }
  return { ok: true };
}

export function buildRouterHealthReport(input: {
  providers: readonly RouterProviderLike[];
  preferredOrder?: readonly string[];
}): RouterHealthReport {
  const validation = validateRouterHealthInput(input);
  if (!validation.ok) {
    return { ready: false, failedOver: false, order: [], healthByProvider: {} };
  }
  const healthByProvider: Record<string, string> = {};
  for (const provider of input.providers) {
    healthByProvider[provider.key] = provider.configured
      ? (provider.healthStatus ?? "unknown")
      : "not-configured";
  }
  const preferred = input.preferredOrder ?? input.providers.map((p) => p.key);
  const readyProviders = preferred.filter((key) => {
    const provider = input.providers.find((p) => p.key === key);
    return provider ? isReady(provider) : false;
  });
  const ready = readyProviders.length > 0;
  const failedOver = ready && preferred[0] !== readyProviders[0];
  return { ready, failedOver, order: readyProviders, healthByProvider };
}

/** Naechster ready Provider ausser current; null wenn keiner bereit ist. */
export function selectFailoverProvider(
  providers: readonly RouterProviderLike[],
  current: string,
  preferredOrder?: readonly string[],
): string | null {
  const order = preferredOrder ?? providers.map((p) => p.key);
  for (const key of order) {
    if (key === current) continue;
    const provider = providers.find((p) => p.key === key);
    if (provider && isReady(provider)) return key;
  }
  return null;
}

