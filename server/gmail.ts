import { mailReplyTo } from "./mail-reply";
import type { EmailDispatchInput } from "../lib/email-logic";
import type { EmailDomainCheck } from "../lib/email-domain-logic";

type Env = Record<string, string | undefined>;
const keys = ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"] as const;
export const gmailConfigured = (env: Env) => keys.every(k => !!env[k]?.trim());
let cached: { token: string; until: number } | undefined;

async function request(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Google HTTP " + response.status);
  return await response.json() as Record<string, unknown>;
}

async function authorize(env: Env) {
  if (!gmailConfigured(env)) throw new Error("Gmail OAuth fehlt");
  if (env === process.env && cached && cached.until > Date.now()) return cached.token;
  const data = await request("https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID!.trim(), client_secret: env.GMAIL_CLIENT_SECRET!.trim(),
      refresh_token: env.GMAIL_REFRESH_TOKEN!.trim(), grant_type: "refresh_token",
    }),
  });
  const token = data.access_token;
  if (typeof token !== "string" || !token ||
      !String(data.scope).split(" ").includes("https://www.googleapis.com/auth/gmail.send"))
    throw new Error("Gmail-Versandrecht fehlt");
  const user = await request("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: "Bearer " + token },
  });
  if (user.email_verified !== true || user.email !== mailReplyTo) throw new Error("Falsches Google-Konto");
  if (env === process.env) cached = { token, until: Date.now() + Math.min(300, Number(data.expires_in) - 60) * 1000 };
  return token;
}

export async function gmailHealth(env: Env): Promise<EmailDomainCheck> {
  const base = { configured: gmailConfigured(env), fromAddress: mailReplyTo, fromDomain: "gmail.com", domainVerified: false };
  try {
    await authorize(env);
    return { ...base, status: "ok", hint: "Google-Konto und Versandrecht geprüft. Zustellung ungeprüft." };
  } catch {
    return { ...base, status: base.configured ? "unknown" : "unconfigured", hint: "Gmail OAuth, Konto und Versandrecht prüfen." };
  }
}

export function gmailRaw({to,subject,body}: Pick<EmailDispatchInput,"to"|"subject"|"body">) {
  if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+$/i.test(to) || /[\r\n]/.test(subject))
    throw new Error("Ungültige Mail-Kopfzeile");
  const text = Buffer.from(body.replace(/\r?\n/g,"\r\n")).toString("base64").match(/.{1,76}/g)?.join("\r\n");
  const words: string[] = [];
  let chunk = "";
  for (const char of subject) {
    if (Buffer.byteLength(chunk + char) > 42) { words.push(chunk); chunk = ""; }
    chunk += char;
  }
  words.push(chunk);
  const title = words.map(w => "=?UTF-8?B?" + Buffer.from(w).toString("base64") + "?=").join("\r\n ");
  return Buffer.from(["From: " + mailReplyTo, "To: " + to, "Subject: " + title,
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", text].join("\r\n")).toString("base64url");
}

export async function sendGmail(input: EmailDispatchInput) {
  const raw = gmailRaw(input);
  const token = await authorize(process.env);
  const result = await request("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({raw}),
  });
  if (typeof result.id !== "string" || !result.id) throw new Error("Gmail-ID fehlt");
  return result.id;
}
