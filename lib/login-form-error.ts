const transportErrors = new Set([
  "failed to fetch",
  "load failed",
  "network request failed",
  "networkerror when attempting to fetch resource.",
]);

export const loginTransportMessage =
  "Keine Verbindung zum Anmeldedienst. Prüfe deine Internetverbindung und versuche es erneut.";

/** Translate known client transport failures without relabeling server rejections. */
export function loginFormErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const message = error.message.trim();
  if (!message) return fallback;
  const data = (error as Error & { data?: unknown }).data;
  if (data == null && transportErrors.has(message.toLowerCase())) return loginTransportMessage;
  return message;
}
