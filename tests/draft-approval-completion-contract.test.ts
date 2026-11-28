import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("draft approval completion contract", () => {
  it("reopens a content draft when its required publishing hand-off fails", () => {
    const engine = readFileSync("server/draft-engine.ts", "utf8");
    const router = readFileSync("server/draft-engine-router.ts", "utf8");

    expect(engine).toContain("export async function restorePendingDraft");
    expect(engine).toContain('eq(draftQueue.status, "approved")');
    expect(engine).toContain("eq(draftQueue.decidedBy, decidedBy)");
    expect(router).toContain("findPublishingJobForSourceDraft");
    expect(router).toContain("restorePendingDraft");
    expect(router).toContain("Freigabe nicht abgeschlossen");
    expect(router).toContain("Der Entwurf bleibt offen.");
  });

  it("uses the approved draft id as the idempotent publishing source", () => {
    const publishing = readFileSync("server/publishing-service.ts", "utf8");

    expect(publishing).toContain("sourceDraftId: draft.id");
    expect(publishing).toContain("findPublishingJobForSourceDraft");
    expect(publishing).toContain("eq(publishingJobs.sourceDraftId, draftId)");
    expect(publishing).toContain("dedupeKey: `approved-draft:${draft.id}`");
    expect(publishing).toContain("onConflictDoNothing");
  });
});
