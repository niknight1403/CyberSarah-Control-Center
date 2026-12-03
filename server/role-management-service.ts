/**
 * Block 2 (Multi-Tenancy) — Rollenverwaltung (Server-Service).
 *
 * Entscheidungen trifft lib/role-management-logic.ts; hier steht das I/O:
 * Liste mit Suche und Seitenweise, Rollenverteilung, Rollenaenderung mit
 * Audit-Spur.
 *
 * Nebenlaeufigkeit: Zwei gleichzeitige Degradierungen von zwei Administratoren
 * koennten sonst beide "es gibt noch 2" sehen und gemeinsam null Administratoren
 * hinterlassen. Deshalb laeuft jede Aenderung in einer Transaktion unter einem
 * Advisory-Lock auf genau diesen Vorgang. Ein zweiter Aufruf wartet, liest die
 * dann gueltige Anzahl und wird bei Bedarf abgelehnt.
 */

import { asc, count, eq, ilike, or, sql } from "drizzle-orm";
import { roleChangeAudit, users } from "../drizzle/schema";
import { getDb } from "./db";
import {
  buildRoleChangeAudit,
  decideRoleChange,
  isRole,
  normalizeUserQuery,
  roleSummaryFromCounts,
  toPublicUser,
  type PublicUser,
  type Role,
  type RoleSummary,
  type UserRow,
} from "../lib/role-management-logic";

