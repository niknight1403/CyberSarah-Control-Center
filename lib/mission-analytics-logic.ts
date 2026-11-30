/**
 * Sprint 26 — Mission Analytics + Predictive Progress (reine Logik, kein DB-Zugriff).
 * Keine erfundenen Zahlen: Aggregate stammen nur aus den uebergebenen Inputs.
 * Keine Auto-Approve-/Freigabe-Entscheidungen in dieser Datei.
 */
export type MissionLike = { id?: number; status: string; phase: string; progressPct: number; blocked?: boolean; updatedAt?: Date | string | null; createdAt?: Date | string | null };
export type MissionEventLike = { missionId?: number | null; eventType: string; createdAt?: Date | string | null };
export type MissionAnalytics = { total: number; byPhase: Record<string, number>; byStatus: Record<string, number>; avgProgressPct: number; completionRate: number; blockedCount: number; stalledCount: number };
const DAY = 86_400_000;
const timeOf = (v?: Date | string | null): number | null => { const t = v instanceof Date ? v.getTime() : v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const clampPct = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));
const round2 = (n: number) => Number(n.toFixed(2));
/** Stalled: Status nicht completed und letzte Aktivitaet (updatedAt oder letztes Event) aelter als stalledDays. */
export function isStalledMission(m: MissionLike, events: MissionEventLike[], now = Date.now(), stalledDays = 7): boolean {
  if (m.status === "completed" || clampPct(m.progressPct) >= 100) return false;
  const own = events.filter((e) => m.id != null && e.missionId === m.id).map((e) => timeOf(e.createdAt)).filter((t): t is number => t != null);
  const last = Math.max(timeOf(m.updatedAt) ?? -Infinity, ...own, timeOf(m.createdAt) ?? -Infinity);
  if (!Number.isFinite(last)) return true; // keine Zeitinfo = nicht veraussagbar -> fail-closed als stalled markieren
  return now - last > stalledDays * DAY;
}
export function buildMissionAnalytics(input: { missions: MissionLike[]; events?: MissionEventLike[]; now?: number; stalledDays?: number }): MissionAnalytics {
  const missions = input.missions ?? []; const events = input.events ?? []; const now = input.now ?? Date.now(); const stalledDays = input.stalledDays ?? 7;
  const byPhase: Record<string, number> = {}; const byStatus: Record<string, number> = {};
  for (const m of missions) { byPhase[m.phase] = (byPhase[m.phase] ?? 0) + 1; byStatus[m.status] = (byStatus[m.status] ?? 0) + 1; }
  const total = missions.length; const completed = missions.filter((m) => m.status === "completed").length;
  return { total, byPhase, byStatus, avgProgressPct: total ? round2(missions.reduce((s, m) => s + clampPct(m.progressPct), 0) / total) : 0, completionRate: total ? round2(completed / total * 100) : 0, blockedCount: missions.filter((m) => m.status === "blocked" || m.blocked).length, stalledCount: missions.filter((m) => isStalledMission(m, events, now, stalledDays)).length };
}
export type Prediction = { etaDays: number | null; confidence: number; risk: "low" | "medium" | "high" };
/** Ehrliche Prognose: ohne beobachtbare Fortschrittsgeschwindigkeit ist etaDays null (keine erfundene Zahl). */
export function predictMissionCompletion(input: { phase: string; progressPct: number; ageDays: number; eventsPerDay: number }): Prediction {
  const progress = clampPct(input.progressPct); const age = Math.max(0, input.ageDays || 0); const epd = Math.max(0, input.eventsPerDay || 0);
  if (progress >= 100) return { etaDays: 0, confidence: 1, risk: "low" };
  const velocity = age > 0 ? progress / age : epd;
  if (velocity <= 0 || epd <= 0) return { etaDays: null, confidence: 0.1, risk: "high" };
  const etaDays = Math.ceil((100 - progress) / velocity);
  const confidence = round2(Math.min(0.9, 0.3 + Math.min(1, epd / 5) * 0.4 + Math.min(1, age / 14) * 0.2));
  return { etaDays, confidence, risk: etaDays > 30 ? "high" : etaDays > 14 ? "medium" : "low" };
}
export function validateMissionAnalyticsInput(input: { missions?: unknown; events?: unknown }): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!Array.isArray(input.missions)) issues.push("missions muss ein Array sein.");
  if (input.events !== undefined && !Array.isArray(input.events)) issues.push("events muss ein Array sein.");
  for (const m of (Array.isArray(input.missions) ? input.missions : [])) {
    if (!m || typeof m !== "object") { issues.push("Mission muss ein Objekt sein."); continue; }
    const r = m as Record<string, unknown>;
    if (typeof r.status !== "string" || !r.status) issues.push("Mission ohne status.");
    if (typeof r.phase !== "string" || !r.phase) issues.push("Mission ohne phase.");
    if (typeof r.progressPct !== "number" || !Number.isFinite(r.progressPct)) issues.push("Mission ohne gueltige progressPct.");
  }
  return { valid: issues.length === 0, issues };
}
