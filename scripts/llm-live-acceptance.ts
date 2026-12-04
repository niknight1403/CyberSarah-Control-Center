/**
 * Live inference acceptance: real provider responses, no fixtures or fetch stubs.
 * Only run with the explicitly provisioned free-provider environment.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { invokeLLM, getManagedPoolSnapshotForMetering } from "../server/_core/llm";
import { managedLlmEnvFromProcess, resolveManagedLlmEndpoints, isFreeManagedSource } from "../lib/managed-llm-fallback-logic";
import { getProviderMeteringOverview } from "../server/provider-metering";
import { developmentChatRouter } from "../server/development-chat";
import { meteringRouter } from "../server/metering-router";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import express from "express";
import { createTRPCClient, httpLink } from "@trpc/client";
import superjson from "superjson";
import type { AddressInfo } from "node:net";

// Loopback-only test harness, exercising real tRPC middleware and procedures.
// The test identity exists only in this isolated CI process; this does not
// assert production login or authentication, and does not mock provider fetch.
async function verifyTrpc() {
  const app = express();
  const api = router({ developmentChat: developmentChatRouter, metering: meteringRouter });
  app.use("/trpc", createExpressMiddleware({
    router: api,
    createContext: ({ req, res }) => {
      const role = req.headers["x-acceptance-role"];
      const user = role === "admin" || role === "user" ? {
        id: 1, openId: "ci-acceptance", role, loginMethod: "ci",
      } as TrpcContext["user"] : null;
      return { req, res, user };
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/trpc";
    const client = (role?: "user" | "admin") => createTRPCClient<typeof api>({
      links: [httpLink({ url, transformer: superjson, headers: role ? { "x-acceptance-role": role } : {} })],
    });
    const denied = async (call: () => Promise<unknown>, code: string) => {
      try { await call(); } catch (error) {
        if ((error as { data?: { code?: string } }).data?.code === code) return;
        throw new Error("unexpected tRPC rejection");
      }
      throw new Error("tRPC access or validation unexpectedly allowed");
    };
    await denied(() => client().developmentChat.testConnection.mutate({ provider: "managed" }), "UNAUTHORIZED");
    await denied(() => client("user").metering.overview.query(), "FORBIDDEN");
    await denied(() => client("admin").developmentChat.testConnection.mutate({ provider: "managed", model: "" }), "BAD_REQUEST");
    console.log("LIVE_TRPC_ACCESS_AND_INPUT: PASS");
    const result = await client("admin").developmentChat.testConnection.mutate({ provider: "managed" });
    if (!result.ok || !result.model || !Number.isFinite(result.latencyMs)) throw new Error("tRPC inference failed");
    console.log("LIVE_TRPC_INFERENCE: PASS");
    const overview = await client("admin").metering.overview.query();
    if (!overview.providers.length || !overview.providers.every(p => p.label === "[REDACTED]") ||
        overview.providers.reduce((sum, p) => sum + p.callsWindow, 0) < 3) throw new Error("tRPC metering mismatch");
    console.log("LIVE_TRPC_TELEMETRY: PASS");
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

async function main() {
  if (typeof process.getuid !== "function" || process.getuid() === 0) throw new Error("unprivileged runner required");
  const routes = resolveManagedLlmEndpoints(managedLlmEnvFromProcess(process.env));
  if (routes.length === 0 || routes.some((route) => !isFreeManagedSource(route.source))) {
    throw new Error("free-only configured provider required");
  }
  if (process.env.AI_ALLOW_PAID_LLM_FALLBACK !== "false") throw new Error("paid fallback must be disabled");
  const nonce = randomUUID();
  const plain = await invokeLLM({
    messages: [{ role: "user", content: "Return only this exact text, without quotes or markdown: " + nonce }],
    maxTokens: 200,
  });
  const reply = plain.choices?.[0]?.message?.content;
  if (typeof reply !== "string" || reply.trim() !== nonce) throw new Error("plain inference assertion failed");
  console.log("LIVE_PLAIN_INFERENCE: PASS");
  const jsonNonce = randomUUID();
  const structured = await invokeLLM({
    messages: [
      { role: "system", content: "Return only a JSON object with the string field nonce." },
      { role: "user", content: "The nonce field must contain this exact value: " + jsonNonce },
    ],
    responseFormat: { type: "json_object" },
    maxTokens: 300,
  });
  const raw = structured.choices?.[0]?.message?.content;
  if (typeof raw !== "string") throw new Error("structured response missing");
  const parsed = z.object({ nonce: z.string() }).strict().safeParse(JSON.parse(raw));
  if (!parsed.success || parsed.data.nonce !== jsonNonce) throw new Error("structured inference assertion failed");
  console.log("LIVE_JSON_ZOD_INFERENCE: PASS");
  const pool = getManagedPoolSnapshotForMetering();
  if (pool.length === 0 || !pool.every((entry) => entry.label === "[REDACTED]")) {
    throw new Error("pool redaction assertion failed");
  }
  // Exercise the same live metering adapter used by the admin tRPC endpoint.
  getProviderMeteringOverview(pool);
  console.log("LIVE_POOL_AND_METERING: PASS");
  await verifyTrpc();
  console.log("LIVE_LLM_ACCEPTANCE: PASS");
}

main().catch(() => {
  // Never emit upstream messages, payloads, stack traces or configuration values.
  console.error("LIVE_LLM_ACCEPTANCE: FAIL");
  process.exitCode = 1;
});
