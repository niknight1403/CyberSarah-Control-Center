type Channel = {
  personaId: string; platform: string; ready: boolean;
  impressions?: number | null; measuredLinkClicks?: number | null;
};

export function createSpecialist(role: string, goal: string, metric: string) {
  if (![role, goal, metric].every(x => x.trim() && x.length <= 300 && !/[\r\n]/.test(x)))
    throw new Error("Unvollständiger Agentenauftrag");
  return {
    role, metric, permissions: ["draft"] as const,
    brief: (owner: string, platform: string) => role + " für " + owner + " auf " + platform + ": " + goal + " Messgröße: " + metric + ".",
  };
}

// Server-only allowlist of already approved partner destinations. Never send tracking URLs to the model.
export function partnerFor(config: string, owner: string, platform: string, pillar: string): string | null {
  try {
    const row = JSON.parse(config || "[]").find((x: any) =>
      x?.personaId === owner && x.platform === platform && x.pillar === pillar && x.approved === true);
    if (typeof row?.url !== "string" || row.url.length > 500 || !/^https:\/\/[^\s\\]+$/.test(row.url)) return null;
    const url = new URL(row.url);
    if (url.username || url.password || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)
      || url.hostname.endsWith(".local") || url.port) return null;
    return row.url;
  } catch { return null; }
}

export function assignWork(owner: string, platform: string, pillar: string, channels: readonly Channel[], day: number) {
  const signal = channels.find(x => x.ready && x.personaId === owner && x.platform === platform);
  const views = signal?.impressions;
  const clicks = signal?.measuredLinkClicks;
  const measured = views != null && views >= 100 && clicks != null && clicks >= 0;
  const weak = measured && clicks / views < 0.01;
  const focus = !measured ? "Basiswert erheben" : weak ? "Klickrate testen" : "Verbreitung testen";
  const agents = [
    createSpecialist("Analyst", focus + ". Thema: " + pillar, measured ? "Klickrate" : "Einblendungen"),
    createSpecialist("Reichweite", weak ? "Einstieg beibehalten, konkreten Nutzen vor dem CTA zeigen." :
      day % 2 ? "Mit einer Zielgruppenfrage beginnen." : "Mit einem konkreten Problem beginnen.", "Einblendungen je Beitrag"),
    createSpecialist("Social Media", /tiktok|youtube|reel/i.test(platform) ?
      "Drei kurze Videoszenen und einen Abschluss formulieren." : "Kurze Anleitung mit einem Beispiel formulieren.", "Linkklicks"),
    createSpecialist(weak ? "Conversion" : "Redaktion", weak ? "Genau einen präzisen Handlungsaufruf schreiben." :
      "Eine überprüfbare Aussage statt eines Erfolgsversprechens nutzen.", weak ? "Klickrate" : "Freigabequote"),
  ];
  return { focus, agents, prompt: agents.map(a => a.brief(owner, platform)).join("\n") };
}
