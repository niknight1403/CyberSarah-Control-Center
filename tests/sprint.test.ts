import { describe, it, expect } from "vitest";
import { days, plans, matchTags, sprintMetadata } from "../server/sprint-plan";
import { decideSprint } from "../services/sprintDecisionAgent";
describe("CyberSarah sprint", () => {
  it("maps every canonical landing link to the server's Starter metadata", () => {
    expect(days.map((x) => x.date)).toEqual(
      Array.from({ length: 14 }, (_, i) =>
        new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10),
      ),
    );
    expect(new Set(plans.map((x) => x.url)).size).toBe(27);
    expect(new Set(plans.map((x) => x.post_id)).size).toBe(27);
    for (const p of plans) {
      const tags = Object.fromEntries(new URL(p.url).searchParams);
      expect(matchTags(tags)).toBe(p);
      expect(matchTags({ ...tags, topic: "wrong" })).toBeUndefined();
      expect(tags.utm_term).toEqual(p.code);
      expect(p.script.beats.at(-1)?.[1]).toContain(p.code);
      expect(p.dm.steps).toHaveLength(5);
      expect(JSON.stringify(p)).not.toContain("undefined");
    }
    expect(sprintMetadata(plans[0].post_id, "visit")).toEqual({
      campaign: "cs_20261223_s14",
      source: "instagram",
      creator: "mira",
      post_id: "cs26_ig_mira_kontrast_baeckerei_a",
      industry: "baeckerei",
      offer: "starter",
      variant: "a",
      visit_id: "visit",
    });
  });
  it("handles boundaries and missing measurements independently from sales", () => {
    const m = {
      views: 300,
      comments: 3,
      retention3: 50,
      retention15: 30,
      visits: 1,
      starts: 0,
      initial: 0,
    };
    expect(decideSprint(m)).toEqual([]);
    expect(decideSprint({ ...m, views: 299 })).toEqual(["collect_more_data"]);
    expect(decideSprint({ ...m, retention3: 49, retention15: 29 })).toEqual([
      "recut_hook",
      "move_payoff_forward",
    ]);
    expect(decideSprint({ ...m, comments: 0 })).toEqual([
      "sharpen_comment_cta",
    ]);
    expect(decideSprint({ ...m, comments: 11 })).toEqual([
      "check_dm_template_transition",
    ]);
    expect(decideSprint({ ...m, visits: 100 })).toEqual(["audit_offer_page"]);
    expect(decideSprint({ ...m, starts: 10, views: null })).toEqual([
      "audit_stripe_checkout_and_objections",
      "collect_more_data",
    ]);
    expect(decideSprint({ ...m, starts: 10, initial: 1 })).toEqual([]);
  });
});