export class RoleManagementError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 400) {
    super(message);
    this.name = "RoleManagementError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export type UserListPage = {
  items: PublicUser[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
  search: string;
};

const LIST_COLUMNS = {
  id: users.id,
  openId: users.openId,
  email: users.email,
  name: users.name,
  role: users.role,
  createdAt: users.createdAt,
  lastSignedIn: users.lastSignedIn,
};

function alsUserRow(row: {
  id: number;
  openId: string;
  email: string | null;
  name: string | null;
  role: string;
  createdAt: Date;
  lastSignedIn: Date | null;
}): UserRow {
  return {
    id: row.id,
    openId: row.openId,
    email: row.email ?? null,
    name: row.name ?? null,
    role: isRole(row.role) ? row.role : "user",
    createdAt: row.createdAt,
    lastSignedIn: row.lastSignedIn ?? null,
  };
}

export async function listUsers(input: {
  search?: unknown;
  page?: unknown;
  pageSize?: unknown;
}): Promise<UserListPage> {
  const db = await getDb();
  if (!db) throw new RoleManagementError("DB_UNAVAILABLE", "Datenbank nicht verfuegbar.", 503);

  const query = normalizeUserQuery(input);
  const like = query.search ? `%${query.search}%` : null;
  const where = like
    ? or(ilike(users.email, like), ilike(users.name, like), ilike(users.openId, like))
    : undefined;

  const rows = await db
    .select(LIST_COLUMNS)
    .from(users)
    .where(where)
    .orderBy(asc(users.id))
    .limit(query.pageSize)
    .offset(query.offset);

  const totalRows = await db
    .select({ value: count() })
    .from(users)
    .where(where);
  const total = Number(totalRows[0]?.value ?? 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.pageSize);

  return {
    items: rows.map((row) => toPublicUser(alsUserRow(row))),
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages,
    hasMore: query.offset + rows.length < total,
    search: query.search,
  };
}

export async function getRoleSummary(): Promise<RoleSummary> {
  const db = await getDb();
  if (!db) throw new RoleManagementError("DB_UNAVAILABLE", "Datenbank nicht verfuegbar.", 503);

  const totalRows = await db.select({ value: count() }).from(users);
  const adminRows = await db
    .select({ value: count() })
    .from(users)
    .where(eq(users.role, "admin"));

  return roleSummaryFromCounts(
    Number(totalRows[0]?.value ?? 0),
    Number(adminRows[0]?.value ?? 0),
  );
}

export type RoleChangeResult = {
  user: PublicUser;
  fromRole: Role;
  toRole: Role;
  adminCountAfter: number;
};

export async function changeUserRole(input: {
  actorOpenId: string;
  targetUserId: number;
  nextRole: unknown;
  reason?: unknown;
}): Promise<RoleChangeResult> {
  const db = await getDb();
  if (!db) throw new RoleManagementError("DB_UNAVAILABLE", "Datenbank nicht verfuegbar.", 503);

  const targetUserId = Number(input.targetUserId);
  if (!Number.isFinite(targetUserId) || targetUserId < 1) {
    throw new RoleManagementError("INVALID_TARGET", "Ungueltige Nutzer-ID.", 400);
  }
  if (!isRole(input.nextRole)) {
    throw new RoleManagementError(
      "INVALID_ROLE",
      'Unbekannte Rolle. Erlaubt sind "admin" und "user".',
      400,
    );
  }
  const nextRole: Role = input.nextRole;

  return db.transaction(async (tx) => {
    // Serialisiert alle Rollenaenderungen dieses Systems.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ccc:role_change'))`);

    const found = await tx
      .select(LIST_COLUMNS)
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);

    const row = found[0];
    if (!row) {
      throw new RoleManagementError("USER_NOT_FOUND", "Konto nicht gefunden.", 404);
    }

    const adminRows = await tx
      .select({ value: count() })
      .from(users)
      .where(eq(users.role, "admin"));
    const adminCount = Number(adminRows[0]?.value ?? 0);

    const target = alsUserRow(row);
    const decision = decideRoleChange({
      actorOpenId: input.actorOpenId,
      target: { id: target.id, openId: target.openId, role: target.role },
      nextRole,
      adminCount,
    });

    if (!decision.ok) {
      throw new RoleManagementError(decision.code, decision.message, 409);
    }

    const updated = await tx
      .update(users)
      .set({ role: decision.toRole, updatedAt: new Date() })
      .where(eq(users.id, target.id))
      .returning(LIST_COLUMNS);

    const audit = buildRoleChangeAudit({
      actorOpenId: input.actorOpenId,
      targetUserId: target.id,
      targetOpenId: target.openId,
      fromRole: decision.fromRole,
      toRole: decision.toRole,
      reason: input.reason,
    });

    await tx.insert(roleChangeAudit).values(audit);

    const after = Number(adminCount) + (decision.toRole === "admin" ? 1 : 0) - (decision.fromRole === "admin" ? 1 : 0);

    return {
      user: toPublicUser(alsUserRow(updated[0] ?? row)),
      fromRole: decision.fromRole,
      toRole: decision.toRole,
      adminCountAfter: Math.max(0, after),
    };
  });
}

/** Die letzten Rollenaenderungen — fuer die Nachvollziehbarkeit im Dashboard. */
export async function listRecentRoleChanges(limit = 20): Promise<
  Array<{
    id: number;
    actorOpenId: string;
    targetUserId: number;
    targetOpenId: string;
    fromRole: Role;
    toRole: Role;
    reason: string | null;
    createdAt: string;
  }>
> {
  const db = await getDb();
  if (!db) throw new RoleManagementError("DB_UNAVAILABLE", "Datenbank nicht verfuegbar.", 503);

  const safeLimit = Math.min(Math.max(Math.trunc(Number(limit)) || 20, 1), 100);
  const rows = await db
    .select()
    .from(roleChangeAudit)
    .orderBy(sql`${roleChangeAudit.createdAt} desc`)
    .limit(safeLimit);

  return rows.map((row) => ({
    id: row.id,
    actorOpenId: row.actorOpenId,
    targetUserId: row.targetUserId,
    targetOpenId: row.targetOpenId,
    fromRole: (isRole(row.fromRole) ? row.fromRole : "user") as Role,
    toRole: (isRole(row.toRole) ? row.toRole : "user") as Role,
    reason: row.reason ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
  }));
}
