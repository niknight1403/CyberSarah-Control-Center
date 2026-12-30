import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readWorkflow = (name: string) =>
  readFileSync(resolve(process.cwd(), ".github", "workflows", name), "utf8");

describe("release workflow", () => {
  it("runs validation on the release SHA and fails when validation fails", () => {
    const workflow = readWorkflow("release.yml");
    expect(workflow).toContain("ref: ${{ github.sha }}");
    expect(workflow).toContain("run: npm run check");
    expect(workflow).toContain("run: npm test");
    expect(workflow).toContain("run: npm run build");
    expect(workflow).toContain("needs: validate-release");
    expect(workflow).toContain("exit 1");
  });
});

describe("autopilot and uptime workflows", () => {
  it("does not report an unexecuted cron call as a successful Actions job", () => {
    const workflow = readWorkflow("control-center-autopilot.yml");
    expect(workflow).toMatch(/401\|403[\s\S]{0,350}exit 1/);
    expect(workflow).toMatch(/404[\s\S]{0,300}exit 1/);
  });

  it("monitors production readiness, not only process liveness", () => {
    const workflow = readWorkflow("uptime-waechter.yml");
    expect(workflow).toContain("/api/ready");
  });
});
