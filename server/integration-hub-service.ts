/**
 * Integration Hub — Service (nur lesend, keine Secrets, keine Kosten).
 *
 * Discovery = Capability-Katalog aus lib/capability-catalog.ts plus
 * MCP-Fleet-Status aus der DB. Fail-Closed ehrlich:
 * - getHubOverview(): Katalog immer lesbar; ohne DB ist der
 *   MCP-Status "not-configured", es wird NICHT geworfen.
 * - listMcpFleet(): braucht die DB -> ohne DB PRECONDITION_FAILED.
 * Keine Schreibzugriffe auf externe Systeme, keine ENV-Werte zurueck.
 */
import { TRPCError } from "@trpc/server";

import {
  getCapabilityCatalog,
  summarizeCapabilityCatalog,
  type CapabilityStatus,
} from "../lib/capability-catalog";
import {
  buildHubOverview,
  buildIntegrationPlan,
  summarizeMcpFleet,
  type HubOverview,
  type IntegrationPlanItem,
  type McpFleetSummary,
} from "../lib/integration-hub-logic";
import { mcpApprovals, mcpCircuits, mcpServers } from "../drizzle/schema";
import { getDb } from "./db";

export type McpStatus = "configured" | "not-configured";

const EMPTY_FLEET: McpFleetSummary = {
  serversTotal: 0,
  serversEnabled: 0,
  circuitsOpen: 0,
  pendingApprovals: 0,
};

/** MCP-Fleet-Counts aus der DB; null wenn keine DB (Fail-Closed). */
async function loadMcpFleetSummary(): Promise<McpFleetSummary | null> {
  const db = await getDb();
  if (!db) return null;
  const [servers, circuits, approvals] = await Promise.all([
    db.select({ enabled: mcpServers.enabled }).from(mcpServers),
    db.select({ state: mcpCircuits.state }).from(mcpCircuits),
    db.select({ status: mcpApprovals.status }).from(mcpApprovals),
  ]);
  return summarizeMcpFleet({ servers, circuits, approvals });
}

export type HubOverviewResult = HubOverview & {
  mcpStatus: McpStatus;
  catalogSummary: ReturnType<typeof summarizeCapabilityCatalog>;
  generatedAt: string;
};

/**
 * Hub-Uebersicht: Katalog + MCP-Fleet-Counts.
 * Ohne DB bleibt der Hub lesbar, mcpStatus = "not-configured".
 */
export async function getHubOverview(): Promise<HubOverviewResult> {
  const statuses: CapabilityStatus[] = getCapabilityCatalog(process.env);
  const catalogSummary = summarizeCapabilityCatalog(statuses);
  const fleet = await loadMcpFleetSummary();
  const overview = buildHubOverview(statuses, fleet ?? EMPTY_FLEET);
  return {
    ...overview,
    mcpStatus: fleet ? "configured" : "not-configured",
    catalogSummary,
    generatedAt: new Date().toISOString(),
  };
}


/** Priorisierte Aktivierungsliste aus dem aktuellen Katalog. */
export async function getIntegrationPlan(): Promise<{
  plan: IntegrationPlanItem[];
  generatedAt: string;
}> {
  const statuses = getCapabilityCatalog(process.env);
  return {
    plan: buildIntegrationPlan(statuses),
    generatedAt: new Date().toISOString(),
  };
}

export type McpFleetResult = {
  servers: Array<{
    id: number;
    serverKey: string;
    name: string;
    transport: string;
    enabled: boolean;
    governanceMode: string;
    healthStatus: string;
    credentialEnvVar: string | null;
    lastCheckedAt: Date | null;
  }>;
  circuits: Array<{
    id: number;
    serverKey: string;
    toolName: string | null;
    state: string;
    consecutiveFailures: number;
    openUntil: Date | null;
  }>;
  pendingApprovals: Array<{
    id: number;
    serverKey: string;
    toolName: string;
    riskLevel: string;
    status: string;
    createdAt: Date;
  }>;
  summary: McpFleetSummary;
  generatedAt: string;
};


/**
 * MCP-Fleet im Detail (Server + Circuits + ausstehende Approvals).
 * Ohne DB ehrlich PRECONDITION_FAILED — keine erfundenen Server.
 * Nur Env-Namen (credentialEnvVar), niemals Secret-Werte.
 */
export async function listMcpFleet(): Promise<McpFleetResult> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Datenbank ist nicht konfiguriert. MCP-Fleet nicht verfuegbar.",
    });
  }
  const [servers, circuits, approvals] = await Promise.all([
    db.select().from(mcpServers),
    db.select().from(mcpCircuits),
    db.select().from(mcpApprovals),
  ]);
  const pending = approvals.filter((a) => a.status === "pending");
  return {
    servers: servers.map((s) => ({
      id: s.id,
      serverKey: s.serverKey,
      name: s.name,
      transport: s.transport,
      enabled: s.enabled,
      governanceMode: s.governanceMode,
      healthStatus: s.healthStatus,
      credentialEnvVar: s.credentialEnvVar ?? null,
      lastCheckedAt: s.lastCheckedAt ?? null,
    })),
    circuits: circuits.map((c) => ({
      id: c.id,
      serverKey: c.serverKey,
      toolName: c.toolName ?? null,
      state: c.state,
      consecutiveFailures: c.consecutiveFailures,
      openUntil: c.openUntil ?? null,
    })),
    pendingApprovals: pending.map((a) => ({
      id: a.id,
      serverKey: a.serverKey,
      toolName: a.toolName,
      riskLevel: a.riskLevel,
      status: a.status,
      createdAt: a.createdAt,
    })),
    summary: summarizeMcpFleet({
      servers: servers.map((s) => ({ enabled: s.enabled })),
      circuits: circuits.map((c) => ({ state: c.state })),
      approvals: pending.map((a) => ({ status: a.status })),
    }),
    generatedAt: new Date().toISOString(),
  };
}


export type DiscoverCapabilitiesResult = {
  statuses: CapabilityStatus[];
  summary: ReturnType<typeof summarizeCapabilityCatalog>;
  generatedAt: string;
};

/**
 * Discovery: Capability-Katalog + Summary (Alias/Sicht des bestehenden
 * Catalog-Routers — kein Duplikat-Write, keine neuen Ressourcen).
 */
export async function discoverCapabilities(): Promise<DiscoverCapabilitiesResult> {
  const statuses = getCapabilityCatalog(process.env);
  return {
    statuses,
    summary: summarizeCapabilityCatalog(statuses),
    generatedAt: new Date().toISOString(),
  };
}

