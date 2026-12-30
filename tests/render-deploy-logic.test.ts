import { describe, expect, it } from "vitest";
import {
  buildServiceCreateRequest,
  buildServiceEnv,
  buildBackendEnv,
  buildWorkspaceEnv,
  pickFreshDeploy,
  envVarsFromLines,
  findServiceByName,
  maskSecrets,
  publicServiceUrl,
  renderApiError,
  validateDatabaseUrl,
  validateNeonDatabaseUrl,
  validateRenderApiKey,
  normalizePgCliSslSemantics,
  deployPgPoolConfig,
} from "../lib/render-deploy-logic.mjs";

describe("render-deploy-logic: validateRenderApiKey", () => {
  it("akzeptiert ein gueltigen Render-Key (rnd_…)", () => {
    const result = validateRenderApiKey("rnd_abc123XYZdefGHI456");
    expect(result.ok).toBe(true);
    expect(result.key).toBe("rnd_abc123XYZdefGHI456");
  });

  it("stript Anfuehrungszeichen und $-Praefixe", () => {
    expect(validateRenderApiKey('  "rnd_abcdefghij1234"  ').key).toBe("rnd_abcdefghij1234");
    expect(validateRenderApiKey("$'rnd_abcdefghij1234'").ok).toBe(true);
  });

  it("lehnt Fliesstext, OpenAI-Keys und leere Werte ab", () => {
    expect(validateRenderApiKey("Hier ist der Key aus der Console …").ok).toBe(false);
    expect(validateRenderApiKey("sk-proj-ABCDEFG12345").ok).toBe(false);
    expect(validateRenderApiKey("").ok).toBe(false);
    expect(validateRenderApiKey(undefined as unknown as string).ok).toBe(false);
  });
});

describe("render-deploy-logic: validateDatabaseUrl", () => {
  it("akzeptiert Neon-Connection-Strings", () => {
    const result = validateDatabaseUrl(
      "postgresql://user:pass@ep-cool-name-123456.eu-central-1.aws.neon.tech/neondb?sslmode=require",
    );
    expect(result.ok).toBe(true);
  });

  it("lehnt MySQL-Schemes, Fliesstext und localhost ab", () => {
    expect(validateDatabaseUrl("mysql://u:p@localhost/db").ok).toBe(false);
    expect(validateDatabaseUrl("Das ist kein Connection-String").ok).toBe(false);
    expect(validateDatabaseUrl("postgresql://postgres@127.0.0.1:55432/postgres").ok).toBe(false);
    expect(validateDatabaseUrl("").ok).toBe(false);
  });

  it("erlaubt das Backend nur auf dem vorhandenen Neon-Host", () => {
    expect(validateNeonDatabaseUrl("postgresql://u:p@ep-cool.eu-central-1.aws.neon.tech/db?sslmode=require").ok).toBe(true);
    expect(validateNeonDatabaseUrl("postgresql://u:p@db.example.com/db").ok).toBe(false);
  });
});

