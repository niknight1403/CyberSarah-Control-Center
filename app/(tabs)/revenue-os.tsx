import { useEffect, useMemo, useRef, useState } from "react";
import { router } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { GlassBackdrop } from "@/components/glass/glass-backdrop";
import { AiCore } from "@/components/glass/ai-core";
import { GlassCard, GlowButton, StatusChip } from "@/components/glass/glass-primitives";
import { AutonomousDraftsCard } from "@/components/glass/autonomous-drafts";
import { RevenueSystemTabs, type RevenueSystemItem } from "@/components/glass/revenue-system-tabs";
import { CreatorPrepPanel } from "@/components/glass/creator-prep-panel";
import { RdLabPanel } from "@/components/glass/rd-lab-panel";
import { RevenueAutopilotCard } from "@/components/glass/revenue-autopilot-card";
import { NavDrawer, NavDrawerButton, useNavDrawer } from "@/components/responsive/nav-drawer";
import { glassPalette, glassSurface } from "@/lib/design/future-glass";
import { INFLUENCER_PERSONAS, type InfluencerPersonaId, type InfluencerPlatform } from "@/lib/influencer-persona-logic";
import { cockpitValue } from "@/lib/revenue-cockpit-logic";
import { REVENUE_AUTOPILOT_MODES, type RevenueAutopilotMode } from "@/lib/revenue-autopilot-area-logic";
import { trpc } from "@/lib/trpc";

type Section = "influencer" | "hara" | "saas" | "loop";
type Accent = "cyan" | "purple" | "magenta" | "blue" | "green" | "amber";

const PERSONA_ACCENTS: Record<InfluencerPersonaId, Accent> = {
  nova: "cyan", mira: "purple", juno: "magenta", lina: "blue", kaya: "green", zara: "amber", jules: "purple", nika: "cyan",
};

const SECTIONS = [
  { key: "influencer", label: `${INFLUENCER_PERSONAS.length} KI-Creator`, icon: "✦", accent: "cyan" },
  { key: "hara", label: "HARA", icon: "⚡", accent: "purple" },
  { key: "saas", label: "SaaS", icon: "▦", accent: "magenta" },
  { key: "loop", label: "Loop Engineering", icon: "↻", accent: "blue" },
  { key: "trading", label: "Micro Trading", icon: "⌁", accent: "green" },
] as const satisfies readonly RevenueSystemItem<Section | "trading">[];

const PLATFORMS: { value: InfluencerPlatform; label: string }[] = [
  { value: "linkedin", label: "LinkedIn" },
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "x", label: "X" },
  { value: "threads", label: "Threads" },
];

