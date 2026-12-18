import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { agentExecutions, approvals, rdCatalogDrafts, rdPluginManifests, rdResearchHypotheses, revenueOffers } from "../drizzle/schema";
import { catalogResearchCandidate, type RdKind } from "../lib/rd-lab-logic";
import { inspectRdBuiltinPlugin, rdPluginDigest, RD_BRIEF_SAFETY_V1 } from "./rd-lab-plugin-proof";
import { getDb } from "./db";

async function requireLabDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Forschungslabor: Datenbank nicht verfügbar." });
  return db;
}

export async function listRdHypotheses(input: { kind?: RdKind; limit: number }) {
  const db = await requireLabDb();
  return db.select({
    id: rdResearchHypotheses.id, kind: rdResearchHypotheses.kind, title: rdResearchHypotheses.title,
    summary: rdResearchHypotheses.summary, stage: rdResearchHypotheses.stage, evidence: rdResearchHypotheses.evidence,
    approvalState: approvals.status, approvalId: approvals.id,
  }).from(rdResearchHypotheses).leftJoin(approvals, eq(rdResearchHypotheses.approvalId, approvals.id))
    .where(input.kind ? eq(rdResearchHypotheses.kind, input.kind) : undefined)
    .orderBy(sql`${rdResearchHypotheses.compositeScore} DESC NULLS LAST`, desc(rdResearchHypotheses.createdAt), desc(rdResearchHypotheses.id))
    .limit(input.limit);
}

export async function runRdCatalogCycle(actor: string, focus: "catalog" | "revenue_model", now = new Date()) {
  const db = await requireLabDb();
  const day = now.toISOString().slice(0, 10);
  const eventKey = `rd-lab:v1:${focus}:${day}`;
  return db.transaction(async tx => {
    const [run] = await tx.insert(agentExecutions).values({
      executionKey: eventKey, userOpenId: actor, agentId: "rd-lab", surface: "research",
      provider: "local-rules", status: "running", costEur: "0",
    }).onConflictDoNothing({ target: agentExecutions.executionKey }).returning({ id: agentExecutions.id });
    if (!run) return { reused: true, created: 0, reviewed: 0 };
    const source = await tx.select({ id: revenueOffers.id, kind: revenueOffers.kind, priceCents: revenueOffers.priceCents, marginPct: revenueOffers.marginPct })
      .from(revenueOffers).where(and(eq(revenueOffers.status, "draft"),
        inArray(revenueOffers.kind, focus === "catalog" ? ["digital","subscription","b2b"] : ["subscription","b2b"])))
      .orderBy(desc(revenueOffers.updatedAt), desc(revenueOffers.id)).limit(12);
    let created = 0;
    for (const offer of source) {
      const candidate = catalogResearchCandidate(offer);
      if (!candidate) continue;
      const [row] = await tx.insert(rdResearchHypotheses).values({
        kind: focus, slug: candidate.slug, title: candidate.title, summary: candidate.summary,
        evidence: candidate.evidence, stage: candidate.stage, sourceExecutionId: run.id,
      }).onConflictDoNothing({ target: [rdResearchHypotheses.kind, rdResearchHypotheses.slug] })
        .returning({ id: rdResearchHypotheses.id });
      if (!row) continue;
      if (focus === "catalog") await tx.insert(rdCatalogDrafts).values({
        hypothesisId: row.id, sku: `rd-${candidate.slug}`, name: candidate.title, billingModel: candidate.billingModel,
        priceCents: candidate.priceCents, targetMarginBps: candidate.targetMarginBps,
      });
      created++;
    }
    await tx.update(agentExecutions).set({ status: "ok" }).where(eq(agentExecutions.id, run.id));
    return { reused: false, created, reviewed: source.length };
  });
}

