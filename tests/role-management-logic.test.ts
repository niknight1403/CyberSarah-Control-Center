/**
 * Block 2 — Vertragstests fuer die Rollenverwaltung.
 *
 * Geprueft wird, was ohne Datenbank entscheidbar ist: Rollenwechsel-Regeln
 * (letzter Admin, Selbst-Degradierung, unveraenderte Rolle, unbekannte Rolle),
 * Eingabe-Normalisierung der Suche, die oeffentliche Nutzerform (kein
 * Passwort-Hash) und die Audit-Zeile. Die DB-Seite (Advisory-Lock,
 * Transaktion, Migration 0040) deckt die Live-Verifikation ab.
 */

import { describe, expect, it } from "vitest";
import {
  ROLE_LABEL,
  USER_QUERY_LIMITS,
  buildRoleChangeAudit,
  decideRoleChange,
  isRole,
  normalizeUserQuery,
  roleSummaryFromCounts,
  toPublicUser,
  type UserRow,
} from "@/lib/role-management-logic";

const admin = { id: 1, openId: "local_admin", role: "admin" as const };
const zweiterAdmin = { id: 2, openId: "local_admin2", role: "admin" as const };
const nutzer = { id: 3, openId: "local_user", role: "user" as const };

describe("decideRoleChange", () => {
  it("stuft einen Nutzer zum Administrator hoch", () => {
    const decision = decideRoleChange({
      actorOpenId: admin.openId,
      target: nutzer,
      nextRole: "admin",
      adminCount: 1,
    });
    expect(decision).toEqual({ ok: true, fromRole: "user", toRole: "admin" });
  });

  it("degradiert einen zweiten Administrator", () => {
    const decision = decideRoleChange({
      actorOpenId: admin.openId,
      target: zweiterAdmin,
      nextRole: "user",
      adminCount: 2,
    });
    expect(decision).toEqual({ ok: true, fromRole: "admin", toRole: "user" });
  });

  it("verweigert die Degradierung des letzten Administrators", () => {
    const decision = decideRoleChange({
      actorOpenId: "local_user",
      target: admin,
      nextRole: "user",
      adminCount: 1,
    });
    expect(decision).toMatchObject({ ok: false, code: "LAST_ADMIN" });
  });

  it("verweigert die Selbst-Degradierung, auch wenn es mehrere Admins gibt", () => {
    const decision = decideRoleChange({
      actorOpenId: admin.openId,
      target: admin,
      nextRole: "user",
      adminCount: 5,
    });
    expect(decision).toMatchObject({ ok: false, code: "SELF_DEMOTION" });
  });

  it("meldet eine unveraenderte Rolle statt sie zu speichern", () => {
    const decision = decideRoleChange({
      actorOpenId: admin.openId,
      target: nutzer,
      nextRole: "user",
      adminCount: 1,
    });
    expect(decision).toMatchObject({ ok: false, code: "NO_CHANGE" });
  });

  it("lehnt unbekannte Rollen ab", () => {
    for (const nextRole of ["owner", "superadmin", "", null, 42, undefined]) {
      const decision = decideRoleChange({
        actorOpenId: admin.openId,
        target: nutzer,
        nextRole,
        adminCount: 1,
      });
      expect(decision).toMatchObject({ ok: false, code: "INVALID_ROLE" });
    }
  });

  it("behandelt eine kaputte Admin-Zahl als null statt zu raten", () => {
    const decision = decideRoleChange({
      actorOpenId: "local_user",
      target: zweiterAdmin,
      nextRole: "user",
      adminCount: Number.NaN,
    });
    expect(decision).toMatchObject({ ok: false, code: "LAST_ADMIN" });
  });
});

describe("isRole", () => {
  it("akzeptiert genau die beiden Datenbank-Rollen", () => {
    expect(isRole("admin")).toBe(true);
    expect(isRole("user")).toBe(true);
    expect(isRole("Admin")).toBe(false);
    expect(isRole("operator")).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });

  it("hat fuer jede Rolle ein Label", () => {
    expect(ROLE_LABEL.admin).toBe("Administrator");
    expect(ROLE_LABEL.user).toBe("Nutzer");
  });
});