function MissionControl() {
  const q = trpc.revenueOsV2.overview.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const [command, setCommand] = useState("");
  const run = trpc.revenueOsV2.command.useMutation({ onSuccess: () => { setCommand(""); void q.refetch(); } });
  const business = trpc.revenueOsV2.oneClickBusiness.useMutation({ onSuccess: (result) => setCommand(`Business-Funnel als Entwurf #${result.draftId} erstellt.`) });
  const data = q.data;
  const sales = trpc.serviceSales.cockpit.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const approvals = trpc.humanApproval.summary.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const routes = trpc.routerHealth.report.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const commands = ["Finde Wachstumschancen", "Optimiere Umsatz", "Erzeuge profitable Content-Experimente"];
  return <GlassCard accent="cyan" glow={2} style={styles.missionCard}>
    <View style={styles.missionHeader}><View style={styles.headingCopy}><Text style={styles.heroKicker}>MISSION CONTROL · AUTOPILOT 2.0</Text><Text style={styles.missionTitle}>Was funktioniert, was verdient Geld, was kommt als Nächstes?</Text></View><StatusChip label={data?.system.state ?? (q.isLoading ? "PRÜFT" : "BLOCKED")} accent={data?.system.state === "GREEN" ? "green" : data?.system.state === "DEGRADED" ? "amber" : "red"} live={data?.system.state === "GREEN"} /></View>
    <View style={styles.kpiGrid}>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{cockpitValue(sales, ({ totals }) => totals ? formatEur(totals.afterRefundsCents / 100) : "Abgleich nötig")}</Text><Text style={styles.kpiLabel}>Belegte Zahlungen · 24 Std. · nach Erstattungen</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{cockpitValue(approvals, ({ summary }) => String(summary.totalPending))}</Text><Text style={styles.kpiLabel}>Offene Freigaben · jüngste 1.000</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{cockpitValue(routes, ({ providers }) => providers.length ? String(providers.filter(provider => provider.configured).length) : "Keine Daten")}</Text><Text style={styles.kpiLabel}>LLM-Routen konfiguriert · kein Live-Test</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{data?.attribution.impressions ?? "—"}</Text><Text style={styles.kpiLabel}>Reichweite · 30 T.</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{data?.attribution.leads ?? "—"}</Text><Text style={styles.kpiLabel}>Leads</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{data?.attribution.purchases ?? "—"}</Text><Text style={styles.kpiLabel}>Conversions</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{data?.offers.active ?? "—"}</Text><Text style={styles.kpiLabel}>Aktive Offers</Text></View>
      <View style={styles.kpiCard}><Text style={styles.kpiValue}>{data?.experiments.active ?? "—"}</Text><Text style={styles.kpiLabel}>Experimente</Text></View>
    </View>
    {data?.system.reasons?.length ? <Text style={styles.warningText}>{data.system.reasons.join(" · ")}</Text> : null}
    <View style={styles.commandChips}>{commands.map(item => <Pressable key={item} onPress={() => setCommand(item)} style={styles.commandChip}><Text style={styles.commandChipText}>{item}</Text></Pressable>)}</View>
    <TextInput value={command} onChangeText={setCommand} placeholder="z. B. Finde die drei besten Wachstumschancen und priorisiere nach Netto-Profit" placeholderTextColor={glassSurface.textMuted} multiline maxLength={600} style={styles.commandInput} accessibilityLabel="AI Revenue Command" />
    {run.error ? <Text style={styles.errorText}>{run.error.message}</Text> : null}{business.error ? <Text style={styles.errorText}>{business.error.message}</Text> : null}
    <GlowButton label={run.isPending ? "Autopilot arbeitet …" : "Command an Revenue Brain"} accent="cyan" onPress={() => run.mutate({ command: command.trim() })} disabled={run.isPending || command.trim().length < 4} /><GlowButton label={business.isPending ? "Business-Funnel wird erstellt …" : "One-Click Business aus Eingabe"} accent="purple" variant="secondary" onPress={() => business.mutate({ idea: command.trim() })} disabled={business.isPending || command.trim().length < 5} />
    <Text style={styles.resultNote}>Analyse, Entwürfe und reversible Optimierung laufen autonom. Veröffentlichungen, Preisänderungen und irreversible externe Aktionen bleiben freigabepflichtig.</Text>
  </GlassCard>;
}

const AREA_MODE_LABELS: Record<RevenueAutopilotMode, string> = {
  suggest: "Nur Vorschlag", autonomous: "Automatisch vorbereiten", paused: "Pausiert",
};

function RevenueAreaAutopilot({ area }: { area: Section }) {
  const me = trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const isAdmin = me.data?.role === "admin" && !me.isError;
  const modes = trpc.revenueAutopilot.areaModes.useQuery(undefined, { enabled: isAdmin, retry: false });
  const utils = trpc.useUtils();
  const update = trpc.revenueAutopilot.setAreaMode.useMutation({
    onSuccess: data => { utils.revenueAutopilot.areaModes.setData(undefined, data); },
  });
  if (!isAdmin) return null;
  const current = modes.isError ? undefined : modes.data?.[area];
  const note = area === "influencer"
    ? "Bereitet erlaubte Auftragsschritte vor. Versand und Veröffentlichung bleiben freigabepflichtig."
    : "Erstellt interne Experimententwürfe. Keine Preisänderungen, Buchungen oder Veröffentlichungen.";
  return <GlassCard accent="cyan" glow={1} style={styles.missionCard}>
    <Text style={styles.heroKicker}>AUTOPILOT FÜR DIESEN UMSATZBEREICH</Text>
    <Text style={styles.resultNote}>{note} Andere Automationen werden hier nicht gesteuert.</Text>
    {current ? <View style={styles.actions}>
      {REVENUE_AUTOPILOT_MODES.map(mode => <Pressable key={mode}
        accessibilityRole="button"
        accessibilityState={{ selected: mode === current, disabled: update.isPending }}
        disabled={mode === current || update.isPending}
        onPress={() => update.mutate({ area, mode })}
        style={[styles.missionToggle, mode === current ? { borderColor: glassPalette.cyan } : null]}>
        <Text style={styles.missionToggleText}>{mode === current ? "Aktiv: " : ""}{AREA_MODE_LABELS[mode]}</Text>
      </Pressable>)}
    </View> : <Text style={styles.resultNote}>{modes.isError ? "Autopilot-Status nicht verfügbar." : "Autopilot-Status wird geladen …"}</Text>}
    {update.isError ? <Text style={styles.errorText}>Änderung nicht gespeichert.</Text> : null}
  </GlassCard>;
}

