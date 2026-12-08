import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CREATOR_CAPABILITY_MANIFEST } from "../server/creator-capability-registry";
import {
  createCreatorCapabilitySync,
  checkCreatorCapabilityRuntime,
  type CapabilityHealthProbe,
  type CreatorCapabilitySyncStore,
} from "../server/creator-capability-sync";

function setup(probe: CapabilityHealthProbe = () => true, timeoutMs?: number) {
  let persisted: unknown = null;
  let writes = 0;
  // A test-only model of the database read/CAS contract; no test state ships.
  const store: CreatorCapabilitySyncStore = {
    read: async () => structuredClone(persisted),
    compareAndSet: async (before, next) => {
      if (JSON.stringify(before) !== JSON.stringify(persisted)) return false;
      persisted = structuredClone(next);
      writes++;
      return true;
    },
  };
  return {
    service: createCreatorCapabilitySync({ store, probe, timeoutMs }),
    store,
    writes: () => writes,
  };
}

const initial = DEFAULT_CREATOR_CAPABILITY_MANIFEST.revision;
const candidate = (increment = 1) => ({
  ...structuredClone(DEFAULT_CREATOR_CAPABILITY_MANIFEST),
  revision: initial + increment,
});

describe("creator capability sync", () => {
  it("executes default tools and plugins as bounded local health checks", async () => {
    const controller = new AbortController();
    expect(await checkCreatorCapabilityRuntime(candidate(), controller.signal)).toBe(true);
    controller.abort();
    expect(await checkCreatorCapabilityRuntime(candidate(), controller.signal)).toBe(false);
  });

  it("publishes only after a healthy candidate; persisted state survives new worker", async () => {
    const { service, store, writes } = setup((manifest, signal) =>
      manifest.revision > initial && !signal.aborted,
    );
    expect(await service.read()).toMatchObject({ generation: 0, previous: null });
    expect(await service.activate(candidate(), 0)).toMatchObject({
      generation: 1,
      latestRevision: initial + 1,
      active: { revision: initial + 1 },
      previous: { revision: initial },
    });
    const newWorker = createCreatorCapabilitySync({ store, probe: () => true });
    expect((await newWorker.read()).active.revision).toBe(initial + 1);
    expect(writes()).toBe(1);
  });

  it("keeps the active version when schema validation or health fails", async () => {
    const probe = vi.fn(() => {
      throw new Error("Operational probe details are private");
    });
    const { service, writes } = setup(probe);
    await expect(service.activate({ ...candidate(), url: "https://example.test" }, 0))
      .rejects.toMatchObject({ code: "INVALID_MANIFEST" });
    expect(probe).not.toHaveBeenCalled();
    await expect(service.activate(candidate(), 0))
      .rejects.toMatchObject({ message: "HEALTH_CHECK_FAILED", code: "HEALTH_CHECK_FAILED" });
    expect((await service.read()).active.revision).toBe(initial);
    expect(writes()).toBe(0);
  });

  it("times out noncooperative probes without committing their late results", async () => {
    vi.useFakeTimers();
    try {
      let finish: ((ok: boolean) => void) | undefined;
      let probeSignal: AbortSignal | undefined;
      const { service, writes } = setup((_manifest, signal) => {
        probeSignal = signal;
        return new Promise<boolean>((resolve) => { finish = resolve; });
      }, 20);
      const rejected = expect(service.activate(candidate(), 0))
        .rejects.toMatchObject({ code: "HEALTH_CHECK_FAILED" });
      await vi.advanceTimersByTimeAsync(20);
      await rejected;
      expect(probeSignal?.aborted).toBe(true);
      finish?.(true);
      expect((await service.read()).active.revision).toBe(initial);
      expect(writes()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("prevents concurrent replaces across workers and rejects stale generations", async () => {
    const { service, store, writes } = setup();
    const competingWorker = createCreatorCapabilitySync({ store, probe: () => true });
    const results = await Promise.allSettled([
      service.activate(candidate(), 0),
      competingWorker.activate(candidate(2), 0),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });
    await expect(service.activate(candidate(3), 0)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(writes()).toBe(1);
  });

  it("restores the prior version once and retains a no-replay revision watermark", async () => {
    const { service } = setup();
    await expect(service.rollback(0)).rejects.toMatchObject({ code: "NO_ROLLBACK" });
    await service.activate(candidate(), 0);
    expect(await service.rollback(1)).toMatchObject({
      generation: 2,
      active: { revision: initial },
      previous: null,
      latestRevision: initial + 1,
    });
    await expect(service.activate(candidate(), 2)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(service.rollback(2)).rejects.toMatchObject({ code: "NO_ROLLBACK" });
    expect((await service.activate(candidate(2), 2)).active.revision).toBe(initial + 2);
  });

  it("fails closed for corrupt or unavailable persistence rather than assuming defaults", async () => {
    const corrupt = createCreatorCapabilitySync({
      store: { read: async () => ({}), compareAndSet: async () => true },
      probe: () => true,
    });
    await expect(corrupt.read()).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
    const broken = createCreatorCapabilitySync({
      store: {
        read: async () => null,
        compareAndSet: async () => { throw new Error("Database details are private"); },
      },
      probe: () => true,
    });
    await expect(broken.activate(candidate(), 0))
      .rejects.toMatchObject({ message: "STORAGE_UNAVAILABLE" });
  });
});
