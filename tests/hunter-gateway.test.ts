import { describe, expect, it, vi } from "vitest";
import { hunterConfig, hunterSelected, hunterChat, syncHunter } from "../server/_core/hunter-gateway";

describe("central free gateway", () => {
  const env = { FREE_ROUTE_HUNTER_BASE_URL: "https://gateway.example.test/v1", FREE_ROUTE_HUNTER_API_KEY: "test-central-key" };
  it("fails closed on partial and unsafe configuration", () => {
    expect(hunterSelected({ FREE_ROUTE_HUNTER_API_KEY: "test-key" })).toBe(true);
    expect(() => hunterConfig({ FREE_ROUTE_HUNTER_API_KEY: "test-key" })).toThrow();
    expect(() => hunterConfig({ ...env, FREE_ROUTE_HUNTER_BASE_URL: "http://gateway.example.test" })).toThrow();
  });
  it("forces free alias and rejects paid response evidence", async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, opts?: RequestInit) => {
      expect(opts?.redirect).toBe("error");
      expect(new Headers(opts?.headers).get("X-Route-Hunter-Free-Only")).toBe("1");
      expect(JSON.parse(String(opts?.body)).model).toBe("free");
      return Response.json({ choices: [{ message: { content: "OK" } }] },
        { headers: { "X-Route-Hunter-Cost-Tier": "free", "X-Route-Hunter-Stage": "1" } });
    });
    await expect(hunterChat(hunterConfig(env), { model: "paid" }, fetcher)).resolves.toMatchObject({ choices: [{ message: { content: "OK" } }] });
    await expect(hunterChat(hunterConfig(env), {}, async () => Response.json({ choices: [{ message: { content: "OK" } }] }))).rejects.toThrow();
  });
  it("shares the caller deadline without leaving a pending gateway request", async () => {
    const budget = new AbortController();
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("gateway-private diagnostic")), { once: true });
      }),
    );
    const call = hunterChat(hunterConfig(env), {}, fetcher, budget.signal);
    budget.abort();
    await expect(call).rejects.toThrow(/^LLM request timed out$/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("accepts only free manifest metadata and deduplicates reads", async () => {
    const config = hunterConfig({ ...env, FREE_ROUTE_HUNTER_API_KEY: "test-catalog-key" });
    const data = { schema_version: 1, policy: "STRICT_FREE_ONLY", live_verified: false, revision: "a".repeat(64),
      routes: [{ id: "free_model", kind: "llm", cost: 0, free_only: true, execution: "cli_only" }] };
    const fetcher = vi.fn(async () => Response.json(data));
    const results = await Promise.all([syncHunter(config, fetcher), syncHunter(config, fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results[0]).toMatchObject({ status: "ready", routeCount: 1, liveVerified: false });
    expect(await syncHunter({ ...config, key: "rotated-key" }, async () => Response.json({ ...data, routes: [{ ...data.routes[0], cost: 1 }] }))).toMatchObject({ status: "unavailable", revision: null });
  });
});
