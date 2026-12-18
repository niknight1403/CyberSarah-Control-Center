import { getInfluencerPersona, type InfluencerPersonaId } from "../lib/influencer-persona-logic";
import { runCreatorTool, type CreatorCapabilityManifest } from "./creator-capability-registry";

/** Run only an existing compiled-in generator. Pack changes must not bypass mandatory local checks. */
export async function buildCreatorChannelDrafts(manifest: CreatorCapabilityManifest, input: {
  offerId: number; title: string; personaId: InfluencerPersonaId;
  objective?: "reach" | "affinity" | "conversion";
  platforms?: ("instagram" | "tiktok" | "linkedin")[];
}) {
  const persona = getInfluencerPersona(input.personaId);
  const title = input.title.replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/gu," ").trim().slice(0,120);
  if (!persona || title.length < 3) return null;
  const platforms = input.platforms ?? ["instagram","tiktok","linkedin"];
  const result = await runCreatorTool(manifest, "ai-influencer-launch", {
    toolId: "asset-builder",
    brief: `Angebotsentwurf „${title}“. Zeige eine überprüfbare Funktion, keine erfundenen Zahlen, Preise oder Bewertungen.`,
    persona: persona.name, audience: persona.audience, platforms, objective: input.objective ?? "conversion",
  });
  if (!result.ok || result.output.kind !== "asset-builder" || result.output.status !== "DRAFT" ||
      !result.output.disclosure.trim() || result.plugins.some(p => p.status !== "ok") ||
      !result.plugins.some(p => p.id === "brief-safety" && p.hook === "beforeGenerate") ||
      !result.plugins.some(p => p.id === "synthetic-disclosure" && p.hook === "onPublishReady")) return null;
  const output = result.output;
  return {
    offerId: input.offerId, title, personaId: input.personaId,
    registryRevision: manifest.revision, status: "DRAFT" as const, publishable: false,
    disclosure: result.output.disclosure, assets: platforms.flatMap(platform =>
      output.assets.filter(asset => asset.platform === platform).slice(0, 2)),
  };
}
