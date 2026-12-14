const DEFAULT_BUDGET_MS = 60_000;
const ATTEMPT_TIMEOUT_MS = 12_000;
const RETRY_DELAY_CAP_MS = 1_500;

export class LlmRequestTimeout extends Error {
  constructor() {
    super("LLM request timed out");
    this.name = "LlmRequestTimeout";
  }
}

export function createLlmRequestBudget(requestedMs?: number): AbortSignal {
  if (requestedMs !== undefined && (!Number.isSafeInteger(requestedMs) || requestedMs < 1)) {
    throw new RangeError("LLM timeout must be a positive integer in milliseconds");
  }
  return AbortSignal.timeout(Math.min(requestedMs ?? DEFAULT_BUDGET_MS, DEFAULT_BUDGET_MS));
}

export function llmAttemptSignal(budget: AbortSignal, attemptMs: number): AbortSignal {
  if (budget.aborted) throw new LlmRequestTimeout();
  return AbortSignal.any([budget, AbortSignal.timeout(attemptMs)]);
}

function retryAfterMs(header: string | null): number {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Number(header) * 1_000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? 0 : Math.max(0, at - Date.now());
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new LlmRequestTimeout());
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new LlmRequestTimeout());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

function discardBody(response: Response): void {
  // Do not wait on cancellation: the upstream may already be unresponsive.
  void response.body?.cancel().catch(() => undefined);
}

export async function fetchLlmWithBudget(
  url: string,
  init: RequestInit,
  budget: AbortSignal,
  fetcher: typeof fetch = fetch,
  random: () => number = Math.random,
): Promise<Response> {
  // At most two transient retries per route. 4xx and long Retry-After advance
  // immediately to the existing circuit/cooldown and provider fallback.
  let retryDelay = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const signal = llmAttemptSignal(budget, ATTEMPT_TIMEOUT_MS);
    try {
      const response = await fetcher(url, { ...init, signal, redirect: "error" });
      retryDelay = retryAfterMs(response.headers.get("retry-after"));
      if (attempt === 2 || response.status < 500 || retryDelay > RETRY_DELAY_CAP_MS) {
        return response;
      }
      discardBody(response);
    } catch {
      if (budget.aborted) throw new LlmRequestTimeout();
      // A slow route must not get another full attempt ahead of the fallback.
      if (signal.aborted) throw new LlmRequestTimeout();
      if (attempt === 2) throw new Error("LLM upstream network failure");
    }
    const floor = Math.min(250 * 2 ** attempt, RETRY_DELAY_CAP_MS / 2);
    await pause(Math.max(floor + Math.floor(random() * floor), retryDelay), budget);
  }
  throw new Error("LLM upstream request failed");
}