describe("render-deploy-logic: buildServiceEnv", () => {
  const base = {
    databaseUrl: "postgresql://u:p@ep-x.neon.tech/db",
    appBaseUrl: "https://cybersarah-control-center-hmlc.onrender.com",
    allowedOrigins: "https://cybersarah-control-center-hmlc.onrender.com",
    jwtSecret: "jwt-geheim",
  };

  it("setzt Pflicht-ENV und laesst PORT weg (Render routet selbst)", () => {
    const lines = buildServiceEnv(base);
    expect(lines).toContain(`DATABASE_URL=${base.databaseUrl}`);
    expect(lines).toContain(`JWT_SECRET=jwt-geheim`);
    expect(lines).toContain("NODE_ENV=production");
    expect(lines.find((l) => l.startsWith("PORT="))).toBeUndefined();
  });

  it("setzt VITE_APP_ID stabil (Session-Tokens tragen appId im Payload)", () => {
    const lines = buildServiceEnv(base);
    expect(lines).toContain("VITE_APP_ID=cybersarah-control-center");
  });

  it("nimmt optionale ENVs nur bei vorhandenen Werten auf", () => {
    const withOptional = buildServiceEnv({ ...base, metricsToken: "mt", openAiApiKey: "sk-test-123456" });
    expect(withOptional.find((l) => l.startsWith("METRICS_TOKEN="))).toBeTruthy();
    expect(withOptional.find((l) => l.startsWith("OPENAI_API_KEY="))).toBeTruthy();
    const withoutOptional = buildServiceEnv(base);
    expect(withoutOptional.find((l) => l.startsWith("METRICS_TOKEN="))).toBeUndefined();
  });

  it("setzt Zero-Cost-Provider-Keys (Groq/OpenRouter) nur bei vorhandenen Werten", () => {
    // Sprint 108: Ohne Key bleibt der Provider inaktiv — kein Deploy-Fehler.
    const withFree = buildServiceEnv({
      ...base,
      groqApiKey: "gsk_groq-test-key",
      openrouterApiKey: "sk-or-test-key",
    });
    expect(withFree).toContain("AI_GROQ_API_KEY=gsk_groq-test-key");
    expect(withFree).toContain("AI_OPENROUTER_API_KEY=sk-or-test-key");
    const withoutFree = buildServiceEnv(base);
    expect(withoutFree.find((l) => l.startsWith("AI_GROQ_API_KEY="))).toBeUndefined();
    expect(withoutFree.find((l) => l.startsWith("AI_OPENROUTER_API_KEY="))).toBeUndefined();
  });

  it("wirft bei fehlender Pflicht-ENV, Newlines und ungueltigen extra-Zeilen", () => {
    expect(() => buildServiceEnv({ ...base, jwtSecret: " " })).toThrow("Pflicht-ENV fehlt: JWT_SECRET");
    expect(() => buildServiceEnv({ ...base, metricsToken: "a\nb" })).toThrow("Zeilenumbrueche");
    expect(() => buildServiceEnv({ ...base, extra: ["kein-gleiches-zeichen"] })).toThrow("extra-ENV");
  });
});

describe("render-deploy-logic: buildBackendEnv", () => {
  it("uses the existing database, owner auth, and manual mode without paid AI keys", () => {
    const lines = buildBackendEnv({
      databaseUrl: "postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/db?sslmode=require",
      jwtSecret: "jwt-secret",
      ownerOpenId: "owner-123",
      allowedOrigins: "https://app.example.com",
    });
    expect(lines).toContain("NODE_ENV=production");
    expect(lines).toContain("SUPERAGENT_MODE=manual");
    expect(lines).toContain("JWT_SECRET=jwt-secret");
    expect(lines).toContain("OWNER_OPEN_ID=owner-123");
    expect(lines.find((line) => line.startsWith("OPENAI_API_KEY="))).toBeUndefined();
    expect(() => buildBackendEnv({ databaseUrl: "", jwtSecret: "x", ownerOpenId: "y", allowedOrigins: "z" })).toThrow("DATABASE_URL");
  });
});

describe("render-deploy-logic: buildWorkspaceEnv", () => {
  it("erfordert SERVICE_ACCESS_TOKEN und setzt PORT 8787", () => {
    const lines = buildWorkspaceEnv({ serviceAccessToken: "tok" });
    expect(lines).toContain("SERVICE_ACCESS_TOKEN=tok");
    expect(lines).toContain("PORT=8787");
    expect(lines).toContain("NODE_ENV=production");
    expect(() => buildWorkspaceEnv({ serviceAccessToken: "" })).toThrow("SERVICE_ACCESS_TOKEN");
  });

  it("reicht Zero-Cost-Provider-Keys (schlichte Namen) nur bei vorhandenen Werten durch", () => {
    const withFree = buildWorkspaceEnv({
      serviceAccessToken: "tok",
      groqApiKey: "gsk_groq-test-key",
      openrouterApiKey: "sk-or-test-key",
    });
    expect(withFree).toContain("GROQ_API_KEY=gsk_groq-test-key");
    expect(withFree).toContain("OPENROUTER_API_KEY=sk-or-test-key");
    const withoutFree = buildWorkspaceEnv({ serviceAccessToken: "tok" });
    expect(withoutFree.find((l) => l.startsWith("GROQ_API_KEY="))).toBeUndefined();
    expect(withoutFree.find((l) => l.startsWith("OPENROUTER_API_KEY="))).toBeUndefined();
  });
});