describe("normalizeUserQuery", () => {
  it("setzt vernuenftige Standardwerte", () => {
    expect(normalizeUserQuery({})).toEqual({
      search: "",
      page: 1,
      pageSize: USER_QUERY_LIMITS.defaultPageSize,
      offset: 0,
    });
  });

  it("deckelt die Seitengroesse und korrigiert ungueltige Seiten", () => {
    expect(normalizeUserQuery({ pageSize: 5000 }).pageSize).toBe(USER_QUERY_LIMITS.maxPageSize);
    expect(normalizeUserQuery({ page: -3 }).page).toBe(1);
    expect(normalizeUserQuery({ page: "2" as unknown as number, pageSize: 10 }).offset).toBe(10);
  });

  it("entschaerft LIKE-Wildcards in der Suche", () => {
    expect(normalizeUserQuery({ search: "  %_niko  " }).search).toBe("niko");
  });

  it("kuerzt ueberlange Suchbegriffe", () => {
    const lang = "a".repeat(500);
    expect(normalizeUserQuery({ search: lang }).search).toHaveLength(
      USER_QUERY_LIMITS.maxSearchLength,
    );
  });
});

describe("toPublicUser", () => {
  const row: UserRow = {
    id: 7,
    openId: "local_niko_admin",
    email: "niko@example.com",
    name: "Niko",
    role: "admin",
    createdAt: new Date("2026-11-01T10:00:00Z"),
    lastSignedIn: null,
  };

  it("liefert die oeffentliche Form ohne Geheimfelder", () => {
    const publicUser = toPublicUser(row);
    expect(publicUser).toMatchObject({
      id: 7,
      email: "niko@example.com",
      role: "admin",
      roleLabel: "Administrator",
      isAdmin: true,
      createdAt: "2026-11-01T10:00:00.000Z",
      lastSignedIn: null,
    });
    expect(Object.keys(publicUser)).not.toContain("passwordHash");
  });

  it("faellt bei unbekannter Rolle ehrlich auf Nutzer zurueck", () => {
    const publicUser = toPublicUser({ ...row, role: "owner" as unknown as "admin" });
    expect(publicUser.role).toBe("user");
    expect(publicUser.isAdmin).toBe(false);
  });
});

describe("roleSummaryFromCounts", () => {
  it("rechnet die Nutzerzahl aus Gesamt und Admins", () => {
    expect(roleSummaryFromCounts(12, 3)).toEqual({ total: 12, admins: 3, users: 9 });
  });

  it("deckelt eine unmoegliche Admin-Zahl auf die Gesamtzahl", () => {
    expect(roleSummaryFromCounts(2, 9)).toEqual({ total: 2, admins: 2, users: 0 });
  });
});

describe("buildRoleChangeAudit", () => {
  it("protokolliert Akteur, Ziel und Rollenwechsel", () => {
    expect(
      buildRoleChangeAudit({
        actorOpenId: "local_admin",
        targetUserId: 3,
        targetOpenId: "local_user",
        fromRole: "user",
        toRole: "admin",
        reason: "  Vertrieb braucht Zugriff  ",
      }),
    ).toEqual({
      actorOpenId: "local_admin",
      targetUserId: 3,
      targetOpenId: "local_user",
      fromRole: "user",
      toRole: "admin",
      reason: "Vertrieb braucht Zugriff",
    });
  });

  it("laesst die Begruendung leer, wenn keine angegeben wurde", () => {
    const audit = buildRoleChangeAudit({
      actorOpenId: "local_admin",
      targetUserId: 3,
      targetOpenId: "local_user",
      fromRole: "admin",
      toRole: "user",
      reason: "   ",
    });
    expect(audit.reason).toBeNull();
  });

  it("kuerzt ueberlange Begruendungen", () => {
    const audit = buildRoleChangeAudit({
      actorOpenId: "local_admin",
      targetUserId: 3,
      targetOpenId: "local_user",
      fromRole: "user",
      toRole: "admin",
      reason: "x".repeat(900),
    });
    expect(audit.reason).toHaveLength(500);
  });
});
