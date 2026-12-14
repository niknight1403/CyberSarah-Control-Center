/** Dedizierte Control-Center-Bridge. Standardmäßig nur Loopback.
 * Keine globale Agent-Initialisierung, Stripe-Autoprovisionierung, Produkt-
 * Erstellung, Mail-/Social-/Trading-Crons oder Schema-Push beim Start.
 */
import 'dotenv/config';
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { sql } from 'drizzle-orm';
import { db } from '@workspace/db';
import { logger } from './lib/logger';
import haraRouter from './routes/hara';
import expansionRouter from './routes/expansion';
import contract from './lib/readiness-contract.json';
import { hostedRevenueBridge } from '../../../lib/db/src/revenue-bridge-hosting';

const key = process.env.REVENUE_OS_API_KEY;
const hosted = hostedRevenueBridge(process.env);
const readinessKey = process.env.REVENUE_OS_READINESS_KEY;
const serviceKey = hosted ? readinessKey : key;
const port = Number(hosted ? process.env.PORT : (process.env.REVENUE_OS_INTEGRATION_PORT ?? '18741'));
if (process.env.REVENUE_OS_INTEGRATION_ONLY !== '1' || !db || !serviceKey || serviceKey.length < 32 ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Revenue-Bridge-Konfiguration unvollständig, Start verweigert');
}
const app = express();
app.disable('x-powered-by');
// No generic request logging: headers can carry the bridge credential.
app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.get('/api/healthz', async (_req, res) => {
  try { await db.execute(sql`SELECT 1`); res.json({ status: 'ready' }); }
  catch { res.status(503).json({ status: 'unavailable' }); }
});

let checkingReadiness = false;
let lastCheckAt = 0;
app.get('/api/internal/revenue-readiness', async (req, res) => {
  const supplied = Buffer.from(req.get('X-Revenue-Internal-Key') ?? '');
  const expected = Buffer.from(readinessKey ?? '');
  if (expected.length < 32 || supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) {
    res.sendStatus(403);
    return;
  }
  if (checkingReadiness || Date.now() - lastCheckAt < 2000) {
    res.set('Retry-After', '2').sendStatus(429);
    return;
  }
  checkingReadiness = true;
  lastCheckAt = Date.now();
  try {
    await db.transaction(async (tx: { execute: typeof db.execute }) => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      await tx.execute(sql`SET LOCAL statement_timeout = '500ms'`);
      const names = Object.keys(contract.queries);
      const tables = await tx.execute(sql`SELECT tablename FROM pg_catalog.pg_tables
        WHERE schemaname = 'public' AND tablename IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
      const found = new Set((tables.rows as { tablename: string }[]).map(row => row.tablename));
      if (!names.every(name => found.has(name))) throw new Error('schema_incomplete');
      for (const statement of Object.values(contract.queries)) await tx.execute(sql.raw(statement));
    });
    res.json({ status: 'ready', version: contract.version, tables: Object.keys(contract.queries) });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  } finally { checkingReadiness = false; }
});

// Hosted instances expose only health and the protected schema attestation.
if (hosted) app.use((_req, res) => { res.sendStatus(404); });

const allowed = new Set([
  'GET /api/hara/overview', 'GET /api/expansion/chancen', 'GET /api/expansion/status',
  'POST /api/hara/scan', 'POST /api/expansion/scan',
]);
app.use((req, res, next) => {
  if (!allowed.has(`${req.method} ${req.path}`)) { res.sendStatus(404); return; }
  const supplied = req.get('X-Revenue-Internal-Key') ?? '';
  if (!supplied || Buffer.byteLength(serviceKey) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(serviceKey), Buffer.from(supplied))) {
    res.sendStatus(403); return;
  }
  next();
});
app.use('/api', haraRouter, expansionRouter);
app.listen(port, hosted ? '0.0.0.0' : '127.0.0.1', () => logger.info({ port, hosted }, 'Revenue-Bridge bereit'));
