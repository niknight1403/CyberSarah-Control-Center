import { afterEach, describe, expect, it, vi } from "vitest";
import { createTrendSignalProvider } from "../server/trend-signal-provider";

const xml = "<rss><channel><item><title>Beispielthema</title></item>" +
  "<item><title>  beispielthema  </title></item></channel></rss>";

afterEach(() => vi.useRealTimers());

describe("public trend provider", () => {
  it("deduplicates concurrent and equivalent trends, then distinguishes cached stale data from verified input", async () => {
    let now = 1_000;
    const load = vi.fn<(signal: AbortSignal) => Promise<string>>()
      .mockResolvedValueOnce(xml)
      .mockResolvedValue("<rss><channel></channel></rss>");
    const fetch = createTrendSignalProvider({ load, now: () => now, circuitSource: "test-cache-trends" });
    const [first, second] = await Promise.all([fetch(), fetch()]);
    expect(first.trends).toHaveLength(1);
    expect(second).toEqual(first);
    expect(first.freshness).toBe("fresh");
    expect(load).toHaveBeenCalledTimes(1);
    now += 121_000;
    const stale = await fetch();
    expect(stale).toMatchObject({ ok: false, freshness: "stale", checkedAt: first.checkedAt });
    expect(stale.trends).toEqual(first.trends);
    now += 6 * 60 * 60_000;
    expect(await fetch()).toMatchObject({ ok: false, freshness: "unavailable", trends: [], checkedAt: null });
  });

  it("uses a single transient retry and never leaks provider exception text", async () => {
    vi.useFakeTimers();
    const load = vi.fn<(signal: AbortSignal) => Promise<string>>()
      .mockRejectedValue(new Error("provider-private diagnostic"));
    const fetch = createTrendSignalProvider({ load, random: () => 0, circuitSource: "test-retry-trends" });
    const result = fetch();
    await vi.advanceTimersByTimeAsync(250);
    await expect(result).resolves.toEqual({
      ok: false, trends: [], detail: "Trend-Quelle vorübergehend nicht erreichbar.",
      freshness: "unavailable", checkedAt: null,
    });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
