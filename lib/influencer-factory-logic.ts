/**
 * CyberSarah OS v5 — AI Influencer Factory, reine Logik.
 * Keine DB-/Netzwerk-Calls, keine Secrets. Publishing laeuft
 * IMMER ueber Human Approval (approvals + draftQueue, pending);
 * direktes Publishing ist nicht erlaubt (Fail-Closed).
 */

/** Die 3 Factory-Influencer (Schema-Kommentar: Etappe 2). */
export const FACTORY_INFLUENCERS = [
  {
    key: "cybersarah",
    name: "CyberSarah",
    niche: "KI & Autonomie im Alltag",
    tonality: "inspirierend und faktenorientiert",
    platforms: ["instagram", "tiktok", "linkedin", "x"],
    contentPillars: ["KI-Workflows", "Automatisierung", "Produktivitaet", "Tool-Vergleiche"],
    disclosure: "Ich bin CyberSarah, eine KI-Persönlichkeit von CyberSarah. Inhalte werden KI-gestützt erstellt und redaktionell geprüft.",
  },
  {
    key: "techluna",
    name: "TechLuna",
    niche: "Tech & Produktentwicklung",
    tonality: "analytisch und präzise",
    platforms: ["linkedin", "x", "threads", "bluesky"],
    contentPillars: ["Produkt-Updates", "Tech-Analysen", "SaaS", "B2B-Wachstum"],
    disclosure: "Ich bin TechLuna, eine KI-Persönlichkeit von CyberSarah. Ich liefere Analyse und Ideen, keine garantierten Geschäftsergebnisse.",
  },
  {
    key: "futuremax",
    name: "FutureMax",
    niche: "Creator Economy & Social Growth",
    tonality: "mutig und experimentierfreudig",
    platforms: ["tiktok", "instagram", "threads", "bluesky"],
    contentPillars: ["Hooks", "Short Video", "Community", "Distribution"],
    disclosure: "Ich bin FutureMax, eine KI-Persönlichkeit von CyberSarah. Reichweiten- und Umsatzangaben werden nur verwendet, wenn echte Messdaten vorliegen.",
  },
] as const;

export type FactoryInfluencerKey = (typeof FACTORY_INFLUENCERS)[number]["key"];
export const FACTORY_INFLUENCER_KEYS = FACTORY_INFLUENCERS.map((i) => i.key) as unknown as [FactoryInfluencerKey, ...FactoryInfluencerKey[]];

export function isFactoryInfluencerKey(value: string): value is FactoryInfluencerKey {
  return (FACTORY_INFLUENCER_KEYS as readonly string[]).includes(value);
}

export function getFactoryInfluencer(key: FactoryInfluencerKey) {
  return FACTORY_INFLUENCERS.find((i) => i.key === key) ?? null;
}

/** Publishing-Kanaele: jede Ausgabe erfordert menschliche Freigabe. */
export const PUBLISHING_CHANNELS = [
  { key: "video", label: "Video", requiresApproval: true as const, description: "Kurzvideo-Skript fuer Social Platforms, Freigabe vor Aufnahme." },
  { key: "seoBlog", label: "SEO Blog", requiresApproval: true as const, description: "Suchmaschinen-optimierter Blogartikel, Freigabe vor Veroeffentlichung." },
  { key: "socialPoster", label: "Social Poster", requiresApproval: true as const, description: "Social-Media-Post (Caption + Hook), Freigabe vor Posting." },
] as const;

export type PublishingChannelKey = (typeof PUBLISHING_CHANNELS)[number]["key"];
export const PUBLISHING_CHANNEL_KEYS = PUBLISHING_CHANNELS.map((c) => c.key) as unknown as [PublishingChannelKey, ...PublishingChannelKey[]];

export function isPublishingChannelKey(value: string): value is PublishingChannelKey {
  return (PUBLISHING_CHANNEL_KEYS as readonly string[]).includes(value);
}

export type FactoryHealth = "healthy" | "degraded" | "blocked";

export type FactoryHealthInput = {
  influencerStatus: string;
  pendingApprovals: number;
  pendingDrafts: number;
  failedJobs: number;
};

