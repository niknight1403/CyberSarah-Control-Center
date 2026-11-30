/**
 * tRPC-Router `integrationHub` — autonome Integrations-Uebersicht.
 *
 * Rein lesend und admin-geschuetzt: Discovery (Capability-Katalog),
 * Status (Hub-Uebersicht inkl. MCP-Fleet) und Aktivierungsplan
 * (Failover-/Setup-Reihenfolge). Keine Secrets, keine Writes,
 * keine kostenpflichtigen Ressourcen.
 */
import { adminProcedure, router } from "./_core/trpc";
import {
  discoverCapabilities,
  getHubOverview,
  getIntegrationPlan,
  listMcpFleet,
} from "./integration-hub-service";

export const integrationHubRouter = router({
  /** Hub-Uebersicht: Counts, Kategorien, MCP-Fleet, ready-Flag. */
  overview: adminProcedure.query(() => getHubOverview()),

  /** Priorisierte Aktivierungsliste (fehlende Env-Namen). */
  plan: adminProcedure.query(() => getIntegrationPlan()),

  /** MCP-Fleet im Detail (ohne DB: PRECONDITION_FAILED). */
  mcpFleet: adminProcedure.query(() => listMcpFleet()),

  /** Discovery: Capability-Katalog + Summary. */
  catalog: adminProcedure.query(() => discoverCapabilities()),
});
