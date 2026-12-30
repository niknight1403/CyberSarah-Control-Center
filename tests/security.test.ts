import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecurityMiddleware } from "../server/_core/security";

afterEach(() => {
  vi.unstubAllEnvs();
});

function response() {
  const headers = new Map<string, string>();
  return {
    headers,
    locals: {} as Record<string, unknown>,
    header(name: string, value: string) {
      headers.set(name, value);
    },
    setHeader(name: string, value: string | number) {
      headers.set(name, String(value));
    },
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json: vi.fn(),
    sendStatus: vi.fn(),
  };
}

describe("HTTP security middleware", () => {
  it("allows configured origins and sets security headers", () => {
    vi.stubEnv("APP_ALLOWED_ORIGINS", "https://app.example.com");
    const middleware = createSecurityMiddleware();
    const res = response();
    const next = vi.fn();
    middleware(
      {
        method: "GET",
        headers: { origin: "https://app.example.com" },
        ip: "1.2.3.4",
      } as never,
      res as never,
      next,
    );
    expect(next).toHaveBeenCalledOnce();
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://app.example.com",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("rejects unconfigured origins", () => {
    vi.stubEnv("APP_ALLOWED_ORIGINS", "https://app.example.com");
    const middleware = createSecurityMiddleware();
    const res = response();
    const next = vi.fn();
    middleware(
      {
        method: "GET",
        headers: { origin: "https://evil.example" },
        ip: "1.2.3.4",
      } as never,
      res as never,
      next,
    );
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 429 after the configured request limit", () => {
    vi.stubEnv("APP_ALLOWED_ORIGINS", "");
    vi.stubEnv("RATE_LIMIT_MAX_REQUESTS", "1");
    const middleware = createSecurityMiddleware();
    const next = vi.fn();
    const first = response();
    const second = response();
    const request = { method: "GET", path: "/api/agent/status", headers: {}, ip: "1.2.3.4" } as never;
    middleware(request, first as never, next);
    middleware(request, second as never, next);
    expect(next).toHaveBeenCalledOnce();
    expect(second.statusCode).toBe(429);
  });

  it("does not charge static assets against the API rate limit", () => {
    vi.stubEnv("APP_ALLOWED_ORIGINS", "");
    vi.stubEnv("RATE_LIMIT_MAX_REQUESTS", "1");
    const middleware = createSecurityMiddleware();
    const next = vi.fn();
    for (let index = 0; index < 5; index += 1) {
      middleware(
        { method: "GET", path: `/_expo/static/js/app-${index}.js`, headers: {}, ip: "5.5.5.5" } as never,
        response() as never,
        next,
      );
    }
    const apiFirst = response();
    const apiSecond = response();
    const apiRequest = { method: "GET", path: "/api/agent/status", headers: {}, ip: "5.5.5.5" } as never;
    middleware(apiRequest, apiFirst as never, next);
    middleware(apiRequest, apiSecond as never, next);
    expect(apiFirst.statusCode).toBe(200);
    expect(apiSecond.statusCode).toBe(429);
  });

  it("keeps the public health probe available even after the API budget is exhausted", () => {
    vi.stubEnv("APP_ALLOWED_ORIGINS", "");
    vi.stubEnv("RATE_LIMIT_MAX_REQUESTS", "1");
    const middleware = createSecurityMiddleware();
    const next = vi.fn();
    const first = response();
    const second = response();
    const request = { method: "GET", path: "/api/health", headers: {}, ip: "7.7.7.7" } as never;

    middleware(request, first as never, next);
    middleware(request, second as never, next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
  });

  it("passes tRPC rate-limit rejections through as res.locals instead of raw JSON", () => {
    // Sprint 159: /api/trpc darf bei Rate-Limit NICHT direkt mit rohem JSON
    // antworten (das kann der tRPC-Client nicht transformieren und zeigt
    // "Unable to transform response from server"). Stattdessen muss die
    // Anfrage durchgelassen werden, mit einem Flag fuer den tRPC-Handler.
    vi.stubEnv("APP_ALLOWED_ORIGINS", "");
    vi.stubEnv("RATE_LIMIT_MAX_REQUESTS", "1");
    const middleware = createSecurityMiddleware();
    const next = vi.fn();
    const first = response();
    const second = response();
    const request = { method: "GET", path: "/api/trpc/account.me", headers: {}, ip: "9.9.9.9" } as never;
    middleware(request, first as never, next);
    middleware(request, second as never, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(second.statusCode).toBe(200);
    expect(second.locals.rateLimitExceeded).toBeTruthy();
    expect(second.json).not.toHaveBeenCalled();
  });
});
