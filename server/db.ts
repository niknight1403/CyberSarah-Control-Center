import { roleForUserUpsert, roleForPublicRegistration } from "../lib/account-role-logic";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { and, desc, eq, notExists, sql } from "drizzle-orm";
import {
  modelRouterSettings,
  billingSubscriptions,
  revenueJobs,
  chatMessages,
  InsertChatMessage,
  InsertUser,
  users,
  InsertAgentLearning,
  agentLearnings,
  agentMemoryVectors,
  InsertAgentMemoryVector,
  agentMemoryConsolidations,
  InsertAgentMemoryConsolidation,
  projects,
  InsertProject,
  superAgents,
  InsertSuperAgentRow,
} from "../drizzle/schema";

import { ENV } from "./_core/env";
import { buildSessionOverview, sanitizeSessionId } from "../lib/chat-session-logic";
import { resolvePgSslConfig, stripSslModeParam } from "../lib/db-ssl-logic";
import { chooseAccountSubscription } from "../lib/account-subscription-logic";
import { AI_INFLUENZA_PRICE_ENV } from "../lib/ai-influenza-team-logic";

// The owner account is always an administrator; environment configuration may
// document the same value but must not be able to remove this access.
const ADMIN_EMAIL = "niko.oeben@gmail.com";

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

let _db: ReturnType<typeof drizzle> | null = null;

// Sprint 169 — Connection-Pool-Haertung: Managed Postgres (Neon) baut
// Idle-Verbindungen nach wenigen Minuten ab. Der Default-Pool von node-postgres
// haelt dann tote Clients (Fehler auf naechster Query) und ohne 'error'-Handler
// am Pool wirft ein Idle-Client-Fehler eine unbehandelte Exception, die den
// ganzen Serverprozess reisst. Expliziter Pool mit Keepalive (TCP-Signale
// gegen stille Timeouts), Idle-Timeout unterhalb der Provider-Grenze und
// Verbindungs-Timeout; Idle-Fehler werden protokolliert, ohne den Pool zu
// toeten — pg ersetzt den fehlerhaften Client intern.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      const pool = new Pool({
        // sslmode wird aus der URL entfernt (pg's interne sslmode-Aufloesung
        // wendet sonst eine zusaetzliche Hostnamen-Pruefung an, die bei
        // SNI-Stream-Routing/IP-Hosts scheitert). Die SSL-Semantik liegt
        // allein im expliziten ssl-Objekt (Sprint 112).
        connectionString: stripSslModeParam(process.env.DATABASE_URL),
        ssl: resolvePgSslConfig(process.env.DATABASE_URL),
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10_000,
      });
      pool.on("error", (error) => {
        console.warn(
          "[Database] Idle-Client-Fehler (Pool bleibt aktiv):",
          error instanceof Error ? error.message : String(error),
        );
      });
      _db = drizzle(pool);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function checkDatabaseHealth() {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch (error) {
    console.warn(
      "[Database] Readiness probe failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return false;
  }
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    const resolvedRole = roleForUserUpsert({
      openId: user.openId,
      ownerOpenId: ENV.ownerOpenId,
      requestedRole: user.role,
    });
    if (resolvedRole !== undefined) {
      values.role = resolvedRole;
      updateSet.role = resolvedRole;
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db
      .insert(users)
      .values(values)
      .onConflictDoUpdate({ target: users.openId, set: updateSet });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

/**
 * Sprint 160 — persistente Design-Theme-Auswahl im Benutzerprofil.
 * NULL/undefined bedeutet: kein Profil-Override, Client nutzt lokalen
 * Speicher bzw. Default. Validierung der vier erlaubten Werte erfolgt
 * bereits im tRPC-Router (Zod-Enum) — hier nur die reine Persistenz.
 */
export async function setUserDesignTheme(openId: string, designTheme: string | null): Promise<void> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot set design theme: database not available");
    return;
  }
  await db.update(users).set({ designTheme }).where(eq(users.openId, openId));
}

export async function getUserDesignTheme(openId: string): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select({ designTheme: users.designTheme })
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result.length > 0 ? result[0].designTheme ?? null : null;
}

export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const result = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .limit(1);
  return result[0];
}

