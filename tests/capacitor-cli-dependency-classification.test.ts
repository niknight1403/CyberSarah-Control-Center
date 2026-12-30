import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Capacitor CLI dependency classification", () => {
  const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const dockerfile = readFileSync("Dockerfile", "utf8");

  it("keeps the build-only CLI out of the production runtime image", () => {
    expect(packageJson.dependencies?.["@capacitor/cli"]).toBeUndefined();
    expect(packageJson.devDependencies?.["@capacitor/cli"]).toBe("^8.5.1");
    expect(dockerfile).toContain("RUN npm prune --omit=dev");
  });
});
