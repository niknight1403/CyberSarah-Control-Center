import { describe, expect, it } from "vitest";
import { buildInactiveCreatorPack, buildProductScriptDraft, readCreatorPrepModes } from "../lib/creator-prep-logic";
import { INFLUENCER_PERSONAS } from "../lib/influencer-persona-logic";

describe("Creator preparation", () => {
  it("prepares a valid inactive pack for each persona, with stable IDs", () => {
    const packs = INFLUENCER_PERSONAS.map(p => buildInactiveCreatorPack(p.id));
    expect(packs.every(pack => pack !== null && pack.active === false && pack.kind === "sets")).toBe(true);
    expect(new Set(packs.map(p=>p?.id)).size).toBe(8);
    expect(buildInactiveCreatorPack("jules")?.id).toBe(buildInactiveCreatorPack("jules")?.id);
  });
  it("keeps offer scripts draft-only and has no default auto actions", () => {
    const draft = buildProductScriptDraft({ id: 8, name: "Katalogpaket", kind: "digital", status: "draft" }, "nika");
    expect(draft).toMatchObject({ status: "DRAFT", publishable: false, seconds: 25 });
    expect(draft?.scenes.reduce((n, scene) => n + scene.seconds, 0)).toBe(25);
    expect(buildProductScriptDraft({ id: 8, name: "Katalogpaket", kind: "digital", status: "active" }, "nika")).toBeNull();
    expect(readCreatorPrepModes({ assets: true, scripts: "yes" })).toEqual({ assets: true, scripts: false, channelDrafts: false, editorial: false });
  });
});
