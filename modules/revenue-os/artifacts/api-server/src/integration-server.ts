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
import { hostedRevenueBridge } from '../../../lib/db/src/revenue-bridge-hosting';

const key = process.env.REVENUE_OS_API_KEY;
const hosted = hostedRevenueBridge(process.env);
const port = Number(hosted ? process.env.PORT : (process.env.REVENUE_OS_INTEGRATION_PORT ?? '18741'));
if (process.env.REVENUE_OS_INTEGRATION_ONLY !== '1' || !db || !key || key.length < 32 ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Revenue-Bridge-Konfiguration unvollständig, Start verweigert');
}
const app = express();
app.disable('x-powered-by');
// No generic request logging: headers can carry the bridge credential.
app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.get('/api/healthz', async (_req, res) => {
  try {
    if (hosted) {
      // Parse and authorize the required reads without fetching any customer rows.
      await db.execute(sql`SELECT id, titel, status, kanal, geschaetzter_monatsumsatz, created_at FROM public.hara_proposals LIMIT 0`);
      await db.execute(sql`SELECT id, resultat, created_at FROM public.hara_performance LIMIT 0`);
      await db.execute(sql`SELECT id, name, preis, waehrung, intervall, trial_tage, aktiv, reihenfolge FROM public.subscription_plans LIMIT 0`);
      await db.execute(sql`SELECT status, trial_ende, plan_id, created_at FROM public.customer_subscriptions LIMIT 0`);
      await db.execute(sql`SELECT betrag, status, bezahlt_am, created_at, waehrung FROM public.subscription_invoices LIMIT 0`);
      await db.execute(sql`SELECT id, quell_produkt, ziel_produkt, aktiv, anzahl_empfohlen, anzahl_konvertiert FROM public.cross_sell_rules LIMIT 0`);
      await db.execute(sql`SELECT status FROM public.cross_sell_recommendations LIMIT 0`);
      await db.execute(sql`SELECT id, titel, status, kategorie, geschaetzter_umsatz, validiert, prioritaet, created_at FROM public.expansion_chancen LIMIT 0`);
    } else await db.execute(sql`SELECT 1`);
    res.json({ status: 'ready' });
  }
  catch { res.status(503).json({ status: 'unavailable' }); }
});
const allowed = new Set([
  'GET /api/hara/overview', 'GET /api/expansion/chancen', 'GET /api/expansion/status',
  'POST /api/hara/scan', 'POST /api/expansion/scan',
]);
app.use((req, res, next) => {
  if (!allowed.has(`${req.method} ${req.path}`)) { res.sendStatus(404); return; }
  const supplied = req.get('X-Revenue-Internal-Key') ?? '';
  if (!supplied || Buffer.byteLength(key) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(key), Buffer.from(supplied))) {
    res.sendStatus(403); return;
  }
  next();
});
app.use('/api', haraRouter, expansionRouter);
app.listen(port, hosted ? '0.0.0.0' : '127.0.0.1', () => logger.info({ port, hosted }, 'Revenue-Bridge bereit'));
