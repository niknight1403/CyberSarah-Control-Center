import { describe, it, expect } from "vitest";
import { parseHealthResponse, parseReadyResponse, isLoginUnauthorized, buildDeploySummary } from "../lib/autonomous-deploy-logic";

describe("parseHealthResponse", () => {
  it("ok:true -> ok", () => expect(parseHealthResponse({ ok: true, timestamp: 1 })).toEqual({ ok: true, db: false }));
  it("fail-closed null/undefined", () => {
    expect(parseHealthResponse(null).ok).toBe(false);
    expect(parseHealthResponse(undefined).ok).toBe(false);
    expect(parseHealthResponse({ ok: false }).ok).toBe(false);
    expect(parseHealthResponse("ok").ok).toBe(false);
  });
});
describe("parseReadyResponse", () => {
  it("ready mit DB+Schema", () => {
    const r = parseReadyResponse({ ok: true, checks: { database: true, schema: { ok: true } } });
    expect(r).toEqual({ ok: true, database: true, schemaOk: true });
  });
  it("503 ehrlich: db=false", () => expect(parseReadyResponse({ ok: false, checks: { database: false, schema: { ok: false } } })).toEqual({ ok: false, database: false, schemaOk: false }));
  it("fail-closed", () => {
    expect(parseReadyResponse(null)).toEqual({ ok: false, database: false, schemaOk: false });
    expect(parseReadyResponse(undefined).database).toBe(false);
    expect(parseReadyResponse({}).ok).toBe(false);
  });
});
describe("isLoginUnauthorized", () => {
  const body = [{ error: { json: { data: { code: "UNAUTHORIZED" } } } }];
  it("401+UNAUTHORIZED -> true", () => expect(isLoginUnauthorized(401, body)).toBe(true));
  it("fail-closed", () => {
    expect(isLoginUnauthorized(200, body)).toBe(false);
    expect(isLoginUnauthorized(401, null)).toBe(false);
    expect(isLoginUnauthorized(401, undefined)).toBe(false);
    expect(isLoginUnauthorized(401, [{ error: { json: { data: { code: "BAD" } } } }])).toBe(false);
    expect(isLoginUnauthorized(null, body)).toBe(false);
  });
});
describe("buildDeploySummary", () => {
  it("alle gruen -> ok", () => expect(buildDeploySummary([{ name: "a", ok: true }, { name: "b", ok: true }])).toEqual({ passed: 2, failed: 0, ok: true }));
  it("ein FAIL -> nicht ok", () => expect(buildDeploySummary([{ name: "a", ok: true }, { name: "b", ok: false }])).toEqual({ passed: 1, failed: 1, ok: false }));
  it("fail-closed leer/null", () => {
    expect(buildDeploySummary([]).ok).toBe(false);
    expect(buildDeploySummary(null).ok).toBe(false);
    expect(buildDeploySummary(undefined).ok).toBe(false);
  });
});
