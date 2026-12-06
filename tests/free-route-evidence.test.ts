import { describe, expect, it, vi } from "vitest";
import { createFreeRouteEvidence } from "../server/integrations/free-route-evidence";

const env = { FREE_ROUTE_HUNTER_API_BASE: "https://router.example.com/v1", FREE_ROUTE_HUNTER_ROUTER_KEY: "sample-not-a-key" };
const fixture = (message: Record<string, unknown>) => Response.json({ choices: [{ message }] });
const tool = (args = '{"city":"Berlin"}') => fixture({ tool_calls: [{ type: "function", function: { name: "route_probe", arguments: args } }] });

describe("Free Route Hunter evidence", () => {
  it.each(["http://router.example.com/v1", "https://127.0.0.1/v1", "https://[::1]/v1", "https://user@router.example.com/v1", "https://router.example.com:8443/v1", "https://router.example.com/v1?x=y", "https://router.internal/v1"])(
    "never calls rejected address %s",
    async (url) => {
      const send = vi.fn<typeof fetch>();
      const service = createFreeRouteEvidence(() => ({ ...env, FREE_ROUTE_HUNTER_API_BASE: url }), send);
      expect(await service.check()).toMatchObject({ status: "invalid_configuration" });
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("does not fetch when disabled, unconfigured, or only viewing status", async () => {
    const send = vi.fn<typeof fetch>();
    expect(await createFreeRouteEvidence(() => ({}), send).check()).toMatchObject({ status: "not_configured" });
    expect(createFreeRouteEvidence(() => env, send).status()).toMatchObject({ status: "not_checked" });
    expect(send).not.toHaveBeenCalled();
  });

  it("checks text and an exact structured tool call with a locked model and no fallback", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(fixture({ content: "OK." })).mockResolvedValueOnce(tool());
    const service = createFreeRouteEvidence(() => env, send);
    const result = await service.check();
    expect(result).toMatchObject({ status: "verified", chat: true, tools: true });
    expect(JSON.stringify(result)).not.toMatch(/sample-not-a-key|router\.example/);
    expect(send).toHaveBeenCalledTimes(2);
    for (const [url, config] of send.mock.calls) {
      expect(url).toBe("https://router.example.com/v1/chat/completions");
      expect(config).toMatchObject({
        redirect: "error", method: "POST",
        headers: { authorization: "Bearer sample-not-a-key", "X-Route-Hunter-Free-Only": "1" },
      });
      expect(JSON.parse(String(config?.body))).toMatchObject({ model: "free", stream: false });
    }
  });

  it("does not count malformed output or an embedded credential as evidence", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(fixture({ content: "OK" })).mockResolvedValueOnce(tool('{"city":"Berlin","extra":"secret-data"}'));
    const service = createFreeRouteEvidence(() => env, send);
    expect(await service.check()).toMatchObject({ status: "chat_only", chat: true, tools: false });
    expect(JSON.stringify(service.status())).not.toContain("secret-data");
  });

  it("deduplicates concurrent calls and suppresses stale and future evidence", async () => {
    let now = Date.parse("2026-01-01T10:00:00Z");
    const start = now;
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(fixture({ content: "OK" })).mockResolvedValueOnce(tool());
    const service = createFreeRouteEvidence(() => env, send, () => now);
    const sinks = await Promise.all([service.check(), service.check()]);
    expect(sinks.every((item) => item.status === "verified")).toBe(true);
    await service.check();
    expect(send).toHaveBeenCalledTimes(2);
    now = start - 1;
    expect(service.status()).toMatchObject({ status: "stale", tools: false });
    now = start + 21600001;
    expect(service.status()).toMatchObject({ status: "stale", chat: false, tools: false });
  });

  it("fails closed on an oversized body and does not probe tools", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ choices: [{ message: { content: "x".repeat(140000) } }] }));
    const service = createFreeRouteEvidence(() => env, send);
    expect(await service.check()).toMatchObject({ status: "unavailable" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("discards in-flight evidence after the trusted router configuration changes", async () => {
    let settings = { ...env };
    let resolve!: (response: Response) => void;
    const send = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise((done) => { resolve = done; })).mockResolvedValueOnce(tool());
    const service = createFreeRouteEvidence(() => settings, send);
    const pending = service.check();
    settings = { ...settings, FREE_ROUTE_HUNTER_ROUTER_KEY: "rotated-placeholder" };
    expect(service.status().status).toBe("not_checked");
    resolve(fixture({ content: "OK" }));
    expect(await pending).toMatchObject({ status: "not_checked", chat: false, tools: false });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