describe("render-deploy-logic: envVarsFromLines", () => {
  it("wandelt KEY=VALUE-Zeilen in Render-Objekte", () => {
    expect(envVarsFromLines(["A=1", "B=x=y"])).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "x=y" },
    ]);
  });

  it("lehnt Zeilen ohne '=', ungueltige Namen und Nicht-Arrays ab", () => {
    expect(() => envVarsFromLines(["ohne-gleich"])).toThrow();
    expect(() => envVarsFromLines(["kleinbuchstabe=1"])).toThrow("Ungueltiger ENV-Name");
    expect(() => envVarsFromLines("A=1" as unknown as string[])).toThrow("Array");
  });
});

describe("render-deploy-logic: buildServiceCreateRequest", () => {
  it("baut einen web_service-Body mit Docker-Runtime und free-Plan", () => {
    const body = buildServiceCreateRequest({
      serviceName: "cybersarah-control-center",
      envLines: ["DATABASE_URL=postgresql://u:p@ep-x.neon.tech/db"],
    });
    expect(body.type).toBe("web_service");
    expect(body.autoDeploy).toBe("yes");
    expect(body.envVars).toEqual([{ key: "DATABASE_URL", value: "postgresql://u:p@ep-x.neon.tech/db" }]);
    expect(body.serviceDetails).toEqual({ runtime: "docker", plan: "free", region: "frankfurt" });
    expect(body.rootDir).toBeUndefined();
    expect(body.serviceDetails.healthCheckPath).toBeUndefined();
  });

  it("unterstuetzt rootDir und optionalen healthCheckPath fuer den Workspace-Service", () => {
    const body = buildServiceCreateRequest({
      serviceName: "cybersarah-workspace",
      rootDir: "workspace-service",
      envLines: ["SERVICE_ACCESS_TOKEN=tok"],
      healthCheckPath: "/api/v1/health",
    });
    expect(body.rootDir).toBe("workspace-service");
    expect(body.serviceDetails.healthCheckPath).toBe("/api/v1/health");
  });

  it("supports a Python Free service with explicit build and start commands", () => {
    const body = buildServiceCreateRequest({
      serviceName: "cybersarah-backend",
      runtime: "python",
      plan: "free",
      buildCommand: "pip install -r backend/requirements.txt",
      startCommand: "python -m backend --host 0.0.0.0 --port $PORT",
    });
    expect(body.serviceDetails).toEqual({
      runtime: "python",
      plan: "free",
      region: "frankfurt",
      envSpecificDetails: {
        buildCommand: "pip install -r backend/requirements.txt",
        startCommand: "python -m backend --host 0.0.0.0 --port $PORT",
      },
    });
  });

  it("validiert Namen, healthCheckPath und rootDir", () => {
    expect(() => buildServiceCreateRequest({ serviceName: "Ungültig!" })).toThrow();
    expect(() => buildServiceCreateRequest({ serviceName: "ok", healthCheckPath: "api/health" })).toThrow("healthCheckPath");
    expect(() => buildServiceCreateRequest({ serviceName: "ok", rootDir: "../escape" })).toThrow("rootDir");
  });
});

describe("render-deploy-logic: publicServiceUrl / findServiceByName", () => {
  it("erkennt https-URLs und ignoriert kaputte Antworten", () => {
    expect(publicServiceUrl({ serviceDetails: { url: "https://x.onrender.com" } })).toBe("https://x.onrender.com");
    expect(publicServiceUrl({ serviceDetails: {} })).toBeNull();
    expect(publicServiceUrl(null)).toBeNull();
    expect(publicServiceUrl({ serviceDetails: { url: "http://unsicher" } })).toBeNull();
  });

  it("findet den Service exakt nach Namen und Typ", () => {
    const list = [
      { name: "cybersarah-workspace", type: "web_service" },
      { name: "cybersarah-control-center", type: "web_service" },
    ];
    expect(findServiceByName(list, "cybersarah-control-center")?.name).toBe("cybersarah-control-center");
    expect(findServiceByName(list, "cybersarah")).toBeNull();
    expect(findServiceByName(null, "x")).toBeNull();
  });
});