export async function createLocalUser(input: {
  openId: string;
  email: string;
  name?: string;
  passwordHash: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const email = normalizeEmail(input.email);
  if (await getUserByEmail(email))
    throw new Error("Für diese E-Mail-Adresse existiert bereits ein Konto.");
  await db.insert(users).values({
    openId: input.openId,
    email,
    name: input.name?.trim() || null,
    passwordHash: input.passwordHash,
    loginMethod: "password",
    role: roleForPublicRegistration(),
    lastSignedIn: new Date(),
  });
  const user = await getUserByOpenId(input.openId);
  if (!user) throw new Error("Das neue Konto konnte nicht geladen werden.");
  return user;
}

export async function touchUserSession(openId: string) {
  const db = await getDb();
  if (!db) return;
  const user = await getUserByOpenId(openId);
  if (!user) return;
  await db
    .update(users)
    .set({
      lastSignedIn: new Date(),
    })
    .where(eq(users.id, user.id));
}

export async function setStripeCustomerId(
  userId: number,
  stripeCustomerId: string,
) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  await db.update(users).set({ stripeCustomerId }).where(eq(users.id, userId));
}

export async function getUserByStripeCustomerId(stripeCustomerId: string) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const result = await db
    .select()
    .from(users)
    .where(eq(users.stripeCustomerId, stripeCustomerId))
    .limit(1);
  return result[0];
}

export async function upsertBillingSubscription(input: {
  userId: number;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripePriceId?: string | null;
  status: string;
  cancelAtPeriodEnd: boolean;
  pausedBehavior?: string | null;
  currentPeriodEnd?: Date | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  await db
    .insert(billingSubscriptions)
    .values(input)
    .onConflictDoUpdate({
      target: billingSubscriptions.stripeSubscriptionId,
      set: {
        stripeCustomerId: input.stripeCustomerId,
        stripePriceId: input.stripePriceId ?? null,
        status: input.status,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        pausedBehavior: input.pausedBehavior ?? null,
        currentPeriodEnd: input.currentPeriodEnd ?? null,
      },
    });
}

export async function getBillingSubscriptionForUser(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const aiPriceIds = Object.values(AI_INFLUENZA_PRICE_ENV).map((key) => process.env[key]?.trim()).filter(Boolean);
  const knownAiPriceFilters = aiPriceIds.map((id) =>
    sql`${billingSubscriptions.stripePriceId} IS DISTINCT FROM ${id}`);
  const linkedAiOrder = db.select({ id: revenueJobs.id }).from(revenueJobs)
    .where(eq(revenueJobs.dedupeKey, sql`concat('ai-influenza-subscription:', ${billingSubscriptions.stripeSubscriptionId})`));
  const result = await db.select().from(billingSubscriptions)
    .where(and(eq(billingSubscriptions.userId, userId), notExists(linkedAiOrder), ...knownAiPriceFilters))
    .orderBy(desc(billingSubscriptions.updatedAt), desc(billingSubscriptions.id));
  return chooseAccountSubscription(result);
}

// ---------------------------------------------------------------------------
// Sprint 71 — Modell-Router-Persistenz (bevorzugte Reihenfolge, Statuswerte)
// ---------------------------------------------------------------------------

// Sprint 191 — Deterministischer Test-Hook fuer die generische KV-Schiene.
// Unter `isolate: false` (Sprint 187) haengt die vi.mock-Aufloesung von der
// Worker-Belegung und Dateireihenfolge ab — auf Produktiv-VPS mit echter
// DATABASE_URL liefen KV-gemockte Tests sonst gegen echte Postgres (28P01).
// Der Hook bindet eine In-Memory-Map DIREKT und ist damit auf jedem Rechner
// deterministisch. Guard: NODE_ENV=test ODER VITEST-Marker; ausserhalb von
// Tests lehnt der Hook ab (kein Produktionspfad beruehrt ihn).
let modelRouterKvOverride: Map<string, unknown> | null = null;

export function setModelRouterKvForTests(kv: Map<string, unknown> | null): void {
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    throw new Error("ModelRouter-KV-Test-Hook ist nur im Test-Modus verfuegbar.");
  }
  modelRouterKvOverride = kv;
}

export async function getModelRouterSetting<T>(key: string): Promise<T | null> {
  if (modelRouterKvOverride) {
    return (modelRouterKvOverride.get(key) as T | undefined) ?? null;
  }
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const result = await db
    .select()
    .from(modelRouterSettings)
    .where(eq(modelRouterSettings.key, key))
    .limit(1);
  return (result[0]?.value as T | undefined) ?? null;
}

