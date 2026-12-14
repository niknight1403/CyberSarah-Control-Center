/**
 * Sprint 346 — Autonome Drafts: die Freigabe-Karte fuer die Entwuerfe der
 * autonomen Draft-Engine. Zeigt pending-Entwuerfe einer Art (oder mehrerer)
 * und die zwei ehrlichen Entscheidungen: freigeben oder ablehnen.
 *
 * Freigabe heisst hier NUR "vom Menschen geprueft" — nichts wird von dieser
 * Karte veroeffentlicht, aktiviert oder versendet. Ideen-Freigabe nimmt
 * die Idee ueber den onAdoptIdea-Rueckruf in die lokale Inbox auf.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { GlassCard, StatusChip } from "@/components/glass/glass-primitives";
import { creatorErrorCode, creatorMutationOptions, creatorQueryOptions } from "@/lib/creator-request-deadline";
import { trpc } from "@/lib/trpc";
import {
  draftApprovalHint,
  draftKindLabel,
  type ContentDraftPayload,
  type DraftKind,
  type DraftRow,
  type IdeaDraftPayload,
  revenueDraftHub,
  revenueHubLabel,
  type RevenueHub,
  type RevenueLoopDraftPayload,
} from "@/lib/draft-engine-logic";
import { glassPalette, glassSurface } from "@/lib/design/future-glass";

type DraftsCardProps = {
  onPrepareContent?: (payload: ContentDraftPayload) => void | Promise<void>;
  kinds: readonly DraftKind[];
  accent?: "cyan" | "green" | "purple" | "blue";
  /** Nur fuer kind "idea": legt die freigegebene Idee in die Inbox. */
  onAdoptIdea?: (payload: IdeaDraftPayload & { title: string }) => Promise<{ ok: boolean; reason: string }>;
  /** Fuer Revenue-Loops: Freigabe integriert den Plan in Loop Engineering. */
  onAdoptRevenueLoop?: (payload: RevenueLoopDraftPayload) => Promise<{ ok: boolean; reason: string }>;
  /** Optional: Revenue-Loop-Entwuerfe auf konkrete Revenue-Hubs begrenzen. */
  revenueHubs?: readonly RevenueHub[];
  /** Leere Hub-Queue bei Admin automatisch durch die Draft-Engine auffuellen. */
  autoGenerate?: boolean;
};

function describePayload(row: DraftRow): string {
  if (row.kind === "content") {
    const payload = row.payload as ContentDraftPayload;
    const checks = payload.reviewFlags?.length ? `\n\nVor Freigabe prüfen:\n• ${payload.reviewFlags.join("\n• ")}` : "";
    const source = payload.commerceSource ? `\n\nStripe-Quelle: ${payload.commerceSource.productId} / ${payload.commerceSource.priceId}` : "";
    return `${payload.personaId} · ${payload.platform}\n\n${payload.content}${source}${checks}`;
  }
  if (row.kind === "revenue-loop") {
    const payload = row.payload as RevenueLoopDraftPayload;
    const autopilot = payload.autopilotKey ? `Autopilot · Score ${payload.score ?? "—"}/100\n` : "";
    const baseline = payload.baseline || payload.target ? `\nBaseline/Ziel: ${payload.baseline ?? "—"} → ${payload.target ?? "—"}` : "";
    return `${autopilot}${revenueHubLabel(revenueDraftHub(payload))} · ${payload.hypothesis}\n\nStufen: ${payload.stages.join(" → ")}\nMetrik: ${payload.metric}${baseline}`;
  }
  const payload = row.payload as IdeaDraftPayload;
  return `${payload.note}\n\nWarum: ${payload.rationale}`;
}