/** Request an internal review, never a deployment. Existing decisions stay readable. */
export async function requestRdReview(id: string, actor: string) {
  const db = await requireLabDb();
  return db.transaction(async tx => {
    const [candidate] = await tx.select().from(rdResearchHypotheses)
      .where(eq(rdResearchHypotheses.id, id)).limit(1).for("update");
    if (!candidate) throw new TRPCError({ code: "NOT_FOUND" });
    if (candidate.approvalId !== null) return { alreadySubmitted: true, approvalId: candidate.approvalId };
    if (candidate.stage !== "SANDBOXED" || !["catalog","revenue_model","plugin"].includes(candidate.kind))
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Nur im Labor geprüfte Vorschläge können eingereicht werden." });
    let manifestChecksum: string | null = null;
    if (candidate.kind === "plugin") {
      const [manifest] = await tx.select().from(rdPluginManifests)
        .where(eq(rdPluginManifests.hypothesisId, id)).limit(1).for("update");
      if (!manifest || manifest.sandboxStatus !== "PASS" ||
          rdPluginDigest(manifest.manifest) !== manifest.checksumSha256 ||
          candidate.evidence.checksum !== manifest.checksumSha256)
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Manifest und Prüfbeleg stimmen nicht überein." });
      const fresh = await inspectRdBuiltinPlugin(manifest.manifest);
      if (fresh.checksum !== manifest.checksumSha256 || fresh.sandboxStatus !== "PASS")
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Die erneute lokale Plugin-Prüfung ist nicht bestanden." });
      manifestChecksum = manifest.checksumSha256;
    }
    const [approval] = await tx.insert(approvals).values({
      kind: "rd-lab-review", status: "pending", requestedBy: actor,
      payload: { hypothesisId: id, operation: "REVIEW_DRY_RUN", title: candidate.title, ...(manifestChecksum ? { manifestChecksum } : {}) },
    }).returning({ id: approvals.id });
    if (!approval) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    await tx.update(rdResearchHypotheses).set({ stage: "PENDING_APPROVAL", approvalId: approval.id, updatedAt: new Date() })
      .where(eq(rdResearchHypotheses.id, id));
    return { alreadySubmitted: false, approvalId: approval.id };
  });
}

/** Fixed compiled-in probe only. No user-supplied runtime, URL, env values or downloaded code. */
export async function runRdPluginCycle(actor: string, now = new Date()) {
  const db = await requireLabDb();
  const result = await inspectRdBuiltinPlugin(RD_BRIEF_SAFETY_V1);
  const { manifest, checksum, proof, sandboxStatus } = result;
  return db.transaction(async tx => {
    const [run] = await tx.insert(agentExecutions).values({
      executionKey: `rd-lab:plugin:${checksum}:${now.toISOString().slice(0, 10)}`,
      userOpenId: actor, agentId: "rd-lab", surface: "research", provider: "local-rules",
      status: sandboxStatus === "PASS" ? "ok" : "failed", costEur: "0",
    }).onConflictDoNothing({ target: agentExecutions.executionKey }).returning({ id: agentExecutions.id });
    if (!run) return { reused: true, created: 0, reviewed: 0 };
    const [row] = await tx.insert(rdResearchHypotheses).values({
      kind: "plugin", slug: `${manifest.pluginKey}-${manifest.version.replaceAll(".", "-")}`,
      title: "Plugin-Prüfung: maximale Creator-Briefinglänge",
      summary: "Eingebauter Validator: kurze Briefings laufen durch, zu lange werden abgewiesen. Keine Aktivierung.",
      stage: sandboxStatus === "PASS" ? "SANDBOXED" : "DISCOVERED", sourceExecutionId: run.id,
      evidence: { ...proof, sandboxStatus, checksum },
    }).onConflictDoNothing({ target: [rdResearchHypotheses.kind, rdResearchHypotheses.slug] })
      .returning({ id: rdResearchHypotheses.id });
    if (!row) {
      // A revision is immutable. A changed binary result or manifest needs a new revision.
      const [existing] = await tx.select({ checksum: rdPluginManifests.checksumSha256, status: rdPluginManifests.sandboxStatus })
        .from(rdPluginManifests).where(and(eq(rdPluginManifests.pluginKey, manifest.pluginKey), eq(rdPluginManifests.version, manifest.version))).limit(1);
      if (!existing || existing.checksum !== checksum || existing.status !== sandboxStatus)
        throw new TRPCError({ code: "CONFLICT", message: "Manifest oder Prüfergebnis geändert. Neue Revision erforderlich." });
      return { reused: true, created: 0, reviewed: 1 };
    }
    await tx.insert(rdPluginManifests).values({
      hypothesisId: row.id, pluginKey: manifest.pluginKey, version: manifest.version, runtime: manifest.runtime,
      manifest, checksumSha256: checksum, sandboxStatus,
    });
    return { reused: false, created: 1, reviewed: 1 };
  });
}
