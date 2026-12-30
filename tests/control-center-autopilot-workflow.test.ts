import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Control-Center-Autopilot workflow deadline", () => {
  const workflow = readFileSync(".github/workflows/control-center-autopilot.yml", "utf8");

  it("bounds one POST inside the job budget without risking duplicate runs", () => {
    expect(workflow).toContain("timeout-minutes: 8");
    expect(workflow).toContain("--max-time 420");
    expect(workflow.match(/\bcurl\b/g) ?? []).toHaveLength(1);
    expect(workflow).not.toContain("--retry");
    expect(workflow).toContain("cancel-in-progress: false");
  });
});
