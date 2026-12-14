import { describe, expect, it } from "vitest";
import { creatorCapabilitiesRouter } from "../server/creator-capabilities-router";
import type { TrpcContext } from "../server/_core/context";

function caller(role: "admin" | "user" | null, apiKeyScope?: "read" | "write") {
  return creatorCapabilitiesRouter.createCaller({
    req: {}, res: { locals: {} },
    user: role ? { role, openId: "test-editor", apiKeyScope } : null,
  } as unknown as TrpcContext);
}

describe("creator capability API access", () => {
  it("does not allow unauthenticated or non-admin users to read the catalog", async () => {
    await expect(caller(null).list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller("user").list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("blocks read-scoped keys from changing the active version", async () => {
    await expect(caller("admin", "read").rollback({ expectedGeneration: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects unexpected configuration fields before touching storage", async () => {
    const input = { expectedGeneration: 1, silent: true };
    await expect(caller("admin").rollback(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
