import { describe, expect, it } from "vitest";
import { RELEASE_PREP_CHECKS, buildReleasePrep, isSemVer, summarizeRelease, validateReleaseInput } from "../lib/release-automation-logic";
import { getReleasePrep } from "../server/release-automation-service";
describe("RELEASE_PREP_CHECKS", () => {
  it("enthaelt genau die 6 Checks", () => {
    expect([...RELEASE_PREP_CHECKS]).toEqual(["version", "signing", "tests", "build", "assets", "privacy"]);
  });
});
describe("validateReleaseInput / isSemVer", () => {
  it("akzeptiert SemVer, lehnt Rest ab", () => {
    expect(validateReleaseInput("4.3.0").ok).toBe(true);
    expect(validateReleaseInput("1.0.0-rc.1+build.5").ok).toBe(true);
    expect(validateReleaseInput("").ok).toBe(true);
    expect(isSemVer("4.3")).toBe(false);
    expect(validateReleaseInput("4.3").ok).toBe(false);
    expect(validateReleaseInput("v1.2.3").ok).toBe(false);
  });
});
describe("buildReleasePrep / summarizeRelease", () => {
  it("ready nur wenn alle Checks ok", () => {
    const ok = buildReleasePrep({ checks: { version: "ok", signing: "ok", tests: "ok", build: "ok", assets: "ok", privacy: "ok" }, versionName: "4.3.0" });
    expect(ok).toMatchObject({ ready: true, missing: [], versionName: "4.3.0", nextSteps: [] });
    const partial = buildReleasePrep({ checks: { version: "ok" }, versionName: "4.3.0" });
    expect(partial.ready).toBe(false); expect(partial.missing).toContain("signing"); expect(partial.nextSteps.length).toBeGreaterThan(0);
  });
  it("summarizeRelease zaehlt latest/unsigned", () => {
    const s = summarizeRelease({ releases: [{ version: "4.2.0" }, { versionName: "4.3.0", signed: false }, { version: "not" }] });
    expect(s).toMatchObject({ total: 3, latestVersion: "4.3.0", unsignedCount: 1 });
  });
});
describe("Service (lesend, ohne DB)", () => {
  it("liest package.json/app.config ehrlich, erfindet nichts", () => {
    const prep = getReleasePrep();
    expect(prep.ready).toBe(false);
    expect(prep.files["package.json"]).toBe(true);
    expect(typeof prep.shippedVersion).toBe("string");
  });
  it("ungueltige versionName wird ehrlich gemeldet", () => {
    expect(getReleasePrep("kein-semver").valid).toBe(false);
  });
});
