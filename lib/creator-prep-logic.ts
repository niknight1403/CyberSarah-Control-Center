import { validateAssetPackInput, type AssetPack } from "./asset-packs-logic";
import { getInfluencerPersona, type InfluencerPersonaId } from "./influencer-persona-logic";

export type CreatorPrepModes = { assets: boolean; scripts: boolean; channelDrafts: boolean; editorial: boolean };
export function readCreatorPrepModes(value: unknown): CreatorPrepModes {
  const o = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return { assets: o.assets === true, scripts: o.scripts === true, channelDrafts: o.channelDrafts === true, editorial: o.editorial === true };
}
const styles: Record<InfluencerPersonaId, [string,string]> = {
  nova: ["00F2FE","0B0F19"], mira: ["9F7AEA","0B0F19"], juno: ["FF007F","0B0F19"],
  lina: ["60A5FA","0B0F19"], kaya: ["10B981","0B0F19"], zara: ["F59E0B","0B0F19"],
  jules: ["A78BFA","0B0F19"], nika: ["00F2FE","0B0F19"],
};

export function buildInactiveCreatorPack(id: InfluencerPersonaId): AssetPack | null {
  const persona = getInfluencerPersona(id);
  if (!persona) return null;
  const result = validateAssetPackInput({
    kind: "sets", name: `Studio · ${persona.name}`, fallbackColors: styles[id],
    promptModifiers: [persona.visualIdentity, "vertikales Produktstudio, Platz für gut lesbare Untertitel"],
  });
  return result.ok ? { ...result.pack, id: `auto_studio_v1_${id}`, active: false } : null;
}

export function buildProductScriptDraft(input: { id: number; name: string; kind: string; status: string }, id: InfluencerPersonaId) {
  const persona = getInfluencerPersona(id);
  const title = input.name.replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/gu," ").trim().slice(0,120);
  if (!persona || input.status !== "draft" || !title || !Number.isSafeInteger(input.id) || input.id < 1) return null;
  return { offerId: input.id, persona: id, title, status: "DRAFT" as const, publishable: false, seconds: 25,
    disclosure: `${persona.name}, virtuelle KI-Persönlichkeit von CyberSarah. Werbung kennzeichnen, falls der Clip veröffentlicht wird.`,
    scenes: [
      { seconds: 3, text: `Was solltest du vor der Entscheidung zu „${title}“ prüfen?`, visual: "Produktname und eine konkrete Frage im Hochformat." },
      { seconds: 10, text: "Zeige einen echten Anwendungsfall und erkläre, für wen er passt.", visual: "Nur freigegebenes Produktmaterial; keine simulierte Kundenstimme." },
      { seconds: 8, text: "Nenne eine überprüfbare Funktion und ihre Grenze. Falls der Beleg fehlt, lass die Behauptung weg.", visual: "Schnitt auf einen belegbaren Arbeitsschritt." },
      { seconds: 4, text: "Prüfe Leistungsumfang und Bedingungen im freigegebenen Angebot.", visual: "KI- und Werbekennzeichnung im Abspann." },
    ],
  };
}
