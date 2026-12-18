import { describe, expect, it } from "vitest";
import { inspectRdBuiltinPlugin, rdPluginDigest, RD_BRIEF_SAFETY_V1 } from "../server/rd-lab-plugin-proof";
describe("R&D built-in plugin sandbox", () => {
  it("runs the real allowlisted hook against an accepted and a rejected brief", async () => {
    const result = await inspectRdBuiltinPlugin(RD_BRIEF_SAFETY_V1);
    expect(result).toMatchObject({ sandboxStatus:"PASS", proof: { mode:"DRY_RUN", shortBriefAccepted:true, longBriefRejected:true } });
    expect(result.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(rdPluginDigest({ ...RD_BRIEF_SAFETY_V1, maxBriefLength: 800 })).not.toBe(result.checksum);
  });
  it("rejects foreign plugins, URL injection, and env values", async () => {
    await expect(inspectRdBuiltinPlugin({ ...RD_BRIEF_SAFETY_V1, pluginKey: "unknown-plugin" })).rejects.toThrow();
    await expect(inspectRdBuiltinPlugin({ ...RD_BRIEF_SAFETY_V1, endpoint: "https://example.invalid" })).rejects.toThrow();
    await expect(inspectRdBuiltinPlugin({ ...RD_BRIEF_SAFETY_V1, envReferences: ["UNTRUSTED"] })).rejects.toThrow();
  });
});
