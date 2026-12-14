// Free Revenue Discovery – reine Logik ohne DB-/Netzwerkzugriff.
// Nur Quellen, die ohne manuellen Eingriff arbeiten (autopilot/assisted),
// werden als "free" (kostenlos/niedrigschwellig) eingestuft. Manuelle
// Quellen sind bewusst ausgeschlossen: Sie brauchen menschliche Arbeit
// und sind damit kein kostenloser, automatisierbarer Umsatzhebel.
// Deutsche Kommentare, englische Bezeichner wie im Bestand (revenue-discovery).

import {
  DISCOVERY_SOURCES,
  scoreOpportunity,
  automatableCandidates,
} from "./revenue-discovery-logic";
import type {
  OpportunityCandidate,
  OpportunitySignals,
  ScoredCandidate,
} from "./revenue-discovery-logic";

// ---------------------------------------------------------------------------
// Quellenfilter
// ---------------------------------------------------------------------------

/** Automation-Werte, die als frei/automatisiert gelten. */
export const FREE_AUTOMATIONS = ["autopilot", "assisted"] as const;

/**
 * Alle Discovery-Quellen, deren Automation autopilot oder assisted ist.
 * Quellen mit `manual` sind ausgeschlossen (siehe Dateikopf).
 */
export const FREE_REVENUE_SOURCES = DISCOVERY_SOURCES.filter((source: any) =>
  FREE_AUTOMATIONS.includes(source?.automation),
);

// Alle Bezeichner einer Quelle sammeln (source/id/name/key), damit
// Kandidaten unabhängig vom konkreten Feldformat zugeordnet werden.
function sourceIdentifiers(source: any): string[] {
  if (!source) return [];
  if (typeof source === "string") return [source];
  return [source.source, source.id, source.name, source.key].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}

/** Menge aller freien Quell-Bezeichner für schnelle Zuordnung. */
export const FREE_REVENUE_SOURCE_IDS: string[] = Array.from(
  new Set(FREE_REVENUE_SOURCES.flatMap(sourceIdentifiers)),
);

function candidateSource(candidate: any): string | undefined {
  if (!candidate || typeof candidate !== "object") return undefined;
  return candidate.source ?? candidate.sourceId ?? candidate.sourceName;
}

function evidenceCompleteOf(candidate: any): boolean {
  if (!candidate || typeof candidate !== "object") return false;
  // Explizite Felder haben Vorrang: evidenceComplete=false gewinnt immer,
  // auch wenn evidence daneben gesetzt ist (fail-closed).
  if (typeof candidate.evidenceComplete === "boolean") {
    if (!candidate.evidenceComplete) return false;
  }
  if (typeof candidate.hasEvidence === "boolean" && !candidate.hasEvidence) return false;
  const evidence = candidate.evidence;
  if (typeof evidence === "boolean") return evidence && candidate.evidenceComplete !== false;
  if (evidence && typeof evidence === "object") {
    if (typeof evidence.complete === "boolean") return evidence.complete;
    if (candidate.evidenceComplete === true) return true;
    return false;
  }
  return candidate.evidenceComplete === true;
}

// ---------------------------------------------------------------------------
// Filter, Ranking und Zusammenfassung
// ---------------------------------------------------------------------------

/** Urteilswerte, die als sofort integrierbare/testbare Free-Kandidaten gelten. */
export const FREE_REVENUE_VERDICTS = ["integrate", "test"] as const;

/** Urteil eines Kandidaten auslesen (Feldformat-tolerant). */
export function verdictOf(candidate: any): string | undefined {
  if (!candidate || typeof candidate !== "object") return undefined;
  const scored = candidate.scored ?? candidate.scoreResult ?? candidate;
  const verdict = scored?.verdict ?? scored?.decision ?? scored?.status;
  return typeof verdict === "string" ? verdict : undefined;
}

