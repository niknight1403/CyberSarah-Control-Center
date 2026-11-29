/**
 * Reine Pruef-/Parsing-Logik fuer den autonomen Deploy (ohne Render).
 * Fail-closed: null/undefined/falsche Typen -> false, niemals true.
 * Shapes entsprechen server/_core/index.ts (/api/health, /api/ready)
 * und scripts/smoke-live.mjs (Login-401-Struktur).
 */
export type DeployCheck = { name: string; ok: boolean; info?: string };

export function parseHealthResponse(json: unknown): { ok: boolean; db: boolean } {
  if (!json || typeof json !== "object") return { ok: false, db: false };
  const j = json as Record<string, unknown>;
  // /api/health liefert nur {ok,timestamp} — db ehrlich false (kein DB-Check).
  return { ok: j.ok === true, db: false };
}

export function parseReadyResponse(json: unknown): {
  ok: boolean; database: boolean; schemaOk: boolean;
} {
  if (!json || typeof json !== "object") return { ok: false, database: false, schemaOk: false };
  const j = json as Record<string, unknown>;
  const checks = (j.checks ?? {}) as Record<string, unknown>;
  const schema = (checks.schema ?? {}) as Record<string, unknown>;
  return {
    ok: j.ok === true,
    database: checks.database === true,
    schemaOk: schema.ok === true,
  };
}

export function isLoginUnauthorized(status: unknown, body: unknown): boolean {
  if (status !== 401 || !body || typeof body !== "object") return false;
  const err = (body as Record<string, unknown>[])[0] as Record<string, unknown> | undefined;
  const data = ((err?.error as Record<string, unknown> | undefined)?.json as Record<string, unknown> | undefined)?.data as Record<string, unknown> | undefined;
  return data?.code === "UNAUTHORIZED";
}

export function buildDeploySummary(checks: unknown): {
  passed: number; failed: number; ok: boolean;
} {
  if (!Array.isArray(checks)) return { passed: 0, failed: 0, ok: false };
  const passed = checks.filter((c) => !!c && typeof c === "object" && (c as DeployCheck).ok === true).length;
  const failed = checks.length - passed;
  return { passed, failed, ok: checks.length > 0 && failed === 0 };
}
