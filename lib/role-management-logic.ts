/**
 * Block 2 (Multi-Tenancy) — Rollenverwaltung: reine Entscheidungslogik.
 *
 * Die Datenbank kennt genau zwei Rollen (`user_role`: "user" | "admin"). Diese
 * Datei entscheidet ohne I/O, ob eine Rollenaenderung zulaessig ist. Abgelehnt
 * werden: unbekannte Rollen, Rollen ohne Aenderung, die Selbst-Degradierung des
 * aufrufenden Kontos und die Degradierung des letzten verbleibenden
 * Administrators (sonst waere die Verwaltung dauerhaft gesperrt).
 *
 * Die DB-Seite (Transaktion, Sperre, Audit) liegt in
 * server/role-management-service.ts — hier steht nur, was ohne Datenbank
 * entscheidbar ist und deshalb testbar bleibt.
 */

export const ROLES = ["user", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrator",
  user: "Nutzer",
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export type RoleChangeErrorCode =
  | "INVALID_ROLE"
  | "NO_CHANGE"
  | "SELF_DEMOTION"
  | "LAST_ADMIN";

export const ROLE_CHANGE_MESSAGES: Record<RoleChangeErrorCode, string> = {
  INVALID_ROLE: 'Unbekannte Rolle. Erlaubt sind "admin" und "user".',
  NO_CHANGE: "Dieses Konto hat die gewaehlte Rolle bereits.",
  SELF_DEMOTION:
    "Das eigene Konto kann sich die Administratorrechte nicht selbst entziehen. Bitte einen anderen Administrator bitten.",
  LAST_ADMIN:
    "Der letzte Administrator kann nicht herabgestuft werden. Sonst waere die Verwaltung gesperrt.",
};

export type RoleChangeInput = {
  /** openId des aufrufenden Kontos (aus dem Session-/Schluessel-Kontext). */
  actorOpenId: string;
  target: { id: number; openId: string; role: Role };
  nextRole: unknown;
  /** Anzahl der Administratoren VOR der Aenderung. */
  adminCount: number;
};

export type RoleChangeDecision =
  | { ok: true; fromRole: Role; toRole: Role }
  | { ok: false; code: RoleChangeErrorCode; message: string };

function reject(code: RoleChangeErrorCode): RoleChangeDecision {
  return { ok: false, code, message: ROLE_CHANGE_MESSAGES[code] };
}

export function decideRoleChange(input: RoleChangeInput): RoleChangeDecision {
  const { actorOpenId, target, nextRole, adminCount } = input;

  if (!isRole(nextRole)) return reject("INVALID_ROLE");
  if (!isRole(target.role)) return reject("INVALID_ROLE");
  if (target.role === nextRole) return reject("NO_CHANGE");

  const isSelf = Boolean(actorOpenId) && actorOpenId === target.openId;
  if (isSelf && nextRole === "user") return reject("SELF_DEMOTION");

  const count = Number.isFinite(adminCount) ? Math.max(0, Math.trunc(adminCount)) : 0;
  if (target.role === "admin" && nextRole === "user" && count <= 1) {
    return reject("LAST_ADMIN");
  }

  return { ok: true, fromRole: target.role, toRole: nextRole };
}

/** Grenzen der Nutzerliste. Bewusst klein: ein Admin sieht selten mehr. */
export const USER_QUERY_LIMITS = {
  defaultPageSize: 25,
  maxPageSize: 100,
  maxSearchLength: 120,
} as const;

export type NormalizedUserQuery = {
  search: string;
  page: number;
  pageSize: number;
  offset: number;
};

export function normalizeUserQuery(input: {
  search?: unknown;
  page?: unknown;
  pageSize?: unknown;
}): NormalizedUserQuery {
  const rawSearch = typeof input.search === "string" ? input.search : "";
  const search = rawSearch
    .trim()
    .slice(0, USER_QUERY_LIMITS.maxSearchLength)
    .replace(/[%_\\]/g, ""); // LIKE-Wildcards entschaerfen: Suche bleibt eine Suche.

  const rawPage = Number(input.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;

  const rawPageSize = Number(input.pageSize);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(Math.trunc(rawPageSize), USER_QUERY_LIMITS.maxPageSize)
      : USER_QUERY_LIMITS.defaultPageSize;

  return { search, page, pageSize, offset: (page - 1) * pageSize };
}

/** Zeile, wie sie aus der users-Tabelle kommt (ohne Geheimfelder). */
export type UserRow = {
  id: number;
  openId: string;
  email: string | null;
  name: string | null;
  role: Role;
  createdAt: Date;
  lastSignedIn: Date | null;
};

export type PublicUser = {
  id: number;
  openId: string;
  email: string | null;
  name: string | null;
  role: Role;
  roleLabel: string;
  createdAt: string;
  lastSignedIn: string | null;
  isAdmin: boolean;
};

/**
 * Wandelt eine DB-Zeile in die oeffentliche Form. Verteidigend: was nicht
 * ausdruecklich erlaubt ist (z.B. ein mitselektiertes passwordHash), wird nicht
 * durchgereicht.
 */
export function toPublicUser(row: UserRow): PublicUser {
  const role: Role = isRole(row.role) ? row.role : "user";
  return {
    id: row.id,
    openId: row.openId,
    email: row.email ?? null,
    name: row.name ?? null,
    role,
    roleLabel: ROLE_LABEL[role],
    createdAt: new Date(row.createdAt).toISOString(),
    lastSignedIn: row.lastSignedIn ? new Date(row.lastSignedIn).toISOString() : null,
    isAdmin: role === "admin",
  };
}

/**
 * Rollenverteilung fuer die Kopfzeile der Verwaltung. Die Zahlen kommen aus
 * zwei COUNT-Abfragen der Datenbank (total, admins); die Nutzerzahl ergibt sich.
 */
export type RoleSummary = { total: number; admins: number; users: number };

export function roleSummaryFromCounts(total: number, admins: number): RoleSummary {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : 0;
  const safeAdmins = Number.isFinite(admins) ? Math.max(0, Math.trunc(admins)) : 0;
  const cappedAdmins = Math.min(safeAdmins, safeTotal);
  return { total: safeTotal, admins: cappedAdmins, users: safeTotal - cappedAdmins };
}

export type RoleChangeAuditEntry = {
  actorOpenId: string;
  targetUserId: number;
  targetOpenId: string;
  fromRole: Role;
  toRole: Role;
  reason: string | null;
};

export function buildRoleChangeAudit(input: {
  actorOpenId: string;
  targetUserId: number;
  targetOpenId: string;
  fromRole: Role;
  toRole: Role;
  reason?: unknown;
}): RoleChangeAuditEntry {
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  return {
    actorOpenId: input.actorOpenId,
    targetUserId: input.targetUserId,
    targetOpenId: input.targetOpenId,
    fromRole: input.fromRole,
    toRole: input.toRole,
    reason: reason.length > 0 ? reason : null,
  };
}
