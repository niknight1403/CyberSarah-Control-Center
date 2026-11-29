/**
 * Integration Hub — reine Logik (kein DB-/ENV-Zugriff, keine Secrets).
 *
 * Buendelt den zentralen Capability-Katalog (lib/capability-catalog.ts)
 * und den MCP-Fleet-Status zu einer Hub-Uebersicht plus priorisiertem
 * Aktivierungsplan. Die Hub-Kategorien api/tools/features/plugins sind
 * neue Sichten; sie werden per Mapping auf bestehende
 * CapabilityCategory-Werte abgebildet, wo das sachlich passt.
 * Fail-Closed: "ready" nur, wenn wirklich alles konfiguriert ist —
 * nicht-konfigurierte Health wird nie als gesund dargestellt.
 */
import type {
  CapabilityCategory,
  CapabilityStatus,
} from "./capability-catalog";

/** Hub-Kategorien in Anzeige-/Prioritaetsreihenfolge. */
export const INTEGRATION_HUB_CATEGORIES = [
  "llm",
  "mcp",
  "api",
  "tools",
  "features",
  "plugins",
  "payments",
  "commerce",
  "crm",
  "analytics",
  "social",
  "publishing",
  "email",
  "media",
  "developer",
  "observability",
  "search",
] as const;

export type IntegrationHubCategory =
  (typeof INTEGRATION_HUB_CATEGORIES)[number];

/**
 * Mapping Hub-Kategorie -> CapabilityCategory (wo passend).
 * api/tools/features/plugins sind Hub-Sichten ohne eigene
 * CapabilityCategory; sie nutzen die naechstliegende bestehende
 * Kategorie (developer/mcp/llm), damit kein Eintrag verloren geht.
 */
export const HUB_CATEGORY_CAPABILITY_MAP: Record<
  IntegrationHubCategory,
  CapabilityCategory
> = {
  llm: "llm",
  mcp: "mcp",
  api: "developer",
  tools: "mcp",
  features: "llm",
  plugins: "developer",
  payments: "payments",
  commerce: "commerce",
  crm: "crm",
  analytics: "analytics",
  social: "social",
  publishing: "social",
  email: "email",
  media: "media",
  developer: "developer",
  observability: "observability",
  search: "search",
};

/** Aktivierungsprioritaet (kleiner = frueher). llm > mcp > payments > ... */
export const HUB_CATEGORY_PRIORITY: Record<IntegrationHubCategory, number> =
  Object.fromEntries(
    INTEGRATION_HUB_CATEGORIES.map((category, index) => [category, index]),
  ) as Record<IntegrationHubCategory, number>;

/** MCP-Fleet-Summary als Parameter (kein DB-Zugriff hier). */
export type McpFleetSummary = {
  serversTotal: number;
  serversEnabled: number;
  circuitsOpen: number;
  pendingApprovals: number;
};

export type HubCategoryCounts = {
  category: IntegrationHubCategory;
  total: number;
  configured: number;
  partial: number;
  notConfigured: number;
};

export type HubOverview = {
  total: number;
  configured: number;
  partial: number;
  notConfigured: number;
  byCategory: HubCategoryCounts[];
  mcp: McpFleetSummary;
  ready: boolean;
};


function isConfigured(status: CapabilityStatus): boolean {
  return (
    status.configuration === "configured" ||
    status.configuration === "available"
  );
}

/**
 * Hub-Uebersicht: Gesamtzahlen, Counts je Hub-Kategorie und MCP-Fleet.
 * "ready" nur wenn nichts fehlt (Fail-Closed, keine erfundene Health).
 */
export function buildHubOverview(
  catalogStatuses: readonly CapabilityStatus[],
  mcpSummary: McpFleetSummary,
): HubOverview {
  const byCategory: HubCategoryCounts[] = INTEGRATION_HUB_CATEGORIES.map(
    (category) => {
      const mapped = HUB_CATEGORY_CAPABILITY_MAP[category];
      const items = catalogStatuses.filter(
        (item) => item.category === mapped,
      );
      return {
        category,
        total: items.length,
        configured: items.filter(isConfigured).length,
        partial: items.filter((i) => i.configuration === "partial").length,
        notConfigured: items.filter(
          (i) => i.configuration === "not_configured",
        ).length,
      };
    },
  );
  const total = catalogStatuses.length;
  const configured = catalogStatuses.filter(isConfigured).length;
  const partial = catalogStatuses.filter(
    (i) => i.configuration === "partial",
  ).length;
  const notConfigured = catalogStatuses.filter(
    (i) => i.configuration === "not_configured",
  ).length;
  return {
    total,
    configured,
    partial,
    notConfigured,
    byCategory,
    mcp: mcpSummary,
    ready: isIntegrationReady({ total, partial, notConfigured }),
  };
}

/** Fail-Closed: bereit nur, wenn alles konfiguriert ist. */
export function isIntegrationReady(overview: Pick<
  HubOverview,
  "total" | "partial" | "notConfigured"
>): boolean {
  return overview.total > 0 && overview.partial === 0 && overview.notConfigured === 0;
}


export type IntegrationPlanItem = {
  id: string;
  name: string;
  hubCategory: IntegrationHubCategory;
  capabilityCategory: CapabilityCategory;
  configuration: CapabilityStatus["configuration"];
  missingEnv: string[];
  priority: number;
};

/**
 * Priorisierte Aktivierungsliste: nur nicht (voll) konfigurierte
 * Capabilities, sortiert nach Kategorie-Prioritaet (llm zuerst),
 * dann nach Name. Nur Env-Namen, niemals Werte.
 */
export function buildIntegrationPlan(
  catalogStatuses: readonly CapabilityStatus[],
): IntegrationPlanItem[] {
  return catalogStatuses
    .filter((item) => !isConfigured(item))
    .map((item) => {
      const hubCategory =
        (INTEGRATION_HUB_CATEGORIES.find(
          (category) => HUB_CATEGORY_CAPABILITY_MAP[category] === item.category,
        ) ?? "api") as IntegrationHubCategory;
      return {
        id: item.id,
        name: item.name,
        hubCategory,
        capabilityCategory: item.category,
        configuration: item.configuration,
        missingEnv: [...item.missingEnv],
        priority: HUB_CATEGORY_PRIORITY[hubCategory],
      };
    })
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

/**
 * MCP-Fleet-Summary aus Rohzaehlungen (Server/Circuits/Approvals).
 * "open"-Circuits und "pending"-Approvals werden gezaehlt.
 */
export function summarizeMcpFleet(input: {
  servers: readonly { enabled: boolean }[];
  circuits: readonly { state: string }[];
  approvals: readonly { status: string }[];
}): McpFleetSummary {
  return {
    serversTotal: input.servers.length,
    serversEnabled: input.servers.filter((s) => s.enabled).length,
    circuitsOpen: input.circuits.filter((c) => c.state === "open").length,
    pendingApprovals: input.approvals.filter(
      (a) => a.status === "pending",
    ).length,
  };
}

