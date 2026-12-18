import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { proveMp4Preview } from "../server/mp4-preview-proof";

describe("MP4 preview verifier", () => {
  it("does not mistake a script, an empty file, or random bytes for a preview", async () => {
    for (const bytes of [Buffer.alloc(0), Buffer.from("Skript ohne gerendertes Video"), Buffer.alloc(950, 1)]) {
      await expect(proveMp4Preview(bytes)).resolves.toBeNull();
    }
  });

  it("does not accept an MP4 header without decodable audio and video", async () => {
    const bytes = Buffer.alloc(48);
    bytes.writeUInt32BE(24);
    bytes.write("ftypisom", 4);
    await expect(proveMp4Preview(bytes)).resolves.toBeNull();
  });
});
