import content from "../lib/cs-sprint.json";
export const campaign = "cs_20261223_s14";
export const platforms = { ig: "instagram", tt: "tiktok", yt: "youtube" };
export const days = content.days.map((tasks, i) => ({
  day: i + 1,
  date: new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10),
  tasks,
}));
export const offers =
  "Starter kostet 299 € pro Monat inkl. Umsatzsteuer, monatlich kündbar. Enthalten sind zwölf Social-Media-Beiträge, vier KI-Bilder und ein Content-Plan. Videos gibt es im Growth-Pilot für einmalig 999 € über 30 Tage auf Anfrage.";
export const plans = content.series.flatMap((s, i) =>
  ["a", "b", "c"].flatMap((variant, v) =>
    (Object.keys(platforms) as (keyof typeof platforms)[]).map((platform) => {
      const persona = s.who.toLowerCase(),
        industry = s.slug,
        format = s.key,
        code = s.code + (v + 1),
        source = platforms[platform];
      const post_id = [
        "cs26",
        platform,
        persona,
        format,
        industry,
        variant,
      ].join("_");
      const utm = {
        topic: industry,
        interest: "starter",
        utm_source: source,
        utm_medium: "organic_social",
        utm_campaign: campaign,
        utm_content: post_id,
        utm_term: code,
      };
      const url =
        "https://cybersarah-control-center-hmlc.onrender.com/ai-influenza?" +
        new URLSearchParams(utm);
      const beats = s.beats.map((b, j) =>
        b.map((t, k) =>
          j === 0 && k === 1 ? s.hook[v] : t.replaceAll(s.code + "1", code),
        ),
      );
      const reply =
        s.reply +
        (platform === "yt"
          ? " " + s.dm
          : " Wenn du die Vorlage privat möchtest, schreib mir " + code + ".");
      const dm = {
        steps: [
          "Gerne. Hier sind die Ideen zu " + code + ".",
          s.dm,
          "Möchtest du selbst starten oder Unterstützung bei Texten und Bildern?",
          offers + " Soll ich dir die Übersicht schicken?",
          "Hier kannst du Leistungen und Preis prüfen oder ein Gespräch anfragen. " +
            url,
        ],
        objections: [
          "Preis – Probiere die drei Ideen selbst aus und vergleiche den Zeitaufwand.",
          "Zeit – Wo fehlt dir die Zeit, bei Ideen, Texten oder Bildern?",
          "KI – Du prüfst die Entwürfe mit deinen Produkten und deinem Tonfall.",
          "Ergebnis – Kundenzahlen sind nicht garantiert. Wir können " +
            ["Vorbestellanfragen", "Terminanfragen", "Angebotsanfragen"][i] +
            " messen.",
          "Videos – Im Starter sind keine Videos enthalten. Der Pilot umfasst vier Kurzvideos und acht Beiträge.",
        ],
      };
      return {
        day: [3, 7, 10][v] + i,
        persona,
        industry,
        format,
        variant,
        platform,
        source,
        post_id,
        code,
        url,
        utm,
        reply,
        dm,
        script: {
          beats,
          cover: [
            "Dieses Foto verschenkt Potenzial",
            "Das dritte Bild fehlt",
            "Diese drei Angaben fehlen",
          ][i],
          disclosure: "Werbung · KI-Figur CyberSarah",
          alternatives: [
            ...s.hook,
            "Eine Frage für " + s.sector + " – " + s.tip,
          ],
        },
      };
    }),
  ),
);
export function matchTags(input: Record<string, string>) {
  return plans.find((p) =>
    Object.entries(p.utm).every(([k, v]) =>
      k === "utm_term" ? input[k]?.toUpperCase() === v : input[k] === v,
    ),
  );
}
export function sprintMetadata(post: string, visit_id: string) {
  const p = plans.find((x) => x.post_id === post);
  if (!p) throw Error("Unknown post");
  return {
    campaign,
    source: p.source,
    creator: p.persona,
    post_id: p.post_id,
    variant: p.variant,
    industry: p.industry,
    offer: "starter",
    visit_id,
  };
}
