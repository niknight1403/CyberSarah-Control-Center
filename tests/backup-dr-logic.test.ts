import { describe, expect, it } from "vitest";
import { BACKUP_DR_CHECKS, buildDrReport, summarizeDr, validateDrInput } from "../lib/backup-dr-logic";
describe("BACKUP_DR_CHECKS", () => {
  it("enthaelt genau die 5 Dimensionen", () => {
    expect([...BACKUP_DR_CHECKS]).toEqual(["database", "uploads", "env", "secrets", "config"]);
  });
});
describe("buildDrReport", () => {
  const now = Date.parse("2026-01-30T00:00:00Z");
  it("ready nur wenn alle ok und frisches Backup", () => {
    const r = buildDrReport({ checks: { database: "ok", uploads: "ok", env: "ok", secrets: "ok", config: "ok" }, lastBackupAt: "2026-01-29T00:00:00Z", now });
    expect(r).toMatchObject({ ready: true, missing: [], retentionDays: 30 });
  });
  it("ehrlich missing bei unknown/fehlend", () => {
    const r = buildDrReport({ checks: { database: "ok" }, lastBackupAt: "2026-01-29T00:00:00Z", now });
    expect(r.ready).toBe(false); expect(r.missing).toContain("uploads"); expect(r.missing).toContain("secrets");
  });
  it("altes Backup (Retention verletzt) ist nicht ready", () => {
    const r = buildDrReport({ checks: { database: "ok", uploads: "ok", env: "ok", secrets: "ok", config: "ok" }, lastBackupAt: "2025-01-01T00:00:00Z", now });
    expect(r.ready).toBe(false);
  });
});
describe("validateDrInput / summarizeDr", () => {
  it("validiert ehrlich", () => {
    expect(validateDrInput({ checks: { database: "ok" } }).ok).toBe(true);
    expect(validateDrInput({ checks: {}, retentionDays: 0 }).ok).toBe(false);
    expect(validateDrInput({ checks: {}, lastBackupAt: "n/a" }).ok).toBe(false);
  });
  it("fasst Backups zusammen", () => {
    const s = summarizeDr({ backups: [{ createdAt: "2026-01-01T00:00:00Z" }, { createdAt: "2026-01-29T00:00:00Z" }], now: Date.parse("2026-01-30T00:00:00Z") });
    expect(s).toMatchObject({ total: 2, lastBackupAt: "2026-01-29T00:00:00.000Z", oldestBackupAt: "2026-01-01T00:00:00.000Z", retentionOk: true });
    expect(summarizeDr({ backups: [] })).toMatchObject({ total: 0, lastBackupAt: null, retentionOk: false });
  });
});
