import { describe, expect, it } from "vitest";
import {
  CREATOR_DRAFT_KINDS, CREATOR_DRAFT_STATES, buildCreatorCommercialPrompt, canTransitionCreatorDraft,
  creatorDraftInput, evaluateCreatorCommercialDraft,
} from "../lib/creator-commercial-drafts";

const brief = {
  requestId: "824a9ea9-713c-4537-85d5-f2150944a2d0",
  kind: "brand-pitch",
  personaId: "zara",
  platform: "linkedin",
  audience: "Kleine Marken",
  goal: "Anfragen erfassen",
  brief: "Zwei Varianten eines UGC-Tests für mobile Produktclips.",
};
const model = {
  title: "Testplan für mobile Produktclips",
  body: "Zwei Produktclips testen dieselbe Handlung mit unterschiedlichen Einstiegen.",
  cta: "Testplan anfragen",
  hooks: ["Zwei Einstiege im Vergleich", "Was kommt vor dem Schnitt?"],
};
describe("commercial creator drafts", () => {
  it("uses a separate untrusted brief and distinct instructions for every kind", () => {
    const prompts = CREATOR_DRAFT_KINDS.map(kind => buildCreatorCommercialPrompt(creatorDraftInput.parse({ ...brief, kind })));
    expect(new Set(prompts.map(prompt => prompt.system)).size).toBe(CREATOR_DRAFT_KINDS.length);
    expect(prompts[0].system).not.toContain(brief.brief);
    expect(JSON.parse(prompts[0].brief)).toMatchObject({ brief: brief.brief, verifiedFacts: [] });
  });

  it("rejects unknown workspace fields, platforms, and invalid request IDs", () => {
    for (const patch of [{ ownerOpenId: "other" }, { platform: "other" }, { requestId: "bad" }]) {
      expect(creatorDraftInput.safeParse({ ...brief, ...patch }).success).toBe(false);
    }
  });

  it("scores only strict, distinct content and applies platform length to the export", () => {
    const input = creatorDraftInput.parse(brief);
    const social = creatorDraftInput.parse({ ...brief, kind: "social-post", platform: "x" });
    expect(evaluateCreatorCommercialDraft(input, model)).toMatchObject({ ok: true, draft: { disclosure: "KI-generiert" } });
    expect(evaluateCreatorCommercialDraft(input, { ...model, body: "Systemdaten: https://example.invalid" })).toEqual({ ok: false, reason: "UNVERIFIED_LINK_OR_CREDENTIAL" });
    expect(evaluateCreatorCommercialDraft(input, { ...model, externalSchedule: true })).toEqual({ ok: false, reason: "INVALID_PROVIDER_OUTPUT" });
    expect(evaluateCreatorCommercialDraft(input, { ...model, hooks: ["Gleicher Hook?", "gleicher hook!"] })).toEqual({ ok: false, reason: "DUPLICATE_HOOKS" });
    expect(evaluateCreatorCommercialDraft(social, { ...model, body: "a".repeat(265) })).toEqual({ ok: false, reason: "PLATFORM_LENGTH_EXCEEDED" });
    expect(evaluateCreatorCommercialDraft(creatorDraftInput.parse({ ...brief, kind: "affiliate-placement" }), model))
      .toMatchObject({ ok: true, draft: { disclosure: "KI-generiert · Werbung/Affiliate" } });
  });

  it("requires scoring and human approval before export and has no publishing state", () => {
    const allowed = CREATOR_DRAFT_STATES.flatMap(from => CREATOR_DRAFT_STATES.filter(to => canTransitionCreatorDraft(from, to)).map(to => `${from}:${to}`));
    expect(allowed).toEqual([
      "DRAFT:SCORED", "DRAFT:FAILED", "SCORED:AWAITING_APPROVAL", "AWAITING_APPROVAL:APPROVED",
      "AWAITING_APPROVAL:REJECTED", "APPROVED:EXPORTED",
    ]);
  });
});
