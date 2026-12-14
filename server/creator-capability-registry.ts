import { z } from "zod";

const idSchema = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(64);
const titleSchema = z.string().trim().min(1).max(100);
const textSchema = z.string().trim().min(1).max(600);
const campaignSchema = z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u);
export const CREATOR_PLATFORMS = ["instagram", "tiktok", "linkedin", "x", "threads"] as const;
const platformSchema = z.enum(CREATOR_PLATFORMS);
const toolIdSchema = z.enum(["signal-scorer", "asset-builder", "attribution-link", "brand-pitch"]);
const pluginIdSchema = z.enum(["synthetic-disclosure", "brief-safety", "signal-floor", "signal-provenance"]);
const emptyConfig = z.strictObject({});
export const creatorPluginConfigSchema = z.discriminatedUnion("id", [
  z.strictObject({ id: z.literal("synthetic-disclosure"), enabled: z.boolean(), config: emptyConfig }),
  z.strictObject({ id: z.literal("brief-safety"), enabled: z.boolean(), config: z.strictObject({ maxBriefLength: z.number().int().min(100).max(1200) }) }),
  z.strictObject({ id: z.literal("signal-floor"), enabled: z.boolean(), config: z.strictObject({ minimumScore: z.number().int().min(0).max(100) }) }),
  z.strictObject({ id: z.literal("signal-provenance"), enabled: z.boolean(), config: emptyConfig }),
]);
const catalogSchema = z.strictObject({
  id: idSchema, title: titleSchema,
  entries: z.array(z.strictObject({ id: idSchema, title: titleSchema, body: textSchema })).min(1).max(30),
});
const packSchema = z.strictObject({
  id: idSchema, title: titleSchema, enabled: z.boolean(),
  catalogIds: z.array(idSchema).max(20),
  toolIds: z.array(toolIdSchema).min(1).max(4),
  pluginIds: z.array(pluginIdSchema).max(4),
});

export const creatorCapabilityManifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  revision: z.number().int().positive(),
  catalogs: z.array(catalogSchema).min(1).max(20),
  packs: z.array(packSchema).min(1).max(20),
  plugins: z.array(creatorPluginConfigSchema).max(4),
}).superRefine((value, ctx) => {
  function unique(values: readonly string[], path: (string | number)[]) {
    if (new Set(values).size !== values.length) ctx.addIssue({ code: "custom", path, message: "Duplicate IDs" });
  }
  const catalogIds = value.catalogs.map((catalog) => catalog.id);
  const pluginIds = value.plugins.map((plugin) => plugin.id);
  unique(catalogIds, ["catalogs"]);
  unique(pluginIds, ["plugins"]);
  unique(value.packs.map((pack) => pack.id), ["packs"]);
  value.catalogs.forEach((catalog, i) => unique(catalog.entries.map((entry) => entry.id), ["catalogs", i, "entries"]));
  value.packs.forEach((pack, i) => {
    unique(pack.catalogIds, ["packs", i, "catalogIds"]);
    unique(pack.toolIds, ["packs", i, "toolIds"]);
    unique(pack.pluginIds, ["packs", i, "pluginIds"]);
    if (pack.catalogIds.some((id) => !catalogIds.includes(id))) ctx.addIssue({ code: "custom", path: ["packs", i, "catalogIds"], message: "Unknown catalog" });
    if (pack.pluginIds.some((id) => !pluginIds.includes(id))) ctx.addIssue({ code: "custom", path: ["packs", i, "pluginIds"], message: "Missing plugin configuration" });
    if (pack.toolIds.includes("asset-builder") && pack.catalogIds.length === 0) ctx.addIssue({ code: "custom", path: ["packs", i, "catalogIds"], message: "Asset Builder requires a catalog" });
  });
});

export type CreatorCapabilityManifest = z.infer<typeof creatorCapabilityManifestSchema>;
type PluginConfig = z.infer<typeof creatorPluginConfigSchema>;
export type CreatorPluginId = z.infer<typeof pluginIdSchema>;
export type CreatorToolId = z.infer<typeof toolIdSchema>;
export type CreatorHook = "beforeGenerate" | "afterGenerate" | "onScore" | "onPublishReady" | "onSignalIngest";

