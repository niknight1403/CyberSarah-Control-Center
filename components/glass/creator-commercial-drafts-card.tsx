import { useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { Platform, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { CREATOR_DRAFT_KINDS, type CreatorDraftInput } from "@/lib/creator-commercial-drafts";
import { INFLUENCER_PERSONAS } from "@/lib/influencer-persona-logic";
import { trpc } from "@/lib/trpc";
import { CREATOR_REQUEST_TIMEOUT, creatorMutationOptions, creatorQueryOptions } from "@/lib/creator-request-deadline";
import { GlassCard, GlowButton } from "./glass-primitives";

const kinds: Record<CreatorDraftInput["kind"], string> = {
  "persona-positioning": "Persona-Positionierung", "brand-pitch": "Kooperationspitch", "media-kit": "Media Kit",
  "affiliate-placement": "Affiliate-Integration", "ugc-package": "UGC-Paket", "subscription-teaser": "Abo-Teaser",
  "short-video": "Kurzvideo", carousel: "Carousel", "social-post": "Social-Post", "campaign-series": "Kampagnenserie",
};
const platforms = ["instagram", "tiktok", "linkedin", "x", "threads", "bluesky"] as const;
const draftState: Record<string, string> = {
  DRAFT: "In Erstellung", SCORED: "Geprüft", AWAITING_APPROVAL: "Freigabe erforderlich", APPROVED: "Freigegeben",
  EXPORTED: "Exportiert", REJECTED: "Abgelehnt", FAILED: "Fehlgeschlagen",
};

function Field({ label, value, change, multiline = false, maxLength }: {
  label: string; value: string; change: (value: string) => void; multiline?: boolean; maxLength: number;
}) {
  return <View style={s.body}><Text style={s.copy}>{label}</Text><TextInput
    accessibilityLabel={label} value={value} onChangeText={change} maxLength={maxLength} multiline={multiline} style={s.input} /></View>;
}

export function CreatorCommercialDraftsCard() {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<"kind" | "persona" | "platform" | null>(null);
  const [kind, setKind] = useState<CreatorDraftInput["kind"]>("brand-pitch");
  const [personaId, setPersona] = useState<CreatorDraftInput["personaId"]>("mira");
  const [platform, setPlatform] = useState<CreatorDraftInput["platform"]>("linkedin");
  const [audience, setAudience] = useState("");
  const [goal, setGoal] = useState("");
  const [brief, setBrief] = useState("");
  const [offer, setOffer] = useState("");
  const [facts, setFacts] = useState("");
  const [exportText, setExportText] = useState("");
  const [exportFailed, setExportFailed] = useState(false);
  const previous = useRef<{ key: string; id: string } | null>(null);
  const utils = trpc.useUtils();
  const list = trpc.creatorCommercialDrafts.list.useQuery({ limit: 10 }, { ...creatorQueryOptions, enabled: open });
  const refresh = () => { void utils.creatorCommercialDrafts.list.invalidate(); };
  const generate = trpc.creatorCommercialDrafts.generate.useMutation({
    ...creatorMutationOptions,
    onSuccess: (row) => { if (row.status === "FAILED") previous.current = null; },
    onSettled: refresh,
  });
  const transition = trpc.creatorCommercialDrafts.transition.useMutation({
    ...creatorMutationOptions,
    onSuccess: (output) => {
      refresh();
      if ("exportText" in output && typeof output.exportText === "string") setExportText(output.exportText);
    },
  });
  const locked = generate.isPending || transition.isPending;
  const valid = audience.trim().length >= 3 && goal.trim().length >= 3 && brief.trim().length >= 15
    && (!offer.trim() || offer.trim().length >= 3);
  const newDraft = () => {
    const input = {
      kind, personaId, platform, audience: audience.trim(), goal: goal.trim(), brief: brief.trim(),
      offer: offer.trim() || undefined, verifiedFacts: facts.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 8),
    };
    const key = JSON.stringify(input);
    if (previous.current?.key !== key) previous.current = { key, id: randomUUID() };
    generate.mutate({ ...input, requestId: previous.current!.id });
  };
  const exportLocally = async () => {
    setExportFailed(false);
    try {
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([exportText], { type: "text/plain;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "cybersarah-creator-entwurf.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        await Share.share({ message: exportText, title: "CyberSarah Creator-Entwurf" });
      }
    } catch { setExportFailed(true); }
  };
  return <GlassCard accent="cyan" style={s.card}>
    <Text style={s.title}>Creator-Entwurfsstudio</Text>
    <Text style={s.copy}>Entwürfe prüfen, freigeben und lokal exportieren. Kein Versand, Posting oder Kauf.</Text>
    <GlowButton label={open ? "Entwurfsstudio schließen" : "Entwurfsstudio öffnen"} accent="cyan" variant="secondary" onPress={() => setOpen(!open)} />
    {open && <View style={s.body}>
      <GlowButton label={`Typ: ${kinds[kind]}`} accent="cyan" variant="secondary" onPress={() => setExpanded(expanded === "kind" ? null : "kind")} />
      {expanded === "kind" && CREATOR_DRAFT_KINDS.map((value) => <GlowButton key={value} label={kinds[value]} accent="cyan" variant="secondary"
        onPress={() => { setKind(value); setExpanded(null); }} />)}
      <GlowButton label={`Persona: ${INFLUENCER_PERSONAS.find((p) => p.id === personaId)?.name ?? personaId}`} accent="cyan" variant="secondary"
        onPress={() => setExpanded(expanded === "persona" ? null : "persona")} />
      {expanded === "persona" && INFLUENCER_PERSONAS.map((value) => <GlowButton key={value.id} label={value.name} accent="cyan"
        variant="secondary" onPress={() => { setPersona(value.id); setExpanded(null); }} />)}
      <GlowButton label={`Plattform: ${platform}`} accent="cyan" variant="secondary" onPress={() => setExpanded(expanded === "platform" ? null : "platform")} />
      {expanded === "platform" && platforms.map((value) => <GlowButton key={value} label={value} accent="cyan" variant="secondary"
        onPress={() => { setPlatform(value); setExpanded(null); }} />)}
      <Field label="Zielgruppe" value={audience} change={setAudience} maxLength={300} />
      <Field label="Kampagnenziel" value={goal} change={setGoal} maxLength={300} />
      <Field label="Briefing" value={brief} change={setBrief} maxLength={2500} multiline />
      <Field label="Angebot (optional)" value={offer} change={setOffer} maxLength={300} />
      <Field label="Belegte Angaben (optional, je eine pro Zeile)" value={facts} change={setFacts} maxLength={2400} multiline />
      <GlowButton label={generate.isPending ? "Entwurf wird erstellt …" : "Entwurf erstellen"} accent="cyan" onPress={newDraft} disabled={locked || !valid} />
      {generate.isError && <Text style={s.warning} accessibilityRole="alert">{generate.error.message === CREATOR_REQUEST_TIMEOUT ? "Zeitlimit erreicht. Lade die Liste neu, bevor du denselben Auftrag erneut sendest." : "Entwurf konnte nicht erstellt werden. Prüfe Briefing und Modellroute und versuche es erneut."}</Text>}
      {transition.isError && <Text style={s.warning} accessibilityRole="alert">Status konnte nicht geändert werden. Lade die Liste neu.</Text>}
      {list.isPending && !list.isError && <Text style={s.copy} accessibilityRole="progressbar">Entwürfe werden geladen …</Text>}
      {list.isError && <>
        <Text style={s.warning} accessibilityRole="alert">Entwürfe konnten nicht geladen werden.{list.data ? " Zuletzt geladener Stand." : ""}</Text>
        <GlowButton label="Entwürfe erneut laden" variant="secondary" accent="cyan" onPress={() => void list.refetch()} disabled={list.isFetching} />
      </>}
      {list.data?.length === 0 && <Text style={s.copy}>Noch keine Entwürfe. Erstelle oben deinen ersten.</Text>}
      {list.data?.map((row) => <View key={row.id} style={s.item}>
        <Text style={s.title}>{row.draft?.title ?? kinds[row.kind]}</Text>
        <Text style={s.copy}>{draftState[row.status] ?? row.status}</Text>
        {row.draft && <Text selectable style={s.copy}>{row.draft.body}{"\n\n"}CTA: {row.draft.cta}{"\n"}{row.draft.hooks.join("\n")}{"\n"}{row.draft.disclosure}</Text>}
        {row.status === "FAILED" && <Text style={s.warning}>Kein veröffentlichungsfähiger Entwurf. Prüfe Angaben und Modellroute.</Text>}
        {row.status === "AWAITING_APPROVAL" && <>
          <GlowButton label="Entwurf freigeben" accent="cyan" disabled={locked || list.isError} onPress={() => transition.mutate({ id: row.id, action: "approve" })} />
          <GlowButton label="Entwurf ablehnen" accent="cyan" variant="secondary" disabled={locked || list.isError} onPress={() => transition.mutate({ id: row.id, action: "reject" })} />
        </>}
        {(row.status === "APPROVED" || row.status === "EXPORTED") && <GlowButton label="Export vorbereiten" accent="cyan" variant="secondary"
          disabled={locked || list.isError} onPress={() => transition.mutate({ id: row.id, action: "export" })} />}
      </View>)}
      {!!exportText && <View style={s.item}>
        <Text selectable style={s.copy}>{exportText}</Text>
        <GlowButton label="Text lokal speichern oder teilen" accent="cyan" variant="secondary" onPress={() => void exportLocally()} />
        {exportFailed && <Text style={s.warning} accessibilityRole="alert">Export nicht verfügbar. Der Text kann oben kopiert werden.</Text>}
      </View>}
    </View>}
  </GlassCard>;
}

const s = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  body: { gap: 10 },
  item: { borderWidth: 1, borderColor: "#4D6383", borderRadius: 9, padding: 12, gap: 9 },
  title: { color: "#F1F7FF", fontWeight: "700", fontSize: 16 },
  copy: { color: "#C2CDDF", fontSize: 13, lineHeight: 19 },
  warning: { color: "#FCCC85", fontSize: 13, lineHeight: 19 },
  input: { borderWidth: 1, borderColor: "#4D6383", borderRadius: 9, padding: 10, color: "#F1F7FF", minHeight: 44, backgroundColor: "#0D1423" },
});
