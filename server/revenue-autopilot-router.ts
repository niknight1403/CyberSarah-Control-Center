import { z } from "zod";
import { REVENUE_AUTOPILOT_AREAS, REVENUE_AUTOPILOT_MODES } from "../lib/revenue-autopilot-area-logic";
import { revenueAutopilotAreaModes, setRevenueAutopilotAreaMode } from "./revenue-autopilot-area-service";
import { adminProcedure, router } from "./_core/trpc";
import { revenueAutopilotOverview, runRevenueAutopilot } from "./revenue-autopilot";

export const revenueAutopilotRouter = router({
  areaModes: adminProcedure.query(revenueAutopilotAreaModes),
  setAreaMode: adminProcedure.input(z.object({ area: z.enum(REVENUE_AUTOPILOT_AREAS), mode: z.enum(REVENUE_AUTOPILOT_MODES) }))
    .mutation(({ input }) => setRevenueAutopilotAreaMode(input.area, input.mode)),
  overview: adminProcedure.query(revenueAutopilotOverview),
  runNow: adminProcedure.mutation(() => runRevenueAutopilot(3)),
});
