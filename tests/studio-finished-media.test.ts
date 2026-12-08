import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";

import descriptions from "../assets/persona-media/previews.json";
import verification from "../assets/persona-media/verified-previews.json";

const ids = ["mira", "jules", "nika"] as const;
const asset = (name: string) => readFileSync(new URL(`../assets/persona-media/${name}`, import.meta.url));
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("bundled finished studio media", () => {
  it.each(ids)("%s has the original JPEG and MP4, labelled as a preview", (id) => {
    const photo = asset(`${id}.jpg`);
    const clip = asset(`${id}.mp4`);
    const record = verification[id];
    expect(photo.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    expect(clip.subarray(4, 8).toString("ascii")).toBe("ftyp");
    expect(sha256(photo)).toBe(record.photoSha256);
    expect(sha256(clip)).toBe(record.sha256);
    expect(clip.length).toBe(record.bytes);
    expect(record.duration).toBe(7);
    expect(record.delivery).toBe("preview-only");
    expect(descriptions[id].description.trim().length).toBeGreaterThan(10);
  });
});
