import axios, { isAxiosError } from "axios";
import { parseGoogleTrendsRss, type TrendSignal } from "../lib/trend-content-logic";
import { providerCircuitAllows, recordProviderCircuitFailure, recordProviderCircuitSuccess } from "../lib/provider-circuit-breaker-logic";

const TRENDS_RSS_DE = "https://trends.google.com/trending/rss?geo=DE";
const MAX_RSS_BYTES = 512 * 1_024;
const FRESH_MS = 2 * 60_000;
const STALE_MS = 6 * 60 * 60_000;
const USER_AGENT =
  process.env.DDG_USER_AGENT ??
  "Mozilla/5.0 (compatible; CyberSarahControlCenter/4.2; +https://github.com/niknight1403/CyberSarah-Control-Center)";

export type TrendProviderResult = {
  ok: boolean;
  trends: TrendSignal[];
  detail: string;
  freshness: "fresh" | "stale" | "unavailable";
  checkedAt: string | null;
};

const getTrendRss = async (signal: AbortSignal) => {
  const response = await axios.get<string>(TRENDS_RSS_DE, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml, application/xml, text/xml" },
    timeout: 3_000,
    signal,
    maxContentLength: MAX_RSS_BYTES,
    maxRedirects: 0,
    responseType: "text",
  });
  return response.data;
};

/**
 * The public UI may display cached evidence when the single configured source
 * fails. Autonomous drafting still uses only successful, fresh observations.
 */
export function createTrendSignalProvider({
  load = getTrendRss,
  now = Date.now,
  random = Math.random,
  circuitSource = "google-trends-rss",
}: {
  load?: (signal: AbortSignal) => Promise<string>;
  now?: () => number;
  random?: () => number;
  circuitSource?: string;
} = {}): () => Promise<TrendProviderResult> {
  let cached: { at: number; trends: TrendSignal[]; detail: string } | undefined;
  let pending: Promise<TrendProviderResult> | undefined;
  const fromCache = (stale: boolean, detail?: string): TrendProviderResult => ({
    ok: !stale && Boolean(cached),
    trends: cached?.trends.map((trend) => ({ ...trend })) ?? [],
    detail: detail ?? cached?.detail ?? "Keine Trends verfügbar.",
    freshness: stale ? "stale" : "fresh",
    checkedAt: cached ? new Date(cached.at).toISOString() : null,
  });
  const unavailable = (detail: string): TrendProviderResult =>
    cached && now() - cached.at < STALE_MS
      ? fromCache(true, `${detail} Letzte bestätigte Trends werden als Cache angezeigt.`)
      : { ok: false, trends: [], detail, freshness: "unavailable", checkedAt: null };

  const refresh = async (startedAt: number): Promise<TrendProviderResult> => {
    const budget = AbortSignal.timeout(7_500);
    let status: number | null = null;
    let detail = "Trend-Quelle vorübergehend nicht erreichbar.";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await load(AbortSignal.any([budget, AbortSignal.timeout(3_000)]));
        const parsed = parseGoogleTrendsRss(typeof raw === "string" && Buffer.byteLength(raw) <= MAX_RSS_BYTES ? raw : "");
        if (!parsed.ok) {
          detail = parsed.detail;
          break;
        }
        const { trends } = parsed;
        const seen = new Set<string>();
        const deduped = trends.filter((trend) => {
          const key = trend.title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        cached = { at: now(), trends: deduped, detail: `${deduped.length} Trends aus dem öffentlichen RSS.` };
        recordProviderCircuitSuccess(circuitSource, now() - startedAt);
        return fromCache(false);
      } catch (error) {
        status = isAxiosError(error) ? error.response?.status ?? null : null;
        // Never propagate provider body, endpoint URL or exception text.
        if (status === 429) detail = "Trend-Quelle meldet ein Anfragelimit.";
        const hasRetryAfter = isAxiosError(error) && Boolean(error.response?.headers["retry-after"]);
        if (attempt === 1 || budget.aborted || hasRetryAfter || (status !== null && status < 500 && status !== 408)) break;
        await new Promise<void>((resolve) => setTimeout(resolve, 250 + Math.floor(random() * 250)));
      }
    }
    recordProviderCircuitFailure(circuitSource, status, now() - startedAt, now());
    return unavailable(detail);
  };

  return () => {
    const startedAt = now();
    if (cached && startedAt - cached.at < FRESH_MS) return Promise.resolve(fromCache(false));
    if (pending) return pending;
    if (!providerCircuitAllows(circuitSource, startedAt)) {
      return Promise.resolve(unavailable("Trend-Quelle pausiert nach wiederholten Fehlern."));
    }
    pending = refresh(startedAt).finally(() => { pending = undefined; });
    return pending;
  };
}

export const fetchTrendSignals = createTrendSignalProvider();
