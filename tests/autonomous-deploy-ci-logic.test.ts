import { describe, expect, it } from "vitest";

import {
  AUTONOMOUS_DEPLOY_STEPS,
  buildDeploySteps,
  summarizeDeploy,
  validateDeployInput,
} from "../lib/autonomous-deploy-ci-logic";

describe("autonomous deploy steps", () => {
  it("definiert die kanonische Schrittfolge in fester Reihenfolge", () => {
    expect(AUTONOMOUS_DEPLOY_STEPS).toEqual([
      "checkout",
      "setup-node",
      "compose-build",
      "compose-up",
      "health-check",
      "smoke-check",
      "teardown",
    ]);
  });

  it("markiert alle Schritte als bereit, wenn Health und Smoke gruen sind", () => {
    const steps = buildDeploySteps({ healthOk: true, smokeOk: true });
    expect(steps).toHaveLength(AUTONOMOUS_DEPLOY_STEPS.length);
    expect(steps.every((step) => step.ready)).toBe(true);
    expect(steps.map((step) => step.id)).toEqual([...AUTONOMOUS_DEPLOY_STEPS]);
    expect(steps.find((step) => step.id === "health-check")?.label).toContain("Health");
  });


  it("laesst rote Pruefungen sichtbar werden", () => {
    const steps = buildDeploySteps({ healthOk: false, smokeOk: false });
    expect(steps.find((step) => step.id === "health-check")?.ready).toBe(false);
    expect(steps.find((step) => step.id === "smoke-check")?.ready).toBe(false);
    expect(steps.find((step) => step.id === "checkout")?.ready).toBe(true);
  });

  it("gemischte Ergebnisse: nur der rote Schritt ist nicht bereit", () => {
    const steps = buildDeploySteps({ healthOk: true, smokeOk: false });
    expect(steps.find((step) => step.id === "health-check")?.ready).toBe(true);
    expect(steps.find((step) => step.id === "smoke-check")?.ready).toBe(false);
    expect(summarizeDeploy({ steps })).toEqual({ passed: 6, failed: 1, ok: false });
  });
});

describe("validateDeployInput", () => {
  it("akzeptiert http- und https-URLs", () => {
    expect(validateDeployInput({ appBaseUrl: "http://127.0.0.1:8000" })).toEqual({
      ok: true,
      error: null,
    });
    expect(validateDeployInput({ appBaseUrl: "https://app.cybersarah-ki.com" }).ok).toBe(true);
  });

  it("lehnt fehlende, ungueltige und fremde Protokolle ab", () => {
    expect(validateDeployInput({ appBaseUrl: "" }).ok).toBe(false);
    expect(validateDeployInput({}).ok).toBe(false);
    expect(validateDeployInput({ appBaseUrl: "keine-url" }).error).toContain("gueltige URL");
    expect(validateDeployInput({ appBaseUrl: "ftp://example.com" }).error).toContain("http");
  });
});


describe("summarizeDeploy", () => {
  it("meldet ok bei vollstaendigem Lauf und Feher bei leerer Liste", () => {
    expect(summarizeDeploy({ steps: buildDeploySteps({ healthOk: true, smokeOk: true }) })).toEqual({
      passed: 7,
      failed: 0,
      ok: true,
    });
    expect(summarizeDeploy({ steps: [] })).toEqual({ passed: 0, failed: 0, ok: false });
    expect(summarizeDeploy({ steps: buildDeploySteps({ healthOk: false, smokeOk: true }) }).ok).toBe(false);
  });
});
