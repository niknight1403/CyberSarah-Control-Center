import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { trpc } from "@/lib/trpc";
import { CREATOR_REQUEST_TIMEOUT, creatorMutationOptions, creatorQueryOptions } from "@/lib/creator-request-deadline";
import { GlassCard, GlowButton } from "./glass-primitives";

const fields = [
  ["impressions", "Einblendungen"], ["clicks", "Klicks"], ["leads", "Leads"], ["purchases", "Käufe"],
  ["averageOrderCents", "Durchschnittlicher Bestellwert in Cent"],
] as const;
const formatEuro = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
function pct(value: number | null) { return value === null ? "nicht messbar" : `${value.toLocaleString("de-DE")}%`; }

export function CreatorGrowthFeedbackCard() {
  const [open, setOpen] = useState(false);
  const [paper, setPaper] = useState(false);
  const [values, setValues] = useState({ impressions: "", clicks: "", leads: "", purchases: "", averageOrderCents: "" });
  const feedback = trpc.growthNetwork.creatorFeedback.useQuery(undefined, { ...creatorQueryOptions, enabled: open });
  const preview = trpc.growthNetwork.paperFunnelPreview.useMutation(creatorMutationOptions);
  const valid = fields.every(([key]) => /^\d{1,9}$/.test(values[key].trim()))
    && +values.purchases <= +values.leads && +values.leads <= +values.clicks && +values.clicks <= +values.impressions;
  return <GlassCard accent="cyan" style={s.card}>
    <Text style={s.title}>Reichweite & Conversion</Text>
    <GlowButton label={open ? "Feedback schließen" : "Feedback öffnen"} accent="cyan" variant="secondary" onPress={() => setOpen(!open)} />
    {open && <View style={s.body}>
      {feedback.isPending && !feedback.isError && <Text style={s.copy} accessibilityRole="progressbar">Messwerte werden geladen …</Text>}
      {feedback.isError && <>
        <Text style={s.warning} accessibilityRole="alert">{feedback.error.message === CREATOR_REQUEST_TIMEOUT ? "Zeitlimit für Messwerte erreicht." : "Messwerte konnten nicht aktualisiert werden."}{feedback.data ? " Zuletzt geladener Stand." : ""}</Text>
        <GlowButton label="Messwerte erneut laden" variant="secondary" accent="cyan" disabled={feedback.isFetching} onPress={() => void feedback.refetch()} />
      </>}
      {feedback.data && <>
        <Text style={s.title}>LIVE · verifizierte Kanal-Insights</Text>
        {feedback.data.live.channels.length === 0 && <Text style={s.copy}>Noch keine verifizierten Kanal-Insights. Verbinde die Analytics deines veröffentlichten Kanals.</Text>}
        {feedback.data.live.channels.map((channel) => <View key={`${channel.personaId}:${channel.platform}`} style={s.item}>
          <Text style={s.title}>{channel.personaId} · {channel.platform}</Text>
          <Text style={s.copy}>{channel.measuredPosts} Beiträge · {channel.impressions} Einblendungen{channel.fresh ? "" : " · veraltete Messung"}</Text>
          <Text style={s.copy}>Klickrate: {pct(channel.ctaRatePct)} · Interaktionsrate: {pct(channel.affinityRatePct)}</Text>
        </View>)}
        <Text style={s.copy}>{feedback.data.live.confirmedRevenueCents === null ? "Kein verifizierter, zugeordneter Live-Umsatz verfügbar."
          : `Verifizierter Umsatz: ${formatEuro.format(feedback.data.live.confirmedRevenueCents / 100)}`}</Text>
        <Text style={s.copy}>PAPER · {feedback.data.paper.jobs} Testläufe, nicht in LIVE eingerechnet.</Text>
      </>}
      <GlowButton label={paper ? "Simulation schließen" : "PAPER-Funnel berechnen"} accent="cyan" variant="secondary" onPress={() => setPaper(!paper)} />
      {paper && <View style={s.item}>
        <Text style={s.warning}>PAPER · Simulation ohne Veröffentlichung, Zahlung oder echte Umsatzbuchung.</Text>
        {fields.map(([key, label]) => <View key={key} style={s.body}>
          <Text style={s.copy}>{label}</Text>
          <TextInput value={values[key]} onChangeText={(text) => { setValues((last) => ({ ...last, [key]: text })); preview.reset(); }}
            keyboardType="number-pad" accessibilityLabel={label} maxLength={9} style={s.input} />
        </View>)}
        <GlowButton label="Simulation berechnen" accent="cyan" disabled={!valid || preview.isPending} onPress={() => preview.mutate({
          impressions: +values.impressions, clicks: +values.clicks, leads: +values.leads,
          purchases: +values.purchases, averageOrderCents: +values.averageOrderCents,
        })} />
        {preview.isError && <Text style={s.warning} accessibilityRole="alert">Simulation fehlgeschlagen. Prüfe die Eingaben und versuche es erneut.</Text>}
        {preview.data && <Text style={s.copy}>PAPER · {formatEuro.format(preview.data.simulatedRevenueCents / 100)} simulierter Umsatz · Klickrate {pct(preview.data.rates.ctaPct)}</Text>}
      </View>}
    </View>}
  </GlassCard>;
}

const s = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  body: { gap: 8 },
  item: { borderWidth: 1, borderColor: "#4D6383", borderRadius: 9, padding: 12, gap: 8 },
  title: { color: "#F1F7FF", fontWeight: "700", fontSize: 16 },
  copy: { color: "#C2CDDF", fontSize: 13, lineHeight: 19 },
  warning: { color: "#FCCC85", fontSize: 13, lineHeight: 19 },
  input: { borderWidth: 1, borderColor: "#4D6383", borderRadius: 9, padding: 10, color: "#F1F7FF", minHeight: 44, backgroundColor: "#0D1423" },
});