function InfluencerSection() {
  const [selectedId, setSelectedId] = useState<InfluencerPersonaId>("nova");
  const [topic, setTopic] = useState("");
  const [platform, setPlatform] = useState<InfluencerPlatform>("linkedin");
  const [generatedContent, setGeneratedContent] = useState("");
  const generateMutation = trpc.influencer.generate.useMutation({
    onSuccess: (result) => setGeneratedContent(result.content),
  });
  const factoryMutation = trpc.revenueOsV2.contentFactory.useMutation({
    onSuccess: (result) => setGeneratedContent(`Content Factory: ${result.assets.length} validierte Assets als Entwurf #${result.draftId} gespeichert.`),
  });
  const selected = INFLUENCER_PERSONAS.find((persona) => persona.id === selectedId) ?? INFLUENCER_PERSONAS[0];
  const accent = PERSONA_ACCENTS[selected.id];

  return <>
    <View style={styles.sectionHeading}><View style={styles.headingCopy}><Text style={styles.sectionTitle}>KI-Influencer-Persönlichkeiten</Text><Text style={styles.sectionDescription}>Acht eigenständige, klar als KI gekennzeichnete Creator-Persönlichkeiten mit Zielgruppe, Mission und Content-Säulen.</Text></View><StatusChip label={`${INFLUENCER_PERSONAS.length} verfügbar`} accent="green" live /></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.personaRow}>
      {INFLUENCER_PERSONAS.map((persona) => {
        const personaAccent = PERSONA_ACCENTS[persona.id];
        const isSelected = persona.id === selectedId;
        return <GlassCard key={persona.id} accent={personaAccent} glow={isSelected ? 2 : 1} style={{ ...styles.personaCard, ...(isSelected ? { borderColor: glassPalette[personaAccent], borderWidth: 2 } : {}) }} testID={`persona-${persona.id}`} onPress={() => { setSelectedId(persona.id); setGeneratedContent(""); }}>
          <AiCore state={isSelected ? "thinking" : "idle"} size={30} /><Text style={styles.personaName}>{persona.name}</Text><Text style={[styles.personaNiche, { color: glassPalette[personaAccent] }]}>{persona.niche}</Text><Text style={styles.personaTone}>{persona.tonality}</Text><Text style={styles.personaStatus}>100 % KI · transparent</Text><Text style={styles.personaStatus}>{isSelected ? "Ausgewählt · einsatzbereit" : "Tippen zum Auswählen"}</Text>
        </GlassCard>;
      })}
    </ScrollView>
    <GlassCard accent={accent} style={styles.formCard}>
      <View style={styles.formHeader}><View style={styles.headingCopy}><Text style={styles.detailTitle}>{selected.name} generiert Content</Text><Text style={styles.detailText}>{selected.niche} · {selected.tonality}</Text></View><StatusChip label="KI transparent" accent={accent} /></View><Text style={styles.detailText}>{selected.mission}</Text><Text style={styles.detailText}>Zielgruppe: {selected.audience}</Text><Text style={styles.disclosure}>{selected.disclosure}</Text>
      <Text style={styles.inputLabel}>Thema oder Kampagnenbriefing</Text>
      <TextInput value={topic} onChangeText={setTopic} placeholder="z. B. 3 Wege, wie KI kleine Teams produktiver macht" placeholderTextColor={glassSurface.textMuted} multiline maxLength={500} style={styles.topicInput} accessibilityLabel="Thema für Content-Generierung" />
      <Text style={styles.inputLabel}>Plattform</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.platformRow}>{PLATFORMS.map((item) => <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected: item.value === platform }} onPress={() => setPlatform(item.value)} style={[styles.platformPill, item.value === platform && { borderColor: glassPalette[accent], backgroundColor: `${glassPalette[accent]}22` }]}><Text style={[styles.platformText, item.value === platform && { color: glassPalette[accent] }]}>{item.label}</Text></Pressable>)}</ScrollView>
      {generateMutation.error ? <Text style={styles.errorText}>{generateMutation.error.message}</Text> : null}{factoryMutation.error ? <Text style={styles.errorText}>{factoryMutation.error.message}</Text> : null}
      <GlowButton label={generateMutation.isPending ? "Generierung läuft …" : `${selected.name}-Content generieren`} accent={accent} onPress={() => { if (topic.trim().length >= 3) generateMutation.mutate({ personaId: selected.id, topic: topic.trim(), platform }); }} disabled={generateMutation.isPending || topic.trim().length < 3} /><GlowButton label={factoryMutation.isPending ? "Content Factory arbeitet …" : "Multi-Format Factory · bis 30 Assets"} accent="cyan" variant="secondary" onPress={() => { if (topic.trim().length >= 3) factoryMutation.mutate({ personaId: selected.id, topic: topic.trim(), maxAssets: 30 }); }} disabled={factoryMutation.isPending || topic.trim().length < 3} />
      {generatedContent ? <View style={styles.resultBox}><View style={styles.resultHeader}><Text style={styles.resultTitle}>Generierter Entwurf</Text><StatusChip label="Entwurf" accent="green" /></View><Text selectable style={styles.resultText}>{generatedContent}</Text><Text style={styles.resultNote}>Noch nicht veröffentlicht. Veröffentlichung bleibt ein separater Freigabeschritt.</Text></View> : null}
    </GlassCard>
    <AutonomousDraftsCard kinds={["content"]} accent="cyan" />
  </>;
}

