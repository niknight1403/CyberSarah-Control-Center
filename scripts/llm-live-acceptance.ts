/**
 * Live inference acceptance: real provider responses, no fixtures or fetch stubs.
 * Only run with the explicitly provisioned free-provider environment.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { invokeLLM, getManagedPoolSnapshotForMetering } from "../server/_core/llm";
import { managedLlmEnvFromProcess, resolveManagedLlmEndpoints, isFreeManagedSource } from "../lib/managed-llm-fallback-logic";
import { getProviderMeteringOverview } from "../server/provider-metering";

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
  console.log("LIVE_LLM_ACCEPTANCE: PASS");
}

main().catch(() => {
  // Never emit upstream messages, payloads, stack traces or configuration values.
  console.error("LIVE_LLM_ACCEPTANCE: FAIL");
  process.exitCode = 1;
});
