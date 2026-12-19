import { createRequire } from "node:module";
import { resolve, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { digest } from "./policy";

const local = createRequire(resolve("package.json"));
function image(bytes: Buffer) {
  const sharp = local("sharp");
  return sharp(bytes, { limitInputPixels: 16000000, failOn: "warning" });
}
function bucket(kind: "masters" | "copies") {
  const root = process.env.VC_PRIVATE_ROOT;
  if (!root || !root.startsWith("/") || resolve(root).startsWith(process.cwd()))
    throw Error("Private volume required");
  return join(root, kind);
}
export async function put(
  kind: "masters" | "copies",
  key: string,
  bytes: Buffer,
) {
  const dir = bucket(kind);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, key), bytes, { flag: "wx", mode: 0o600 });
}
export function copy(key: string) {
  return readFile(join(bucket("copies"), key));
}
export async function master(key: string, hash: string) {
  const b = await readFile(join(bucket("masters"), key));
  if (digest(b) !== hash) throw Error("Integrity");
  return b;
}
export async function inspect(b: Buffer) {
  if (b.length > 8000000) throw Error("Size");
  const m = await image(b).metadata();
  if (
    !["webp", "jpeg", "png"].includes(m.format) ||
    (m.pages ?? 1) !== 1 ||
    Math.min(m.width, m.height) < 320
  )
    throw Error("Format");
  return {
    mime: "image/" + m.format,
    width: Number(m.width),
    height: Number(m.height),
  };
}
export async function watermark(
  b: Buffer,
  name: string,
  fp: string,
  preview = false,
): Promise<Buffer> {
  if (!/^[A-Z0-9-]+$/.test(fp)) throw Error("Fingerprint");
  await inspect(b);
  const { data, info } = await image(b)
    .rotate()
    .resize({
      width: preview ? 640 : 4096,
      height: preview ? 640 : 4096,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png()
    .toBuffer({ resolveWithObject: true });
  const w = info.width,
    h = info.height;
  const label = name.replace(/[^\p{L}\p{N} -]/gu, "").slice(0, 20);
  const svg =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
 <text x="50%" y="50%" text-anchor="middle" transform="rotate(-20 ${w / 2} ${h / 2})" fill="white" stroke="black" stroke-width=".5" opacity="${preview ? 0.65 : 0.22}" font-family="sans-serif" font-size="${w / 34}">${label} · ${fp}</text></svg>`);
  return image(data)
    .composite([{ input: svg }])
    .withExif({ IFD0: { ImageDescription: fp } })
    .webp({ quality: 88 })
    .toBuffer();
}
