/**
 * CyberSarah OS v5 — Autonomous Ops, reine Logik (keine DB, kein I/O).
 *
 * Autonomie MIT Guardrails: Der Tageslauf plant nur lesende Schritte
 * (Katalog-Sync-Plan, Missionen, Revenue-Scan, Approval-Erinnerung,
 * Health-Check). KEIN Auto-Approve, KEINE externen Schreibzugriffe,
 * KEINE erfundenen Zahlen. Kill-Switch blockiert alles (Fail-Closed).
 */

/** Die 5 Schritte des autonomen Tageslaufs — Reihenfolge ist verbindlich. */
export const AUTONOMOUS_OPS_STEPS = [
  "catalog_sync",
  "mission_advance",
  "revenue_scan",
  "approval_reminder",
  "health_check",
] as const;

export type AutonomousOpsStepKey = (typeof AUTONOMOUS_OPS_STEPS)[number];

/** Deutsche Labels je Schritt (fuer Anzeige im Ops-Dashboard). */
export const AUTONOMOUS_OPS_LABELS: Record<AutonomousOpsStepKey, string> = {
  catalog_sync: "Katalog-Sync planen",
  mission_advance: "Aktive Missionen voranbringen",
  revenue_scan: "Revenue-Jobs scannen",
  approval_reminder: "Offene Freigaben erinnern",
  health_check: "System-Health pruefen",
};

/** Kill-Switch aktiv, sobald der Risk-Agent blockiert ist (oder Flag gesetzt). */
export function isOpsBlocked(killSwitchActive: boolean): boolean {
  return killSwitchActive === true;
}

export type OpsPlanStep = {
  key: AutonomousOpsStepKey;
  label: string;
  ready: boolean;
  reason: string;
};

export type OpsPlanInput = {
  pendingApprovals: number;
  activeMissions: number;
  pendingJobs: number;
  killSwitchActive: boolean;
};

export type OpsPlan = {
  steps: OpsPlanStep[];
  blocked: boolean;
  blockReason: string | null;
};

/**
 * Baut den Tageslauf-Plan aus realen Zaehlern (keine erfundenen Zahlen).
 * - catalog_sync: immer bereit (plant nur, schreibt nichts live).
 * - mission_advance: bereit nur bei aktiven Missionen.
 * - revenue_scan: bereit nur bei ausstehenden Jobs.
 * - approval_reminder: bereit nur bei offenen Freigaben (nie Auto-Approve).
 * - health_check: immer bereit (reine Lesepruefung).
 * Bei Kill-Switch: alle Schritte not-ready, blocked=true.
 */
export function buildOpsPlan(input: OpsPlanInput): OpsPlan {
  const blocked = isOpsBlocked(input.killSwitchActive);
  const blockReason = blocked
    ? "Kill-Switch aktiv (Risk-Agent blockiert) — Tageslauf blockiert."
    : null;
  const readyByKey: Record<AutonomousOpsStepKey, { ready: boolean; reason: string }> = {
    catalog_sync: { ready: true, reason: "Katalog-Sync-Plan wird erstellt (nur lesend)." },
    mission_advance: {
      ready: input.activeMissions > 0,
      reason:
        input.activeMissions > 0
          ? `${input.activeMissions} aktive Mission(en) zum Voranbringen.`
          : "Keine aktiven Missionen.",
    },
    revenue_scan: {
      ready: input.pendingJobs > 0,
      reason:
        input.pendingJobs > 0
          ? `${input.pendingJobs} ausstehende Revenue-Jobs.`
          : "Keine ausstehenden Revenue-Jobs.",
    },
    approval_reminder: {
      ready: input.pendingApprovals > 0,
      reason:
        input.pendingApprovals > 0
          ? `${input.pendingApprovals} offene Freigabe(n) — Erinnerung, kein Auto-Approve.`
          : "Keine offenen Freigaben.",
    },
    health_check: { ready: true, reason: "Health-Check wird ausgefuehrt (lesend)." },
  };
  const steps: OpsPlanStep[] = AUTONOMOUS_OPS_STEPS.map((key) => {
    const base = readyByKey[key];
    return {
      key,
      label: AUTONOMOUS_OPS_LABELS[key],
      ready: blocked ? false : base.ready,
      reason: blocked ? "Blockiert durch Kill-Switch." : base.reason,
    };
  });
  return { steps, blocked, blockReason };
}
/** Validiert einen Lauf-Request: force+dryRun sind unvereinbar. */
export function validateOpsRun(input: { force?: boolean; dryRun?: boolean }): {
  ok: boolean;
  error: string | null;
} {
  if (input.force === true && input.dryRun === true) {
    return { ok: false, error: "force und dryRun schliessen sich aus (Entweder Tageslauf-Sperre umgehen oder Trockenlauf, nicht beides)." };
  }
  return { ok: true, error: null };
}

export type OpsJobLike = {
  status: string;
  deferredUntil?: Date | string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
};

export type OpsSummary = {
  totalRuns: number;
  completed: number;
  deferred: number;
  blocked: number;
  lastRunAt: string | null;
};

/**
 * Summiert fruehere autonomous-ops-Laeufe aus revenueJobs.
 * deferred = Status deferred ODER deferredUntil in der Zukunft.
 * blocked = Status failed/blocked (nicht abgeschlossene Laeufe).
 */
export function buildOpsSummary(input: { jobs: readonly OpsJobLike[] }): OpsSummary {
  const now = Date.now();
  let completed = 0;
  let deferred = 0;
  let blocked = 0;
  let last: Date | null = null;
  for (const job of input.jobs) {
    if (job.status === "completed") completed += 1;
    if (job.status === "failed" || job.status === "blocked") blocked += 1;
    const deferredUntil = job.deferredUntil ? new Date(job.deferredUntil).getTime() : NaN;
    if (job.status === "deferred" || (!Number.isNaN(deferredUntil) && deferredUntil > now)) {
      deferred += 1;
    }
    const stamp = job.updatedAt ?? job.createdAt;
    if (stamp) {
      const time = new Date(stamp).getTime();
      if (!Number.isNaN(time) && (last === null || time > last.getTime())) {
        last = new Date(time);
      }
    }
  }
  return {
    totalRuns: input.jobs.length,
    completed,
    deferred,
    blocked,
    lastRunAt: last ? last.toISOString() : null,
  };
}


