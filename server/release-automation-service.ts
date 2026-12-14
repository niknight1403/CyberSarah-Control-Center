/**
 * Sprint 35 — Release Automation Prep Service (lesend, kein Build/Upload).
 * Liest ehrlich package.json (version), app.config.ts und capacitor.config.ts
 * per fs. Checks: version=ok (falls SemVer lesbar), Rest unknown — nichts wird
 * erfunden. listReleases aus productReleaseEvents; ohne DB PRECONDITION_FAILED.
 * Prep funktioniert ohne DB.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { TRPCError } from "@trpc/server";
import { desc } from "drizzle-orm";
import { productReleaseEvents } from "../drizzle/schema";
import { RELEASE_PREP_CHECKS, buildReleasePrep, isSemVer, summarizeRelease, validateReleaseInput } from "../lib/release-automation-logic";
import { getDb } from "./db";
function readText(file: string): string | null { try { return readFileSync(path.resolve(process.cwd(), file), "utf8"); } catch { return null; } }
function shippedVersion(): { versionName: string | null; files: Record<string, boolean> } {
  const pkgRaw = readText("package.json");
  const appRaw = readText("app.config.ts");
  const capRaw = readText("capacitor.config.ts");
  let versionName: string | null = null;
  try { const v = JSON.parse(pkgRaw ?? "{}").version; if (typeof v === "string" && isSemVer(v)) versionName = v; } catch { /* ehrlich null */ }
  if (!versionName) { const m = appRaw?.match(/version:\s*"([^"]+)"/); if (m && isSemVer(m[1])) versionName = m[1]; }
  return { versionName, files: { "package.json": Boolean(pkgRaw), "app.config.ts": Boolean(appRaw), "capacitor.config.ts": Boolean(capRaw) } };
}
export function getReleasePrep(versionName?: string | null) {
  const v = validateReleaseInput(versionName);
  const shipped = shippedVersion();
  const effective = versionName ?? shipped.versionName;
  const checks = Object.fromEntries(RELEASE_PREP_CHECKS.map((c) => [c, c === "version" && shipped.versionName ? "ok" : "unknown"]));
  const prep = buildReleasePrep({ checks, versionName: effective });
  return { ...prep, valid: v.ok, error: v.ok ? null : v.error, shippedVersion: shipped.versionName, files: shipped.files, generatedAt: new Date().toISOString() };
}
export async function listReleases(limit = 50) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Releases nicht verfuegbar." });
  const safe = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  const rows = await db.select().from(productReleaseEvents).orderBy(desc(productReleaseEvents.createdAt), desc(productReleaseEvents.id)).limit(safe);
  const releases = rows.map((r) => ({ id: r.id, productId: r.productId, productName: r.productName, action: r.action, verdict: r.verdict, note: r.note, catalogComplete: r.catalogComplete, createdAt: r.createdAt }));
  return { releases, summary: summarizeRelease({ releases: [] }), generatedAt: new Date().toISOString() };
}
