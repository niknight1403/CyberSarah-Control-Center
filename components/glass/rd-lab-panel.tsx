import { useState } from "react";
import { Text, View } from "react-native";
import { GlassCard, GlowButton } from "@/components/glass/glass-primitives";
import { glassSurface } from "@/lib/design/future-glass";
import { trpc } from "@/lib/trpc";

export function RdLabPanel() {
  const [focus, setFocus] = useState<"catalog" | "revenue_model" | "plugin">("catalog");
  const me = trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const allowed = me.data?.role === "admin" && !me.isError;
  const list = trpc.rdLab.listHypotheses.useQuery({ kind: focus, limit: 12 }, { enabled: allowed, retry: false });
  const utils = trpc.useUtils();
  const run = trpc.rdLab.triggerResearchCycle.useMutation({
    onSuccess: () => utils.rdLab.listHypotheses.invalidate(),
  });
  const review = trpc.rdLab.requestReview.useMutation({
    onSuccess: async () => { await Promise.all([utils.rdLab.listHypotheses.invalidate(), utils.humanApproval.summary.invalidate()]); },
  });
  const decide = trpc.humanApproval.decide.useMutation({
    onSuccess: async () => { await Promise.all([utils.rdLab.listHypotheses.invalidate(), utils.humanApproval.summary.invalidate()]); },
  });
  if (!allowed) return null;
  const busy = run.isPending || review.isPending || decide.isPending;
  return <GlassCard accent="cyan" glow={1} style={{ gap: 12 }}>
    <Text accessibilityRole="header" style={{ color: glassSurface.textPrimary, fontSize: 20, fontWeight: "700" }}>Forschungslabor</Text>
    <Text style={{ color: glassSurface.textMuted }}>Prüft Angebotsentwürfe und bekannte interne Plugins. Keine Modelldienste, kein Versand und keine Veröffentlichung.</Text>
    <GlowButton label={focus === "catalog" ? "Kataloge → Umsatzmodelle" : focus === "revenue_model" ? "Umsatzmodelle → Plugins" : "Plugins → Kataloge"} accent="purple" variant="secondary"
      disabled={busy} onPress={() => { run.reset(); review.reset(); decide.reset(); setFocus(focus === "catalog" ? "revenue_model" : focus === "revenue_model" ? "plugin" : "catalog"); }} />
    <GlowButton label={run.isPending ? "Prüft Entwürfe …" : "Laborlauf starten"} accent="cyan" disabled={busy || list.isError}
      onPress={() => run.mutate({ focus })} />
    {run.data ? <Text style={{ color: glassSurface.textPrimary }}>
      {run.data.reused ? "Dieser Bereich wurde heute schon geprüft." : `${run.data.reviewed} Einträge geprüft, ${run.data.created} neue Vorschläge gespeichert.`}
    </Text> : null}
    {list.isError || run.isError || review.isError || decide.isError ? <Text accessibilityRole="alert" style={{ color: glassSurface.textPrimary }}>Die letzte Laborabfrage oder Aktion war nicht verfügbar.</Text> : null}
    {list.isLoading ? <Text style={{ color: glassSurface.textMuted }}>Lädt …</Text> : null}
    {!list.isError && list.data?.length === 0 ? <Text style={{ color: glassSurface.textMuted }}>Noch keine Vorschläge für diesen Bereich gespeichert.</Text> : null}
    {!list.isError ? list.data?.map(item => <View key={item.id} style={{ gap: 6, paddingVertical: 8 }}>
      <Text style={{ color: glassSurface.textPrimary, fontWeight: "700" }}>{item.title}</Text>
      <Text style={{ color: glassSurface.textMuted }}>{item.summary}</Text>
      {item.kind === "plugin" && typeof item.evidence.sandboxStatus === "string" ? <Text style={{ color: glassSurface.textPrimary }}>
        Sandbox: {item.evidence.sandboxStatus} · nicht aktiviert
      </Text> : null}
      {typeof item.evidence.maxCostCents === "number" ? <Text style={{ color: glassSurface.textPrimary }}>
        Kostenobergrenze: {(item.evidence.maxCostCents / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" })}
      </Text> : null}
      {item.stage === "SANDBOXED" ? <GlowButton label="Interne Prüfung anfragen" accent="cyan" variant="secondary" disabled={busy}
        onPress={() => review.mutate({ id: item.id })} /> :
        <Text style={{ color: glassSurface.textMuted }}>
          {item.approvalState === "approved" ? "Intern geprüft · nicht veröffentlicht" : item.approvalState === "rejected" ? "Prüfung abgelehnt" :
            item.approvalState === "pending" ? "Prüfung angefragt" : "Noch keine vollständige Kalkulation"}
        </Text>}
      {item.approvalState === "pending" && item.approvalId !== null ? <View style={{ gap: 6 }}>
        <GlowButton label="Intern freigeben (nicht veröffentlichen)" accent="cyan" variant="secondary" disabled={busy}
          onPress={() => decide.mutate({ id: item.approvalId!, decision: "approved" })} />
        <GlowButton label="Ablehnen" accent="purple" variant="secondary" disabled={busy}
          onPress={() => decide.mutate({ id: item.approvalId!, decision: "rejected" })} />
      </View> : null}
    </View>) : null}
  </GlassCard>;
}