/** health: healthy | degraded | blocked; blocked bei inaktivem Influencer oder vielen Fehlern. */
export function buildFactoryHealth(input: FactoryHealthInput): { health: FactoryHealth; reasons: string[] } {
  const reasons: string[] = [];
  const status = (input.influencerStatus ?? "").trim().toLowerCase();
  const approvals = Math.max(0, Math.floor(Number(input.pendingApprovals) || 0));
  const drafts = Math.max(0, Math.floor(Number(input.pendingDrafts) || 0));
  const failed = Math.max(0, Math.floor(Number(input.failedJobs) || 0));
  const isActive = ["active", "ready", "healthy"].includes(status);
  if (!isActive) reasons.push(`Influencer-Status ist "${status || "unbekannt"}" (kein active)`);
  if (failed > 0) reasons.push(`${failed} fehlgeschlagene Jobs in der Factory`);
  if (approvals > 10) reasons.push(`${approvals} ausstehende Approvals`);
  if (drafts > 20) reasons.push(`${drafts} ausstehende Drafts`);
  if (!isActive || failed >= 3) return { health: "blocked", reasons: reasons.length ? reasons : ["Factory blockiert"] };
  if (failed > 0 || approvals > 5 || drafts > 10) return { health: "degraded", reasons };
  return { health: "healthy", reasons };
}

export type PublishingRequestInput = {
  influencerKey: string;
  channel: string;
  topic: string;
  platform?: string;
  scheduledFor?: string;
};

export type PublishingRequest = {
  influencerKey: FactoryInfluencerKey;
  channel: PublishingChannelKey;
  topic: string;
  platform: string | null;
  scheduledFor: string | null;
};

export type PublishingRequestResult = { ok: true; request: PublishingRequest } | { ok: false; error: string };

/** Validiert Topic (3..500); unbekannte Influencer/Kanaele werden abgelehnt (Fail-Closed). */
export function buildPublishingRequest(input: PublishingRequestInput): PublishingRequestResult {
  if (!input || typeof input !== "object") return { ok: false, error: "Publishing-Request fehlt." };
  const influencerKey = typeof input.influencerKey === "string" ? input.influencerKey.trim() : "";
  if (!isFactoryInfluencerKey(influencerKey)) return { ok: false, error: `Unbekannter Factory-Influencer: ${influencerKey || "leer"}` };
  const channel = typeof input.channel === "string" ? input.channel.trim() : "";
  if (!isPublishingChannelKey(channel)) return { ok: false, error: `Unbekannter Publishing-Channel: ${channel || "leer"}` };
  const topic = typeof input.topic === "string" ? input.topic.trim() : "";
  if (topic.length < 3) return { ok: false, error: "Das Thema muss mindestens 3 Zeichen enthalten." };
  if (topic.length > 500) return { ok: false, error: "Das Thema darf höchstens 500 Zeichen enthalten." };
  const platform = typeof input.platform === "string" && input.platform.trim() ? input.platform.trim().slice(0, 40) : null;
  let scheduledFor: string | null = null;
  if (input.scheduledFor != null && String(input.scheduledFor).trim() !== "") {
    const parsed = new Date(String(input.scheduledFor));
    if (Number.isNaN(parsed.getTime())) return { ok: false, error: "scheduledFor ist kein gueltiges Datum." };
    scheduledFor = parsed.toISOString();
  }
  return { ok: true, request: { influencerKey, channel, topic, platform, scheduledFor } };
}

export type PublishingRoute = {
  approvalKind: "publishing";
  draftKind: "content";
  requiresHumanApproval: true;
  nextStep: "human_approval";
};

/** Jeder Auftrag landet in approvals(kind=publishing, pending) + draftQueue(kind=content, pending). */
export function publishingRoute(_request: PublishingRequest): PublishingRoute {
  return { approvalKind: "publishing", draftKind: "content", requiresHumanApproval: true, nextStep: "human_approval" };
}

/** Fail-Closed: Publishing ohne menschliche Freigabe ist niemals erlaubt. */
export function isPublishingAllowedWithoutApproval(): boolean {
  return false;
}