export function AutonomousDraftsCard({ kinds, accent = "purple", onAdoptIdea, onAdoptRevenueLoop, onPrepareContent, revenueHubs, autoGenerate = true }: DraftsCardProps) {
  const styles = useMemo(() => createStyles(), []);
  const [busyId, setBusyId] = useState<number | null>(null);
  /** Fehlermeldung gehoert zur Zeile, die sie ausgeloest hat — sonst bleibt sie unsichtbar. */
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null);
  /** Bericht des Engine-Laufs: was entstanden ist und was (noch) fehlt. */
  const [runReport, setRunReport] = useState<string>("");

  const meQuery = trpc.auth.me.useQuery(undefined, { ...creatorQueryOptions, staleTime: 60_000 });
  const isAdmin = meQuery.data?.role === "admin" && !meQuery.isError;
  const queueQuery = trpc.draftEngine.queue.useQuery(undefined, { ...creatorQueryOptions, enabled: isAdmin, staleTime: 15_000 });
  const decideMutation = trpc.draftEngine.decide.useMutation(creatorMutationOptions);
  const runMutation = trpc.draftEngine.runNow.useMutation(creatorMutationOptions);
  const autoStarted = useRef(false);
  const utils = trpc.useUtils();

  const rows = (queueQuery.data?.pending ?? [])
    .filter((group) => kinds.includes(group.kind))
    .flatMap((group) => group.items)
    .filter((row) => row.kind !== "revenue-loop" || !revenueHubs?.length || revenueHubs.includes(revenueDraftHub(row.payload)));

  useEffect(() => {
    if (!autoGenerate || autoStarted.current || !queueQuery.isSuccess || queueQuery.isFetching || runMutation.isPending) return;
    if (!isAdmin || rows.length > 0) return;
    autoStarted.current = true;
    runMutation.mutate(undefined, {
      onSuccess: async (data) => {
        setRunReport(describeRun(data?.result));
        await utils.draftEngine.queue.invalidate();
      },
      onError: () => {
        // Nicht endlos automatisch wiederholen; manueller Button bleibt verfuegbar.
      },
    });
  }, [autoGenerate, isAdmin, queueQuery.isFetching, queueQuery.isSuccess, rows.length, runMutation, utils.draftEngine.queue]);

  const decide = async (row: DraftRow, action: "approve" | "reject") => {
    if (busyId !== null || !queueQuery.isSuccess || queueQuery.isFetching || !isAdmin) return;
    setNotice(null);
    setBusyId(row.id);
    try {
      // Keep the complete approval flow inside this try/finally. Adoption can
      // fail before the server mutation (for example when local persistence
      // rejects); that must never leave the row's button permanently busy.
      if (action === "approve" && row.kind === "idea" && onAdoptIdea) {
        const payload = row.payload as IdeaDraftPayload;
        const adoption = await onAdoptIdea({ title: row.title, note: payload.note, rationale: payload.rationale });
        if (!adoption.ok) {
          setNotice({ id: row.id, text: adoption.reason || "Idee konnte nicht in die Inbox übernommen werden." });
          return;
        }
      }
      if (action === "approve" && row.kind === "revenue-loop" && onAdoptRevenueLoop) {
        const adoption = await onAdoptRevenueLoop(row.payload as RevenueLoopDraftPayload);
        if (!adoption.ok) {
          setNotice({ id: row.id, text: adoption.reason || "Revenue-Loop konnte nicht übernommen werden." });
          return;
        }
      }

      const result = await decideMutation.mutateAsync({ id: row.id, action });
      // Another admin may have decided this row already. Refresh even when
      // the server rejects the stale decision so the queue cannot stay stale.
      await utils.draftEngine.queue.invalidate();
      if (!result.ok) {
        setNotice({ id: row.id, text: result.reason });
      }
    } catch (error) {
      const code = creatorErrorCode(error instanceof Error ? error : null);
      const message = `Freigabestatus nicht bestätigt [${code}]. Bitte Queue prüfen, bevor du es erneut versuchst.`;
      void utils.draftEngine.queue.invalidate();
      setNotice({ id: row.id, text: message });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <GlassCard accent={accent} style={styles.card}>
      <Text style={styles.title}>Autonome Entwürfe</Text>
      <Text style={styles.subtitle}>
        {kinds.map((kind) => draftKindLabel(kind)).join(" · ")} — erzeugt von der täglichen Draft-Engine, warten auf deine Freigabe.
      </Text>
      {meQuery.isError ? (
        <View style={styles.emptyWrap}>
          <Text style={styles.errorNote} accessibilityRole="alert">Anmeldung konnte nicht geprüft werden [{creatorErrorCode(meQuery.error)}].</Text>
          <Pressable accessibilityRole="button" disabled={meQuery.isFetching} onPress={() => void meQuery.refetch()} style={styles.generateButton}>
            <Text style={styles.generateText}>Anmeldung erneut prüfen</Text>
          </Pressable>
        </View>
      ) : meQuery.isLoading ? (
        <Text style={styles.emptyNote} accessibilityLiveRegion="polite">Administratorrechte werden geprüft …</Text>
      ) : !isAdmin ? (
        <Text style={styles.emptyNote}>Zentrale Freigabe-Entwürfe sind nur für Administratoren zugänglich.</Text>
      ) : (
        <>
          {queueQuery.isLoading ? (
            <View style={styles.loadingRow} accessibilityLiveRegion="polite">
              <ActivityIndicator color={glassPalette[accent]} />
              <Text style={styles.emptyNote}>Entwürfe werden geladen …</Text>
            </View>
          ) : null}
          {queueQuery.isError || queueQuery.isRefetching ? (
            <View style={styles.emptyWrap}>
              {queueQuery.isError ? (
                <Text style={styles.errorNote} accessibilityRole="alert">
                  {queueQuery.data ? "Letzter geladener Stand. " : ""}
                  Freigabe-Queue nicht erreichbar [{creatorErrorCode(queueQuery.error)}].
                </Text>
              ) : <Text style={styles.emptyNote} accessibilityLiveRegion="polite">Freigabe-Queue wird aktualisiert …</Text>}
              {queueQuery.isError ? (
                <Pressable accessibilityRole="button" disabled={queueQuery.isFetching} onPress={() => void queueQuery.refetch()} style={styles.generateButton}>
                  <Text style={styles.generateText}>Entwürfe erneut laden</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {runMutation.isPending ? (
            <Text style={styles.emptyNote} accessibilityLiveRegion="polite">Autonome Engine erzeugt fehlende Entwürfe …</Text>
          ) : null}
          {runReport ? <Text style={styles.emptyNote} accessibilityLiveRegion="polite">{runReport}</Text> : null}
          {runMutation.error ? <Text style={styles.errorNote} accessibilityRole="alert">Laufstatus nicht bestätigt [{creatorErrorCode(runMutation.error)}]. Vor einem weiteren Lauf zuerst die Queue prüfen.</Text> : null}
          {runMutation.error && !queueQuery.isError ? (
            <Pressable accessibilityRole="button" disabled={queueQuery.isFetching} onPress={() => void queueQuery.refetch().then(result => { if (result.isSuccess) runMutation.reset(); })} style={styles.generateButton}>
              <Text style={styles.generateText}>Queue nach Lauf prüfen</Text>
            </Pressable>
          ) : null}
          {queueQuery.isSuccess && !queueQuery.isFetching && rows.length === 0 && !runMutation.isPending ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyNote}>Keine offenen Entwürfe für diesen Bereich.</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Fehlende Entwürfe jetzt erzeugen"
                disabled={Boolean(runMutation.error)}
                onPress={() => runMutation.mutate(undefined, { onSuccess: async (data) => { setRunReport(describeRun(data?.result)); await utils.draftEngine.queue.invalidate(); } })}
                style={styles.generateButton}
              >
                <Text style={styles.generateText}>Entwürfe jetzt erzeugen</Text>
              </Pressable>
            </View>
          ) : null}
          {rows.map((row) => (
            <View key={row.id} style={styles.row}>
              <View style={styles.rowHeader}>
                <StatusChip label={draftKindLabel(row.kind)} accent={accent} />
                <Text style={styles.hint}>{draftApprovalHint(row.kind)}</Text>
              </View>
            {row.kind === "content" && onPrepareContent ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reel in Media Studio vorbereiten, nicht direkt veroeffentlichen"
                onPress={() => void onPrepareContent(row.payload as ContentDraftPayload)}
                style={styles.generateButton}
              >
                <Text style={styles.generateText}>Reel in Media Studio vorbereiten</Text>
              </Pressable>
            ) : null}
              <Text style={styles.payload}>{describePayload(row)}</Text>
              {notice?.id === row.id ? <Text style={styles.errorNote}>{notice.text}</Text> : null}
              <View style={styles.buttonRow}>
                <Pressable
                  accessibilityLabel={`Entwurf ${row.id} freigeben`}
                  disabled={busyId !== null || queueQuery.isFetching || !queueQuery.isSuccess}
                  onPress={() => void decide(row, "approve")}
                  style={[styles.approveButton, busyId === row.id && { opacity: 0.5 }]}
                >
                  <Text style={styles.approveText}>{busyId === row.id ? "…" : "Freigeben"}</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel={`Entwurf ${row.id} ablehnen`}
                  disabled={busyId !== null || queueQuery.isFetching || !queueQuery.isSuccess}
                  onPress={() => void decide(row, "reject")}
                  style={[styles.rejectButton, busyId === row.id && { opacity: 0.5 }]}
                >
                  <Text style={styles.rejectText}>Ablehnen</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </>
      )}
    </GlassCard>
  );
}

/**
 * Ehrlicher Laufbericht: die Engine erzeugt nur echte Entwürfe. Fehlt eine
 * LLM-Route oder greift das Zeitbudget, steht das hier im Klartext — statt
 * eines endlosen Ladezeichens.
 */
function describeRun(result?: {
  generated?: Record<string, number>;
  skipped?: { kind: string; reason: string }[];
  truncated?: boolean;
  elapsedMs?: number;
}): string {
  if (!result) return "";
  const generated = Object.entries(result.generated ?? {}).filter(([, count]) => count > 0);
  const parts: string[] = [];
  parts.push(generated.length
    ? `Neu erzeugt: ${generated.map(([kind, count]) => `${count}× ${kind}`).join(", ")}.`
    : "Kein neuer Entwurf erzeugt.");
  const firstReason = result.skipped?.find((entry) => entry.reason)?.reason;
  if (firstReason) parts.push(`Grund: ${firstReason}`);
  if (result.truncated) parts.push("Zeitbudget erreicht — der Rest folgt im nächsten Lauf.");
  if (typeof result.elapsedMs === "number") parts.push(`Dauer ${Math.round(result.elapsedMs / 1000)} s.`);
  return parts.join(" ");
}

function createStyles() {
  return StyleSheet.create({
    card: { gap: 12 },
    loadingRow: { alignItems: "center", flexDirection: "row", gap: 10 },
    emptyWrap: { gap: 10 },
    generateButton: { alignItems: "center", borderColor: glassPalette.purple, borderRadius: 12, borderWidth: 1, minHeight: 44, justifyContent: "center", paddingVertical: 10 },
    generateText: { color: glassPalette.purple, fontSize: 12, fontWeight: "800" },
    title: { color: glassSurface.textPrimary, fontSize: 17, fontWeight: "900" },
    subtitle: { color: glassSurface.textSecondary, fontSize: 11, lineHeight: 16 },
    errorNote: { color: glassPalette.amber, fontSize: 11, lineHeight: 16 },
    emptyNote: { color: glassSurface.textMuted, fontSize: 11, lineHeight: 16 },
    row: { backgroundColor: `${glassSurface.border}44`, borderColor: glassSurface.border, borderRadius: 14, borderWidth: 1, gap: 10, padding: 12 },
    rowHeader: { alignItems: "flex-start", gap: 6 },
    hint: { color: glassSurface.textMuted, fontSize: 10, lineHeight: 14 },
    payload: { color: glassSurface.textSecondary, fontSize: 12, lineHeight: 18 },
    buttonRow: { flexDirection: "row", gap: 10 },
    approveButton: { alignItems: "center", backgroundColor: `${glassPalette.green}22`, borderColor: `${glassPalette.green}88`, borderRadius: 12, borderWidth: 1, flex: 1, paddingVertical: 10 },
    approveText: { color: glassPalette.green, fontSize: 12, fontWeight: "800" },
    rejectButton: { alignItems: "center", borderColor: glassSurface.border, borderRadius: 12, borderWidth: 1, flex: 1, paddingVertical: 10 },
    rejectText: { color: glassSurface.textSecondary, fontSize: 12, fontWeight: "800" },
  });
}