function FeatureCard({ accent, title, subtitle, body, cta, metrics, status, onPress, loading, error, details }: { accent: Accent; title: string; subtitle: string; body: string; cta: string; metrics: [string, string][]; status: string; onPress: () => void; loading: boolean; error?: string; details?: string[] }) {
  return <GlassCard accent={accent} glow={1} style={styles.featureCard}>
    <View style={styles.featureHeader}><AiCore state={error ? "error" : loading ? "processing" : "idle"} size={34} /><View style={styles.headingCopy}><Text style={styles.featureTitle}>{title}</Text><Text style={styles.featureSubtitle}>{subtitle}</Text></View><StatusChip label={status} accent={error ? "red" : loading ? "amber" : "green"} /></View>
    <Text style={styles.detailText}>{body}</Text>
    {error ? <Text style={styles.errorText} accessibilityRole="alert">{error}</Text> : null}
    <View style={styles.metricRow}>{metrics.map(([label, value]) => <View key={label} style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>)}</View>
    {details?.map((line, index) => <Text key={`${index}-${line}`} style={styles.detailText}>{line}</Text>)}
    <GlowButton label={cta} accent={accent} variant="secondary" onPress={onPress} disabled={loading} />
  </GlassCard>;
}

const formatEur = (value: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value);
const metric = (label: string, value: string | number): [string, string] => [label, String(value)];

function HaraSection() {
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => { timers.current.forEach(clearTimeout); timers.current = []; }, []);
  const q = trpc.hara.overview.useQuery(undefined, { retry: false });
  const scan = trpc.hara.scan.useMutation({
    onSuccess: (result) => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
      void q.refetch();
      if (result.background) {
        timers.current = [2500, 7000, 15000].map(delayMs =>
          setTimeout(() => void q.refetch(), delayMs)
        );
      }
    },
  });
  return <><FeatureCard accent="purple" title="HARA" subtitle="Hyper-Autonomer Revenue Agent" body="Vorschläge und Kampagnenstatus direkt aus der Revenue-Datenbank. Ein Scan wird nur auf Anforderung angestoßen." cta="HARA-Scan starten" status={q.isError ? "nicht verbunden" : q.isLoading ? "lädt" : "Daten geladen"} loading={q.isLoading || scan.isPending} error={q.error?.message ?? scan.error?.message} metrics={[metric("Chancen", q.data?.counts.proposals ?? "—"), metric("In Umsetzung", q.data?.counts.active ?? "—"), metric("Abgeschlossen", q.data?.counts.completed ?? "—")]} details={[
    ...(q.data?.proposals.slice(0, 5).map(p => `${p.titel}: ${p.status} (${p.kanal})`) ?? []),
    ...(scan.data?.accepted ? ["Scan angenommen. Ergebnis wird nach Abschluss sichtbar, kein garantierter Erfolg."] : []),
  ]} onPress={() => scan.mutate()} /><AutonomousDraftsCard kinds={["revenue-loop"]} revenueHubs={["hara"]} accent="purple" /></>;
}

