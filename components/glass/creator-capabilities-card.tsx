import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { trpc } from "@/lib/trpc";
import { CREATOR_REQUEST_TIMEOUT, creatorMutationOptions, creatorQueryOptions } from "@/lib/creator-request-deadline";
import { GlassCard, GlowButton } from "./glass-primitives";

type ActivateInput = Parameters<ReturnType<typeof trpc.creatorCapabilities.activate.useMutation>["mutate"]>[0];
type ExecuteInput = Parameters<ReturnType<typeof trpc.creatorCapabilities.execute.useMutation>["mutate"]>[0];

const fieldsByTool = {
  "asset-builder": [["brief", "Briefing"], ["persona", "Persona"], ["audience", "Zielgruppe"], ["platforms", "Plattformen, durch Komma getrennt"], ["objective", "Ziel: reach, affinity oder conversion"]],
  "brand-pitch": [["brand", "Marke"], ["persona", "Persona"], ["audience", "Zielgruppe"], ["fit", "Warum passt die Marke?"], ["deliverables", "Lieferumfang, durch Komma getrennt"], ["rights", "Nutzungsrechte"]],
  "attribution-link": [["destination", "HTTPS-Ziel"], ["platform", "Plattform"], ["campaign", "Kampagne"], ["asset", "Beitragskennung"]],
  "signal-scorer": [["topic", "Thema"], ["platform", "Plattform"], ["sourceRef", "Quellenbezug"], ["provenance", "Datenherkunft: observed oder paper"], ["relevance", "Relevanz (0–1)"], ["saturation", "Sättigung (0–1)"], ["conversionFit", "Angebotsbezug (0–1)"], ["ageHours", "Alter in Stunden"]],
} as const;
type ToolId = keyof typeof fieldsByTool;
const arrayFields = new Set(["platforms", "deliverables"]);
const numericFields = new Set(["relevance", "saturation", "conversionFit", "ageHours"]);

const errors: Record<string, string> = {
  [CREATOR_REQUEST_TIMEOUT]: "Zeitlimit erreicht. Lade die aktuelle Fassung, bevor du den Vorgang wiederholst.",
  CONFLICT: "Der Katalog wurde geändert. Lade die aktuelle Fassung und prüfe deine Änderungen erneut.",
  HEALTH_CHECK_FAILED: "Die Kompatibilitätsprüfung ist fehlgeschlagen. Die bisherige Fassung bleibt aktiv.",
  INVALID_MANIFEST: "Das Manifest enthält ungültige Einträge oder Versionsangaben.",
  STORAGE_UNAVAILABLE: "Der Katalogspeicher ist vorübergehend nicht erreichbar.",
  NO_ROLLBACK: "Es gibt keine zuvor aktivierte Fassung.",
  PACK_NOT_FOUND: "Das Pack ist in dieser Fassung nicht verfügbar.",
  PACK_DISABLED: "Dieses Pack ist deaktiviert.",
  TOOL_NOT_IN_PACK: "Das Werkzeug ist in diesem Pack nicht verfügbar.",
  INVALID_DESTINATION: "Diese Zieladresse ist nicht zulässig.",
  BRIEF_TOO_LONG: "Kürze dein Briefing für dieses Pack.",
  STALE_GENERATION: "Die Fassung ist nicht mehr aktuell. Lade den Katalog erneut.",
};

const messageFor = (message?: string) =>
  (message && errors[message]) || "Die Anfrage ist fehlgeschlagen. Bitte erneut versuchen.";

