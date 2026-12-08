export const STUDIO_POST_CHANNELS = ["Instagram", "TikTok", "LinkedIn"] as const;
export type StudioPostChannel = (typeof STUDIO_POST_CHANNELS)[number];
export type StudioPostKind = "photo" | "clip";
export type StudioPersona = "mira" | "jules" | "nika";

const COPY: Record<StudioPersona, { photo: string; clip: string; question: string }> = {
  mira: { photo: "So beginnt ein Produktvideo: nicht mit dem fertigen Stück, sondern mit dem Material.",
    clip: "Ton, Form, Tasse. Drei sichtbare Etappen erzählen mehr als eine lange Produktbeschreibung.",
    question: "Welchen Arbeitsschritt würdest du zuerst zeigen?" },
  jules: { photo: "Eine gute Bildserie beginnt mit einer Frage, die man beim ersten Bild versteht.",
    clip: "Ein Bild stellt die Frage, drei Folien geben die Antwort. Je Folie nur einen Gedanken.",
    question: "Welche Kundenfrage verdient eine eigene Bildserie?" },
  nika: { photo: "Vor der Reparatur hilft eine klare Frage: Was wird geprüft, bevor ich mich entscheide?",
    clip: "Erst prüfen, dann entscheiden. Die kurze FAQ zeigt, wie man Kostenfragen ohne falsches Preisversprechen beantwortet.",
    question: "Welche Frage stellst du, bevor du jemanden beauftragst?" },
};

const CHANNEL_STYLE: Record<StudioPostChannel, { hook: string; tags: string; note: string }> = {
  Instagram: { hook: "Idee fürs nächste Creator-Format:", tags: "#CreatorStudio #ContentIdeen", note: "Wähle für den Clip den Video-Upload. Prüfe den Zuschnitt in der App." },
  TikTok: { hook: "Kleiner Format-Test:", tags: "#CreatorTipps #Kurzvideo", note: "Der Clip ist stumm und enthält Text. Prüfe die Vorschau und den KI-Hinweis vor dem Post." },
  LinkedIn: { hook: "Aus dem Creator Studio:", tags: "#ContentProduktion #CreatorWorkflow", note: "Lade die Datei als eigenständigen Beitrag hoch und prüfe die Vorschau." },
};

export function buildStudioPost(persona: StudioPersona, kind: StudioPostKind, channel: StudioPostChannel) {
  const { hook, tags, note } = CHANNEL_STYLE[channel];
  const { question, [kind]: body } = COPY[persona];
  return {
    caption: [`${hook} ${body}`, question, "Virtuelle KI-Persona · KI-generiertes Porträt.", tags].join("\n\n"),
    filename: `cybersarah-${persona}.${kind === "photo" ? "jpg" : "mp4"}`,
    mimeType: kind === "photo" ? "image/jpeg" : "video/mp4",
    note,
  };
}

export const STUDIO_POST_REVIEW = [
  "Datei und Caption geprüft.",
  "KI-Kennzeichnung und bei kommerziellen Beiträgen Werbekennzeichnung geprüft.",
] as const;

export function studioPostCanExport(reviewed: readonly boolean[], busy: boolean) {
  return !busy && reviewed.length === STUDIO_POST_REVIEW.length && reviewed.every(value => value === true);
}