/** Atomare KV-Read/Modify/Write-Operation fuer Zaehler und Credits. */
export async function updateModelRouterSettingAtomic<T>(key: string, update: (current: T | null) => T): Promise<T> {
  if (modelRouterKvOverride) {
    const next = update((modelRouterKvOverride.get(key) as T | undefined) ?? null);
    modelRouterKvOverride.set(key, next);
    return next;
  }
  const database = await getDb();
  if (!database) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
    const [row] = await tx.select({ value: modelRouterSettings.value }).from(modelRouterSettings).where(eq(modelRouterSettings.key, key)).limit(1);
    const next = update((row?.value as T | undefined) ?? null);
    await tx.insert(modelRouterSettings).values({ key, value: next as never }).onConflictDoUpdate({ target: modelRouterSettings.key, set: { value: next as never } });
    return next;
  });
}
export async function setModelRouterSetting(key: string, value: unknown): Promise<void> {
  if (modelRouterKvOverride) {
    modelRouterKvOverride.set(key, value);
    return;
  }
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  await db
    .insert(modelRouterSettings)
    .values({ key, value: value as never })
    .onConflictDoUpdate({
      target: modelRouterSettings.key,
      set: { value: value as never },
    });
}

export async function ensureAdminAccount(input: {
  email: string;
  name: string;
  passwordHash: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const email = normalizeEmail(input.email);
  const existing = await getUserByEmail(email);
  if (existing) {
    await db
      .update(users)
      .set({
        name: input.name,
        email,
        passwordHash: input.passwordHash,
        loginMethod: "password",
        role: "admin",
        lastSignedIn: new Date(),
      })
      .where(eq(users.id, existing.id));
  } else {
    await db.insert(users).values({
      openId: `local_admin_${crypto.randomUUID()}`,
      email,
      name: input.name,
      passwordHash: input.passwordHash,
      loginMethod: "password",
      role: "admin",
      lastSignedIn: new Date(),
    });
  }
  const saved = await getUserByEmail(email);
  if (!saved)
    throw new Error("Das Admin-Konto konnte nicht verifiziert werden.");
  return saved;
}


/**
 * Sprint 54 — persistierte Entwicklungsauftrags-Chat-Historie.
 * Alle inhaltlichen Regeln (Rollen, Kappung) liegen in
 * lib/chat-history-logic.ts; hier nur der Datenbankzugriff.
 */
export async function insertChatMessage(input: InsertChatMessage) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Chat-Historie nicht speicherbar.");
  const [saved] = await db.insert(chatMessages).values(input).returning();
  return saved;
}

