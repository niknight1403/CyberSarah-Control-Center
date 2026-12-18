import { getDb, getModelRouterSetting, updateModelRouterSettingAtomic } from "./db";
import {
  REVENUE_AUTOPILOT_MODE_KEY, readAreaModes,
  type RevenueAutopilotArea, type RevenueAutopilotMode, type RevenueAutopilotModes,
} from "../lib/revenue-autopilot-area-logic";

export async function revenueAutopilotAreaModes() {
  if (!await getDb()) throw new Error("Autopilot-Konfiguration ist nicht verfügbar.");
  return readAreaModes(await getModelRouterSetting<unknown>(REVENUE_AUTOPILOT_MODE_KEY));
}

export function setRevenueAutopilotAreaMode(area: RevenueAutopilotArea, mode: RevenueAutopilotMode) {
  return updateModelRouterSettingAtomic<RevenueAutopilotModes>(
    REVENUE_AUTOPILOT_MODE_KEY,
    current => ({ ...readAreaModes(current), [area]: mode }),
  );
}
