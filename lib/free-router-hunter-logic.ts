/**
 * Free Router Hunter — reine Logik (keine ENV-Lesung, keine LLM-Calls).
 *
 * Der Hunter kennt nur kostenlose Provider in fester Failover-Reihenfolge:
 * ollama (lokal) -> groq -> cerebras -> openrouter. Alle Funktionen sind
 * pur: ENV wird als Parameter uebergeben, Keys werden nie zurueckgegeben,
 * sondern nur die Namen der (fehlenden) Env-Variablen. Fail-Closed: Ohne
 * konfigurierte Provider ist die Reihenfolge leer, statt zu raten.
 */

/** Bekannte Free-Provider (Cerebras ist hier neu, nicht im Model-Router). */
export const FREE_ROUTER_PROVIDERS = [
  { key: "ollama", label: "Ollama (lokal)", freeTier: true, envVars: [] as string[], local: true },
  { key: "groq", label: "Groq", freeTier: true, envVars: ["AI_GROQ_API_KEY", "GROQ_API_KEY"], local: false },
  { key: "cerebras", label: "Cerebras", freeTier: true, envVars: ["CEREBRAS_API_KEY", "AI_CEREBRAS_API_KEY"], local: false },
  { key: "openrouter", label: "OpenRouter", freeTier: true, envVars: ["AI_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"], local: false },
] as const;

export type FreeRouterProviderId = (typeof FREE_ROUTER_PROVIDERS)[number]["key"];
export type FreeRouterProvider = (typeof FREE_ROUTER_PROVIDERS)[number];

/** Guards: gehoert der Schluessel zu den Free-Providern? */
export function isFreeRouterProvider(value: string): value is FreeRouterProviderId {
  return FREE_ROUTER_PROVIDERS.some((p) => p.key === value);
}

/** Ergebnis je Provider — nur EnvVar-Name, niemals der Key-Wert. */
export type FreeRouterConfigured = { key: FreeRouterProviderId; configured: boolean; envVar: string | null };

/**
 * Ermittelt konfigurierte Free-Provider aus der uebergebenen ENV.
 * Ollama (lokal) gilt immer als konfiguriert; Cloud-Provider brauchen
 * einen nicht-leeren Key in einer ihrer Env-Variablen.
 */
export function detectFreeRouterConfigured(
  env: Record<string, string | undefined>,
): FreeRouterConfigured[] {
  return FREE_ROUTER_PROVIDERS.map((provider) => {
    if (provider.local) return { key: provider.key, configured: true, envVar: null };
    const hit = provider.envVars.find((name) => (env[name] ?? "").trim());
    return { key: provider.key, configured: Boolean(hit), envVar: hit ?? provider.envVars[0] ?? null };
  });
}

/**
 * Failover-Reihenfolge: feste Hunter-Prioritaet, nur konfigurierte Provider.
 * Fail-Closed: unkonfigurierte Provider fallen kommentarlos heraus.
 */
export function buildFailoverOrder(input: { configured: readonly string[] }): FreeRouterProviderId[] {
  const configured = new Set(input.configured);
  return FREE_ROUTER_PROVIDERS.filter((p) => configured.has(p.key)).map((p) => p.key);
}


/** Zusammenfassung: ready = mindestens ein Cloud-Provider konfiguriert. */
export type HunterSummary = {
  total: number;
  configuredCount: number;
  ready: boolean;
  missingKeys: string[];
};

export function summarizeHunter(providers: readonly FreeRouterConfigured[]): HunterSummary {
  const configured = providers.filter((p) => p.configured);
  const ready = configured.some((p) => !FREE_ROUTER_PROVIDERS.find((f) => f.key === p.key)?.local);
  return {
    total: providers.length,
    configuredCount: configured.length,
    ready,
    missingKeys: providers.filter((p) => !p.configured).map((p) => p.envVar ?? p.key),
  };
}

/** Validiert ENV: ok = mindestens ein Free-Cloud-Provider hat einen Key. */
export function validateHunterEnv(env: Record<string, string | undefined>): { ok: boolean; missing: string[] } {
  const summary = summarizeHunter(detectFreeRouterConfigured(env));
  return { ok: summary.ready, missing: summary.missingKeys };
}
