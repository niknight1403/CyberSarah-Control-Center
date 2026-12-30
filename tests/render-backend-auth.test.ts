import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const renderConfig = readFileSync(resolve(process.cwd(), "render.yaml"), "utf8");
const deployScript = readFileSync(resolve(process.cwd(), "scripts/render-deploy.mjs"), "utf8");
const dockerfile = readFileSync(resolve(process.cwd(), "Dockerfile"), "utf8");
const backendClient = readFileSync(resolve(process.cwd(), "lib/cybersarah-backend-client.ts"), "utf8");

describe("FastAPI backend free deployment gate", () => {
  it("declares a Free Python service using the main app's existing database and auth", () => {
    const backend = renderConfig.split("# FastAPI-Backend:")[1]?.split("# Workspace-Service")[0] ?? "";
    expect(backend).toContain("runtime: python");
    expect(backend).toContain("plan: free");
    expect(backend).toContain("envVarKey: DATABASE_URL");
    expect(backend).toContain("key: JWT_SECRET");
    expect(backend).toContain("key: OWNER_OPEN_ID");
    expect(backend).toContain("key: APP_ALLOWED_ORIGINS");
    expect(backend).toContain("envVarKey: JWT_SECRET");
    expect(backend).toContain("envVarKey: OWNER_OPEN_ID");
    expect(backend).toContain('value: "manual"');
    expect(backend).not.toContain("OPENAI_API_KEY");
    expect(backend).not.toContain("cybersarah-db");
    expect(renderConfig).not.toContain("databases:");
  });

  it("passes Render's actual backend URL into the Expo Docker build without a Blueprint cycle", () => {
    const app = renderConfig.split("name: cybersarah-control-center")[1]?.split("# FastAPI-Backend")[0] ?? "";
    expect(app).toContain("key: EXPO_PUBLIC_CYBERSARAH_BACKEND_URL");
    expect(app).toContain("sync: false");
    expect(renderConfig).not.toContain("CYBERSARAH_BACKEND_PUBLIC_URL");
    expect(deployScript).toContain("EXPO_PUBLIC_CYBERSARAH_BACKEND_URL=${backendPublicUrl}");
    expect(backendClient).toContain("process.env.EXPO_PUBLIC_CYBERSARAH_BACKEND_URL");
    expect(dockerfile).toContain("ARG EXPO_PUBLIC_CYBERSARAH_BACKEND_URL");
    expect(dockerfile).toContain("ENV EXPO_PUBLIC_CYBERSARAH_BACKEND_URL=${EXPO_PUBLIC_CYBERSARAH_BACKEND_URL}");
  });

  it("provisions the backend before the app export, checks Free runtime and real URL, then verifies auth", () => {
    const deployApp = deployScript.slice(deployScript.indexOf("async function deployApp()"));
    expect(deployApp.indexOf("await deployBackend(initialPublicUrl, dbCheck.url)")).toBeLessThan(
      deployApp.indexOf("const { service, publicUrl } = await upsertService({"),
    );
    expect(deployScript).toContain("requireFreeService: true");
    expect(deployScript).toContain("requireActualUrl: true");
    expect(deployScript).toContain('details.plan !== "free"');
    expect(deployScript).toContain("      jwtSecret,");
    expect(deployScript).toContain("      ownerOpenId,");
    expect(deployScript).toContain("await verifyBackendAuth(backend.publicUrl)");
    expect(deployScript).toContain("protectedProbe.status !== 401");
  });

  it("feeds the persisted actual backend URL into every packaged web and Android build", () => {
    const workflows = [
      "build-apk.yml",
      "creator-android.yml",
      "free-android-debug-apk.yml",
      "free-web-build.yml",
      "studio-media-verification.yml",
    ];
    for (const workflowFile of workflows) {
      const workflow = readFileSync(resolve(process.cwd(), ".github/workflows", workflowFile), "utf8");
      expect(workflow).toContain("EXPO_PUBLIC_CYBERSARAH_BACKEND_URL");
      expect(workflow).toContain("vars.CYBERSARAH_BACKEND_URL");
    }
    expect(deployScript).toContain('writeActionOutput("backend_public_url", backend.publicUrl)');
    const deployWorkflow = readFileSync(resolve(process.cwd(), ".github/workflows/render-deploy.yml"), "utf8");
    expect(deployWorkflow).toContain("CONFIGURED_BACKEND_URL: ${{ vars.CYBERSARAH_BACKEND_URL }}");
    expect(deployWorkflow).not.toContain("gh variable set CYBERSARAH_BACKEND_URL");
    const guard = deployWorkflow.split("      - name: Backend-URL fuer spaetere Mobile- und Web-Builds pruefen")[1]
      ?.split("        run: |\n")[1]?.split("\n      - name:")[0];
    expect(guard).toBeTruthy();
    const check = (backend: string, configured: string) => spawnSync("bash", ["-e", "-c", guard!], {
      env: { ...process.env, BACKEND_URL: backend, CONFIGURED_BACKEND_URL: configured },
      encoding: "utf8",
    }).status;
    expect(check("https://backend.example", "https://backend.example/")).toBe(0);
    expect(check("", "https://backend.example")).not.toBe(0);
    expect(check("https://backend.example", "")).not.toBe(0);
    expect(check("https://backend.example", "https://other.example")).not.toBe(0);
  });
});
