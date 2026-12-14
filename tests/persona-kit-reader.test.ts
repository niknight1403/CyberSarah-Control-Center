import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERSONA_KITS } from "../lib/persona-kits-content";
import { readPersonaKit, resolvePersonaKit } from "../lib/persona-kit-reader";

describe("offline Persona Kits", () => {
  it("bundles the exact public kit files, including all deliverable text", () => {
    const files = { mira: "mira-produktclip.md", jules: "jules-karussell.md", nika: "nika-faq.md" } as const;
    for (const id of ["mira", "jules", "nika"] as const) {
      expect(PERSONA_KITS[id]).toBe(readFileSync("public/persona-kits/" + files[id], "utf8"));
      const blocks = readPersonaKit(PERSONA_KITS[id]);
      expect(blocks[0]?.kind).toBe("title");
      expect(blocks.filter((b) => b.kind === "section").length).toBeGreaterThanOrEqual(2);
      expect(blocks.length).toBeGreaterThan(7);
    }
  });

  it("selects only known local kit IDs without redirects or fallback downloads", () => {
    expect(resolvePersonaKit("jules")).toBe("jules");
    expect(resolvePersonaKit("nika")).toBe("nika");
    for (const invalid of [undefined, "/malformed", ["jules", "nika"], "https://example.invalid"]) {
      expect(resolvePersonaKit(invalid)).toBe("mira");
    }
  });

  it("renders the script's timing table without divider or header noise", () => {
    const rows = readPersonaKit(PERSONA_KITS.mira).filter((b) => b.kind === "table-row");
    expect(rows).toHaveLength(4);
    expect(rows[0]?.text).toContain("0–3 s");
    expect(rows[3]?.text).toContain("14–20 s");
    expect(rows.map((row) => row.text).join("")).not.toContain("|");
  });

  it("links into the same reader from the dashboard, offers and public showcase", () => {
    for (const file of ["app/(tabs)/ai-influenza-team.tsx", "app/ai-influenza.tsx", "public/persona-studio.html"]) {
      expect(readFileSync(file, "utf8")).toContain("/persona-kit");
    }
  });
});
