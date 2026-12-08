import { TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import type { AppRouter } from "@/server/routers";

export const CREATOR_REQUEST_TIMEOUT = "CREATOR_REQUEST_TIMEOUT";
const CREATOR_REQUEST_CANCELLED = "CREATOR_REQUEST_CANCELLED";

const reads = new Set([
  "auth.me", "draftEngine.queue", "controlCenterAutopilot.overview",
  "controlCenterAutopilot.growthOverview", "controlCenterAutopilot.growthRuntimeStatus",
  "revenueOsV2.throughput", "revenueOsV2.overview", "growthNetwork.b2bOverview",
  "growthNetwork.influencerLearning", "growthNetwork.learningLoopStatus",
  "creatorCommercialDrafts.list", "creatorCapabilities.list", "growthNetwork.creatorFeedback", "publishing.studioPlan",
]);
const writes = new Set([
  "draftEngine.runNow", "draftEngine.decide", "controlCenterAutopilot.runNow",
  "controlCenterAutopilot.growthRunNow", "creatorCommercialDrafts.generate", "creatorCommercialDrafts.transition",
  "creatorCapabilities.activate", "creatorCapabilities.rollback", "creatorCapabilities.execute",
  "growthNetwork.paperFunnelPreview", "publishing.studioSchedule",
]);

export function creatorDeadlineMs(path: string, type: string): number | undefined {
  if (type === "query" && reads.has(path)) return 12_000;
  // Draft generation has a 25 s server budget. The browser has time to receive its partial report.
  if (type === "mutation" && writes.has(path)) return 45_000;
  return undefined;
}

export const creatorQueryOptions = {
  retry: false,
  networkMode: "always",
  trpc: { abortOnUnmount: true },
} as const;

export const creatorMutationOptions = { retry: false, networkMode: "always" } as const;

const knownCodes = new Set(["UNAUTHORIZED", "FORBIDDEN", "TOO_MANY_REQUESTS", "TIMEOUT", "SERVICE_UNAVAILABLE"]);

export function creatorErrorCode(error: { message?: string; data?: { code?: string } | null } | null | undefined): string {
  if (error?.message === CREATOR_REQUEST_TIMEOUT) return CREATOR_REQUEST_TIMEOUT;
  const code = error?.data?.code;
  return code && knownCodes.has(code) ? code : "CREATOR_UNAVAILABLE";
}

export function creatorDeadlineLink(): TRPCLink<AppRouter> {
  return () => ({ op, next }) => {
    const timeoutMs = creatorDeadlineMs(op.path, op.type);
    if (timeoutMs === undefined) return next(op);
    return observable((observer) => {
      const controller = new AbortController();
      const cancel = () => {
        observer.error(new TRPCClientError(CREATOR_REQUEST_CANCELLED));
        controller.abort();
      };
      if (op.signal?.aborted) {
        cancel();
        return;
      }
      op.signal?.addEventListener("abort", cancel, { once: true });
      const timeout = setTimeout(() => {
        observer.error(new TRPCClientError(CREATOR_REQUEST_TIMEOUT));
        controller.abort();
      }, timeoutMs);
      // The timer surrounds token retrieval, transport and response parsing, not just fetch headers.
      const subscription = next({ ...op, signal: controller.signal }).subscribe(observer);
      return () => {
        clearTimeout(timeout);
        op.signal?.removeEventListener("abort", cancel);
        subscription.unsubscribe();
        controller.abort();
      };
    });
  };
}