export const DEFAULT_CREATOR_CAPABILITY_MANIFEST: CreatorCapabilityManifest = creatorCapabilityManifestSchema.parse({
  schemaVersion: 1, revision: 1,
  catalogs: [
    { id: "hooks-and-templates", title: "Hooks & Skript-Vorlagen", entries: [
      { id: "problem-demo", title: "Problembeweis", body: "Zeige erst einen konkreten Arbeitsmoment, danach den sichtbaren Vorher-/Nachher-Unterschied." },
      { id: "one-lesson", title: "Praxislektion", body: "Begrenze den Inhalt auf eine Frage und eine sofort umsetzbare Handlung." },
      { id: "evidence-first", title: "Beleg zuerst", body: "Verwende nur belegte Zahlen. Trenne Beobachtung, Schlussfolgerung und Testhypothese." },
      { id: "objection", title: "Einwand beantworten", body: "Nenne einen naheliegenden Einwand, erkläre eine Grenze und zeige eine Alternative." },
      { id: "teardown", title: "Mini-Analyse", body: "Analysiere genau ein Element, dessen Wirkung das Publikum selbst prüfen kann." },
      { id: "community", title: "Konkrete Rückfrage", body: "Bitte die Zielgruppe um ein Praxisbeispiel statt um ungefragte private Informationen." },
    ] },
    { id: "platform-formats", title: "Plattform-Formate", entries: [
      { id: "short-video", title: "Vertikales Kurzvideo", body: "Plane ersten Bildwechsel, Untertitel, einen sichtbaren Beleg und einen eindeutigen Abschluss." },
      { id: "carousel", title: "Carousel", body: "Eine Behauptung pro Slide; wenn der Beleg fehlt, formuliere sie als Frage oder Test." },
      { id: "text-thread", title: "Text & Thread", body: "Eröffne mit einer eigenständigen These; liefere den Kontext, bevor du nach Resonanz fragst." },
    ] },
    { id: "studio-posting", title: "Creator Publishing-Check", entries: [
      { id: "review", title: "Datei, Caption und Kennzeichnung", body: "Prüfe Datei und plattformspezifische Caption. Markiere virtuelle KI-Personas und kommerzielle Inhalte. Export ist keine Veröffentlichung." },
      { id: "silent-clip", title: "Stummer Kurzclip", body: "Der Clip muss ohne Ton verständlich sein. Prüfe Lesbarkeit und Zuschnitt in der Plattform-Vorschau." },
    ] },
    { id: "audience-and-offers", title: "Zielgruppen & Angebotslogik", entries: [
      { id: "solo-creators", title: "Solo-Creator", body: "Adressiere kurze Produktionszeiten und wiederverwendbare Vorlagen; teste zuerst ein klar abgegrenztes Format." },
      { id: "b2b-teams", title: "Kleine B2B-Teams", body: "Beschreibe Aufwand, Review-Rollen und belegbare Ergebnisse; nutze keine unfreigegebenen Kundennamen." },
      { id: "ugc-pilot", title: "UGC-Pilot", body: "Definiere Umfang, Revisionen, Liefertermin, Kanäle und Nutzungsrechte, bevor ein Preis angeboten wird." },
      { id: "sponsoring", title: "Sponsoring-Angebot", body: "Leite geplante Reichweite nicht als Garantie ab. Preis, Kennzeichnung und Freigabe bleiben getrennte Entscheidungen." },
    ] },
  ],
  packs: [
    { id: "ai-influencer-launch", title: "KI-Influencer Launch", enabled: true, catalogIds: ["hooks-and-templates", "platform-formats", "audience-and-offers"], toolIds: ["signal-scorer", "asset-builder", "attribution-link", "brand-pitch"], pluginIds: ["brief-safety", "synthetic-disclosure", "signal-provenance"] },
    { id: "creator-posting", title: "Creator Posting-Pack", enabled: true, catalogIds: ["studio-posting"], toolIds: ["asset-builder", "attribution-link"], pluginIds: ["brief-safety", "synthetic-disclosure"] },
    { id: "b2b-outreach", title: "B2B Outreach", enabled: true, catalogIds: ["audience-and-offers"], toolIds: ["brand-pitch", "attribution-link"], pluginIds: ["brief-safety", "synthetic-disclosure"] },
    { id: "high-retention-shortform", title: "Shortform und Retention", enabled: true, catalogIds: ["hooks-and-templates", "platform-formats"], toolIds: ["signal-scorer", "asset-builder"], pluginIds: ["brief-safety", "synthetic-disclosure", "signal-floor", "signal-provenance"] },
  ],
  plugins: [
    { id: "synthetic-disclosure", enabled: true, config: {} },
    { id: "brief-safety", enabled: true, config: { maxBriefLength: 900 } },
    { id: "signal-floor", enabled: true, config: { minimumScore: 60 } },
    { id: "signal-provenance", enabled: true, config: {} },
  ],
});