/** Speichert einen kompletten Turn (User-Frage + Antwort) atomar. */
export async function insertChatTurn({
  userOpenId,
  userContent,
  assistantContent,
  provider,
  sessionId,
}: {
  userOpenId: string;
  userContent: string;
  assistantContent: string;
  provider: string | null;
  sessionId?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Chat-Historie nicht speicherbar.");
  const resolvedSessionId = sanitizeSessionId(sessionId);
  const [savedUser, savedAssistant] = await db
    .insert(chatMessages)
    .values([
      { userOpenId, sessionId: resolvedSessionId, role: "user", content: userContent, provider },
      { userOpenId, sessionId: resolvedSessionId, role: "assistant", content: assistantContent, provider },
    ])
    .returning();
  return { userMessage: savedUser, assistantMessage: savedAssistant };
}

/** Neueste Nachrichten eines Nutzers (DESC — Anzeige/Prompt drehen selbst). */
export async function listChatMessages(
  userOpenId: string,
  limit = 100,
  sessionId?: string | null,
) {
  const db = await getDb();
  if (!db) return [];
  const resolvedSessionId = sessionId === undefined ? undefined : sanitizeSessionId(sessionId);
  const rows = await db
    .select()
    .from(chatMessages)
    .where(
      resolvedSessionId === undefined
        ? eq(chatMessages.userOpenId, userOpenId)
        : and(
            eq(chatMessages.userOpenId, userOpenId),
            eq(chatMessages.sessionId, resolvedSessionId),
          ),
    )
    .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
    .limit(Math.max(1, Math.min(500, limit)));
  return rows;
}

/** Exakte Zeilenzahlen aller Projekttabellen (Sprint 60) — Basis fuer das
 * Backup-Manifest. Bewusst count(*) je Tabelle statt pg_stat-Approximationen:
 * Ein Manifest muss ohne ANALYZE korrekt sein. Tabellennamen stammen aus
 * information_schema (kein Identifier-Injection-Risiko durch Nutzereingaben). */
export async function tableRowCounts(): Promise<Record<string, number>> {
  const db = await getDb();
  if (!db) return {};
  const rows = await db.execute(sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  const result: Record<string, number> = {};
  for (const row of rows.rows ?? []) {
    const tableName = String(row.table_name);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(tableName)) continue;
    const counted = await db.execute(sql.raw(`SELECT count(*)::int AS n FROM "${tableName}"`));
    result[tableName] = Number(counted.rows?.[0]?.n) || 0;
  }
  return result;
}

/** Vollstaendiger Zeilen-Dump aller Projekttabellen (Sprint 120) —
 * Backup-Selbstbedienung. Gleiches sicheres Muster wie tableRowCounts:
 * Identifier kommen ausschliesslich aus information_schema und werden per
 * Regex gegen Injection geprueft; Zeilen-Grenze schuetzt vor Missbrauch. */
export async function dumpProjectTables(maxRowsPerTable = 50_000): Promise<Record<string, unknown[]>> {
  const db = await getDb();
  if (!db) return {};
  const rows = await db.execute(sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  const result: Record<string, unknown[]> = {};
  for (const row of rows.rows ?? []) {
    const tableName = String(row.table_name);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(tableName)) continue;
    const limit = Math.max(1, Math.min(50_000, maxRowsPerTable));
    const dumped = await db.execute(sql.raw(`SELECT * FROM "${tableName}" LIMIT ${limit}`));
    result[tableName] = (dumped.rows ?? []).map((record) => {
      const normalized: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
        if (value instanceof Date) {
          normalized[key] = value.toISOString();
        } else if (value === null || value === undefined) {
          normalized[key] = null;
        } else if (typeof value === "object" && value !== null && "data" in (value as Record<string, unknown>) && Array.isArray((value as Record<string, unknown>).data)) {
          normalized[key] = { base64: Buffer.from((value as { data: number[] }).data).toString("base64") };
        } else {
          normalized[key] = value;
        }
      }
      return normalized;
    });
  }
  return result;
}

/** Sitzungsuebersicht eines Nutzers (Sprint 57) — Logik in lib/chat-session-logic.ts. */
export async function listChatSessions(userOpenId: string, limit = 500) {
  const messages = await listChatMessages(userOpenId, limit);
  const ascending = [...messages].reverse();
  return buildSessionOverview(ascending);
}

export async function getUserIdForStripeCustomerId(stripeCustomerId: string): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  const result = await db
    .select({ userId: billingSubscriptions.userId })
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.stripeCustomerId, stripeCustomerId))
    .limit(1);
  return result[0]?.userId ?? null;
}

export async function setBillingSubscriptionStatus(stripeSubscriptionId: string, status: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Die Kontodatenbank ist nicht verfügbar.");
  await db
    .update(billingSubscriptions)
    .set({ status })
    .where(eq(billingSubscriptions.stripeSubscriptionId, stripeSubscriptionId));
}


/**
 * Sprint 94 — Langzeit-Gedächtnis des Agenten (Datenbankzugriff).
 * Reine Regeln (Verdichtung, Ranking) liegen in lib/agent-memory-logic.ts.
 */
export async function insertAgentLearningRecord(input: InsertAgentLearning) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Learning nicht speicherbar.");
  const [saved] = await db.insert(agentLearnings).values(input).returning();
  return saved;
}

/** Letzte Learnings eines Nutzers (Neueste zuerst, gekappt). */
export async function listRecentAgentLearnings(userOpenId: string, limit = 50) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Learnings nicht lesbar.");
  return db
    .select()
    .from(agentLearnings)
    .where(eq(agentLearnings.userOpenId, userOpenId))
    .orderBy(desc(agentLearnings.createdAt), desc(agentLearnings.id))
    .limit(Math.max(1, Math.min(limit, 200)));
}


/* ============================================================
 * Sprint 162 — Vektor-Gedaechtnis (Datenbankzugriff).
 * Reine Regeln liegen in lib/vector-memory-logic.ts; der
 * Store-Vertrag wird in server/vector-memory-store.ts gebunden.
 * ============================================================ */

