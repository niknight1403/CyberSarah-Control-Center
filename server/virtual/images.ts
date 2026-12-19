import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { DB } from "./service";
import { digest } from "./policy";

const local = createRequire(resolve("package.json"));
function image(bytes: Buffer) {
  const sharp = local("sharp");
  return sharp(bytes, { limitInputPixels: 16000000, failOn: "warning" });
}
type Kind = "masters" | "copies";
function secret(kind: Kind) {
  const key = process.env[kind === "masters" ? "VC_MASTER_KEY" : "VC_COPY_KEY"];
  if (
    !key ||
    !/^[a-f0-9]{64}$/.test(key) ||
    process.env.VC_MASTER_KEY === process.env.VC_COPY_KEY
  )
    throw Error("Storage configuration");
  return Buffer.from(key, "hex");
}
export async function put(db: DB, kind: Kind, id: string, bytes: Buffer) {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secret(kind), nonce);
  c.setAAD(Buffer.from(kind + ":" + id));
  const data = Buffer.concat([c.update(bytes), c.final()]);
  await db.query("INSERT INTO private_objects VALUES($1,$2,$3,$4,$5)", [
    kind,
    id,
    data,
    nonce,
    c.getAuthTag(),
  ]);
}
async function read(db: DB, kind: Kind, id: string) {
  const obj = (
    await db.query("SELECT * FROM private_objects WHERE kind=$1 AND id=$2", [
      kind,
      id,
    ])
  ).rows[0];
  const c = createDecipheriv("aes-256-gcm", secret(kind), obj.nonce);
  c.setAAD(Buffer.from(kind + ":" + id));
  c.setAuthTag(obj.tag);
  return Buffer.concat([c.update(obj.ciphertext), c.final()]);
}
export function copy(db: DB, key: string) {
  return read(db, "copies", key);
}
export async function master(db: DB, key: string, hash: string) {
  const b = await read(db, "masters", key);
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