const assetInput = z.strictObject({
  toolId: z.literal("asset-builder"), brief: z.string().trim().min(12).max(1200), persona: titleSchema, audience: titleSchema,
  platforms: z.array(platformSchema).min(1).max(5), objective: z.enum(["reach", "affinity", "conversion"]),
});
const signalInput = z.strictObject({
  toolId: z.literal("signal-scorer"), topic: titleSchema, platform: platformSchema, sourceRef: titleSchema,
  provenance: z.enum(["observed", "paper"]), relevance: z.number().min(0).max(1),
  saturation: z.number().min(0).max(1), conversionFit: z.number().min(0).max(1), ageHours: z.number().min(0).max(8760),
});
const pitchInput = z.strictObject({
  toolId: z.literal("brand-pitch"), brand: titleSchema, persona: titleSchema, audience: titleSchema,
  fit: textSchema, deliverables: z.array(titleSchema).min(1).max(8), rights: textSchema,
});
const attributionInput = z.strictObject({
  toolId: z.literal("attribution-link"), destination: z.string().trim().min(8).max(2048), platform: platformSchema,
  campaign: campaignSchema, asset: campaignSchema,
});
export const creatorToolInputSchema = z.discriminatedUnion("toolId", [assetInput, signalInput, pitchInput, attributionInput]);
export type CreatorToolInput = z.infer<typeof creatorToolInputSchema>;

const TOOL_TITLES: Record<CreatorToolId, string> = {
  "asset-builder": "Multi-Format-Entwurfsstudio", "signal-scorer": "Signal- und Trend-Scoring",
  "brand-pitch": "Kooperationsentwurf", "attribution-link": "UTM-Link und Zuordnungsschlüssel",
};
const PLUGIN_HOOKS: Record<CreatorPluginId, readonly CreatorHook[]> = {
  "brief-safety": ["beforeGenerate"], "synthetic-disclosure": ["afterGenerate", "onPublishReady"],
  "signal-floor": ["onScore"], "signal-provenance": ["onSignalIngest"],
};

export function listCreatorCapabilities(manifest: CreatorCapabilityManifest) {
  return {
    ...manifest,
    tools: toolIdSchema.options.map((id) => ({ id, title: TOOL_TITLES[id] })),
    plugins: manifest.plugins.map((plugin) => ({ ...plugin, hooks: PLUGIN_HOOKS[plugin.id] })),
  };
}

type AssetDraft = { id: string; platform: z.infer<typeof platformSchema>; format: string; text: string };
export type CreatorToolOutput =
  | { kind: "asset-builder"; assets: AssetDraft[]; disclosure: string; status: "DRAFT" }
  | { kind: "brand-pitch"; subject: string; body: string; disclosure: string; status: "DRAFT" }
  | { kind: "signal-scorer"; score: number; evidence: "CALLER_SUPPLIED" | "PAPER"; sourceRef: string; topic: string }
  | { kind: "attribution-link"; url: string; attributionKey: string; status: "NOT_TRACKED" };