/** Vektor-Erinnerung speichern (Einbettung aus lib/vector-memory-logic). */
export async function insertAgentMemoryVectorRecord(input: InsertAgentMemoryVector) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Vektor-Erinnerung nicht speicherbar.");
  const [saved] = await db.insert(agentMemoryVectors).values(input).returning();
  return saved;
}

/** Letzte Vektor-Erinnerungen eines Nutzers (Neueste zuerst, gekappt). */
export async function listRecentAgentMemoryVectors(userOpenId: string, limit = 200) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Vektor-Erinnerungen nicht lesbar.");
  return db
    .select()
    .from(agentMemoryVectors)
    .where(eq(agentMemoryVectors.userOpenId, userOpenId))
    .orderBy(desc(agentMemoryVectors.createdAt), desc(agentMemoryVectors.id))
    .limit(Math.max(1, Math.min(limit, 1000)));
}

/* ============================================================
 * Sprint 113 — Memory-Konsolidierung (Datenbankzugriff).
 * Reine Regeln liegen in lib/agent-memory-consolidation-logic.ts.
 * ============================================================ */

/** Gesamten Learning-Bestand fuer die Konsolidierung laden (Neueste zuerst). */
export async function listAllAgentLearningsForConsolidation(limit = 5000) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Konsolidierung nicht moeglich.");
  return db
    .select()
    .from(agentLearnings)
    .orderBy(desc(agentLearnings.createdAt), desc(agentLearnings.id))
    .limit(Math.max(1, Math.min(limit, 20_000)));
}

/** Letzten Konsolidierungslauf liefern (oder null, wenn noch keiner lief). */
export async function getLastMemoryConsolidation() {
  const db = await getDb();
  if (!db) return null;
  const [last] = await db
    .select()
    .from(agentMemoryConsolidations)
    .orderBy(desc(agentMemoryConsolidations.createdAt), desc(agentMemoryConsolidations.id))
    .limit(1);
  return last ?? null;
}

/** Konsolidierungslauf protokollieren. */
export async function insertMemoryConsolidationRecord(input: InsertAgentMemoryConsolidation) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Lauf nicht protokollierbar.");
  const [saved] = await db.insert(agentMemoryConsolidations).values(input).returning();
  return saved;
}

/**
 * Konsolidierungslauf auf die Learnings anwenden: Traeger-Keywords
 * aktualisieren, wegfallende Learnings loeschen. Einzelne Statements
 * pro Plan-Eintrag — idempotent (bereits entfernte IDs schaden nicht).
 */
export async function applyConsolidationPlanWrites(plan: {
  merges: { keepId: number; mergedIds: number[]; mergedKeywords: string }[];
  invalidations: { id: number; reason: string }[];
}) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Plan nicht anwendbar.");
  let keywordUpdates = 0;
  let deletions = 0;
  for (const merge of plan.merges) {
    await db
      .update(agentLearnings)
      .set({ keywords: merge.mergedKeywords })
      .where(eq(agentLearnings.id, merge.keepId));
    keywordUpdates += 1;
    for (const id of merge.mergedIds) {
      await db.delete(agentLearnings).where(eq(agentLearnings.id, id));
      deletions += 1;
    }
  }
  for (const invalidation of plan.invalidations) {
    await db.delete(agentLearnings).where(eq(agentLearnings.id, invalidation.id));
    deletions += 1;
  }
  return { keywordUpdates, deletions };
}


/* ============================================================
 * Sprint 132 — Projekte-Gedaechtnis (Datenbankzugriff).
 * Reine Validierung/Seed-Daten liegen in lib/projects-logic.ts.
 * ============================================================ */

/** Alle Projekte eines Nutzers, neueste Aktivitaet zuerst. */
export async function listProjectsForUser(userOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Projekte nicht lesbar.");
  return db
    .select()
    .from(projects)
    .where(eq(projects.userOpenId, userOpenId))
    .orderBy(desc(projects.lastActivityAt), desc(projects.id));
}

export async function insertProjectRecord(input: InsertProject) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Projekt nicht speicherbar.");
  const [saved] = await db.insert(projects).values(input).returning();
  return saved;
}

/** Mehrere Projekte in einem Zug anlegen (Erststart-Seed). */
export async function insertProjectRecords(inputs: InsertProject[]) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Projekte nicht speicherbar.");
  if (inputs.length === 0) return [];
  return db.insert(projects).values(inputs).returning();
}

