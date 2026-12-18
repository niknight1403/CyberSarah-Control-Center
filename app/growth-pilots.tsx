import { AI_INFLUENZA_GROWTH_PILOT } from "@/lib/ai-influenza-team-logic";
import type { growthPilots } from "@/drizzle/schema";
import { useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ScreenContainer } from "@/components/screen-container";
import { GlassCard, GlowButton } from "@/components/glass/glass-primitives";
import { estimateGrowthOffer, GROWTH_TRANSITIONS } from "@/lib/service-sales-logic";
import { trpc } from "@/lib/trpc";

const euro = (value: number | null | undefined) => value == null ? "offen" :
  new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value / 100);
const labels: Record<string, string> = {
  inquiry: "Anfrage", qualified: "Qualifiziert", proposal: "Angebot bestätigt", invoiced: "Rechnung offen",
  paid: "Bezahlt", in_delivery: "In Lieferung", accepted: "Abgenommen",
};
const nextLabels: Record<string, string> = {
  qualified: "Anfrage qualifizieren", proposal: "Kundenzusage zum Angebot dokumentieren",
  in_delivery: "Lieferung starten", accepted: "Kundenabnahme dokumentieren",
};

export default function GrowthPilotsScreen() {
  const account = trpc.account.me.useQuery(undefined, { retry: false });
  const admin = account.data?.role === "admin";
  const pilots = trpc.serviceSales.pilots.useQuery(undefined, { enabled: admin });
  const inquiries = trpc.aiInfluenzaTeam.introRequests.useQuery({ limit: 100 }, { enabled: admin });
  const mail = trpc.serviceSales.mailStatus.useQuery(undefined, { enabled: admin, refetchInterval: 30000 });
  const [selected, setSelected] = useState<number>();
  const [selectedInquiry, setSelectedInquiry] = useState<number>();
  const [industry, setIndustry] = useState("");
  const [source, setSource] = useState("");
  const [channel, setChannel] = useState("");
  const [campaign, setCampaign] = useState("");
  const [message, setMessage] = useState("");
  const pilot = pilots.data?.find(row => row.id === selected);
  const create = trpc.serviceSales.importInquiry.useMutation();
  const imported = new Set(pilots.data?.map(row => row.requestKey));

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Growth-Piloten</Text>
        {account.isLoading && <Text style={styles.text}>Zugang wird geprüft …</Text>}
        {!account.isLoading && !admin && <Text style={styles.text}>Dieser Bereich erfordert einen Admin-Zugang.</Text>}
        {admin && <>
          {pilots.error && <Text style={styles.error}>{pilots.error.message}</Text>}
          {pilots.data?.map(row => <GlowButton key={row.id} accent={selected === row.id ? "cyan" : "magenta"}
            label={`${row.company} · ${labels[row.status] ?? row.status}`} onPress={() => setSelected(row.id)} />)}
          {pilot && <PilotActions key={pilot.id} pilot={pilot} refresh={async () => { await pilots.refetch(); }} />}
          <GlassCard accent="cyan">
            <Text style={styles.heading}>Growth-Anfrage übernehmen</Text>
            {inquiries.error && <Text style={styles.error}>{inquiries.error.message}</Text>}
            {inquiries.data?.requests.filter(row => row.packageId === "growth" && !imported.has(`intro:${row.id}`)).map(row =>
              <GlowButton key={row.id} accent={selectedInquiry === Number(row.id) ? "cyan" : "magenta"}
                label={`${row.company || row.name}${row.persona ? ` · ${row.persona}` : ""}`}
                onPress={() => { setSelectedInquiry(Number(row.id)); setSource(row.persona ?? ""); }} />)}
            <Field label="Branche" value={industry} set={setIndustry} />
            <Field label="Akquisequelle" value={source} set={setSource} />
            <Field label="Ansprachekanal" value={channel} set={setChannel} />
            <Field label="Kampagne (optional)" value={campaign} set={setCampaign} />
            <GlowButton label="Pilot anlegen" disabled={!selectedInquiry || !industry.trim() || !source.trim() || !channel.trim() || create.isPending}
              onPress={() => {
                if (!selectedInquiry) return;
                setMessage("");
                void create.mutateAsync({ requestId: selectedInquiry, industry, leadSource: source, outreachChannel: channel,
                  campaign: campaign.trim() || undefined }).then(async row => {
                  setSelected(row.id); setSelectedInquiry(undefined); await pilots.refetch();
                }).catch(error => setMessage(error.message));
              }} />
            {message && <Text style={styles.error}>{message}</Text>}
          </GlassCard>
          <GlassCard accent="cyan">
            <Text style={styles.heading}>Letzte Kundenmails</Text>
            {mail.error && <Text style={styles.error}>{mail.error.message}</Text>}
            {mail.data?.slice(0, 12).map(row => <Text key={row.key} style={styles.text}>{row.key} · {row.status} · {row.attempts} Versuche</Text>)}
          </GlassCard>
        </>}
      </ScrollView>
    </ScreenContainer>
  );
}

