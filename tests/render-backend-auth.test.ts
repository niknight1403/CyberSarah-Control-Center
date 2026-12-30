import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const renderConfig = readFileSync(resolve(process.cwd(), "render.yaml"), "utf8");
const deployScript = readFileSync(resolve(process.cwd(), "scripts/render-deploy.mjs"), "utf8");

describe("FastAPI backend owner-auth deployment gate", () => {
  it("declares the shared session secret and owner identity on the backend service", () => {
    const backend = renderConfig.split("# FastAPI-Backend:")[1]?.split("# Workspace-Service")[0] ?? "";
    expect(backend).toContain("key: JWT_SECRET");
    expect(backend).toContain("key: OWNER_OPEN_ID");
    expect(backend).toContain("key: APP_ALLOWED_ORIGINS");
    expect(backend).toContain("envVarKey: JWT_SECRET");
    expect(backend).toContain("envVarKey: OWNER_OPEN_ID");
    expect(backend).toContain("envVarKey: RENDER_EXTERNAL_URL");
  });

  it("passes the actual backend public URL into the Expo web build", () => {
    const app = renderConfig.split("name: cybersarah-control-center")[1]?.split("# FastAPI-Backend")[0] ?? "";
    expect(app).toContain("key: EXPO_PUBLIC_CYBERSARAH_BACKEND_URL");
    expect(app).toContain("envVarKey: CYBERSARAH_BACKEND_PUBLIC_URL");
    expect(renderConfig).toContain("envVarKey: RENDER_EXTERNAL_URL");
  });

  it("synchronizes backend auth during app deploy and rejects an unauthenticated status probe", () => {
    expect(deployScript).toContain("await configureBackendAuth(verifiedPublicUrl)");
    expect(deployScript).toContain('key: "JWT_SECRET"');
    expect(deployScript).toContain('key: "OWNER_OPEN_ID"');
    expect(deployScript).toContain("protectedProbe.status !== 401");
  });
});