export async function updateProjectRecord(
  id: number,
  userOpenId: string,
  changes: Partial<Pick<InsertProject, "name" | "description" | "repositoryUrl" | "status">>,
) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Projekt nicht aktualisierbar.");
  const [saved] = await db
    .update(projects)
    .set({ ...changes, lastActivityAt: new Date() })
    .where(and(eq(projects.id, id), eq(projects.userOpenId, userOpenId)))
    .returning();
  return saved;
}

export async function deleteProjectRecord(id: number, userOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Projekt nicht loeschbar.");
  await db.delete(projects).where(and(eq(projects.id, id), eq(projects.userOpenId, userOpenId)));
}

/* ============================================================
 * Sprint 137 — Mehrere Superagenten (Datenbankzugriff).
 * Reine Validierung/Seed-Daten liegen in lib/super-agents-logic.ts.
 * Chatverlauf-Isolation je Agent nutzt die bestehende sessionId-Spalte
 * von chatMessages (siehe listChatMessages/insertChatTurn oben).
 * ============================================================ */

/** Alle Superagenten eines Nutzers, zuletzt aktiv zuerst. */
export async function listSuperAgentsForUser(userOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagenten nicht lesbar.");
  return db
    .select()
    .from(superAgents)
    .where(eq(superAgents.userOpenId, userOpenId))
    .orderBy(desc(superAgents.lastActiveAt), desc(superAgents.id));
}

export async function insertSuperAgentRecord(input: InsertSuperAgentRow) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagent nicht speicherbar.");
  const [saved] = await db.insert(superAgents).values(input).returning();
  return saved;
}

/** Mehrere Superagenten in einem Zug anlegen (Erststart-Seed des Default-Agenten). */
export async function insertSuperAgentRecords(inputs: InsertSuperAgentRow[]) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagenten nicht speicherbar.");
  if (inputs.length === 0) return [];
  return db.insert(superAgents).values(inputs).returning();
}

/**
 * Built-in-Spezialisten atomar nachziehen. Ein nutzerbezogener Postgres
 * Advisory-Lock serialisiert parallele list-Aufrufe, ohne globale Locks oder
 * Schema-Migration. Bereits vorhandene Namen werden nie dupliziert.
 */
export async function insertMissingSuperAgentRecords(
  userOpenId: string,
  inputs: InsertSuperAgentRow[],
) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagenten nicht speicherbar.");
  if (inputs.length === 0) return [];

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userOpenId}))`);
    const existing = await tx
      .select({ name: superAgents.name })
      .from(superAgents)
      .where(eq(superAgents.userOpenId, userOpenId));
    const names = new Set(existing.map((row) => row.name.trim().toLocaleLowerCase("de-DE")));
    const missing = inputs.filter(
      (row) => !names.has(String(row.name).trim().toLocaleLowerCase("de-DE")),
    );
    if (missing.length === 0) return [];
    return tx.insert(superAgents).values(missing).returning();
  });
}

export async function updateSuperAgentRecord(
  id: number,
  userOpenId: string,
  changes: Partial<Pick<InsertSuperAgentRow, "name" | "purpose" | "color" | "status">>,
) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagent nicht aktualisierbar.");
  const [saved] = await db
    .update(superAgents)
    .set(changes)
    .where(and(eq(superAgents.id, id), eq(superAgents.userOpenId, userOpenId)))
    .returning();
  return saved;
}

/** Setzt einen Agenten als zuletzt verwendet (fuer "Zuletzt verwendete Agenten"). */
export async function touchSuperAgentLastActive(id: number, userOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagent nicht aktualisierbar.");
  const [saved] = await db
    .update(superAgents)
    .set({ lastActiveAt: new Date() })
    .where(and(eq(superAgents.id, id), eq(superAgents.userOpenId, userOpenId)))
    .returning();
  return saved;
}

/** Loescht einen Superagenten dauerhaft. Der Chatverlauf (chatMessages der
 * verknuepften sessionId) bleibt bewusst erhalten — er kann so bei Bedarf
 * einem neuen Agenten erneut zugeordnet werden statt verloren zu gehen. */
export async function deleteSuperAgentRecord(id: number, userOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Superagent nicht loeschbar.");
  await db.delete(superAgents).where(and(eq(superAgents.id, id), eq(superAgents.userOpenId, userOpenId)));
}