type Pilot = typeof growthPilots.$inferSelect;

function PilotActions({ pilot, refresh }: { pilot: Pilot; refresh: () => Promise<void> }) {
  const economics = trpc.serviceSales.economics.useQuery({ id: pilot.id });
  const advance = trpc.serviceSales.advance.useMutation();
  const issue = trpc.serviceSales.issueInvoice.useMutation();
  const save = trpc.serviceSales.saveDelivery.useMutation();
  const link = trpc.serviceSales.linkStarter.useMutation();
  const [evidence, setEvidence] = useState("");
  const [minutes, setMinutes] = useState(pilot.deliveryMinutes?.toString() ?? "");
  const [production, setProduction] = useState(pilot.deliveryCostCents?.toString() ?? "");
  const [tools, setTools] = useState(pilot.toolCostCents?.toString() ?? "");
  const [notes, setNotes] = useState(pilot.deliveryNotes ?? "");
  const [order, setOrder] = useState("");
  const [confirmInvoice, setConfirmInvoice] = useState(false);
  const [message, setMessage] = useState("");
  const busy = advance.isPending || issue.isPending || save.isPending || link.isPending;
  const next = GROWTH_TRANSITIONS[pilot.status as keyof typeof GROWTH_TRANSITIONS];
  const run = (action: () => Promise<unknown>) => {
    setMessage("");
    void action().then(async () => { await refresh(); await economics.refetch(); }).catch(error => setMessage(error.message));
  };
  return <GlassCard accent="cyan">
    <Text style={styles.heading}>{pilot.company} · {labels[pilot.status]}</Text>
    <Text style={styles.text}>{pilot.industry} · {pilot.leadSource} · {pilot.outreachChannel}</Text>
    {pilot.invoicePdf && <GlowButton label="Rechnungs-PDF öffnen" onPress={() => { void Linking.openURL(pilot.invoicePdf!).catch(error => setMessage(error.message)); }} />}
    {pilot.status === "proposal" && <>
      <GrowthMarginPreview />
      <GlowButton
      label={confirmInvoice ? `Bestätigen und Rechnung über ${euro(AI_INFLUENZA_GROWTH_PILOT.priceCents)} erstellen` : "Einmalrechnung vorbereiten"}
      disabled={busy} onPress={() => confirmInvoice ? run(() => issue.mutateAsync({ id: pilot.id, approved: true })) : setConfirmInvoice(true)} />
    </>}
    {["paid", "in_delivery", "accepted"].includes(pilot.status) && <>
      <Field label="Arbeitszeit in Minuten" value={minutes} set={setMinutes} numeric />
      <Field label="Produktionskosten in Cent" value={production} set={setProduction} numeric />
      <Field label="API- und Toolkosten in Cent" value={tools} set={setTools} numeric />
      <Field label="Liefernotizen" value={notes} set={setNotes} />
      {(["pending", "interested", "declined"] as const).map((renewalStatus, index) => <GlowButton key={renewalStatus}
        label={["Aufwand speichern · Folge offen", "Aufwand speichern · Interesse", "Aufwand speichern · Abgelehnt"][index]}
        disabled={busy || ![minutes, production, tools].every(value => /^\d+$/.test(value))}
        onPress={() => run(() => save.mutateAsync({ id: pilot.id, deliveryMinutes: Number(minutes),
          deliveryCostCents: Number(production), toolCostCents: Number(tools), deliveryNotes: notes, renewalStatus }))} />)}
    </>}
    {next === "accepted" && <Field label="Abnahmenachweis (Ticket oder Freigabevermerk)" value={evidence} set={setEvidence} />}
    {next && <GlowButton label={nextLabels[next]} disabled={busy || (next === "accepted" && !evidence.trim())}
      onPress={() => run(() => advance.mutateAsync({ id: pilot.id, status: next, evidence: evidence.trim() || undefined }))} />}
    {pilot.acceptedAt && <Text style={styles.text}>Abnahme am {new Date(pilot.acceptedAt).toLocaleDateString("de-DE")} · {pilot.acceptanceEvidence}</Text>}
    {pilot.status === "accepted" && !pilot.convertedToStarterAt && <>
      <Field label="Bezahlte Starter-Auftrags-ID" value={order} set={setOrder} />
      <GlowButton label="Starter-Abschluss zuordnen" disabled={busy || !order.trim()}
        onPress={() => run(() => link.mutateAsync({ id: pilot.id, orderId: order }))} />
    </>}
    {pilot.convertedToStarterAt && <Text style={styles.text}>Starter seit {new Date(pilot.convertedToStarterAt).toLocaleDateString("de-DE")}</Text>}
    {economics.error && <Text style={styles.error}>{economics.error.message}</Text>}
    {economics.data && <Text style={styles.text}>
      Zahlung {euro(economics.data.grossCents)} · Erstattungen {euro(economics.data.refundedCents)}{"\n"}
      Deckungsbeitrag {euro(economics.data.contributionCents)} · nach Rücklage {euro(economics.data.afterReserveCents)}{"\n"}
      Gebührenquelle {economics.data.feeSource}
    </Text>}
    {message && <Text style={styles.error}>{message}</Text>}
  </GlassCard>;
}

