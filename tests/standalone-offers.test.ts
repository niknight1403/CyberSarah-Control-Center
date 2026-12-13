import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

it("keeps standalone sales pages readable without React while preserving the app loader", () => {
  const dir = mkdtempSync(join(tmpdir(), "offers-"));
  const pages = ["angebote.html", "content-plan-cafe.html"];
  try {
    for (const page of pages) writeFileSync(join(dir, page), readFileSync(join("public", page)));
    writeFileSync(join(dir, "index.html"), '<body><div id="root"></div></body>');
    execFileSync(process.execPath, ["scripts/inject-web-startup-shell.mjs", dir]);
    for (const page of pages) {
      expect(readFileSync(join(dir, page))).toEqual(readFileSync(join("public", page)));
    }
    expect(readFileSync(join(dir, "index.html"), "utf8")).toContain('id="cs-startup-shell"');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