function SaasSection() {
  const q = trpc.saas.overview.useQuery(undefined, { retry: false });
  const subscriptions = q.data?.subscriptions;
  const status = q.isError ? "nicht verbunden" : q.isLoading ? "lädt" :
    q.data?.stripeStatus === "ready" && q.data.subscriptionsStatus === "ready" ? "Daten geladen" : "teilweise verfügbar";
  return <><FeatureCard accent="magenta" title="SaaS-System" subtitle="Produkte, Funnels und Subscriptions" body="Stripe-Produkte und Checkout-Sessions werden unabhängig von der separaten Revenue-Datenbank geladen. Ohne Abo-Daten bleiben MRR und Trials unbekannt." cta="SaaS-Daten aktualisieren" status={status} loading={q.isLoading || q.isFetching} error={q.error?.message} metrics={[
    metric("Stripe-Produkte", q.data?.stripeStatus === "ready" ? q.data.stripeProducts.length : "—"),
    metric("Trials", subscriptions?.trials ?? "—"),
    metric("MRR", subscriptions ? formatEur(subscriptions.mrrEur) : "—"),
  ]} details={q.data ? [
    `Stripe: ${q.data.stripeStatus} · Abo-Datenbank: ${q.data.subscriptionsStatus}`,
    ...(subscriptions ? [
      `Abos aktiv: ${subscriptions.active} · Bezahlte Rechnungen 7 Tage: ${formatEur(subscriptions.paidEur7d)}`,
      `Neues aktives MRR: 24 h ${formatEur(subscriptions.newMrr1dEur)} · 7 Tage ${formatEur(subscriptions.newMrr7dEur)} (ohne Churn)`,
      `Rechnungs-Erfolgsquote (30 Tage): ${subscriptions.invoiceSuccessRate === null ? "keine Daten" : subscriptions.invoiceSuccessRate.toFixed(1) + " %"} (keine Checkout-Erfolgsquote)`,
      ...subscriptions.plans.slice(0, 5).map(p => `${p.name}: ${p.preis} ${p.waehrung}/${p.intervall} · ${p.aktiv ? "aktiv" : "inaktiv"}`),
    ] : ["Abonnements und MRR: separate Revenue-Datenbank nicht erreichbar."]),
    `Checkout-Erfolg (30 Tage): ${q.data.checkout?.successRate == null ? "nicht messbar" : q.data.checkout.successRate.toFixed(1) + " %"}${q.data.checkout?.capped ? " (Stichprobe, maximal 1.000 Sessions)" : ""} · Quelle: ${q.data.checkoutStatus}`,
    "Funnel-CVR: nicht messbar, Event-Tracking fehlt.",
  ] : undefined} onPress={() => void q.refetch()} /><AutonomousDraftsCard kinds={["revenue-loop"]} revenueHubs={["saas"]} accent="purple" /></>;
}

function LoopSection() {
  const cross = trpc.crossSell.overview.useQuery(undefined, { retry: false });
  const expansion = trpc.expansion.overview.useQuery(undefined, { retry: false });
  const scan = trpc.expansion.scan.useMutation({ onSuccess: () => void expansion.refetch() });
  const error = cross.error?.message ?? expansion.error?.message ?? scan.error?.message;
  return <><FeatureCard accent="blue" title="Loop Engineering" subtitle="Cross-Sell und Expansion" body="Echte Cross-Sell-Regeln und Chancen. Die Expansion-Suche ist ein expliziter, admin-geschützter Trigger, keine automatische Veröffentlichung." cta="Expansion-Scan starten" status={error ? "nicht verbunden" : cross.isLoading || expansion.isLoading ? "lädt" : "Daten geladen"} loading={cross.isLoading || expansion.isLoading || scan.isPending} error={error} metrics={[metric("Regeln", cross.data?.rules.length ?? "—"), metric("Aktive Regeln", cross.data?.rules.filter(r => r.aktiv).length ?? "—"), metric("Chancen", expansion.data?.opportunities.length ?? "—")]} details={[
    ...(cross.data?.recommendationCounts.map(c => `Empfehlungen ${c.status}: ${c.count}`) ?? []),
    ...(expansion.data?.opportunities.slice(0, 3).map(o => `${o.titel}: ${o.status}`) ?? []),
    ...(scan.data?.accepted ? ["Scan angenommen; Ausführungsergebnis noch nicht bestätigt."] : []),
  ]} onPress={() => scan.mutate()} /><AutonomousDraftsCard kinds={["revenue-loop"]} revenueHubs={["loop"]} accent="blue" /></>;
}

