/** A deliberately isolated evidence probe. Never send user data or fall back to another provider. */
const FRESH_MS = 6 * 60 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const BODY_LIMIT = 128 * 1024;

type Settings = { url: string; key: string };
type EvidenceStatus = "not_configured" | "invalid_configuration" | "not_checked" | "verified" | "chat_only" | "unavailable" | "stale";
type Evidence = { status: EvidenceStatus; checkedAt: string | null; chat: boolean; tools: boolean };
const empty = (status: EvidenceStatus): Evidence => ({ status, checkedAt: null, chat: false, tools: false });

function loadSettings(env: Record<string, string | undefined>): Settings | EvidenceStatus {
  const base = env.FREE_ROUTE_HUNTER_API_BASE?.trim();
  const key = env.FREE_ROUTE_HUNTER_ROUTER_KEY?.trim();
  if (!base && !key) return "not_configured";
  if (!base || !key || base.length > 300 || !/^[\x21-\x7e]{1,2048}$/.test(key) ||
      /^(replace|changeme|your_|todo|placeholder)/i.test(key)) return "invalid_configuration";
  const match = /^https:\/\/([a-z0-9.-]+)\/v1\/?$/i.exec(base);
  if (!match) return "invalid_configuration";
  const host = match[1].toLowerCase();
  const labels = host.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1) ?? "") ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /\.(localhost|local|internal|test|invalid)$/.test(host)) return "invalid_configuration";
  return { url: `https://${host}/v1/chat/completions`, key };
}

type Fetcher = typeof fetch;

async function responseMessage(response: Response): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  try {
    if (!response.ok || !response.headers.get("content-type")?.toLowerCase().startsWith("application/json") ||
        Number(response.headers.get("content-length")) > BODY_LIMIT) return null;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    let bytes = 0;
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > BODY_LIMIT) return null;
      text += decoder.decode(result.value, { stream: true });
    }
    const message = JSON.parse(text + decoder.decode())?.choices?.[0]?.message;
    return message && typeof message === "object" && !Array.isArray(message) ? message : null;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function request(config: Settings, send: Fetcher, tool: boolean) {
  const body = {
    model: "free",
    stream: false,
    max_tokens: 96,
    messages: [{ role: "user", content: tool ? "Call route_probe with city set to Berlin; do not answer in prose." : "Reply using just the word OK." }],
    ...(tool ? {
      tools: [{ type: "function", function: { name: "route_probe", parameters: {
        type: "object", properties: { city: { type: "string", enum: ["Berlin"] } }, required: ["city"], additionalProperties: false,
      } } }],
      tool_choice: { type: "function", function: { name: "route_probe" } },
    } : {}),
  };
  try {
    return await responseMessage(await send(config.url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${config.key}`, "content-type": "application/json", "X-Route-Hunter-Free-Only": "1" },
      body: JSON.stringify(body),
    }));
  } catch {
    // All transport/protocol failures deliberately map to sanitized evidence.
    return null;
  }
}

function validTool(message: Record<string, unknown> | null): boolean {
  const calls = message?.tool_calls;
  if (!Array.isArray(calls) || calls.length !== 1) return false;
  const call = calls[0];
  const fn = call?.function;
  if (call?.type !== "function" || fn?.name !== "route_probe" || typeof fn.arguments !== "string") return false;
  try {
    const args = JSON.parse(fn.arguments);
    return args && typeof args === "object" && Object.keys(args).length === 1 && args.city === "Berlin";
  } catch {
    return false;
  }
}

/** Cache is process-local; configuration changes invalidate evidence and isolate in-flight results. */
export function createFreeRouteEvidence(readEnv: () => Record<string, string | undefined> = () => process.env, send: Fetcher = fetch, now = Date.now) {
  let active: Settings | undefined;
  let previous: Evidence = empty("not_checked");
  let nextAllowed = -Infinity;
  let pending: Promise<Evidence> | undefined;
  const synchronize = () => {
    const settings = loadSettings(readEnv());
    if (typeof settings === "string") {
      active = undefined;
      previous = empty(settings);
      pending = undefined;
      nextAllowed = -Infinity;
    } else if (active?.url !== settings.url || active.key !== settings.key) {
      active = settings;
      previous = empty("not_checked");
      pending = undefined;
      nextAllowed = -Infinity;
    }
  };
  const status = (): Evidence => {
    synchronize();
    const age = previous.checkedAt === null ? 0 : now() - Date.parse(previous.checkedAt);
    return age > FRESH_MS || age < 0
      ? { ...empty("stale"), checkedAt: previous.checkedAt }
      : { ...previous };
  };
  const check = async (): Promise<Evidence> => {
    synchronize();
    if (!active) return status();
    if (pending) return pending;
    if (now() < nextAllowed) return status();
    const config = active;
    const run = (async () => {
      const response = await request(config, send, false);
      const chat = typeof response?.content === "string" && /^ok\.?$/i.test(response.content.trim());
      synchronize();
      if (active !== config) return status();
      const tools = chat && validTool(await request(config, send, true));
      synchronize();
      if (active !== config) return status();
      previous = { status: tools ? "verified" : chat ? "chat_only" : "unavailable", checkedAt: new Date(now()).toISOString(), chat, tools };
      nextAllowed = now() + COOLDOWN_MS;
      return status();
    })();
    pending = run;
    try {
      return await run;
    } finally {
      if (pending === run) pending = undefined;
    }
  };
  return { status, check };
}

export const freeRouteEvidence = createFreeRouteEvidence();