type HookContext = { hook: CreatorHook; input: CreatorToolInput; output?: CreatorToolOutput };
type PluginDecision = { note?: string; reject?: "BRIEF_TOO_LONG" };
type PluginRunner = (plugin: PluginConfig, context: HookContext, signal: AbortSignal) => Promise<PluginDecision> | PluginDecision;
type PluginResult = { id: CreatorPluginId; hook: CreatorHook; status: "ok" | "failed" | "timed_out"; note?: string };
type CreatorToolResult =
  | { ok: true; output: CreatorToolOutput; plugins: PluginResult[] }
  | { ok: false; code: "PACK_NOT_FOUND" | "PACK_DISABLED" | "TOOL_NOT_IN_PACK" | "INVALID_DESTINATION" | "BRIEF_TOO_LONG"; plugins: PluginResult[] };

const DISCLOSURE = "Virtuelle KI-Persona. Vor Veröffentlichung KI- und Werbekennzeichnung für den jeweiligen Kanal prüfen.";
const FORMAT_BY_PLATFORM = {
  instagram: ["Reel-Demo", "Carousel", "Story-Frage", "Reel-Checkliste", "Feed-Case", "Story-Abstimmung"],
  tiktok: ["15-Sekunden-Demo", "Kommentar-Antwort", "Schnittfolge", "Beweis-Clip", "Mythos-Check", "Serien-Auftakt"],
  linkedin: ["Praxis-Post", "Dokument-Post", "Erfahrungsnotiz", "B2B-Checkliste", "Fachfrage", "Mini-Fallstudie"],
  x: ["Kurz-These", "Thread", "Gegenfrage", "Beleg-Post", "Vorher-Nachher", "Einwand-Post"],
  threads: ["Gesprächsstart", "Antwort-Kette", "Unaufgeregte These", "Ein-Minuten-Idee", "Abwägung", "Community-Frage"],
} satisfies Record<z.infer<typeof platformSchema>, string[]>;
const PLATFORM_PRODUCTION = {
  instagram: "Plane das erste Bild, einen klaren Textblock und kurze Untertitel.",
  tiktok: "Beginne direkt in der Handlung und plane B-Roll für den zweiten Beat.",
  linkedin: "Starte mit dem beruflichen Kontext, dann trenne Beobachtung und Empfehlung.",
  x: "Kürze den fertigen Einstieg auf eine These. Platziere zusätzliche Belege im Thread.",
  threads: "Schreibe wie im Gespräch; verlagere nachfolgende Gedanken in eine Antwort.",
} satisfies Record<z.infer<typeof platformSchema>, string>;
const CTA_BY_OBJECTIVE = {
  reach: "Speichere die Idee, wenn du den Ansatz ausprobieren willst.",
  affinity: "Welcher Schritt ist in deinem Alltag am schwierigsten?",
  conversion: "Prüfe, ob das dazugehörige Angebot zu deinem Bedarf passt.",
};

