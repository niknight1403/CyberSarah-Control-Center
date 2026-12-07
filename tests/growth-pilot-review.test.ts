import { describe, expect, it } from "vitest";
import { aiInfluenzaTeamRouter } from "../server/ai-influenza-team-router";
import { mapUrlPathToWebFile } from "../lib/static-web-logic";

describe("Growth-Pilot-Unterlagen", () => {
  it("liefert das öffentliche PDF über die zulässige Web-Dateiroute", () => {
    expect(mapUrlPathToWebFile("/growth-pilot.pdf")).toBe("growth-pilot.pdf");
  });
  it("liefert die interne Abnahme nur an Admins", async () => {
    const call = (user: unknown) => aiInfluenzaTeamRouter.createCaller({ user } as never).growthPilotReview();
    await expect(call(null)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(call({ id: 8, role: "user" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const data = await call({ id: 8, role: "admin" });
    expect(data.steps.map((step) => step.id)).toEqual(["scope", "production", "acceptance", "economics"]);
  });
});
