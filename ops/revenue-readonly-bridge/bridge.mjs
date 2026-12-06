import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const sha = (s) => createHash('sha256').update(s).digest();
export const isBridgeKey = (key) => typeof key === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(key);
const mode = 'read_only';
const maxBody = 96 * 1024;
const readPaths = new Set(['/api/hara/overview', '/api/expansion/chancen', '/api/expansion/status']);
const deniedPaths = new Set(['/api/hara/scan', '/api/expansion/scan']);

export function productionDbOptions(raw) {
  const dsn = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(dsn.protocol) || !dsn.username || !dsn.password ||
      !/^\/[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$/.test(dsn.pathname) || dsn.hash ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\.[a-z]{2,63}$/i.test(dsn.hostname) ||
      /\.(localhost|local|internal|test|invalid)$/i.test(dsn.hostname) ||
      (dsn.port && dsn.port !== '5432') || dsn.search !== '?sslmode=verify-full') {
    throw new Error('Unapproved Revenue DB configuration');
  }
  dsn.search = '';
  return { connectionString: dsn.toString(), ssl: { rejectUnauthorized: true, servername: dsn.hostname },
    max: 2, connectionTimeoutMillis: 3500, idleTimeoutMillis: 10000, statement_timeout: 3500 };
}

const probes = [
  'SELECT id, titel, status, kanal, geschaetzter_monatsumsatz, created_at FROM public.hara_proposals LIMIT 0',
  'SELECT id, resultat, created_at FROM public.hara_performance LIMIT 0',
  'SELECT id, name, preis, waehrung, intervall, trial_tage, aktiv, reihenfolge FROM public.subscription_plans LIMIT 0',
  'SELECT status, trial_ende, plan_id, created_at FROM public.customer_subscriptions LIMIT 0',
  'SELECT betrag, status, bezahlt_am, created_at, waehrung FROM public.subscription_invoices LIMIT 0',
  'SELECT id, quell_produkt, ziel_produkt, aktiv, anzahl_empfohlen, anzahl_konvertiert FROM public.cross_sell_rules LIMIT 0',
  'SELECT status FROM public.cross_sell_recommendations LIMIT 0',
  'SELECT id, titel, status, kategorie, geschaetzter_umsatz, validiert, prioritaet, created_at FROM public.expansion_chancen LIMIT 0',
];

export function createRevenueReader(pool) {
  async function readonly(fn) {
    const client = await pool.connect();
    let destroy = false;
    try {
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL statement_timeout = '3500ms'");
      await client.query("SET LOCAL search_path = pg_catalog, public");
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { destroy = true; }
      throw error;
    } finally {
      client.release(destroy);
    }
  }

  return {
    check: () => readonly(async client => {
      for (const sql of probes) await client.query(sql);
      return true;
    }),
    read: (path) => readonly(async client => {
      if (path === '/api/hara/overview') {
        const proposals = (await client.query(
          'SELECT id, left(titel, 180) AS titel, status, kanal, geschaetzter_monatsumsatz, created_at FROM public.hara_proposals ORDER BY created_at DESC LIMIT 50',
        )).rows;
        const performance = (await client.query(
          'SELECT id, left(resultat, 180) AS resultat, created_at FROM public.hara_performance ORDER BY created_at DESC LIMIT 20',
        )).rows;
        return { proposals, performance, counts: {
          proposals: proposals.length,
          open: proposals.filter(p => p.status === 'vorgeschlagen').length,
          active: proposals.filter(p => ['bestaetigt', 'in_umsetzung'].includes(p.status)).length,
          completed: proposals.filter(p => p.status === 'abgeschlossen').length,
        } };
      }
      if (path === '/api/expansion/chancen') {
        return (await client.query(
          'SELECT id, left(titel, 180) AS titel, status, kategorie, geschaetzter_umsatz, validiert, prioritaet, created_at FROM public.expansion_chancen ORDER BY prioritaet ASC, created_at DESC LIMIT 50',
        )).rows;
      }
      if (path === '/api/expansion/status') {
        return { counts: (await client.query(
          'SELECT status, COUNT(*)::int AS count FROM public.expansion_chancen GROUP BY status ORDER BY status LIMIT 20',
        )).rows };
      }
      throw new Error('Unknown fixed read path');
    }),
  };
}

export function createBridge({ key, reader, now = Date.now }) {
  if (!isBridgeKey(key)) throw new Error('Missing or invalid Revenue bridge key');
  const digest = sha(key);
  let checkedAt = -Infinity;
  let ready = false;
  let pending;
  let inFlight = 0;
  async function readiness() {
    if (pending) return pending;
    if (now() - checkedAt >= 0 && now() - checkedAt < 10000) return ready;
    pending = Promise.resolve().then(() => reader.check()).then(v => v === true, () => false)
      .then(result => { checkedAt = now(); ready = result; return ready; })
      .finally(() => { pending = undefined; });
    return pending;
  }

  return createServer({ headersTimeout: 5000, requestTimeout: 8000, maxHeaderSize: 4096 }, async (req, res) => {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    const send = (code, body) => {
      res.statusCode = code;
      res.end(JSON.stringify(body));
    };
    const path = req.url;
    if (path === '/api/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      const ok = await readiness();
      return send(ok ? 200 : 503, { status: ok ? mode : 'unavailable', mode });
    }
    if (!readPaths.has(path) && !deniedPaths.has(path)) return send(404, { error: 'not_found' });
    const presented = req.headersDistinct['x-revenue-internal-key'];
    if (presented?.length !== 1 || !isBridgeKey(presented[0]) || !timingSafeEqual(digest, sha(presented[0]))) {
      return send(403, { error: 'forbidden' });
    }
    if (req.method !== 'GET' || deniedPaths.has(path)) return send(405, { error: 'read_only' });
    if (inFlight >= 8) return send(503, { error: 'unavailable' });
    inFlight++;
    try {
      const body = JSON.stringify(await reader.read(path));
      if (typeof body !== 'string' || Buffer.byteLength(body, 'utf8') > maxBody) return send(503, { error: 'unavailable' });
      res.statusCode = 200;
      res.end(body);
    } catch {
      return send(503, { error: 'unavailable' });
    } finally {
      inFlight--;
    }
  });
}