function assetDrafts(input: z.infer<typeof assetInput>, manifest: CreatorCapabilityManifest, pack: CreatorCapabilityManifest["packs"][number]): AssetDraft[] {
  const catalog = manifest.catalogs.filter((entry) => pack.catalogIds.includes(entry.id)).flatMap((entry) => entry.entries);
  return [...new Set(input.platforms)].flatMap((platform) => FORMAT_BY_PLATFORM[platform].map((format, index) => {
    const prompt = catalog[index % catalog.length]!.body;
    const brief = input.brief;
    const cta = CTA_BY_OBJECTIVE[input.objective];
    const angles = [
      () => `${input.audience}: Was ändert sich, wenn ihr euch auf einen einzigen Ansatz konzentriert? ${brief}\nInszenierung: Einstieg am konkreten Problem. ${prompt}\nAbschluss: ${cta}`,
      () => `Nicht alles auf einmal: ${brief}\nAufbau: 1. Ausgangslage zeigen. 2. Einen Schritt vorführen. 3. Grenzen benennen. ${prompt}\nAbschluss: ${cta}`,
      () => `Ehrliche Frage an ${input.audience}: Wo scheitert die Idee im Alltag? ${brief}\nAufbau: einen Einwand auswählen und aus Sicht von ${input.persona} beantworten. ${prompt}\nAbschluss: ${cta}`,
      () => `Was lässt sich wirklich beobachten? ${brief}\nAufbau: zuerst den vorhandenen Beleg zeigen. Nur belegte Kennzahlen verwenden, sonst als Testhypothese formulieren. ${prompt}\nAbschluss: ${cta}`,
      () => `Eine Abwägung statt eines Versprechens: ${brief}\nAufbau: Alternative, Aufwand und Entscheidungskriterium nebeneinander stellen. ${prompt}\nAbschluss: ${cta}`,
      () => `Nächster Versuch für ${input.audience}: ${brief}\nAufbau: den kleinsten sinnvollen Versuch vorschlagen und ankündigen, wie ${input.persona} Rückmeldungen auswertet. ${prompt}\nAbschluss: ${cta}`,
    ];
    return { id: `${platform}-${index + 1}`, platform, format, text: angles[index]!() + `\nProduktion (${format}): ${PLATFORM_PRODUCTION[platform]}` };
  }));
}

export async function evaluateCreatorPlugin(plugin: PluginConfig, { hook, input, output }: HookContext): Promise<PluginDecision> {
  if (plugin.id === "brief-safety" && hook === "beforeGenerate" && input.toolId === "asset-builder"
      && input.brief.length > plugin.config.maxBriefLength) return { reject: "BRIEF_TOO_LONG" };
  if (plugin.id === "synthetic-disclosure" && (output?.kind === "asset-builder" || output?.kind === "brand-pitch")) {
    return { note: hook === "onPublishReady" ? "Publikationsvorbereitung geprüft; Entwurf bleibt unveröffentlicht." : "KI-Kennzeichnung im Entwurf vorhanden." };
  }
  if (plugin.id === "signal-floor" && output?.kind === "signal-scorer" && output.score < plugin.config.minimumScore) {
    return { note: "Unter dem Pack-Schwellenwert; nicht als Briefing priorisieren." };
  }
  if (plugin.id === "signal-provenance" && input.toolId === "signal-scorer") {
    return { note: input.provenance === "paper" ? "PAPER-Signal; keine Live-Auswertung." : "Manuell geliefertes Signal; keine Provider-Verifizierung." };
  }
  return {};
}

