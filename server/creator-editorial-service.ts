import { createHash } from "node:crypto";
import { getInfluencerPersona } from "../lib/influencer-persona-logic";
import { assignEditorialRoles } from "../lib/creator-editorial-logic";
import { buildCreatorChannelDrafts } from "./creator-channel-draft-logic";
import { creatorCapabilitySync } from "./creator-capability-sync-store";
import { getModelRouterSetting, updateModelRouterSettingAtomic } from "./db";

const editorialKey = (actor: string) => `creator-prep.editorial.${actor}`;
type Role = ReturnType<typeof assignEditorialRoles>[number];
type Bundle = {
  key: string; offerId: number; title: string; revision: number; status: "DRAFT"; publishable: false;
  assignments: Array<Pick<Role,"intent"|"platform"|"metric"|"personaId"> & {
    personaName: string; format: string; text: string; disclosure: string;
  }>;
};
function parseBundles(raw: unknown): Bundle[] {
  return Array.isArray(raw) ? raw.slice(0,20).filter(row => row && typeof row.key === "string" &&
    row.status === "DRAFT" && row.publishable === false && Array.isArray(row.assignments)) : [];
}
export async function readEditorialBundles(actor: string) {
  return parseBundles(await getModelRouterSetting<unknown>(editorialKey(actor)));
}

/** Internal drafting only. No post, message, payment, tool download or external call. */
export async function prepareEditorialBundle(actor: string, offer: { id: number; name: string; status: string }) {
  if (offer.status !== "draft") return "skipped" as const;
  const title = offer.name.replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/gu," ").trim().slice(0,120);
  const roles = assignEditorialRoles(title);
  if (!roles.length) return "skipped" as const;
  try {
    const { active, generation } = await creatorCapabilitySync.read();
    const key = createHash("sha256").update(JSON.stringify([1, generation, offer.id, title])).digest("hex");
    if ((await readEditorialBundles(actor)).some(bundle => bundle.key === key)) return "existing" as const;
    const assignments: Bundle["assignments"] = [];
    for (const role of roles) {
      const { intent, personaId, platform, metric } = role;
      const persona = getInfluencerPersona(personaId);
      const bundle = await buildCreatorChannelDrafts(active, { offerId: offer.id, title, personaId,
        objective: intent, platforms: [platform] });
      const draft = bundle?.assets[0];
      if (!bundle || !draft || !persona) return "blocked" as const;
      assignments.push({ intent, personaId, platform, metric, personaName: persona.name,
        format: draft.format, text: draft.text, disclosure: bundle.disclosure });
    }
    let outcome: "created"|"existing" = "existing";
    await updateModelRouterSettingAtomic<Bundle[]>(editorialKey(actor), old => {
      const current = parseBundles(old);
      if (current.some(bundle => bundle.key === key)) return current;
      outcome = "created";
      const bundle: Bundle = { key, offerId: offer.id, title, revision: active.revision, status: "DRAFT",
        publishable: false, assignments };
      return [bundle, ...current].slice(0,20);
    });
    return outcome;
  } catch {
    return "blocked" as const;
  }
}
