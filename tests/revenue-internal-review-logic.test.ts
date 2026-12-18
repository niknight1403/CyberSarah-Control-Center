import { describe, expect, it } from "vitest";
import { canAutoApproveInternalRevenueDraft, internalRevenueReviewEnabled } from "../lib/revenue-internal-review-logic";
import { readAreaModes } from "../lib/revenue-autopilot-area-logic";
import type { RevenueOpportunity } from "../lib/revenue-autopilot-logic";

const candidate: RevenueOpportunity = {
  hub:"saas",key:"funnel.signup",title:"Test",score:70,evidence:"high",metric:"Registrierungen",
  baseline:"2%",target:"15%",rationale:"interne Messung",stages:["Abbruchpunkte prüfen"],experiment:"CTA analysieren",
  unit:"%",targetValue:15,currentValue:2,
};
describe("Interner Freigabe-Agent", () => {
  it("requires both explicit flags and measured eligible data", () => {
    const modes=readAreaModes({saas:"autonomous"});
    expect(canAutoApproveInternalRevenueDraft(candidate,modes,true)).toBe(true);
    expect(canAutoApproveInternalRevenueDraft(candidate,modes,false)).toBe(false);
    expect(canAutoApproveInternalRevenueDraft(candidate,readAreaModes(null),true)).toBe(false);
    expect(internalRevenueReviewEnabled("true")).toBe(false);
  });
  it("refuses guesses, unexpected categories, trading and invalid metrics", () => {
    const modes=readAreaModes({saas:"autonomous",hara:"autonomous",loop:"autonomous"});
    for (const patch of [
      { evidence:"low" }, { key:"instrumentation.funnel" }, { key:"publish.post" },
      { hub:"trading" }, { hub:"hara" }, { score:32 }, { currentValue:NaN }, { targetValue:140 },
    ] as Partial<RevenueOpportunity>[]) expect(canAutoApproveInternalRevenueDraft({ ...candidate,...patch },modes,true)).toBe(false);
  });
});