describe("render-deploy-logic: renderApiError / maskSecrets", () => {
  it("uebersetzt 401 in eine handlungsbefähige Meldung", () => {
    expect(renderApiError(401, "")).toContain("RENDER_API_KEY");
    expect(renderApiError(429, "")).toContain("Rate-Limit");
    expect(renderApiError(500, "boom")).toContain("HTTP 500");
  });

  it("maskiert DB-Passwoerter, Tokens, Render-Keys und OpenAI-Keys", () => {
    const masked = maskSecrets(
      "postgresql://user:geheim@ep-x.neon.tech/db SERVICE_ACCESS_TOKEN=abc METRICS_TOKEN=xyz rnd_geheimerkey123 sk-proj-ABCDEFG",
    );
    expect(masked).not.toContain("geheim");
    expect(masked).not.toContain("SERVICE_ACCESS_TOKEN=abc");
    expect(masked).not.toContain("rnd_geheimerkey123");
    expect(masked).not.toContain("sk-proj-ABCDEFG");
    expect(masked).toContain("rnd_***");
  });

  it("maskiert Secrets auch in JSON-Strukturen (Dry-Run-Ausgabe)", () => {
    const masked = maskSecrets(
      JSON.stringify([
        { key: "STRIPE_SECRET_KEY", value: "sk_live_51AbCdEf1234567890" },
        { key: "STRIPE_WEBHOOK_SECRET", value: "whsec_vBgl12345678" },
        { key: "OPENAI_API_KEY", value: "sk-proj-XYZ123456789" },
        { key: "JWT_SECRET", value: "geheimjwt" },
        { key: "APP_ALLOWED_ORIGINS", value: "https://x.onrender.com" },
      ]),
    );
    expect(masked).not.toContain("sk_live_51AbCdEf1234567890");
    expect(masked).not.toContain("whsec_vBgl12345678");
    expect(masked).not.toContain("sk-proj-XYZ123456789");
    expect(masked).not.toContain("geheimjwt");
    expect(masked).toContain("https://x.onrender.com");
  });
});

describe("render-deploy-logic: Workspace-CORS & Render-Proxy (Sprint 73)", () => {
  it("buildWorkspaceEnv uebernimmt komma-separierte ALLOWED_ORIGIN-Werte", () => {
    const lines = buildWorkspaceEnv({
      serviceAccessToken: "tok",
      allowedOrigin: "https://app.cybersarah-ki.com,https://cybersarah-control-center-hmlc.onrender.com",
    });
    expect(lines).toContain(
      "ALLOWED_ORIGIN=https://app.cybersarah-ki.com,https://cybersarah-control-center-hmlc.onrender.com",
    );
  });

  it("buildServiceEnv nimmt WORKSPACE_*-Proxy-Variablen ueber extra auf", () => {
    const lines = buildServiceEnv({
      databaseUrl: "postgresql://u:p@db.neon.tech/db?sslmode=require",
      appBaseUrl: "https://app.cybersarah-ki.com",
      allowedOrigins: "https://app.cybersarah-ki.com",
      jwtSecret: "secret",
      extra: [
        "WORKSPACE_SERVICE_URL=https://cybersarah-workspace.onrender.com",
        "WORKSPACE_SERVICE_TOKEN=service-token",
      ],
    });
    expect(lines).toContain("WORKSPACE_SERVICE_URL=https://cybersarah-workspace.onrender.com");
    expect(lines).toContain("WORKSPACE_SERVICE_TOKEN=service-token");
  });
});

describe("render-deploy-logic: ownerId im Create-Request (Sprint 73)", () => {
  it("uebernimmt ownerId in den Service-Create-Body", () => {
    const body = buildServiceCreateRequest({
      serviceName: "cybersarah-workspace",
      ownerId: "usr-abc123",
      rootDir: "workspace-service",
      healthCheckPath: "/api/v1/health",
    });
    expect(body.ownerId).toBe("usr-abc123");
  });

  it("laesst ownerId weg, wenn nicht gesetzt (Abwaertskompatibilitaet)", () => {
    const body = buildServiceCreateRequest({ serviceName: "cybersarah-workspace" });
    expect(body.ownerId).toBeUndefined();
  });
});