function scoreOf(candidate: any): number {
  if (!candidate || typeof candidate !== "object") return 0;
  const value = candidate.score ?? candidate.scored?.score;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Prüft, ob ein Kandidat ein freier Umsatz-Kandidat ist:
 * Quelle gehört zu FREE_REVENUE_SOURCES (autopilot/assisted) UND
 * die Evidence ist vollständig. Alles andere ist fail-closed false.
 */
export function isFreeRevenueCandidate(candidate: any): boolean {
  const source = candidateSource(candidate);
  return (
    typeof source === "string" &&
    FREE_REVENUE_SOURCE_IDS.includes(source) &&
    evidenceCompleteOf(candidate)
  );
}

/** Sortiert Kandidaten absteigend nach Score, ohne das Original zu verändern. */
export function rankFreeRevenue<T extends { score?: number }>(
  candidates: readonly T[],
): T[] {
  return [...candidates].sort((a, b) => scoreOf(b) - scoreOf(a));
}

// ---------------------------------------------------------------------------
// Planaufbau und Laufprüfung
// ---------------------------------------------------------------------------

/**
 * Baut den Free-Revenue-Plan aus Kandidaten:
 * nur automatisierbare Kandidaten (automatableCandidates) aus freien Quellen
 * mit Evidence, und nur mit Urteil integrate/test. Der Plan ist nach
 * Score absteigend sortiert und enthält die bewerteten Einträge.
 */
export function buildFreeRevenuePlan(input: {
  candidates: readonly any[];
  signals?: OpportunitySignals;
  evidenceComplete?: boolean | Record<string, boolean>;
}): {
  candidates: ScoredCandidate[];
  summary: ReturnType<typeof summarizeFreeRevenue>;
  count: number;
} {
  const candidates = Array.isArray(input?.candidates) ? input.candidates : [];
  const signals: OpportunitySignals = (input?.signals ?? {}) as OpportunitySignals;
  const evidenceComplete = input?.evidenceComplete ?? true;

  const scored: ScoredCandidate[] = candidates
    .filter((candidate) => candidate && typeof candidate === "object")
    .filter((candidate: any) => isFreeRevenueCandidate(candidate))
    .map((candidate: any) => {
      // Bestandsscores übernehmen, sonst neu mit scoreOpportunity bewerten.
      // Ein vorhandenes Urteil (verdict) wird nie durch eine leere
      // Signal-Tabelle ueberschrieben — sonst faellt jeder Kandidat auf
      // skip (fit=0) und der Plan waere leer.
      const existing = candidate.scored ?? candidate.scoreResult;
      const hasVerdict = typeof candidate.verdict === "string" && candidate.verdict.length > 0;
      if (hasVerdict && typeof candidate.score === "number") {
        return { ...candidate } as ScoredCandidate;
      }
      const mergedSignals = { ...(candidate.signals ?? {}), ...signals } as OpportunitySignals;
      const score = scoreOpportunity(mergedSignals, evidenceComplete as never);
      return { ...candidate, ...score } as ScoredCandidate;
    })
    .filter((candidate: any) =>
      FREE_REVENUE_VERDICTS.includes(verdictOf(candidate) as any),
    );

  const ranked = rankFreeRevenue(scored) as ScoredCandidate[];
  return {
    candidates: ranked,
    summary: summarizeFreeRevenue(ranked),
    count: ranked.length,
  };
}

/**
 * Validiert einen Discovery-Lauf. Fail-closed:
 * ohne force UND ohne dryRun ist ein Lauf nicht erlaubt.
 */
export function validateFreeRevenueRun(input?: {
  force?: boolean;
  dryRun?: boolean;
}): { ok: boolean; error?: string } {
  const force = input?.force === true;
  const dryRun = input?.dryRun === true;
  if (!force && !dryRun) {
    return {
      ok: false,
      error: "free revenue discovery requires force or dryRun (fail-closed)",
    };
  }
  return { ok: true };
}

/** Zählt Kandidaten nach Urteil. Unbekannte Urteile zählen nur in `total`. */
export function summarizeFreeRevenue(candidates: readonly any[]): {
  total: number;
  integrate: number;
  test: number;
  review: number;
  skip: number;
} {
  const summary = { total: candidates.length, integrate: 0, test: 0, review: 0, skip: 0 };
  for (const candidate of candidates) {
    const verdict = verdictOf(candidate);
    if (verdict === "integrate") summary.integrate += 1;
    else if (verdict === "test") summary.test += 1;
    else if (verdict === "review") summary.review += 1;
    else if (verdict === "skip") summary.skip += 1;
  }
  return summary;
}
