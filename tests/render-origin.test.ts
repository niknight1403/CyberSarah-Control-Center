import { expect, it } from "vitest";
import { configureRenderOrigin, renderOrigin } from "../server/_core/render-origin";

it("moves production checkout, mail and browser origins together", () => {
  const legacy = "https://app.cybersarah-ki.com";
  const env = { RENDER_EXTERNAL_URL: renderOrigin, APP_BASE_URL: legacy + "/",
    APP_ALLOWED_ORIGINS: legacy + ",https://localhost",
    OUTREACH_UNSUBSCRIBE_BASE_URL: legacy + "/api/outreach/unsubscribe" };
  configureRenderOrigin(env);
  configureRenderOrigin(env);
  expect(env.APP_BASE_URL).toBe(renderOrigin);
  expect(env.APP_ALLOWED_ORIGINS).toBe("https://localhost," + renderOrigin);
  expect(env.OUTREACH_UNSUBSCRIBE_BASE_URL).toBe(renderOrigin + "/api/outreach/unsubscribe");
});

it("preserves previews and deliberate custom origins", () => {
  for (const env of [
    { RENDER_EXTERNAL_URL: renderOrigin + ".example.org", APP_BASE_URL: "" },
    { RENDER_EXTERNAL_URL: renderOrigin, APP_BASE_URL: "https://shop.example.org" },
  ]) {
    const original = { ...env };
    configureRenderOrigin(env);
    expect(env).toEqual(original);
  }
});

it("keeps live diagnostics on the checkout origin by default", async () => {
  const { readFile } = await import("node:fs/promises");
  const { URL } = await import("node:url");
  for (const script of [
    "deploy-production-env.sh", "integration-audit.ts", "live-superagent-capability-check.mjs",
    "self_heal_monitor.py", "smoke-live.mjs", "sprint379-e2e-smoke.mjs",
    "uptime-alert-report.mjs", "web-export-smoke.mjs",
  ]) {
    const source = await readFile(new URL("../scripts/" + script, import.meta.url), "utf8");
    expect(source, script).toContain(renderOrigin);
    expect(source, script).not.toContain("https://app.cybersarah-ki.com");
  }
});