// Compiled-in hooks only. The timer isolates async failures, not arbitrary CPU-bound code.
async function invokeCreatorPlugin(plugin: PluginConfig, context: HookContext, run: PluginRunner, timeoutMs: number) {
  const controller = new AbortController();
  const expires = Symbol("plugin-timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(expires); controller.abort(); }, timeoutMs);
    });
    const isolatedInput = structuredClone(context);
    const isolatedConfig = structuredClone(plugin);
    const decision = await Promise.race([Promise.resolve().then(() => run(isolatedConfig, isolatedInput, controller.signal)), limit]);
    return { status: "ok", decision } as const;
  } catch (error) {
    return { status: error === expires ? "timed_out" : "failed" } as const;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function createAttributionLink(input: z.infer<typeof attributionInput>): CreatorToolOutput | null {
  let url: URL;
  try { url = new URL(input.destination); } catch { return null; }
  // This builder never requests the destination. Omit incoming query and fragment to avoid echoing access tokens.
  if (url.protocol !== "https:" || url.username || url.password) return null;
  url.search = "";
  url.hash = "";
  url.searchParams.set("utm_source", input.platform);
  url.searchParams.set("utm_medium", "organic_social");
  url.searchParams.set("utm_campaign", input.campaign);
  url.searchParams.set("utm_content", input.asset);
  return { kind: "attribution-link", url: url.toString(), attributionKey: JSON.stringify([input.platform, input.campaign, input.asset]), status: "NOT_TRACKED" };
}

export async function runCreatorTool(
  rawManifest: CreatorCapabilityManifest,
  packId: string,
  rawInput: CreatorToolInput,
  options: { pluginRunner?: PluginRunner; pluginTimeoutMs?: number } = {},
): Promise<CreatorToolResult> {
  const manifest = creatorCapabilityManifestSchema.parse(rawManifest);
  const input = creatorToolInputSchema.parse(rawInput);
  const reports: PluginResult[] = [];
  const pack = manifest.packs.find((entry) => entry.id === packId);
  if (!pack) return { ok: false, code: "PACK_NOT_FOUND", plugins: reports };
  if (!pack.enabled) return { ok: false, code: "PACK_DISABLED", plugins: reports };
  if (!pack.toolIds.includes(input.toolId)) return { ok: false, code: "TOOL_NOT_IN_PACK", plugins: reports };
  const pluginIds = pack.pluginIds;
  const timeoutMs = options.pluginTimeoutMs ?? 250;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 1000) throw new RangeError("Invalid plugin timeout");
  async function runHook(hook: CreatorHook, output?: CreatorToolOutput): Promise<PluginDecision["reject"]> {
    let rejected: PluginDecision["reject"];
    for (const id of pluginIds) {
      const plugin = manifest.plugins.find((item) => item.id === id && item.enabled);
      if (!plugin || !PLUGIN_HOOKS[id].includes(hook)) continue;
      const result = await invokeCreatorPlugin(plugin, { hook, input, output }, options.pluginRunner ?? evaluateCreatorPlugin, timeoutMs);
      reports.push(result.status === "ok"
        ? { id, hook, status: "ok", ...(result.decision.note ? { note: result.decision.note } : {}) }
        : { id, hook, status: result.status });
      if (result.status === "ok") rejected ??= result.decision.reject;
    }
    return rejected;
  }

  let output: CreatorToolOutput;
  if (input.toolId === "asset-builder" || input.toolId === "brand-pitch") {
    const rejected = await runHook("beforeGenerate");
    if (rejected) return { ok: false, code: rejected, plugins: reports };
    output = input.toolId === "asset-builder"
      ? { kind: input.toolId, assets: assetDrafts(input, manifest, pack), disclosure: DISCLOSURE, status: "DRAFT" }
      : {
        kind: input.toolId, status: "DRAFT", disclosure: DISCLOSURE,
        subject: `Kooperationsvorschlag für ${input.brand}: ${input.persona}`,
        body: `Hallo ${input.brand},\n\n${input.persona} ist eine virtuelle KI-Persona für ${input.audience}. Idee für einen gemeinsamen Pilot: ${input.fit}\n\nVorgeschlagener Umfang:\n${input.deliverables.map((item) => `• ${item}`).join("\n")}\n\nZur Freigabe und Nutzung: ${input.rights}\n\nPreis, Fristen, Kennzeichnung und Nutzungsrechte werden erst nach ausdrücklicher Abstimmung verbindlich. Hättet ihr Interesse an einem kurzen Vorgespräch?`,
      };
    await runHook("afterGenerate", output);
    // This hook checks preparation metadata only. It never schedules a post or advances DRAFT.
    await runHook("onPublishReady", output);
  } else if (input.toolId === "signal-scorer") {
    await runHook("onSignalIngest");
    const freshness = Math.max(0, 1 - input.ageHours / 168);
    output = {
      kind: input.toolId, topic: input.topic, sourceRef: input.sourceRef,
      evidence: input.provenance === "paper" ? "PAPER" : "CALLER_SUPPLIED",
      score: Math.round(100 * (0.4 * input.relevance + 0.2 * (1 - input.saturation) + 0.3 * input.conversionFit + 0.1 * freshness)),
    };
    await runHook("onScore", output);
  } else {
    const link = createAttributionLink(input);
    if (!link) return { ok: false, code: "INVALID_DESTINATION", plugins: reports };
    output = link;
  }
  return { ok: true, output, plugins: reports };
}
