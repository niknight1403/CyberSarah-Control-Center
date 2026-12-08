import { z } from "zod";
import {
  creatorCapabilityManifestSchema,
  DEFAULT_CREATOR_CAPABILITY_MANIFEST,
  runCreatorTool,
  type CreatorCapabilityManifest,
  type CreatorToolId,
  type CreatorToolInput,
} from "./creator-capability-registry";

const MAX_MANIFEST_BYTES = 192 * 1024;
const DEFAULT_PROBE_TIMEOUT_MS = 4_000;
const generationSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const stateSchema = z.strictObject({
  generation: generationSchema,
  latestRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  active: creatorCapabilityManifestSchema,
  previous: creatorCapabilityManifestSchema.nullable(),
}).refine(
  ({ active, previous, latestRevision }) =>
    active.revision <= latestRevision &&
    (previous === null || previous.revision < active.revision),
);

export type CreatorCapabilityState = z.infer<typeof stateSchema>;
export type CapabilityHealthProbe = (
  manifest: CreatorCapabilityManifest,
  signal: AbortSignal,
) => Promise<boolean> | boolean;

export type CapabilitySyncErrorCode =
  | "INVALID_MANIFEST"
  | "CONFLICT"
  | "NO_ROLLBACK"
  | "HEALTH_CHECK_FAILED"
  | "STORAGE_UNAVAILABLE";

export class CapabilitySyncError extends Error {
  constructor(public readonly code: CapabilitySyncErrorCode) {
    super(code);
    this.name = "CapabilitySyncError";
  }
}

/** null means the registry has never been changed. CAS must be atomic across workers. */
export interface CreatorCapabilitySyncStore {
  read(): Promise<unknown>;
  compareAndSet(previous: unknown, next: CreatorCapabilityState): Promise<boolean>;
}

function decodeState(raw: unknown): CreatorCapabilityState {
  if (raw === null) {
    return {
      generation: 0,
      latestRevision: DEFAULT_CREATOR_CAPABILITY_MANIFEST.revision,
      active: creatorCapabilityManifestSchema.parse(DEFAULT_CREATOR_CAPABILITY_MANIFEST),
      previous: null,
    };
  }
  const parsed = stateSchema.safeParse(raw);
  if (!parsed.success) throw new CapabilitySyncError("STORAGE_UNAVAILABLE");
  return parsed.data;
}

function validateManifest(input: unknown): CreatorCapabilityManifest {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(input);
  } catch {
    throw new CapabilitySyncError("INVALID_MANIFEST");
  }
  if (!encoded || Buffer.byteLength(encoded, "utf8") > MAX_MANIFEST_BYTES) {
    throw new CapabilitySyncError("INVALID_MANIFEST");
  }
  const parsed = creatorCapabilityManifestSchema.safeParse(input);
  if (!parsed.success) throw new CapabilitySyncError("INVALID_MANIFEST");
  return parsed.data;
}