function OtherSection({ section }: { section: Exclude<Section, "influencer"> }) {
  if (section === "hara") return <HaraSection />;
  if (section === "saas") return <SaasSection />;
  return <LoopSection />;
}

export default function RevenueOsScreen() {
  const [section, setSection] = useState<Section>("influencer");
  const [showMissionControl, setShowMissionControl] = useState(false);
  const navDrawer = useNavDrawer();
  const active = useMemo(() => SECTIONS.find((item) => item.key === section) ?? SECTIONS[0], [section]);
  return (
    <GlassBackdrop accent={active.accent}>
      <ScreenContainer edges={["top", "left", "right"]} containerClassName="bg-transparent" safeAreaClassName="bg-transparent">
        <View style={styles.topBar}>
          <NavDrawerButton {...navDrawer.hamburgerProps} tint={glassPalette.cyan} />
          <View style={styles.titleBlock}>
            <Text style={styles.eyebrow}>CYBERSARAH · REVENUE OS</Text>
            <Text style={styles.title}>Umsatz & Creator</Text>
          </View>
        </View>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <RevenueSystemTabs items={SECTIONS} selected={section} onSelect={key => key === "trading" ? router.push("/micro-trading") : setSection(key)} />
          <GlassCard accent={active.accent} glow={1} style={styles.heroCard}>
            <Text style={[styles.heroKicker, { color: glassPalette[active.accent] }]}>REVENUE OS · AKTIVES SYSTEM</Text>
            <Text style={styles.heroTitle} accessibilityRole="header">{active.label}</Text>
            <Text style={styles.heroText}>Live-Daten je Modul. Entwürfe bleiben prüfbar, Veröffentlichungen freigabepflichtig.</Text>
          </GlassCard>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" accessibilityLabel="AI Influenza Team öffnen"
              onPress={() => router.push("/(tabs)/ai-influenza-team")}
              style={[styles.missionToggle, { borderColor: `${glassPalette.magenta}88` }]}>
              <Text style={[styles.missionToggleText, { color: glassPalette.magenta }]}>AI Influenza Team öffnen</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMissionControl }}
              onPress={() => setShowMissionControl((visible) => !visible)} style={styles.missionToggle}>
              <Text style={styles.missionToggleText}>{showMissionControl ? "Steuerung schließen" : "Autopilot-Steuerung öffnen"}</Text>
            </Pressable>
          </View>
          {showMissionControl ? <><MissionControl /><RdLabPanel /></> : null}
          <RevenueAutopilotCard />
          <RevenueAreaAutopilot area={section} />
          {section === "influencer" ? <><CreatorPrepPanel /><InfluencerSection /></> : <OtherSection section={section} />}
        </ScrollView>
      </ScreenContainer>
      <NavDrawer {...navDrawer.drawerProps} />
    </GlassBackdrop>
  );
}

