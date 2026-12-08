import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLlmRequestBudget,
  fetchLlmWithBudget,
  LlmRequestTimeout,
} from "../server/_core/llm-request-budget";

const url = "https://provider.example.test/chat";
const forever = (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
  new Promise((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("network detail")), { once: true });
  });

afterEach(() => vi.useRealTimers());

describe("provider request deadline and backoff", () => {
  it("uses exponential equal-jitter delay only for transient failures", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error("network detail"))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const response = fetchLlmWithBudget(url, {}, createLlmRequestBudget(), fetcher, () => 0);
    await vi.advanceTimersByTimeAsync(249);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(499);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(response).resolves.toMatchObject({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls.every(([, options]) => options?.redirect === "error")).toBe(true);
  });

  it.each([401, 403, 429, 503])("hands HTTP %i with long Retry-After back to provider fallback", async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, { status, headers: { "Retry-After": "30" } }),
    );
    await expect(fetchLlmWithBudget(url, {}, createLlmRequestBudget(), fetcher)).resolves.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("aborts pending network work when the entire call expires and does not retry", async () => {
    const deadline = new AbortController();
    const fetcher = vi.fn(forever);
    const operation = fetchLlmWithBudget(url, {}, deadline.signal, fetcher);
    deadline.abort();
    await expect(operation).rejects.toBeInstanceOf(LlmRequestTimeout);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("aborts during backoff before the next request can start", async () => {
    vi.useFakeTimers();
    const deadline = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const operation = fetchLlmWithBudget(url, {}, deadline.signal, fetcher);
    const rejection = expect(operation).rejects.toBeInstanceOf(LlmRequestTimeout);
    await vi.advanceTimersByTimeAsync(1);
    deadline.abort();
    await rejection;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("provider circuit recovery", () => {
  it("does not reserve a probe from dashboard reads and admits one half-open caller", async () => {
    const {
      abandonProviderCircuitProbe, CIRCUIT_OPEN_MS, providerCircuitAllows, providerCircuitCanAttempt,
      providerCircuitSnapshot, recordProviderCircuitFailure, recordProviderCircuitSuccess,
    } = await import("../lib/provider-circuit-breaker-logic");
    const route = "isolated-circuit-budget-test";
    recordProviderCircuitFailure(route, 401, 20, 1_000);
    const retryAt = 1_000 + CIRCUIT_OPEN_MS;
    expect(providerCircuitAllows(route, retryAt - 1)).toBe(false);
    expect(providerCircuitCanAttempt(route, retryAt)).toBe(true);
    expect(providerCircuitSnapshot(retryAt).find((entry) => entry.source === route)?.state).toBe("OPEN");
    expect(providerCircuitAllows(route, retryAt)).toBe(true);
    expect(providerCircuitAllows(route, retryAt)).toBe(false);
    abandonProviderCircuitProbe(route);
    expect(providerCircuitAllows(route, retryAt)).toBe(true);
    recordProviderCircuitFailure(route, 503, 50, retryAt);
    expect(providerCircuitAllows(route, retryAt + 1)).toBe(false);
    expect(providerCircuitAllows(route, retryAt + CIRCUIT_OPEN_MS)).toBe(true);
    recordProviderCircuitSuccess(route, 20);
    expect(providerCircuitSnapshot().find((entry) => entry.source === route)?.state).toBe("CLOSED");
  });
});
