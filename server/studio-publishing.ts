import { createHash } from "node:crypto";
import { z } from "zod";

import evidence from "../assets/persona-media/verified-previews.json";
import { buildStudioPost, type StudioPersona, type StudioPostKind } from "../lib/studio-post-pack";
import { isAutopilotEnabled, resolvePublishingMode, type PlatformCredentials } from "../lib/publishing-queue-logic";
import { reviewPublishingMediaUrl } from "../lib/publishing-asset-url-logic";

export const studioChannels = ["instagram", "tiktok", "linkedin", "threads", "x", "bluesky"] as const;
type StudioChannel = (typeof studioChannels)[number];
export const studioSelection = z.strictObject({
  persona: z.enum(["mira", "jules", "nika"]),
  kind: z.enum(["photo", "clip"]),
});
export const studioScheduleInput = studioSelection.extend({
  channels: z.array(z.enum(studioChannels)).min(1).max(studioChannels.length)
    .refine(items => new Set(items).size === items.length, "Duplicate channels"),
  scheduledAt: z.iso.datetime(),
  approval: z.literal("STUDIO_PUBLISH_APPROVED"),
});

type Selection = z.infer<typeof studioSelection>;
const PREFIX = "studio-post:";

export function studioPublicationEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env.STUDIO_PUBLISHING_ENABLED === "1" && isAutopilotEnabled(env.PUBLISHING_AUTOPILOT);
}

export function studioMediaEvidence(persona: StudioPersona, kind: StudioPostKind) {
  const item = evidence[persona];
  return kind === "photo"
    ? { file: `${persona}.${item.photoBundleHash}.jpg`, sha: item.photoSha256, size: item.photoBytes, mime: "image/jpeg" }
    : { file: `${persona}.${item.videoBundleHash}.mp4`, sha: item.sha256, size: item.bytes, mime: "video/mp4" };
}

export function studioPublishingAsset(base: string | null, selection: Selection): string | null {
  if (!base) return null;
  try {
    const origin = new URL(base);
    if (origin.username || origin.password || origin.port || origin.pathname !== "/" || origin.search || origin.hash ||
        origin.protocol !== "https:" || !reviewPublishingMediaUrl(`${origin.origin}/file.jpg`).valid) return null;
    return `${origin.origin}/assets/assets/persona-media/${studioMediaEvidence(selection.persona, selection.kind).file}`;
  } catch { return null; }
}

const CAPTION_CHANNELS = { instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn" } as const;

export function studioCaption(selection: Selection, platform: StudioChannel) {
  const tailored = CAPTION_CHANNELS[platform as keyof typeof CAPTION_CHANNELS];
  if (tailored) return buildStudioPost(selection.persona, selection.kind, tailored).caption;
  // Only short, self-contained text: adapters for these platforms don't send Studio assets.
  const text = {
    mira: "Ton, Form, Tasse: Zeig im Produktvideo zuerst den Werkstoff, dann den sichtbaren Arbeitsschritt. Was würdest du zuerst filmen?",
    jules: "Eine Frage pro Bildserie, ein Gedanke pro Folie. Welche Kundenfrage würde bei dir ein eigenes Carousel verdienen?",
    nika: "Erst prüfen, dann entscheiden: Welche Information brauchst du vor einer Reparaturbeauftragung?",
  }[selection.persona];
  return `${text}\n\nVirtuelle KI-Persona.`;
}

export function studioPublishingPlan(selection: Selection, credentials: PlatformCredentials, base: string | null, enabled: boolean) {
  const assetUrl = studioPublishingAsset(base, selection);
  return studioChannels.map(platform => {
    const media = platform === "instagram" || platform === "tiktok";
    const note = !enabled ? "Studio-Veröffentlichung ist serverseitig deaktiviert."
      : platform === "tiktok" && selection.kind !== "clip" ? "TikTok-Adapter benötigt ein MP4."
      : media && !assetUrl ? "Verifizierbare öffentliche Studio-Medienbasis fehlt."
      : resolvePublishingMode(platform, credentials, { hasAsset: Boolean(assetUrl) }).mode !== "live"
        ? "Kanal ist serverseitig nicht vollständig verbunden."
        : null;
    return { platform, ready: note === null, format: media ? selection.kind : "text" as const, note, caption: studioCaption(selection, platform) };
  });
}

export function studioPublishKey(input: Selection, scheduledAt: Date) {
  return `${PREFIX}${input.persona}:${input.kind}:${scheduledAt.toISOString()}`;
}

export function parseStudioPublishKey(key: string): Selection | null {
  const match = /^studio-post:([a-z]+):(photo|clip):([^|]+)\|(instagram|tiktok|linkedin|threads|x|bluesky)$/.exec(key);
  if (!match || !z.iso.datetime().safeParse(match[3]).success) return null;
  const parsed = studioSelection.safeParse({ persona: match[1], kind: match[2] });
  return parsed.success ? parsed.data : null;
}

export function isStudioPublishingJob(key: string) { return key.startsWith(PREFIX); }

export async function verifyStudioPublishingAsset(selection: Selection, url: string, fetcher: typeof fetch = fetch) {
  const expected = studioMediaEvidence(selection.persona, selection.kind);
  try {
    const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(8_000), cache: "no-store" });
    if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== expected.mime || !response.body) {
      await response.body?.cancel();
      return false;
    }
    const reader = response.body.getReader();
    const hash = createHash("sha256");
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > expected.size) {
          await reader.cancel();
          return false;
        }
        hash.update(value);
      }
    } finally { reader.releaseLock(); }
    return received === expected.size && hash.digest("hex") === expected.sha;
  } catch { return false; }
}
