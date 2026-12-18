import { createHash } from "node:crypto";
import { z } from "zod";
import { DEFAULT_CREATOR_CAPABILITY_MANIFEST, runCreatorTool } from "./creator-capability-registry";

export const rdBuiltinPluginManifest = z.strictObject({
  schemaVersion: z.literal(1),
  pluginKey: z.literal("brief-safety"),
  version: z.literal("1.0.0"),
  runtime: z.literal("prompt_recipe"),
  capability: z.literal("validate-creator-brief-length"),
  maxBriefLength: z.number().int().min(100).max(900),
  envReferences: z.tuple([]),
});
export type RdBuiltinPlugin = z.infer<typeof rdBuiltinPluginManifest>;

export function rdPluginDigest(manifest: unknown): string {
  const validated = rdBuiltinPluginManifest.parse(manifest);
  return createHash("sha256").update(JSON.stringify(validated)).digest("hex");
}

export async function inspectRdBuiltinPlugin(input: unknown) {
  const manifest = rdBuiltinPluginManifest.parse(input);
  const registry = structuredClone(DEFAULT_CREATOR_CAPABILITY_MANIFEST);
  registry.plugins = registry.plugins.map(plugin => plugin.id === "brief-safety"
    ? { id: "brief-safety", enabled: true, config: { maxBriefLength: manifest.maxBriefLength } } : plugin);
  const probe = (brief: string) => runCreatorTool(registry, "ai-influencer-launch", {
    toolId: "asset-builder", brief, persona: "Jules", audience: "Testzielgruppe",
    platforms: ["instagram"], objective: "affinity",
  });
  const pass = await probe("Katalogtest: verständliche Produktbeschreibung für einen fiktiven Betrieb.");
  const fail = await probe("X".repeat(manifest.maxBriefLength + 1));
  const shortBriefAccepted = pass.ok && pass.output.kind === "asset-builder" && pass.output.status === "DRAFT" &&
    pass.plugins.some(p => p.id === "brief-safety" && p.status === "ok");
  const longBriefRejected = !fail.ok && fail.code === "BRIEF_TOO_LONG";
  return {
    manifest, checksum: rdPluginDigest(manifest),
    sandboxStatus: shortBriefAccepted && longBriefRejected ? "PASS" as const : "FAIL" as const,
    proof: { shortBriefAccepted, longBriefRejected, mode: "DRY_RUN" as const },
  };
}

export const RD_BRIEF_SAFETY_V1 = rdBuiltinPluginManifest.parse({
  schemaVersion: 1, pluginKey: "brief-safety", version: "1.0.0", runtime: "prompt_recipe",
  capability: "validate-creator-brief-length", maxBriefLength: 900, envReferences: [],
});
