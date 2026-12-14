import { gmailConfigured, sendGmail } from "./gmail";
import { mailReplyTo } from "./mail-reply";
/**
 * Sprint 266 — Resend-Versanddienst: Idempotenz-Schluessel in KV,
 * Tageslimit, ehrlicher Nicht-Konfiguriert-Zustand.
 */
import * as db from "./db";
import { EMAIL_LIMITS, evaluateEmailSend, resolveResendConfig, type EmailDispatchInput, type EmailSendOutcome } from "../lib/email-logic";

const SENT_KEY_PREFIX = "email.sent.";
const DAY_COUNT_KEY = "email.daycount.";

function dayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export type EmailServiceResult = EmailSendOutcome & { configured: boolean };

export async function dispatchTransactionalEmail(input: EmailDispatchInput): Promise<EmailServiceResult> {
  // Liest RESEND_FROM_EMAIL und OUTREACH_FROM_ADDRESS: beide Namen sind im
  // System in Gebrauch, und nur einer davon zu setzen reicht jetzt trotzdem.
  const resend = resolveResendConfig(process.env);
  const apiKey = resend.apiKey ?? undefined;
  const from = resend.from ?? undefined;
  const gmail = process.env.MAIL_PROVIDER === "gmail";
  const configured = gmail ? gmailConfigured(process.env) : resend.configured;
  if (gmail && !configured) return { status: "rejected", configured, reason: "Gmail OAuth fehlt." };
  if (!gmail && (!configured || !apiKey || !from)) {
    return {
      status: "rejected",
      reason: `Resend ist nicht konfiguriert: ${resend.issues.join(" ")} — Mail wird ehrlich nicht versendet.`,
      configured: false,
    };
  }

  const dayCountKey = `${DAY_COUNT_KEY}${dayKey()}`;
  const sentToday = (await db.getModelRouterSetting<number>(dayCountKey)) ?? 0;
  if (sentToday >= EMAIL_LIMITS.maxMailsPerDay) {
    return { status: "rejected", reason: `Tageslimit erreicht (${sentToday}/${EMAIL_LIMITS.maxMailsPerDay}).`, configured: true };
  }

  const sentKeys = (await db.getModelRouterSetting<string[]>(`${SENT_KEY_PREFIX}index`)) ?? [];
  const evaluation = evaluateEmailSend(input, new Set(sentKeys));
  if (evaluation.outcome.status === "rejected") return { ...evaluation.outcome, configured: true };
  if (evaluation.outcome.status === "duplicate") return { ...evaluation.outcome, configured: true };

  try {
    let messageId: string;
    if (gmail) {
      messageId = await sendGmail(input);
    } else {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, reply_to: mailReplyTo, to: [input.to], subject: input.subject, text: input.body }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => "")).slice(0, 160);
        return { status: "rejected", reason: `Resend lehnte ab (${response.status}): ${detail}`, configured: true };
      }
      const payload = (await response.json()) as { id?: string };
      if (!payload.id) throw new Error("Resend-ID fehlt");
      messageId = payload.id;
    }
    const updatedIndex = [...sentKeys, input.idempotencyKey].slice(-500);
    await db.setModelRouterSetting(`${SENT_KEY_PREFIX}index`, updatedIndex);
    await db.setModelRouterSetting(dayCountKey, sentToday + 1);
    return { status: "sent", messageId, configured: true };
  } catch {
    return { status: "rejected", reason: "Versandstatus unklar. Vor erneutem Versand beim Anbieter prüfen.", configured: true };
  }
}
