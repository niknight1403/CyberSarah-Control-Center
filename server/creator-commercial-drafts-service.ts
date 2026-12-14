import { createHash } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { creatorCommercialDrafts } from "../drizzle/creator-commercial-drafts-schema";
import {
  buildCreatorCommercialPrompt, canTransitionCreatorDraft, creatorDraftKind, creatorDraftState, evaluateCreatorCommercialDraft,
  modelCreatorDraft, type CreatorDraftInput, type CreatorDraftState,
} from "../lib/creator-commercial-drafts";
import { invokeLLM } from "./_core/llm";
import { getDb } from "./db";

const HISTORY_ENTRY = z.strictObject({ status: creatorDraftState, at: z.iso.datetime(), actor: z.enum(["ENGINE", "REVIEWER"]) });
const SAVED_DRAFT = modelCreatorDraft.extend({ disclosure: z.enum(["KI-generiert", "KI-generiert · Werbung/Affiliate"]) });
const SAVED = z.strictObject({
  history: z.array(HISTORY_ENTRY).min(1).max(5),
  draft: SAVED_DRAFT.optional(),
  failureCode: z.enum(["PROVIDER_UNAVAILABLE", "INVALID_PROVIDER_OUTPUT", "DUPLICATE_HOOKS", "PLATFORM_LENGTH_EXCEEDED", "UNVERIFIED_LINK_OR_CREDENTIAL", "GENERATION_INTERRUPTED"]).optional(),
});

type Payload = z.infer<typeof SAVED>;
type DraftRow = typeof creatorCommercialDrafts.$inferSelect;
type TransitionAction = "approve" | "reject" | "export";
type StateErrorCode = "DRAFT_NOT_FOUND" | "DRAFT_CONFLICT" | "DRAFT_STORAGE_UNAVAILABLE";
export class CreatorDraftError extends Error {
  constructor(public readonly code: StateErrorCode) { super(code); }
}
const HISTORY = (status: CreatorDraftState, actor: "ENGINE" | "REVIEWER", at = new Date()) => ({ status, at: at.toISOString(), actor });
const STALE_AFTER_MS = 60_000;

async function storage() {
  const db = await getDb();
  if (!db) throw new CreatorDraftError("DRAFT_STORAGE_UNAVAILABLE");
  return db;
}

function readPayload(row: DraftRow) {
  const payload = SAVED.parse(row.payload);
  const state = creatorDraftState.parse(row.status);
  if (payload.history.at(-1)?.status !== state) throw new CreatorDraftError("DRAFT_STORAGE_UNAVAILABLE");
  return payload;
}

