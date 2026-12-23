import sectors from "./industry-plans.json";
import { AI_INFLUENZA_PACKAGES } from "./ai-influenza-team-logic";
import { AI_PERSONAS, AI_PERSONA_IDS } from "./ai-persona-catalog";
import { controlCenterAutopilotEnabled } from "./control-center-operator-policy";
import { growthPulseEnabled } from "./always-on-growth-logic";

export function industryEnabled(env: Record<string, string | undefined>) {
  return controlCenterAutopilotEnabled(env.CONTROL_CENTER_AUTOPILOT) &&
    growthPulseEnabled(env.GROWTH_PULSE, env.CHANNEL_AUTOPILOT) &&
    env.INDUSTRY_AGENT?.trim().toLowerCase() !== "off";
}

export function industryDay(now: Date, lever: string) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);
  const day = Date.parse(date + "T00:00:00Z") / 86400000;
  const sector = sectors[day % sectors.length];
  const week = Math.floor(day / sectors.length);
  const personaId = AI_PERSONA_IDS[day % AI_PERSONA_IDS.length];
  const persona = AI_PERSONAS[personaId];
  const platform = ["threads", "instagram", "linkedin"][(day + Math.floor(week / 3)) % 3];
  const focus = ["CTA", "LANDING", "MONETIZATION"].includes(lever) ? "Anfragen" : "Reichweite";
  const tip = [sector.ask, sector.show, sector.action][week % 3];
  const url = "https://cybersarah-control-center-hmlc.onrender.com/plan-" + sector.slug;
  const cta = focus === "Anfragen" ? "Wochenplan ansehen und Beratung anfragen" : "Kostenlosen Wochenplan entdecken";
  const topic = sector.name + " · " + persona.name + " · " + focus;
  const format = platform === "linkedin" ? "Redaktionsidee für " + sector.name :
    platform === "instagram" ? "Bildidee für " + sector.name : "Frage für " + sector.name;
  const content = [
    "Werbung · KI-Figur " + persona.name + " von CyberSarah",
    format + " — " + sector.hook,
    tip,
    platform === "instagram" ? cta + " auf der CyberSarah-Seite unter „Angebote“." : cta + " → " + url,
  ].join("\n\n");
  const product = { code: "cs_starter_" + sector.slug + "_v1",
    name: "Starter für " + sector.name, url,
    description: AI_INFLUENZA_PACKAGES.starter.deliverables.join(", ") + " pro Monat. " + sector.show,
    priceCents: AI_INFLUENZA_PACKAGES.starter.monthlyPriceCents };
  return { date, sector, product, focus, topic, platform, personaId, content,
    metric: focus === "Anfragen" ? "Anfragen je Linkklick" : "Einblendungen je veröffentlichtem Beitrag" };
}
