/**
 * CyberSarah OS v5 — Risk / Kill-Switch, tRPC-Endpunkte (Etappe 4).
 * Alle Endpunkte admin-geschuetzt; engage braucht eine Begruendung (3..500).
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import { getGovernorOverview } from "./governor-service";
import {
  disengageKillSwitch,
  engageKillSwitch,
  getKillSwitchStatus,
  getWatchdogStatus,
} from "./risk-service";

export const riskRouter = router({
  /** Kill-Switch-Status: Risk blocked = aktiv + Governor-Summary. */
  killSwitch: adminProcedure.query(getKillSwitchStatus),

  /** Emergency Kill-Switch scharf schalten (Risk blocked, alle anderen paused). */
  engage: adminProcedure
    .input(z.object({ reason: z.string().trim().min(3).max(500) }))
    .mutation(({ ctx, input }) => engageKillSwitch(input.reason, ctx.user?.openId)),

  /** Kill-Switch entschaerfen (Risk idle, alle paused auf idle). */
  disengage: adminProcedure.mutation(({ ctx }) => disengageKillSwitch(ctx.user?.openId)),

  /** Self-Healing-Watchdog lesend: Incidents + open/critical Counts. */
  watchdog: adminProcedure.query(getWatchdogStatus),

  /** Governor-Gesamtstand (Agenten + Summary) fuer Risk-Kontext. */
  governorSummary: adminProcedure.query(getGovernorOverview),
});