function toDto(row: DraftRow) {
  const payload = readPayload(row);
  return {
    id: row.id,
    kind: creatorDraftKind.parse(row.kind),
    status: creatorDraftState.parse(row.status),
    draft: payload.draft ?? null,
    failureCode: payload.failureCode ?? null,
    history: payload.history,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listCreatorCommercialDrafts(ownerOpenId: string, limit: number, beforeId?: number) {
  const db = await storage();
  const owned = eq(creatorCommercialDrafts.ownerOpenId, ownerOpenId);
  const rows = await db.select().from(creatorCommercialDrafts)
    .where(beforeId === undefined ? owned : and(owned, lt(creatorCommercialDrafts.id, beforeId)))
    .orderBy(desc(creatorCommercialDrafts.id)).limit(limit);
  return rows.map(toDto);
}

export async function generateCreatorCommercialDraft(ownerOpenId: string, input: CreatorDraftInput) {
  const db = await storage();
  // Persist the claim before model invocation; repeat requests never generate twice.
  // The untrusted brief and user-supplied facts are not retained in the draft ledger.
  const inputHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const [claim] = await db.insert(creatorCommercialDrafts).values({
    ownerOpenId,
    requestId: input.requestId,
    inputHash,
    kind: input.kind,
    status: "DRAFT",
    payload: { history: [HISTORY("DRAFT", "ENGINE")] },
  }).onConflictDoNothing({ target: [creatorCommercialDrafts.ownerOpenId, creatorCommercialDrafts.requestId] }).returning();
  if (!claim) {
    const condition = and(eq(creatorCommercialDrafts.ownerOpenId, ownerOpenId), eq(creatorCommercialDrafts.requestId, input.requestId));
    const [existing] = await db.select().from(creatorCommercialDrafts).where(condition).limit(1);
    if (!existing || existing.inputHash !== inputHash) throw new CreatorDraftError("DRAFT_CONFLICT");
    const now = new Date();
    if (existing.status === "DRAFT" && now.getTime() - existing.updatedAt.getTime() > STALE_AFTER_MS) {
      const previous = readPayload(existing);
      const [recovered] = await db.update(creatorCommercialDrafts).set({
        status: "FAILED", updatedAt: now,
        payload: { ...previous, history: [...previous.history, HISTORY("FAILED", "ENGINE", now)], failureCode: "GENERATION_INTERRUPTED" },
      }).where(and(condition, eq(creatorCommercialDrafts.status, "DRAFT"))).returning();
      if (recovered) return toDto(recovered);
      const [current] = await db.select().from(creatorCommercialDrafts).where(condition).limit(1);
      if (current) return toDto(current);
      throw new CreatorDraftError("DRAFT_STORAGE_UNAVAILABLE");
    }
    return toDto(existing);
  }

  const prompt = buildCreatorCommercialPrompt(input);
  let result: ReturnType<typeof evaluateCreatorCommercialDraft> | undefined;
  let failureCode: Payload["failureCode"];
  try {
    const response = await invokeLLM({
      messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.brief }],
      responseFormat: { type: "json_object" },
      maxTokens: 1_800,
      timeoutMs: 15_000,
      freeOnly: true,
    });
    const text = response.choices[0]?.message?.content;
    let raw: unknown;
    if (typeof text === "string" && text.length <= 18_000) {
      try { raw = JSON.parse(text); } catch { raw = null; }
    }
    result = evaluateCreatorCommercialDraft(input, raw);
    if (!result.ok) failureCode = result.reason;
  } catch {
    failureCode = "PROVIDER_UNAVAILABLE";
  }

  const initial = readPayload(claim);
  const now = new Date();
  const status = result?.ok ? "AWAITING_APPROVAL" : "FAILED";
  const payload: Payload = result?.ok
    ? { draft: result.draft, history: [...initial.history, HISTORY("SCORED", "ENGINE", now), HISTORY("AWAITING_APPROVAL", "ENGINE", now)] }
    : { failureCode: failureCode ?? "INVALID_PROVIDER_OUTPUT", history: [...initial.history, HISTORY("FAILED", "ENGINE", now)] };
  const [row] = await db.update(creatorCommercialDrafts).set({ status, payload, updatedAt: now }).where(and(
    eq(creatorCommercialDrafts.id, claim.id), eq(creatorCommercialDrafts.ownerOpenId, ownerOpenId), eq(creatorCommercialDrafts.status, "DRAFT"),
  )).returning();
  if (!row) throw new CreatorDraftError("DRAFT_CONFLICT");
  return toDto(row);
}

const TARGET: Record<TransitionAction, CreatorDraftState> = { approve: "APPROVED", reject: "REJECTED", export: "EXPORTED" };
function exportText(payload: Payload) {
  if (!payload.draft) throw new CreatorDraftError("DRAFT_STORAGE_UNAVAILABLE");
  const { body, cta, disclosure } = payload.draft;
  return [body, cta, disclosure].join("\n\n");
}

export async function transitionCreatorCommercialDraft(ownerOpenId: string, id: number, action: TransitionAction) {
  const db = await storage();
  const owned = and(eq(creatorCommercialDrafts.id, id), eq(creatorCommercialDrafts.ownerOpenId, ownerOpenId));
  const [previous] = await db.select().from(creatorCommercialDrafts).where(owned).limit(1);
  if (!previous) throw new CreatorDraftError("DRAFT_NOT_FOUND");
  const state = creatorDraftState.parse(previous.status);
  const target = TARGET[action];
  const payload = readPayload(previous);
  // Repeated clicks are idempotent and only approved content can be exported.
  if (state === target) return { ...toDto(previous), exportText: action === "export" ? exportText(payload) : null };
  if (!canTransitionCreatorDraft(state, target) || !payload.draft) throw new CreatorDraftError("DRAFT_CONFLICT");
  const now = new Date();
  const [row] = await db.update(creatorCommercialDrafts).set({
    status: target, updatedAt: now, payload: { ...payload, history: [...payload.history, HISTORY(target, "REVIEWER", now)] },
  }).where(and(owned, eq(creatorCommercialDrafts.status, state))).returning();
  if (!row) throw new CreatorDraftError("DRAFT_CONFLICT");
  return { ...toDto(row), exportText: action === "export" ? exportText(payload) : null };
}
