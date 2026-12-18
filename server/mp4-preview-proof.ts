import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { VIDEO_LIMITS } from "../lib/video-assembly-logic";

const exec = promisify(execFile);

export type Mp4PreviewProof = {
  sha256: string;
  bytes: number;
  seconds: number;
  width: number;
  height: number;
};

/** Only for server-generated (or server-cached) files. Never accepts a client URL or path. */
export async function proveMp4Preview(bytes: Buffer): Promise<Mp4PreviewProof | null> {
  if (bytes.length < 16 || bytes.length > VIDEO_LIMITS.maxVideoBytes ||
      bytes.toString("ascii", 4, 8) !== "ftyp") return null;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(join(tmpdir(), "cs-mp4-proof-"));
    const file = join(dir, "preview.mp4");
    await writeFile(file, bytes, { mode: 0o600 });
    const flags = ["-protocol_whitelist", "file", "-f", "mov"];
    const { stdout } = await exec("ffprobe", [
      "-v", "error", ...flags, "-show_entries",
      "format=duration:stream=codec_type,codec_name,width,height", "-of", "json", file,
    ], { timeout: 10_000, maxBuffer: 64 * 1024 });
    const report = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
    };
    const seconds = Number(report.format?.duration);
    const videos = report.streams?.filter(s => s.codec_type === "video") ?? [];
    const audios = report.streams?.filter(s => s.codec_type === "audio") ?? [];
    const video = videos.length === 1 && videos[0]?.codec_name === "h264" ? videos[0] : undefined;
    const audio = audios.length === 1 && audios[0]?.codec_name === "aac";
    const { width, height } = video ?? {};
    if (!audio || !width || !height || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > 1920 || height > 1920 ||
        !Number.isFinite(seconds) || seconds <= 0 || seconds > VIDEO_LIMITS.maxTotalSeconds + 2) return null;
    // Container metadata alone does not establish that the frames and audio decode.
    await exec("ffmpeg", [
      "-nostdin", "-v", "error", "-xerror", "-threads", "2", ...flags, "-i", file,
      "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-",
    ], { timeout: 90_000, maxBuffer: 64 * 1024 });
    return { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length, seconds, width, height };
  } catch {
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
