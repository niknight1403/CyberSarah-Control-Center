import { afterEach, describe, expect, it, vi } from "vitest";
import { generateLegacyDraftText } from "../server/draft-engine";
import { setInvokeLlmForTests, type InvokeParams, type InvokeResult } from "../server/_core/llm";

const input = [{ role: "system" as const, content: "Return an object." }];
const completion: InvokeResult = {
  id: "fixture", created: 0, model: "fixture",
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"ok":true}' } }],
};

afterEach(() => {
  setInvokeLlmForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("legacy draft provider", () => {
  it("uses only the remaining draft budget in central mode and never dials local first", async () => {
    vi.stubEnv("FREE_ROUTE_HUNTER_BASE_URL", "https://gateway.example.test");
    vi.stubEnv("FREE_ROUTE_HUNTER_API_KEY", "fixture-key");
    const upstream = vi.fn<(request: InvokeParams) => Promise<InvokeResult>>().mockResolvedValue(completion);
    const network = vi.fn<typeof fetch>();
    setInvokeLlmForTests(upstream);
    vi.stubGlobal("fetch", network);
    await expect(generateLegacyDraftText(input, 5_000)).resolves.toBe('{"ok":true}');
    expect(network).not.toHaveBeenCalled();
    const [request] = upstream.mock.calls[0];
    expect(request.freeOnly).toBe(true);
    expect(request.timeoutMs).toBeGreaterThan(0);
    expect(request.timeoutMs).toBeLessThan(5_000);
    expect(request.messages.at(-1)?.role).toBe("user");
  });

  it("keeps local first outside central mode, forbids redirects and caps total provider time", async () => {
    vi.stubEnv("FREE_ROUTE_HUNTER_BASE_URL", undefined);
    vi.stubEnv("FREE_ROUTE_HUNTER_API_KEY", undefined);
    vi.stubEnv("AI_OLLAMA_BASE_URL", "http://127.0.0.1:11434");
    const upstream = vi.fn<(request: InvokeParams) => Promise<InvokeResult>>().mockResolvedValue(completion);
    const local = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", local);
    setInvokeLlmForTests(upstream);
    await expect(generateLegacyDraftText(input, 25_000)).resolves.toBe('{"ok":true}');
    expect(local).toHaveBeenCalledTimes(1);
    expect(local.mock.calls[0][0]).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(local.mock.calls[0][1]?.redirect).toBe("error");
    expect(upstream.mock.calls[0][0].timeoutMs).toBeLessThan(18_000);
  });
});
