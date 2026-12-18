export const REVENUE_AUTOPILOT_AREAS = ["influencer", "hara", "saas", "loop"] as const;
export const REVENUE_AUTOPILOT_MODES = ["suggest", "autonomous", "paused"] as const;
export const REVENUE_AUTOPILOT_MODE_KEY = "revenue.autopilot.area-modes.v1";
export type RevenueAutopilotArea = typeof REVENUE_AUTOPILOT_AREAS[number];
export type RevenueAutopilotMode = typeof REVENUE_AUTOPILOT_MODES[number];
export type RevenueAutopilotModes = Record<RevenueAutopilotArea, RevenueAutopilotMode>;

export function readAreaModes(value: unknown): RevenueAutopilotModes {
  const valid = value && typeof value === "object" && !Array.isArray(value);
  return Object.fromEntries(REVENUE_AUTOPILOT_AREAS.map(area => {
    const raw = valid && Object.hasOwn(value as object, area)
      ? (value as Record<string, unknown>)[area] : undefined;
    const mode = REVENUE_AUTOPILOT_MODES.some(entry => entry === raw) ? raw : "suggest";
    return [area, mode];
  })) as RevenueAutopilotModes;
}

/** One eligible candidate per area per pass; no path to trading or external actions. */
export function chooseAreaDrafts<T extends { hub: string; key: string }>(
  ranked: readonly T[], modes: RevenueAutopilotModes, excluded: ReadonlySet<string>,
): T[] {
  const hubs = new Set<string>();
  return ranked.filter(item => {
    if ((item.hub !== "hara" && item.hub !== "saas" && item.hub !== "loop") ||
        modes[item.hub] !== "autonomous" || excluded.has(item.key) || hubs.has(item.hub)) return false;
    hubs.add(item.hub);
    return true;
  });
}
