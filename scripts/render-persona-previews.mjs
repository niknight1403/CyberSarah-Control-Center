/** Local, bounded FFmpeg preview pipeline; it never contacts a provider or publishes. */
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, statSync, renameSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../assets/persona-media/", import.meta.url));
const catalog = JSON.parse(readFileSync(join(dir, "previews.json"), "utf8"));
const names = ["mira", "jules", "nika"];
const work = mkdtempSync(join(tmpdir(), "cs-persona-preview-"));
const verifyOnly = process.argv.includes("--verify");
const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const fingerprint = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

function run(tool, args) {
  const result = spawnSync(tool, args, { cwd: work, timeout: 55_000, encoding: "utf8", maxBuffer: 256_000,
    env: { ...process.env, TZ: "UTC", LC_ALL: "C" } });
  if (result.status !== 0) throw new Error(`${tool} failed: ${result.error?.message ?? result.stderr.slice(0, 400)}`);
  return result.stdout;
}

function verifyVideo(file) {
  const info = JSON.parse(run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "-show_entries",
    "stream=codec_name,codec_type,width,height:format=duration", "-of", "json", file]));
  const stream = info.streams?.[0];
  const duration = Number(info.format?.duration);
  if (info.streams?.length !== 1 || stream?.codec_type !== "video" || stream.codec_name !== "h264" ||
      stream.width !== 432 || stream.height !== 768 || duration < 6.9 || duration > 7.1 ||
      statSync(file).size < 10000 || statSync(file).size > 600000) throw new Error("Invalid preview media.");
  run("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file,pipe", "-i", file, "-f", "null", "-"]);
  return { duration, bytes: statSync(file).size, sha256: fingerprint(file) };
}

try {
  const evidence = {};
  for (const id of names) {
    const row = catalog[id];
    if (!row || !/^[0-9a-f]{6}$/.test(row.color)) throw new Error("Invalid local persona configuration.");
    const photo = join(dir, `${id}.jpg`);
    const photoInfo = JSON.parse(run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe",
      "-show_entries", "stream=codec_name,width,height", "-of", "json", photo])).streams?.[0];
    if (photoInfo?.codec_name !== "mjpeg" || photoInfo.width !== 432 || photoInfo.height !== 576 || statSync(photo).size > 200000) {
      throw new Error("Invalid local persona portrait.");
    }

    const dest = join(dir, `${id}.mp4`);
    const draft = join(work, `${id}.mp4`);
    if (!verifyOnly) {
      writeFileSync(join(work, "name.txt"), row.name);
      writeFileSync(join(work, "line1.txt"), row.line1);
      writeFileSync(join(work, "line2.txt"), row.line2);
      writeFileSync(join(work, "label.txt"), "KI-PERSÖNLICHKEIT  ·  STUMME VORSCHAU");
      const layer = (file, size, x, y, extra = "") => `drawtext=fontfile=${font}:textfile=${file}.txt:expansion=none:fontsize=${size}:fontcolor=white:x=${x}:y=${y}${extra}`;
      const vf = [
        "scale=864:1152",
        "zoompan=z='1.0+on*0.0007':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=168:s=432x576:fps=24",
        "pad=432:768:0:0:0x101324",
        `drawbox=x=22:y=557:w=60:h=4:color=0x${row.color}:t=fill`,
        layer("name", 34, 22, 576),
        layer("line1", 19, 22, 635, ":enable='lt(t,3.5)'"),
        layer("line2", 19, 22, 635, ":enable='gte(t,3.5)'"),
        layer("label", 10, 22, 719),
        "format=yuv420p",
      ].join(",");
      run("ffmpeg", ["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file,pipe", "-i", photo,
        "-vf", vf, "-t", "7", "-an", "-c:v", "libx264", "-threads", "1", "-crf", "27", "-movflags", "+faststart", draft]);
    }
    const video = verifyVideo(verifyOnly ? dest : draft);
    evidence[id] = { provenance: "original-ai-portrait", delivery: "preview-only", photoSha256: fingerprint(photo), ...video, photoBundleHash: createHash("md5").update(readFileSync(photo)).digest("hex"), photoBytes: statSync(photo).size, videoBundleHash: createHash("md5").update(readFileSync(verifyOnly ? dest : draft)).digest("hex") };
  }
  const manifest = join(dir, "verified-previews.json");
  if (verifyOnly) {
    const saved = JSON.parse(readFileSync(manifest, "utf8"));
    if (JSON.stringify(saved) !== JSON.stringify(evidence)) throw new Error("Preview checksum does not match.");
  } else {
    // All videos are validated before any existing deliverable is replaced.
    for (const id of names) {
      const temporary = join(dir, `.${id}.${process.pid}.mp4`);
      copyFileSync(join(work, `${id}.mp4`), temporary);
      renameSync(temporary, join(dir, `${id}.mp4`));
    }
    writeFileSync(manifest, JSON.stringify(evidence, null, 2) + "\n");
  }
  console.info("PASS: three photos and three decodable, checksummed seven-second preview clips.");
} finally {
  rmSync(work, { recursive: true, force: true });
}
