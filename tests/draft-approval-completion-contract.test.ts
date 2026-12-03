import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("draft approval completion contract", () => {
  it("uses a single database transaction for approval and publishing handoff", () => {
    const engine = readFileSync("server/draft-engine.ts", "utf8");
    expect(engine).toContain("return db.transaction(async tx =>");
    expect(engine).toContain('.for("update")');
    expect(engine).toContain("enqueueApprovedContentDraftDb(tx, decidedBy, contentDraft)");
    expect(engine).toContain("Freigabe nicht abgeschlossen");
  });
});
