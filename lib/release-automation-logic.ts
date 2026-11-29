/**
 * Sprint 35 — App-Store Release Automation Prep, reine Logik (kein I/O).
 * SemVer-Validierung, Prep-Checks, Release-Summary. Nichts wird erfunden:
 * unbekannte Checks bleiben missing, ready bleibt bis dahin false.
 */
export const RELEASE_PREP_CHECKS = ["version", "signing", "tests", "build", "assets", "privacy"] as const;
export type ReleasePrepCheck = (typeof RELEASE_PREP_CHECKS)[number];
export type ReleasePrep = { ready: boolean; missing: string[]; versionName: string | null; nextSteps: string[] };
export type ReleaseSummary = { total: number; latestVersion: string | null; unsignedCount: number };
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const NEXT: Record<string, string> = { version: "Version (SemVer) setzen", signing: "Signing/Entitlement pruefen", tests: "Tests gruen nachweisen", build: "Release-Build erzeugen", assets: "Assets/Icons pruefen", privacy: "Privacy-/Store-Listing pruefen" };
export function validateReleaseInput(versionName?: string | null): { ok: true } | { ok: false; error: string } {
  if (versionName === undefined || versionName === null || versionName === "") return { ok: true };
  return typeof versionName === "string" && SEMVER.test(versionName) ? { ok: true } : { ok: false, error: "versionName muss SemVer sein (x.y.z)." };
}
export function isSemVer(v: string): boolean { return SEMVER.test(v); }
function entries(checks: Record<string, string> | readonly { check: string; status?: string }[]): [string, string][] {
  return Array.isArray(checks) ? checks.map((c) => [c.check, c.status ?? "missing"]) : Object.entries(checks ?? {});
}
export function buildReleasePrep(i: { checks: Record<string, string> | readonly { check: string; status?: string }[]; versionName?: string | null }): ReleasePrep {
  const versionName = i.versionName ?? null;
  const map = new Map(entries(i.checks));
  const missing = RELEASE_PREP_CHECKS.filter((c) => (map.get(c) ?? "missing").toLowerCase() !== "ok");
  if (versionName && !isSemVer(versionName) && !missing.includes("version")) missing.unshift("version");
  return { ready: missing.length === 0, missing, versionName, nextSteps: missing.map((c) => NEXT[c] ?? c) };
}
export function summarizeRelease(i: { releases: readonly { version?: string | null; versionName?: string | null; signed?: boolean | null; unsigned?: boolean }[] }): ReleaseSummary {
  const list = Array.isArray(i.releases) ? i.releases : [];
  const versions = list.map((r) => (r.versionName ?? r.version ?? "").trim()).filter(isSemVer);
  const latestVersion = versions.length ? versions.sort((a, b) => { const pa = a.split("-")[0].split(".").map(Number), pb = b.split("-")[0].split(".").map(Number); return pb[0] - pa[0] || pb[1] - pa[1] || pb[2] - pa[2]; })[0] : null;
  return { total: list.length, latestVersion, unsignedCount: list.filter((r) => r.unsigned === true || r.signed === false).length };
}
