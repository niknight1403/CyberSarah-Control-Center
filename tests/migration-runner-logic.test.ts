import { describe, expect, it } from "vitest";
import { verifyJournalHighWater } from "../lib/migration-runner-logic.mjs";
const migrations = [{hash:"old",folderMillis:100},{hash:"new",folderMillis:200}];
describe("verified migration journal high water", () => {
  it("retains the applied historical marker, never the pending latest", () => {
    expect(verifyJournalHighWater(migrations,[{hash:"old",created_at:"100"}])).toEqual({hash:"old",created_at:100});
  });
  it("rejects empty, unknown, mismatched and conflicting evidence", () => {
    for (const rows of [[],[{hash:"new",created_at:100}],[{hash:"unknown",created_at:300}],[{hash:"old",created_at:100},{hash:"wrong",created_at:100}]]) {
      expect(() => verifyJournalHighWater(migrations,rows)).toThrow();
    }
  });
});