async function assertHealthy(
  probe: CapabilityHealthProbe,
  candidate: CreatorCapabilityManifest,
  timeoutMs: number,
): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(false);
      }, timeoutMs);
    });
    const check = Promise.resolve().then(() => probe(structuredClone(candidate), controller.signal));
    if (await Promise.race([check, timeout]) !== true) {
      throw new CapabilitySyncError("HEALTH_CHECK_FAILED");
    }
  } catch {
    // Probe exceptions may contain credentials, provider headers or user data.
    throw new CapabilitySyncError("HEALTH_CHECK_FAILED");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Stage by value, check compatibility while the prior manifest remains active,
 * then publish with cross-process CAS. No remote code, URLs or secrets are fetched.
 */
export function createCreatorCapabilitySync({
  store,
  probe,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
}: {
  store: CreatorCapabilitySyncStore;
  probe: CapabilityHealthProbe;
  timeoutMs?: number;
}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new RangeError("Invalid capability probe timeout");
  }

  async function load() {
    try {
      const raw = await store.read();
      return { raw, state: decodeState(raw) };
    } catch {
      throw new CapabilitySyncError("STORAGE_UNAVAILABLE");
    }
  }

  async function persist(previous: unknown, next: CreatorCapabilityState) {
    let written: boolean;
    try {
      written = await store.compareAndSet(previous, next);
    } catch {
      throw new CapabilitySyncError("STORAGE_UNAVAILABLE");
    }
    if (!written) throw new CapabilitySyncError("CONFLICT");
    return next;
  }

  function assertGeneration(current: CreatorCapabilityState, expected: number) {
    if (current.generation !== expected || expected >= Number.MAX_SAFE_INTEGER) {
      throw new CapabilitySyncError("CONFLICT");
    }
  }

  return {
    async read() {
      return (await load()).state;
    },
    async activate(input: unknown, expectedGeneration: number) {
      const candidate = validateManifest(input);
      const { raw, state } = await load();
      assertGeneration(state, expectedGeneration);
      if (candidate.revision <= state.latestRevision) {
        throw new CapabilitySyncError("CONFLICT");
      }

      await assertHealthy(probe, candidate, timeoutMs);
      return persist(raw, {
        generation: state.generation + 1,
        latestRevision: candidate.revision,
        active: candidate,
        previous: state.active,
      });
    },
    async rollback(expectedGeneration: number) {
      const { raw, state } = await load();
      assertGeneration(state, expectedGeneration);
      if (!state.previous) throw new CapabilitySyncError("NO_ROLLBACK");

      await assertHealthy(probe, state.previous, timeoutMs);
      return persist(raw, {
        generation: state.generation + 1,
        latestRevision: state.latestRevision,
        active: state.previous,
        previous: null,
      });
    },
  };
}


const PROBE_INPUT = {
  "signal-scorer": {
    toolId: "signal-scorer", topic: "Capability compatibility check",
    platform: "instagram", sourceRef: "internal-health-check", provenance: "paper",
    relevance: 0.8, saturation: 0.2, conversionFit: 0.6, ageHours: 0,
  },
  "asset-builder": {
    toolId: "asset-builder", brief: "Demonstrate the local creative planning workflow.",
    persona: "Internal test persona", audience: "Internal audience",
    platforms: ["instagram"], objective: "reach",
  },
  "attribution-link": {
    toolId: "attribution-link", destination: "https://example.test/compatibility",
    platform: "instagram", campaign: "capability-check", asset: "local-check",
  },
  "brand-pitch": {
    toolId: "brand-pitch", brand: "Internal health check", persona: "Internal test persona",
    audience: "Internal audience", fit: "Local runtime validation only.",
    deliverables: ["Unpublished test draft"], rights: "No publication or delivery.",
  },
} satisfies Record<CreatorToolId, CreatorToolInput>;

/** Exercise every enabled local tool and its hooks; never treat this as provider/live health. */
export async function checkCreatorCapabilityRuntime(
  manifest: CreatorCapabilityManifest,
  signal: AbortSignal,
): Promise<boolean> {
  for (const pack of manifest.packs) {
    if (!pack.enabled) continue;
    for (const toolId of pack.toolIds) {
      if (signal.aborted) return false;
      const result = await runCreatorTool(manifest, pack.id, PROBE_INPUT[toolId], { pluginTimeoutMs: 100 });
      if (!result.ok || result.output.kind !== toolId ||
          result.plugins.some((plugin) => plugin.status !== "ok")) return false;
      const { output } = result;
      if (output.kind === "asset-builder" &&
          (output.status !== "DRAFT" || output.assets.length !== 6 || !output.disclosure)) return false;
      if (output.kind === "brand-pitch" &&
          (output.status !== "DRAFT" || !output.subject || !output.body || !output.disclosure)) return false;
      if (output.kind === "signal-scorer" &&
          (output.evidence !== "PAPER" || output.score !== 76)) return false;
      if (output.kind === "attribution-link" &&
          (output.status !== "NOT_TRACKED" || !output.url.includes("utm_content=local-check"))) return false;
    }
  }
  return !signal.aborted;
}
