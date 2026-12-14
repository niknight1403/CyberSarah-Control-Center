/** Sprint 31 — MCP Marketplace Persistenz (read-only + Enable-Gate). Fail-Closed. KEINE Tool-Ausfuehrung. */
import { TRPCError } from "@trpc/server"; import { asc, eq } from "drizzle-orm";
import { mcpApprovals, mcpServers, mcpToolGovernance } from "../drizzle/schema";
import { assessMarketplaceServer, summarizeMarketplace } from "../lib/mcp-marketplace-logic";
import { getDb } from "./db";
async function requireDb() { const db = await getDb(); if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. MCP Marketplace nicht verfuegbar." }); return db; }
export async function listMarketplace() { const db = await requireDb();
  const [servers, governance, approvals] = await Promise.all([
    db.select().from(mcpServers).orderBy(asc(mcpServers.serverKey)), db.select().from(mcpToolGovernance), db.select().from(mcpApprovals).orderBy(asc(mcpApprovals.id))]);
  const items = servers.map((s) => assessMarketplaceServer(s, governance.filter((g) => g.serverKey === s.serverKey), approvals.filter((a) => a.serverKey === s.serverKey)));
  return { generatedAt: new Date().toISOString(), summary: summarizeMarketplace(items), items, toolExecution: false, semantics: { tools: "Discovery-Cache, keine Live-Ausfuehrung", secretValuesExposed: false } }; }

export async function getMarketplaceServer(serverKey: string) { const db = await requireDb();
  const [s] = await db.select().from(mcpServers).where(eq(mcpServers.serverKey, serverKey)).limit(1);
  if (!s) throw new TRPCError({ code: "NOT_FOUND", message: "MCP-Server nicht gefunden." });
  const [gov, appr] = await Promise.all([db.select().from(mcpToolGovernance).where(eq(mcpToolGovernance.serverKey, serverKey)), db.select().from(mcpApprovals).where(eq(mcpApprovals.serverKey, serverKey))]);
  return { ...assessMarketplaceServer(s, gov, appr), server: s, governance: gov, approvals: appr, toolExecution: false }; }
export async function setServerEnabled(serverKey: string, enabled: boolean, approved = false) {
  const db = await requireDb(); if (!approved) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Enable nur mit approved=true. Kein Auto-Approve." });
  const [s] = await db.select().from(mcpServers).where(eq(mcpServers.serverKey, serverKey)).limit(1);
  if (!s) throw new TRPCError({ code: "NOT_FOUND", message: "MCP-Server nicht gefunden." });
  const [saved] = await db.update(mcpServers).set({ enabled, updatedAt: new Date() }).where(eq(mcpServers.serverKey, serverKey)).returning();
  return { serverKey, enabled: saved.enabled, toolExecution: false, note: "Nur Registry-Flag; keine Tool-Ausfuehrung." }; }