describe("pickFreshDeploy (Sprint-85-Follow-up: False-Green-Fix)", () => {
  const list = [
    { id: "dep-old-live", status: "live" },
    { id: "dep-new", status: "created" },
    { id: "dep-older", status: "live" },
  ];

  it("liefert den neuesten Deploy AUSSERHALB des ID-Snapshots — nicht irgendeinen anderen", () => {
    const fresh = pickFreshDeploy(list, new Set(["dep-old-live"]));
    expect(fresh?.id).toBe("dep-new");
  });

  it("liefert null, wenn alle Listeneintraege im Snapshot bekannt sind (kein neuer Deploy)", () => {
    expect(pickFreshDeploy(list, new Set(["dep-old-live", "dep-new", "dep-older"]))).toBeNull();
    expect(pickFreshDeploy([], new Set())).toBeNull();
  });

  it("akzeptiert Arrays als Snapshot und entpackt ggf. { deploy: … }-Eintraege", () => {
    const wrapped = [{ deploy: { id: "dep-x", status: "live" } }, { deploy: { id: "dep-y", status: "created" } }];
    expect(pickFreshDeploy(wrapped, ["dep-x"])?.id).toBe("dep-y");
  });

  it("filtert Eintraege ohne ID defensiv heraus", () => {
    expect(pickFreshDeploy([{ status: "live" }, { id: "dep-z", status: "created" }], new Set(["dep-known"]))?.id).toBe("dep-z");
  });

  it("normalisiert sslmode=require fuer drizzle CLI auf libpq-Semantik", () => {
    const value = normalizePgCliSslSemantics("postgresql://u:p@hub.example:443/db?sslmode=require");
    const parsed = new URL(value);
    expect(parsed.searchParams.get("sslmode")).toBe("require");
    expect(parsed.searchParams.get("uselibpqcompat")).toBe("true");
  });

  it("behaelt verify-full strikt und richtet Preflight-Pool wie Runtime aus", () => {
    const strict = normalizePgCliSslSemantics("postgresql://u:p@db.example/db?sslmode=verify-full");
    expect(new URL(strict).searchParams.has("uselibpqcompat")).toBe(false);
    expect(deployPgPoolConfig("postgresql://u:p@hub.example:443/db?sslmode=require")).toEqual({
      connectionString: "postgresql://u:p@hub.example:443/db",
      ssl: { rejectUnauthorized: false },
    });
    expect(deployPgPoolConfig("postgresql://u:p@db.example/db?sslmode=verify-full").ssl).toEqual({ rejectUnauthorized: true });
  });
});

describe("mail deployment", () => {
  it("preserves Render defaults and rejects partial or invalid selections", async () => {
    const { mailDeploymentEnv } = await import("../lib/render-deploy-logic.mjs");
    expect(mailDeploymentEnv({})).toEqual([]);
    expect(() => mailDeploymentEnv({ MAIL_PROVIDER: "gmail" })).toThrow("GMAIL_CLIENT_ID");
    expect(() => mailDeploymentEnv({ MAIL_PROVIDER: "unknown" })).toThrow("MAIL_PROVIDER");
    expect(mailDeploymentEnv({ MAIL_PROVIDER: "resend", GMAIL_REFRESH_TOKEN: "unused" })).toEqual(["MAIL_PROVIDER=resend"]);
  });
  it("passes the complete OAuth set and hides it in deployment logs", async () => {
    const { mailDeploymentEnv } = await import("../lib/render-deploy-logic.mjs");
    const env = { MAIL_PROVIDER: "gmail", GMAIL_CLIENT_ID: "client-value", GMAIL_CLIENT_SECRET: "secret-value", GMAIL_REFRESH_TOKEN: "refresh-value==" };
    const lines = mailDeploymentEnv(env);
    const entries = envVarsFromLines(lines);
    expect(Object.fromEntries(entries.map(({key,value}) => [key,value]))).toEqual(env);
    for (const log of [lines.join("\n"), JSON.stringify(entries, null, 2)]) {
      expect(maskSecrets(log)).not.toContain("-value");
    }
    expect(() => mailDeploymentEnv({...env, GMAIL_REFRESH_TOKEN: "x\nOTHER=y"})).toThrow("GMAIL_REFRESH_TOKEN");
  });
});
