/**
 * CI-Gate-Logik fuer den autonomen Deploy (Render-Alternative).
 *
 * Reine, testbare Logik ohne IO: Sie beschreibt die Schrittfolge des
 * Workflows `.github/workflows/autonomous-deploy.yml`, bewertet einen
 * abgeschlossenen Lauf und validiert die Eingabe (APP_BASE_URL).
 * Ausfuehrung (Actions, Docker, Health-Skript) bleibt beim Workflow.
 * Kein Render noetig: Die Compose-Datei laeuft auf eigenem Docker-Host,
 * Neon wird ueber das bestehende DATABASE_URL-Secret angebunden.
 */

export type AutonomousDeployStepId =
  | "checkout"
  | "setup-node"
  | "compose-build"
  | "compose-up"
  | "health-check"
  | "smoke-check"
  | "teardown";

/** Kanonische Schrittfolge des autonomen Deploys (Reihenfolge ist Vertrag). */
export const AUTONOMOUS_DEPLOY_STEPS: readonly AutonomousDeployStepId[] = [
  "checkout",
  "setup-node",
  "compose-build",
  "compose-up",
  "health-check",
  "smoke-check",
  "teardown",
];

export type DeployStep = {
  id: AutonomousDeployStepId;
  label: string;
  ready: boolean;
};

const STEP_LABELS: Record<AutonomousDeployStepId, string> = {
  checkout: "Code auschecken",
  "setup-node": "Node.js 22 einrichten",
  "compose-build": "Docker-Image bauen (compose build)",
  "compose-up": "Dienste starten (compose up -d)",
  "health-check": "Health-Check (autonomous-health.mjs)",
  "smoke-check": "Smoke-Check (APP_BASE_URL erreichbar)",
  teardown: "Aufraeumen (compose down)",
};


/**
 * Schritte mit Ready-Flags aus den Pruefergebnissen aufbauen.
 * Gesundheit/Smoke steuern ihre eigenen Schritte; der Rest gilt als
 * bereit, sobald er in der Folge erreicht wurde (Gate-Logik, kein IO).
 */
export function buildDeploySteps(input: {
  healthOk: boolean;
  smokeOk: boolean;
}): DeployStep[] {
  return AUTONOMOUS_DEPLOY_STEPS.map((id) => ({
    id,
    label: STEP_LABELS[id],
    ready:
      id === "health-check"
        ? input.healthOk
        : id === "smoke-check"
          ? input.smokeOk
          : true,
  }));
}

/** APP_BASE_URL pruefen: nur http/https-URLs sind gueltig. */
export function validateDeployInput(input: {
  appBaseUrl?: string | null;
}): { ok: boolean; error: string | null } {
  const url = (input.appBaseUrl ?? "").trim();
  if (!url) return { ok: false, error: "APP_BASE_URL fehlt" };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "APP_BASE_URL ist keine gueltige URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "APP_BASE_URL muss http oder https sein" };
  }
  return { ok: true, error: null };
}

/** Lauf zusammenfassen: ok nur, wenn kein Schritt fehlgeschlagen ist. */
export function summarizeDeploy(input: {
  steps: readonly DeployStep[];
}): { passed: number; failed: number; ok: boolean } {
  const passed = input.steps.filter((step) => step.ready).length;
  const failed = input.steps.length - passed;
  return { passed, failed, ok: failed === 0 && input.steps.length > 0 };
}