export function CreatorCapabilitiesCard() {
  const [open, setOpen] = useState(false);
  const [staging, setStaging] = useState<{ generation: number; json: string } | null>(null);
  const [packId, setPackId] = useState("");
  const [toolId, setToolId] = useState<ToolId | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const catalog = trpc.creatorCapabilities.list.useQuery(undefined, { ...creatorQueryOptions, enabled: open });
  const changed = () => { setStaging(null); void utils.creatorCapabilities.list.invalidate(); };
  const activate = trpc.creatorCapabilities.activate.useMutation({ ...creatorMutationOptions, onSuccess: changed });
  const rollback = trpc.creatorCapabilities.rollback.useMutation({ ...creatorMutationOptions, onSuccess: changed });
  const execute = trpc.creatorCapabilities.execute.useMutation(creatorMutationOptions);
  const busy = activate.isPending || rollback.isPending || execute.isPending;
  const pack = catalog.data?.catalog.packs.find((entry) => entry.id === packId && entry.enabled);
  const selectedFields = toolId ? fieldsByTool[toolId] : [];
  const submitTool = () => {
    if (!catalog.data || !pack || !toolId || !pack.toolIds.includes(toolId)) return;
    const params = Object.fromEntries(selectedFields.map(([key]) => {
      const value = (form[key] ?? "").trim();
      return [key, arrayFields.has(key) ? value.split(",").map((part) => part.trim()).filter(Boolean)
        : numericFields.has(key) ? Number(value.replace(",", ".")) : value];
    }));
    execute.mutate({
      packId, expectedGeneration: catalog.data.generation, tool: { toolId, ...params } as ExecuteInput["tool"],
    });
  };

  function parse(text: string): unknown {
    if (text.length > 65536) throw new Error("Die Eingabe ist größer als 64 KiB.");
    try { return JSON.parse(text); } catch { throw new Error("Die Eingabe ist kein gültiges JSON."); }
  }

  return <GlassCard accent="cyan" style={s.card}>
    <Text style={s.title}>Creator-Werkzeuge</Text>
    <Text style={s.copy}>Packs, Kataloge und Plugins verwalten. Werkzeuge erzeugen Vorschauen und lösen keine Veröffentlichung aus.</Text>
    <GlowButton label={open ? "Werkzeuge schließen" : "Werkzeuge und Packs öffnen"} accent="cyan" variant="secondary" onPress={() => setOpen(!open)} />
    {open && <View style={s.body}>
      {catalog.isPending && !catalog.isError && <Text style={s.copy} accessibilityRole="progressbar">Katalog wird geladen …</Text>}
      {catalog.isError && <View style={s.body}>
        <Text style={s.warning} accessibilityRole="alert">{messageFor(catalog.error.message)}{catalog.data ? " Angezeigt wird die zuletzt geladene Fassung." : ""}</Text>
        <GlowButton label="Katalog erneut laden" onPress={() => void catalog.refetch()} accent="cyan" variant="secondary" disabled={catalog.isFetching} />
      </View>}
      {catalog.data && <View style={s.body}>
        <Text style={s.copy}>Aktive Fassung · Stand {catalog.data.generation}</Text>
        {catalog.data.catalog.packs.map((entry) => <GlowButton key={entry.id} accent="cyan" variant={packId === entry.id ? "primary" : "secondary"}
          label={entry.enabled ? entry.title : `${entry.title} (deaktiviert)`} disabled={!entry.enabled || busy || catalog.isError}
          onPress={() => { setPackId(entry.id); setToolId(null); setForm({}); execute.reset(); }} />)}
        <Text style={s.copy}>Kataloge: {catalog.data.catalog.catalogs.map((entry) => entry.title).join(" · ")}</Text>
        <Text style={s.copy}>Plugins: {catalog.data.catalog.plugins.map((entry) => `${entry.id} (${entry.enabled ? "aktiv" : "aus"})`).join(" · ") || "keine"}</Text>
        <GlowButton label="Manifest bearbeiten" accent="cyan" variant="secondary" disabled={busy || catalog.isError} onPress={() => {
          if (!catalog.data) return;
          setNotice(null);
          setStaging({ generation: catalog.data.generation, json: JSON.stringify({ ...catalog.data.active, revision: catalog.data.latestRevision + 1 }, null, 2) });
        }} />
        {staging && <>
          <TextInput style={s.input} accessibilityLabel="Packs, Kataloge und Plugins als JSON" multiline autoCorrect={false} autoCapitalize="none" maxLength={65536}
            value={staging.json} onChangeText={(json) => setStaging({ ...staging, json })} />
          <GlowButton label="Validieren und aktivieren" accent="cyan" disabled={busy || catalog.isError} onPress={() => {
            setNotice(null);
            try {
              activate.mutate({ manifest: parse(staging.json) as ActivateInput["manifest"], expectedGeneration: staging.generation });
            } catch (error) { setNotice((error as Error).message); }
          }} />
          <GlowButton label="Bearbeitung verwerfen" accent="cyan" variant="secondary" onPress={() => setStaging(null)} />
        </>}
        {catalog.data.previous && <GlowButton label="Vorherige Fassung wiederherstellen" accent="cyan" variant="secondary" disabled={busy || catalog.isError}
          onPress={() => { if (catalog.data) rollback.mutate({ expectedGeneration: catalog.data.generation }); }} />}
        <Text style={s.title}>Werkzeugvorschau</Text>
        {!pack && <Text style={s.copy}>Wähle oben ein aktives Pack aus.</Text>}
        {pack && catalog.data.catalog.tools.filter((entry) => pack.toolIds.includes(entry.id)).map((entry) =>
          <GlowButton key={entry.id} label={entry.title} variant="secondary" accent="cyan" disabled={busy || catalog.isError}
            onPress={() => { setToolId(entry.id); setForm({}); execute.reset(); }} />)}
        {selectedFields.map(([key, label]) => <View key={key} style={s.body}>
          <Text style={s.copy}>{label}</Text>
          <TextInput style={s.input} accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} maxLength={2048}
            multiline={["brief", "fit", "rights"].includes(key)} value={form[key] ?? ""}
            onChangeText={(value) => setForm((previous) => ({ ...previous, [key]: value }))} />
        </View>)}
        {toolId && <GlowButton label="Vorschau erzeugen" accent="cyan" onPress={submitTool}
          disabled={busy || catalog.isError || selectedFields.some(([key]) => !form[key]?.trim())} />}
        {execute.data?.ok === true && <Text selectable style={s.code}>{JSON.stringify(execute.data, null, 2)}</Text>}
        {execute.data?.ok === false && <Text style={s.warning} accessibilityRole="alert">{messageFor(execute.data.code)}</Text>}
        {activate.isSuccess && <Text style={s.copy}>Fassung geprüft und aktiviert.</Text>}
        {rollback.isSuccess && <Text style={s.copy}>Vorherige Fassung wiederhergestellt.</Text>}
      </View>}
      {[notice, activate.error && messageFor(activate.error.message), rollback.error && messageFor(rollback.error.message), execute.error && messageFor(execute.error.message)]
        .filter((entry): entry is string => !!entry).map((entry, index) => <Text key={index} style={s.warning} accessibilityRole="alert">{entry}</Text>)}
    </View>}
  </GlassCard>;
}

const s = StyleSheet.create({
  card: { padding: 14, gap: 10 },
  body: { gap: 10 },
  title: { color: "#F1F7FF", fontWeight: "700", fontSize: 16 },
  copy: { color: "#C2CDDF", fontSize: 13, lineHeight: 19 },
  warning: { color: "#FCCC85", fontSize: 13, lineHeight: 19 },
  code: { color: "#C2CDDF", fontSize: 12, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: "#4D6383", borderRadius: 9, padding: 10, color: "#F1F7FF", minHeight: 44, backgroundColor: "#0D1423" },
});
