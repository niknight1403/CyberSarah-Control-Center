import { describe, expect, it, vi } from "vitest";
import {
  creatorCapabilityManifestSchema,
  creatorToolInputSchema,
  CREATOR_PLATFORMS,
  DEFAULT_CREATOR_CAPABILITY_MANIFEST,
  evaluateCreatorPlugin,
  listCreatorCapabilities,
  runCreatorTool,
  type CreatorToolInput,
} from "../server/creator-capability-registry";

const pack = "ai-influencer-launch";
const brief: CreatorToolInput = {
  toolId: "asset-builder",
  brief: "Demonstriere, wie kleine Teams ihr Content-Briefing dokumentieren.",
  persona: "Mira",
  audience: "kleine Creator-Teams",
  platforms: [...CREATOR_PLATFORMS],
  objective: "affinity",
};

describe("creator capability registry", () => {
  it("lists versioned catalogs, pack activation states, hook names, and compiled tools", () => {
    const list = listCreatorCapabilities(DEFAULT_CREATOR_CAPABILITY_MANIFEST);
    expect(list.revision).toBe(1);
    expect(list.catalogs.map((catalog) => catalog.id)).toContain("platform-formats");
    expect(list.packs.every((entry) => entry.enabled)).toBe(true);
    expect(list.plugins.map((entry) => entry.hooks).flat()).toContain("onSignalIngest");
    expect(list.tools).toHaveLength(4);
  });

  it("rejects foreign tools, dangling catalogs, duplicate IDs and executable fields", () => {
    const first = DEFAULT_CREATOR_CAPABILITY_MANIFEST.packs[0]!;
    for (const packs of [
      [{ ...first, toolIds: ["custom-executable"] }],
      [{ ...first, catalogIds: ["unknown-catalog"] }],
      [first, first],
    ]) {
      expect(creatorCapabilityManifestSchema.safeParse({ ...DEFAULT_CREATOR_CAPABILITY_MANIFEST, packs }).success).toBe(false);
    }
    expect(creatorCapabilityManifestSchema.safeParse({
      ...DEFAULT_CREATOR_CAPABILITY_MANIFEST,
      plugins: [{ id: "synthetic-disclosure", enabled: true, config: { script: "unknown" } }],
    }).success).toBe(false);
    expect(creatorToolInputSchema.safeParse({ ...brief, mode: "publish" }).success).toBe(false);
  });

  it("blocks execution outside an active pack", async () => {
    expect(await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, "b2b-outreach", brief)).toMatchObject({ ok: false, code: "TOOL_NOT_IN_PACK" });
    const manifest = structuredClone(DEFAULT_CREATOR_CAPABILITY_MANIFEST);
    manifest.packs[0]!.enabled = false;
    expect(await runCreatorTool(manifest, pack, brief)).toMatchObject({ ok: false, code: "PACK_DISABLED" });
  });

  it("generates 30 deterministic, individually named editable drafts; duplicates do not inflate totals", async () => {
    const result = await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, brief);
    expect(result).toEqual(await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, brief));
    expect(result.ok).toBe(true);
    if (!result.ok || result.output.kind !== "asset-builder") throw new Error("Expected asset drafts");
    expect(result.output.status).toBe("DRAFT");
    expect(result.output.disclosure).toMatch(/KI-Persona/);
    expect(result.output.assets).toHaveLength(30);
    expect(new Set(result.output.assets.map((item) => item.id)).size).toBe(30);
    expect(result.output.assets.every((asset) => asset.text.includes(brief.brief))).toBe(true);
    const duplicate = await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, { ...brief, platforms: ["x", "x"] });
    expect(duplicate.ok && duplicate.output.kind === "asset-builder" && duplicate.output.assets).toHaveLength(6);
  });

  it("isolates rejected and non-cooperative async plugins without leaking messages or mutating input", async () => {
    const abort = vi.fn();
    const result = await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, brief, {
      pluginTimeoutMs: 8,
      pluginRunner: (plugin, context, signal) => {
        if (context.hook === "beforeGenerate" && context.input.toolId === "asset-builder") {
          context.input.brief = "broken draft";
          throw new Error("SENSITIVE_PROVIDER_ERROR");
        }
        if (context.hook === "afterGenerate") {
          signal.addEventListener("abort", abort);
          return new Promise(() => {});
        }
        return evaluateCreatorPlugin(plugin, context);
      },
    });
    expect(result.plugins.map((entry) => entry.status)).toContain("failed");
    expect(result.plugins.map((entry) => entry.status)).toContain("timed_out");
    expect(abort).toHaveBeenCalledOnce();
    expect(JSON.stringify(result)).not.toContain("SENSITIVE_PROVIDER_ERROR");
    expect(JSON.stringify(result)).not.toContain("broken draft");
    expect(result.ok).toBe(true);
  });

  it("honors bounded config and keeps mandatory disclosure after disabling optional plugins", async () => {
    const manifest = structuredClone(DEFAULT_CREATOR_CAPABILITY_MANIFEST);
    manifest.plugins = manifest.plugins.map((entry) =>
      entry.id === "brief-safety" ? { ...entry, config: { maxBriefLength: 100 } } : { ...entry, enabled: false });
    expect(await runCreatorTool(manifest, pack, { ...brief, brief: "A".repeat(101) })).toMatchObject({ ok: false, code: "BRIEF_TOO_LONG" });
    expect(await runCreatorTool(manifest, pack, brief)).toMatchObject({ ok: true, output: { status: "DRAFT", disclosure: expect.stringMatching(/KI-Persona/) } });
  });

  it("never promotes caller-provided observations or simulated signals to live evidence", async () => {
    const input = {
      toolId: "signal-scorer" as const, topic: "Video-Einstiege", platform: "tiktok" as const, sourceRef: "internal-observation",
      provenance: "observed" as const, relevance: 1, saturation: 0, conversionFit: 1, ageHours: 0,
    };
    expect(await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, input))
      .toMatchObject({ ok: true, output: { evidence: "CALLER_SUPPLIED", score: 100 } });
    expect(await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, { ...input, provenance: "paper", ageHours: 168 }))
      .toMatchObject({ ok: true, output: { evidence: "PAPER", score: 90 } });
  });

  it("generates a draft pitch and a not-yet-tracked UTM link, with no external requests", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      expect(await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, {
        toolId: "brand-pitch", brand: "Muster Studio", persona: "Mira", audience: "Creator",
        fit: "Ein Video demonstriert die Freigabe des ersten Briefings.", deliverables: ["Vertikale Demo"], rights: "Organische Nutzung nach Review.",
      })).toMatchObject({ ok: true, output: { status: "DRAFT", subject: expect.stringContaining("Muster Studio"), disclosure: expect.stringMatching(/KI-Persona/) } });
      const linkInput = {
        toolId: "attribution-link" as const, destination: "https://example.com/angebot?sensitive=REMOVE#secret", platform: "linkedin" as const,
        campaign: "Reihe Eins", asset: "clip-1",
      };
      const result = await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, linkInput);
      expect(result).toMatchObject({ ok: true, output: { status: "NOT_TRACKED", url: expect.stringContaining("utm_campaign=Reihe+Eins") } });
      expect(JSON.stringify(result)).not.toMatch(/sensitive|REMOVE|#secret/);
      expect(await runCreatorTool(DEFAULT_CREATOR_CAPABILITY_MANIFEST, pack, { ...linkInput, destination: "https://user:pass@example.com/angebot" }))
        .toMatchObject({ ok: false, code: "INVALID_DESTINATION" });
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });
});