function GrowthMarginPreview() {
  const [cost, setCost] = useState("");
  const [fixed, setFixed] = useState("");
  const [fee, setFee] = useState("");
  const [vat, setVat] = useState("");
  const [margin, setMargin] = useState("");
  const complete = [cost, fixed, fee, vat, margin].every(value => /^\d+$/.test(value));
  const result = complete ? estimateGrowthOffer({
    grossCents: AI_INFLUENZA_GROWTH_PILOT.priceCents, costsCents: Number(cost), fixedFeeCents: Number(fixed),
    feeBps: Number(fee), vatBps: Number(vat), marginBps: Number(margin),
  }) : null;
  return <View style={styles.field}>
    <Text style={styles.heading}>Mindestpreis und Marge</Text>
    <Text style={styles.text}>Vorschau mit deinen Annahmen. 100 Basispunkte entsprechen 1 Prozent. Gib 0 ein, wenn eine Gebühr oder der USt-Satz tatsächlich null ist.</Text>
    <Field label="Geplante Gesamtkosten in Cent (inkl. Arbeitszeit)" value={cost} set={setCost} numeric />
    <Field label="Feste Zahlungsgebühr in Cent" value={fixed} set={setFixed} numeric />
    <Field label="Variable Zahlungsgebühr in Basispunkten" value={fee} set={setFee} numeric />
    <Field label="USt-Satz in Basispunkten" value={vat} set={setVat} numeric />
    <Field label="Zielmarge auf Nettoerlös in Basispunkten" value={margin} set={setMargin} numeric />
    {complete && !result && <Text style={styles.error}>Beträge oder Sätze liegen außerhalb des unterstützten Kalkulationsbereichs.</Text>}
    {result && <>
      <Text style={styles.text}>Mindestpreis brutto {euro(result.minimumGrossCents)}</Text>
      <Text style={result.meetsTarget ? styles.text : styles.error}>
        Bei {euro(AI_INFLUENZA_GROWTH_PILOT.priceCents)} brutto: Beitrag {euro(result.contributionCents)} · Marge {result.marginPercent?.toFixed(2)} % · {result.meetsTarget ? "Ziel erreicht" : "Ziel unterschritten"}
      </Text>
    </>}
  </View>;
}

function Field({ label, value, set, numeric }: { label: string; value: string; set: (value: string) => void; numeric?: boolean }) {
  return <View style={styles.field}>
    <Text style={styles.text}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={set} style={styles.input} keyboardType={numeric ? "number-pad" : "default"} />
  </View>;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 48 },
  title: { color: "#f3f5ff", fontSize: 28, fontWeight: "700" },
  heading: { color: "#f3f5ff", fontSize: 18, fontWeight: "600", marginBottom: 8 },
  text: { color: "#e1e6f4", marginVertical: 4 },
  error: { color: "#fda4af", marginVertical: 4 },
  field: { marginVertical: 5 },
  input: { borderWidth: 1, borderColor: "#697692", color: "#fff", borderRadius: 8, minHeight: 44, padding: 9 },
});
