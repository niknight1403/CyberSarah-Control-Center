/**
 * Sprint 34 — Backup/Restore/DR, reine Logik (kein I/O, keine Secrets).
 * Prueft die 5 DR-Dimensionen ehrlich; ohne Nachweis bleibt ready=false.
 */
export const BACKUP_DR_CHECKS = ["database", "uploads", "env", "secrets", "config"] as const;
export type BackupDrCheck = (typeof BACKUP_DR_CHECKS)[number];
export type DrCheckInput = { check: string; status?: string | null } | Partial<Record<BackupDrCheck, string>>;
export type DrReport = { ready: boolean; missing: string[]; lastBackupAt: string | null; retentionDays: number };
export type DrSummary = { total: number; lastBackupAt: string | null; oldestBackupAt: string | null; retentionOk: boolean };
export const DEFAULT_RETENTION_DAYS = 30;
function entries(checks: DrCheckInput): [string, string][] {
  if (Array.isArray(checks)) return checks.map((c) => [(c as { check: string }).check, String(((c as { status?: string }).status ?? "missing"))]);
  return Object.entries(checks ?? {}).map(([key, value]) => [key, String(value ?? "missing")]);
}
export function validateDrInput(i: { checks?: DrCheckInput; retentionDays?: number; lastBackupAt?: string | null }): { ok: true } | { ok: false; error: string } {
  if (i.checks === undefined || typeof i.checks !== "object") return { ok: false, error: "checks ist Pflicht." };
  if (i.retentionDays !== undefined && (!Number.isFinite(i.retentionDays) || i.retentionDays <= 0)) return { ok: false, error: "retentionDays muss > 0 sein." };
  if (i.lastBackupAt !== undefined && i.lastBackupAt !== null && !Number.isFinite(Date.parse(i.lastBackupAt))) return { ok: false, error: "lastBackupAt ungueltig." };
  return { ok: true };
}
export function buildDrReport(i: { checks: DrCheckInput; lastBackupAt?: string | null; retentionDays?: number; now?: number }): DrReport {
  const retentionDays = i.retentionDays ?? DEFAULT_RETENTION_DAYS;
  if (!validateDrInput(i).ok) return { ready: false, missing: [...BACKUP_DR_CHECKS], lastBackupAt: null, retentionDays };
  const map = new Map(entries(i.checks));
  const missing = BACKUP_DR_CHECKS.filter((c) => (map.get(c) ?? "missing").toLowerCase() !== "ok" && (map.get(c) ?? "").toLowerCase() !== "present");
  const last = i.lastBackupAt ?? null;
  const fresh = last ? (i.now ?? Date.now()) - Date.parse(last) <= retentionDays * 86400000 : false;
  return { ready: missing.length === 0 && fresh, missing, lastBackupAt: last, retentionDays };
}
export function summarizeDr(i: { backups: readonly { createdAt?: string | number | null; at?: string | number | null }[]; retentionDays?: number; now?: number }): DrSummary {
  const times = (Array.isArray(i.backups) ? i.backups : []).map((b) => typeof b.createdAt === "string" ? Date.parse(b.createdAt) : typeof b.createdAt === "number" ? b.createdAt : typeof b.at === "string" ? Date.parse(b.at) : NaN).filter(Number.isFinite) as number[];
  const retentionDays = i.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const last = times.length ? Math.max(...times) : null;
  const oldest = times.length ? Math.min(...times) : null;
  return { total: times.length, lastBackupAt: last ? new Date(last).toISOString() : null, oldestBackupAt: oldest ? new Date(oldest).toISOString() : null, retentionOk: last !== null && (i.now ?? Date.now()) - last <= retentionDays * 86400000 };
}
