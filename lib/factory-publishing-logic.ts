/**
 * Sprint 18 — Factory Health + Publishing Ops, reine Logik.
 * Kein Auto-Approve: pending bleibt pending, blocked ist nur Anzeige.
 */
export type ApprovalLike = { id?: number; kind?: string; status?: string; createdAt?: string | Date | null; decidedAt?: string | Date | null };
export type DraftLike = { id?: number; kind?: string; status?: string; createdAt?: string | Date | null };
export type JobLike = { id?: number; status?: string; createdAt?: string | Date | null; scheduledFor?: string | Date | null };
export type PublishingOps = { pendingPosts: number; approvedToday: number; rejectedToday: number; queueAgeDays: number; blocked: boolean };
const dayStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
export function validatePublishingOpsInput(input: { approvals: ApprovalLike[]; drafts: DraftLike[]; jobs: JobLike[] }): { ok: true } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "Publishing-Ops-Input fehlt." };
  if (!Array.isArray(input.approvals) || !Array.isArray(input.drafts) || !Array.isArray(input.jobs)) return { ok: false, error: "approvals/drafts/jobs muessen Arrays sein." };
  return { ok: true };
}
export function buildPublishingOps(input: { approvals: ApprovalLike[]; drafts: DraftLike[]; jobs: JobLike[] }, now: Date = new Date()): PublishingOps {
  const pendingPosts = input.approvals.filter((a) => a.status === "pending").length + input.drafts.filter((d) => d.status === "pending").length + input.jobs.filter((j) => ["geplant", "queued", "pending"].includes(String(j.status))).length;
  const today = dayStart(now);
  const approvedToday = input.approvals.filter((a) => a.status === "approved" && new Date(a.decidedAt ?? 0).getTime() >= today).length;
  const rejectedToday = input.approvals.filter((a) => a.status === "rejected" && new Date(a.decidedAt ?? 0).getTime() >= today).length;
  const pendingTimes = input.approvals.filter((a) => a.status === "pending").map((a) => new Date(a.createdAt ?? 0).getTime()).filter(Number.isFinite);
  const queueAgeDays = pendingTimes.length ? Math.max(0, Math.floor((now.getTime() - Math.min(...pendingTimes)) / 86400000)) : 0;
  return { pendingPosts, approvedToday, rejectedToday, queueAgeDays, blocked: pendingPosts > 0 && queueAgeDays >= 7 };
}
const KIND_WEIGHT: Record<string, number> = { publishing: 3, post: 3, budget: 2, content: 1 };
export function prioritizePublishingQueue(approvals: ApprovalLike[], now: Date = new Date()): Array<ApprovalLike & { ageDays: number; priority: number }> {
  return approvals.map((a) => {
    const t = new Date(a.createdAt ?? 0).getTime();
    const ageDays = Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / 86400000)) : 0;
    return { ...a, ageDays, priority: ageDays * 2 + (KIND_WEIGHT[String(a.kind ?? "").toLowerCase()] ?? 0) };
  }).sort((a, b) => b.priority - a.priority || a.ageDays - b.ageDays);
}