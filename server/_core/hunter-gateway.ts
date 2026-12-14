import { llmAttemptSignal, LlmRequestTimeout } from "./llm-request-budget";
import type { InvokeResult, ModelsResponse } from "./llm";

type Config = { base: string; key: string };
export function hunterSelected(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.FREE_ROUTE_HUNTER_BASE_URL || env.FREE_ROUTE_HUNTER_API_KEY);
}
export function hunterConfig(env: Record<string, string | undefined> = process.env): Config {
  const raw = env.FREE_ROUTE_HUNTER_BASE_URL || "";
  const key = env.FREE_ROUTE_HUNTER_API_KEY || "";
  try {
    const u = new URL(raw);
    if (u.username || u.password || u.search || u.hash || !["/", "/v1", "/v1/"].includes(u.pathname) ||
        (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) ||
        !/^[\x21-\x7e]{1,512}$/.test(key)) throw Error();
    return { base: u.origin + "/v1", key };
  } catch { throw new Error("Invalid central Free Route Hunter configuration"); }
}
async function request(config: Config, path: "/models" | "/capabilities" | "/chat/completions",
  fetcher: typeof fetch, payload?: Record<string, unknown>, budget?: AbortSignal): Promise<unknown> {
  const chat = path === "/chat/completions";
  try {
    const res = await fetcher(config.base + path, { method: chat ? "POST" : "GET",
      redirect: "error", signal: budget ? llmAttemptSignal(budget, chat ? 60_000 : 5_000) : AbortSignal.timeout(chat ? 60_000 : 5_000),
      headers: { Authorization: "Bearer " + config.key, "X-Route-Hunter-Free-Only": "1",
        ...(chat ? { "Content-Type": "application/json" } : {}) },
      ...(chat ? { body: JSON.stringify({ ...payload, model: "free", stream: false }) } : {}) });
    if (!res.ok || (chat && (res.headers.get("X-Route-Hunter-Cost-Tier") !== "free" ||
        !["1", "2"].includes(res.headers.get("X-Route-Hunter-Stage") || "")))) {
      await res.body?.cancel(); throw Error();
    }
    const reader = res.body?.getReader();
    if (!reader) throw Error();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 2 * 1024 * 1024) throw Error();
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  } catch {
    if (budget?.aborted) throw new LlmRequestTimeout();
    throw new Error("Central Free Route Hunter unavailable");
  }
}
type Status = { status: "unavailable" | "ready" | "stale"; revision: string | null; routeCount: number; liveVerified: false };
let cached: { config: Config; status: Status; at: number } | undefined;
let pending: { config: Config; run: Promise<Status> } | undefined;
const same = (a: Config | undefined, b: Config) => a?.base === b.base && a.key === b.key;
export async function syncHunter(config: Config, fetcher: typeof fetch = fetch): Promise<Status> {
  if (pending && same(pending.config, config)) return pending.run;
  if (cached && same(cached.config, config) && Date.now() - cached.at < 300_000) return cached.status;
  const entry = { config, run: Promise.resolve({ status: "unavailable", revision: null, routeCount: 0, liveVerified: false } as Status) };
  entry.run = (async () => {
    let status: Status = { status: "unavailable", revision: null, routeCount: 0, liveVerified: false };
    try {
      const m = await request(config, "/capabilities", fetcher) as Record<string, unknown>;
      if (!m || m.schema_version !== 1 || m.policy !== "STRICT_FREE_ONLY" || m.live_verified !== false ||
          typeof m.revision !== "string" || !/^[a-f0-9]{64}$/.test(m.revision) || !Array.isArray(m.routes) || m.routes.length > 2000) throw Error();
      const ids = new Set<string>();
      for (const r of m.routes) {
        if (!r || typeof r.id !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(r.id) || ids.has(r.id) ||
            r.cost !== 0 || r.free_only !== true || r.execution !== "cli_only" ||
            !["llm", "api", "mcp", "plugin", "plugins"].includes(r.kind)) throw Error();
        ids.add(r.id);
      }
      status = { status: "ready", revision: m.revision, routeCount: ids.size, liveVerified: false };
    } catch {
      if (cached && same(cached.config, config) && cached.status.revision)
        status = { ...cached.status, status: "stale" };
    }
    if (pending === entry) cached = { config, status, at: Date.now() };
    return status;
  })().finally(() => { if (pending === entry) pending = undefined; });
  pending = entry;
  return entry.run;
}
export async function hunterChat(config: Config, payload: Record<string, unknown>, fetcher: typeof fetch = fetch, budget?: AbortSignal): Promise<InvokeResult> {
  const value = await request(config, "/chat/completions", fetcher, payload, budget) as InvokeResult;
  const message = value?.choices?.[0]?.message;
  if (!message || !(typeof message.content === "string" && message.content.trim() || Array.isArray(message.tool_calls) && message.tool_calls.length))
    throw new Error("Central Free Route Hunter invalid completion");
  return value;
}
export async function hunterModels(config: Config, fetcher: typeof fetch = fetch): Promise<ModelsResponse> {
  const value = await request(config, "/models", fetcher) as ModelsResponse;
  if (!Array.isArray(value?.data)) throw new Error("Invalid central model catalog");
  return { object: "list", data: value.data.filter(r => r?.id === "free" || r?.id === "local") };
}
