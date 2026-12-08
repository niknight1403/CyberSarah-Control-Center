import { createTRPCClient, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CREATOR_REQUEST_TIMEOUT,
  creatorDeadlineLink,
  creatorDeadlineMs,
  creatorErrorCode,
} from "@/lib/creator-request-deadline";
import type { AppRouter } from "@/server/routers";

function clientWithStalledRequest() {
  let signal: AbortSignal | undefined;
  const cleanup = vi.fn();
  const link: TRPCLink<AppRouter> = () => ({ op }) =>
    observable(() => {
      signal = op.signal ?? undefined;
      return cleanup;
    });
  const client = createTRPCClient<AppRouter>({ links: [creatorDeadlineLink(), link] });
  return { client, getSignal: () => signal, cleanup };
}

afterEach(() => vi.useRealTimers());

describe("Creator request deadlines", () => {
  it("scopes budgets to creator operations and leaves the server generation budget intact", () => {
    expect(creatorDeadlineMs("draftEngine.queue", "query")).toBe(12_000);
    expect(creatorDeadlineMs("draftEngine.runNow", "mutation")).toBeGreaterThan(25_000);
    expect(creatorDeadlineMs("draftEngine.runNow", "query")).toBeUndefined();
    expect(creatorDeadlineMs("project.build", "mutation")).toBeUndefined();
  });

  it("rejects a stalled read and aborts the underlying operation", async () => {
    vi.useFakeTimers();
    const { client, getSignal, cleanup } = clientWithStalledRequest();
    const outcome = client.auth.me.query();
    const rejected = expect(outcome).rejects.toThrow(CREATOR_REQUEST_TIMEOUT);
    await vi.advanceTimersByTimeAsync(12_000);
    await rejected;
    expect(getSignal()?.aborted).toBe(true);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up the timer on success without marking an error", async () => {
    vi.useFakeTimers();
    const link: TRPCLink<AppRouter> = () => () => observable((observer) => {
      observer.next({ result: { data: null } });
      observer.complete();
    });
    const client = createTRPCClient<AppRouter>({ links: [creatorDeadlineLink(), link] });
    await expect(client.auth.me.query()).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates cancellation and clears the deadline", async () => {
    vi.useFakeTimers();
    const { client, getSignal, cleanup } = clientWithStalledRequest();
    const controller = new AbortController();
    const result = client.auth.me.query(undefined, { signal: controller.signal });
    const rejected = expect(result).rejects.toThrow("CREATOR_REQUEST_CANCELLED");
    controller.abort();
    await rejected;
    expect(getSignal()?.aborted).toBe(true);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("exposes only safe machine-readable error codes", () => {
    expect(creatorErrorCode({ message: CREATOR_REQUEST_TIMEOUT })).toBe(CREATOR_REQUEST_TIMEOUT);
    expect(creatorErrorCode({ message: "provider payload", data: { code: "FORBIDDEN" } })).toBe("FORBIDDEN");
    expect(creatorErrorCode({ message: "unknown upstream text", data: { code: "unexpected" } })).toBe("CREATOR_UNAVAILABLE");
  });
});
