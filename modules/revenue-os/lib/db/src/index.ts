import * as schema from "./schema";
import { hostedRevenueBridge, hostedRevenueDatabase } from "./revenue-bridge-hosting";

let db: any = null;
const DATABASE_URL = process.env["DATABASE_URL"];
const hostedBridge = hostedRevenueBridge(process.env);
const hostedConfig = hostedBridge ? hostedRevenueDatabase(DATABASE_URL, {}) : null;

if (DATABASE_URL && (DATABASE_URL.startsWith("postgres") || DATABASE_URL.startsWith("postgresql"))) {
  try {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const needsSSL = DATABASE_URL.includes("sslmode=require") || DATABASE_URL.includes("ssl=true");
    const pool = new Pool({
      ...(hostedConfig ?? { connectionString: DATABASE_URL, ssl: needsSSL ? { rejectUnauthorized: false } : false }),
      max: hostedBridge ? 2 : 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ...(hostedBridge ? { statement_timeout: 5000, query_timeout: 6000 } : {}),
    });

    // Test-Verbindung mit Timeout
    const client = await Promise.race([
      pool.connect(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("DB-Verbindungs-Timeout (10s)")), 10000)
      ),
    ]);
    client.release();

    db = drizzle(pool, { schema });
    console.log("🐘 PostgreSQL verbunden" + (needsSSL ? " (SSL)" : ""));
  } catch (err) {
    if (hostedBridge) throw new Error("Hosted Revenue-DB: TLS-Verbindung nicht bereit");
    console.warn("⚠️ PostgreSQL Fehler:", (err as Error).message?.slice(0, 120));
    console.warn("⚠️ Server läuft weiter ohne DB — HARA und Datenbank-Features sind deaktiviert.");
  }
} else {
  console.warn("⚠️ Keine DATABASE_URL — DB deaktiviert. Für volle Funktionalität: DATABASE_URL in .env setzen.");
}

export { db };
export * from "./schema";