const styles = StyleSheet.create({
  actions: { gap: 8 },
  missionToggle: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 48, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: glassSurface.border, borderRadius: 14 },
  missionToggleText: { textAlign: "center", color: glassPalette.cyan, fontSize: 14, fontWeight: "700" },
  missionCard: { gap: 14 }, missionHeader: { alignItems: "flex-start", flexDirection: "row", gap: 10 }, missionTitle: { color: glassSurface.textPrimary, fontSize: 20, fontWeight: "900", lineHeight: 25, marginTop: 5 }, kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, kpiCard: { backgroundColor: `${glassSurface.border}55`, borderColor: glassSurface.border, borderRadius: 12, borderWidth: 1, minWidth: 104, flexGrow: 1, padding: 10 }, kpiValue: { color: glassPalette.cyan, fontSize: 17, fontWeight: "900" }, kpiLabel: { color: glassSurface.textMuted, fontSize: 9, marginTop: 3 }, commandChips: { flexDirection: "row", flexWrap: "wrap", gap: 7 }, commandChip: { borderColor: `${glassPalette.cyan}66`, borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 }, commandChipText: { color: glassPalette.cyan, fontSize: 10, fontWeight: "800" }, commandInput: { backgroundColor: `${glassSurface.border}55`, borderColor: `${glassPalette.cyan}55`, borderRadius: 14, borderWidth: 1, color: glassSurface.textPrimary, fontSize: 13, minHeight: 72, padding: 12, textAlignVertical: "top" }, warningText: { color: glassPalette.amber, fontSize: 11, lineHeight: 16 },
  topBar: { alignItems: "center", flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 }, titleBlock: { flex: 1 }, eyebrow: { color: glassPalette.cyan, fontSize: 10, fontWeight: "800", letterSpacing: 1.3 }, title: { color: glassSurface.textPrimary, fontSize: 23, fontWeight: "900", marginTop: 2 }, content: { gap: 14, padding: 16, paddingBottom: 40 }, heroCard: { paddingVertical: 20 }, heroKicker: { color: glassPalette.cyan, fontSize: 10, fontWeight: "900", letterSpacing: 1.5 }, heroTitle: { color: glassSurface.textPrimary, fontSize: 24, fontWeight: "900", lineHeight: 29, marginTop: 8 }, heroText: { color: glassSurface.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 8 }, sectionHeading: { alignItems: "flex-start", flexDirection: "row", gap: 10 }, headingCopy: { flex: 1 }, sectionTitle: { color: glassSurface.textPrimary, fontSize: 18, fontWeight: "900" }, sectionDescription: { color: glassSurface.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 3 }, personaRow: { gap: 10, paddingVertical: 4 }, personaCard: { minHeight: 170, padding: 14, width: 168 }, personaName: { color: glassSurface.textPrimary, fontSize: 20, fontWeight: "900", marginTop: 10 }, personaNiche: { fontSize: 12, fontWeight: "800", marginTop: 3 }, personaTone: { color: glassSurface.textSecondary, fontSize: 11, marginTop: 8 }, personaStatus: { color: glassSurface.textMuted, fontSize: 10, lineHeight: 14, marginTop: 12 }, formCard: { gap: 12 }, formHeader: { alignItems: "center", flexDirection: "row", gap: 10 }, detailTitle: { color: glassSurface.textPrimary, fontSize: 16, fontWeight: "900" }, detailText: { color: glassSurface.textSecondary, fontSize: 13, lineHeight: 20 }, disclosure: { color: glassPalette.cyan, fontSize: 11, lineHeight: 17 }, inputLabel: { color: glassSurface.textSecondary, fontSize: 11, fontWeight: "800", letterSpacing: 0.5 }, topicInput: { backgroundColor: `${glassSurface.border}55`, borderColor: glassSurface.border, borderRadius: 12, borderWidth: 1, color: glassSurface.textPrimary, fontSize: 14, minHeight: 86, padding: 12, textAlignVertical: "top" }, platformRow: { gap: 8 }, platformPill: { borderColor: glassSurface.border, borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 }, platformText: { color: glassSurface.textSecondary, fontSize: 11, fontWeight: "800" }, errorText: { color: glassPalette.red, fontSize: 12 }, resultBox: { backgroundColor: `${glassPalette.green}10`, borderColor: `${glassPalette.green}55`, borderRadius: 12, borderWidth: 1, gap: 8, padding: 12 }, resultHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" }, resultTitle: { color: glassPalette.green, fontSize: 14, fontWeight: "900" }, resultText: { color: glassSurface.textPrimary, fontSize: 14, lineHeight: 21 }, resultNote: { color: glassSurface.textMuted, fontSize: 10 }, featureCard: { gap: 16 }, featureHeader: { alignItems: "center", flexDirection: "row", gap: 12 }, featureTitle: { color: glassSurface.textPrimary, fontSize: 21, fontWeight: "900" }, featureSubtitle: { color: glassSurface.textSecondary, fontSize: 12, marginTop: 2 }, metricRow: { flexDirection: "row", gap: 8 }, metric: { backgroundColor: `${glassSurface.border}55`, borderRadius: 12, flex: 1, padding: 10 }, metricValue: { color: glassSurface.textPrimary, fontSize: 16, fontWeight: "900" }, metricLabel: { color: glassSurface.textMuted, fontSize: 10, marginTop: 3 },
});
