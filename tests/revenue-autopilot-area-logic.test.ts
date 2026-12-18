import { describe, expect, it } from "vitest";
import { chooseAreaDrafts, readAreaModes } from "../lib/revenue-autopilot-area-logic";

describe("Umsatzbereich-Autopilot", () => {
  it("uses suggestion-only when settings are absent or invalid", () => {
    expect(readAreaModes({ hara: "live", loop: "paused", other: true })).toEqual({
      influencer: "suggest", hara: "suggest", saas: "suggest", loop: "paused",
    });
  });
  it("selects only opted-in areas, never trading, and only one open proposal per pass", () => {
    const ranked = [
      { hub: "trading", key: "order" }, { hub: "hara", key: "existing" },
      { hub: "hara", key: "a" }, { hub: "hara", key: "b" },
      { hub: "saas", key: "c" }, { hub: "loop", key: "d" },
    ];
    expect(chooseAreaDrafts(ranked, readAreaModes({ trading: "autonomous", hara: "autonomous", saas: "paused", loop: "autonomous" }), new Set(["existing"])))
      .toEqual([{ hub: "hara", key: "a" }, { hub: "loop", key: "d" }]);
  });
});
