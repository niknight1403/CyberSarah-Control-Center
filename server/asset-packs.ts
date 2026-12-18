/**
 * Sprint 280 — Asset-Pack-Persistenz & Verwaltung (Outfit/Sets).
 *
 * Speicherung: KV-Store pro Nutzer (schlank, keine neue Tabelle, RLS bleibt
 * beim Nutzer-Scope). Ehrlich: kein Versionsverlauf, kein Undo — Packs sind
 * leichtgewichtige Konfiguration, keine Buchhaltung.
 */

import * as db from "./db";
import {
  ASSET_PACK_LIMITS,
  parseStoredPacks,
  pickActivePacks,
  validateAssetPackInput,
  type AssetPack,
  type AssetPackKind,
} from "../lib/asset-packs-logic";

function assetPacksKey(openId: string): string {
  return `assetpacks.user.${openId}`;
}

/** Alle Packs eines Nutzers (geparst, kaputte Einträge verworfen). */
export async function listAssetPacksForUser(openId: string): Promise<AssetPack[]> {
  const raw = await db.getModelRouterSetting<unknown>(assetPacksKey(openId));
  return parseStoredPacks(raw);
}

export async function saveAssetPacksForUser(openId: string, packs: AssetPack[]): Promise<void> {
  await db.setModelRouterSetting(assetPacksKey(openId), packs);
}

/** Aktive Packs (Outfit + Sets) eines Nutzers für die Render-Pipeline. */
export async function activePacksForUser(openId: string): Promise<{
  outfit: AssetPack | null;
  sets: AssetPack | null;
}> {
  return pickActivePacks(await listAssetPacksForUser(openId));
}

export type AssetPackMutationResult =
  | { ok: true; packs: AssetPack[] }
  | { ok: false; error: string; retryHint: string | null };

async function mutatePacks(openId: string, operation: (packs: AssetPack[]) => AssetPackMutationResult) {
  let result: AssetPackMutationResult | undefined;
  await db.updateModelRouterSettingAtomic<AssetPack[]>(assetPacksKey(openId), raw => {
    const packs = parseStoredPacks(raw);
    result = operation(packs);
    return result.ok ? result.packs : packs;
  });
  return result!;
}

/** Add a deterministic inactive pack, without replacing an active pack or user edits. */
export async function savePreparedCreatorPack(openId: string, pack: AssetPack): Promise<"created"|"existing"|"full"> {
  let outcome: "created"|"existing"|"full" = "full";
  await mutatePacks(openId, packs => {
    if (packs.some(item => item.id === pack.id)) { outcome = "existing"; return { ok: true, packs }; }
    if (packs.length >= ASSET_PACK_LIMITS.maxPacksPerUser) return { ok: true, packs };
    outcome = "created";
    return { ok: true, packs: [...packs, { ...pack, active: false }] };
  });
  return outcome;
}

export async function createAssetPack(
  openId: string,
  input: { kind?: unknown; name?: unknown; promptModifiers?: unknown; fallbackColors?: unknown },
): Promise<AssetPackMutationResult> {
  const validation = validateAssetPackInput(input);
  if (!validation.ok) return validation;
  return mutatePacks(openId, existing => {
    if (existing.length >= ASSET_PACK_LIMITS.maxPacksPerUser) return {
      ok: false, error: `Maximal ${ASSET_PACK_LIMITS.maxPacksPerUser} Packs pro Konto.`,
      retryHint: "Alte Packs löschen, dann neu anlegen.",
    };
    return { ok: true, packs: [...existing.map(p =>
      p.active && p.kind === validation.pack.kind ? { ...p, active: false } : p), validation.pack] };
  });
}

export async function setAssetPackActive(openId: string, packId: string, active: boolean): Promise<AssetPackMutationResult> {
  return mutatePacks(openId, packs => {
    const target = packs.find(p => p.id === packId);
    if (!target) return { ok: false, error: "Pack nicht gefunden.", retryHint: null };
    return { ok: true, packs: packs.map(p => p.id === packId ? { ...p, active } :
      active && p.kind === target.kind ? { ...p, active: false } : p) };
  });
}

export async function deleteAssetPack(openId: string, packId: string): Promise<AssetPackMutationResult> {
  return mutatePacks(openId, packs => {
    const remaining = packs.filter(p => p.id !== packId);
    return remaining.length === packs.length ? { ok: false, error: "Pack nicht gefunden.", retryHint: null } : { ok: true, packs: remaining };
  });
}
