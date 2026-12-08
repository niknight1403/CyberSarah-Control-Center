import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { inspectRevenueSchema, requiredTables } from '../../scripts/revenue-readiness-schema.mjs';

export const endpoint = '/api/internal/revenue-readiness';
const healthPath = '/api/healthz';
const overviewPath = '/api/hara/overview';
const scanPath = '/api/hara/scan';
const acceptedPaths = new Set([endpoint, healthPath, overviewPath, scanPath]);
const keyShape = /^[0-9a-f]{64}$/;
const digest = value => createHash('sha256').update(value).digest();

export async function inspectAsReader(pool, includeOverview = false) {
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout = '2500ms'");
    const result = await client.query(`SELECT current_user AS role,
      current_setting('transaction_read_only') = 'on' AS read_only,
      NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS restricted
      FROM pg_catalog.pg_roles WHERE rolname = current_user`);
    const row = result.rows[0];
    if (row?.role !== 'revenue_os_ro' || !row.read_only || !row.restricted) {
      throw new Error('not_a_readonly_role');
    }
    const report = await inspectRevenueSchema(client);
    if (includeOverview && report.status === 'ready') {
      // Fixed projection only; never return customer records or arbitrary SQL.
      const proposals = (await client.query(`SELECT id, left(titel, 180) AS titel, status,
        kanal, geschaetzter_monatsumsatz AS "geschaetzterMonatsumsatz", created_at AS "createdAt"
        FROM public.hara_proposals ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 50`)).rows
        .map(row => ({ ...row, geschaetzterMonatsumsatz: Number(row.geschaetzterMonatsumsatz ?? 0) }));
      const performance = (await client.query(`SELECT id, left(resultat, 180) AS resultat, created_at AS "createdAt"
        FROM public.hara_performance ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 20`)).rows;
      const abgeschlossen = proposals.filter(row => row.status === 'abgeschlossen').length;
      const verworfen = proposals.filter(row => row.status === 'verworfen').length;
      report.overview = { proposals, performance, statistik: {
        gesamtVorschlaege: proposals.length,
        offen: proposals.filter(row => row.status === 'vorgeschlagen').length,
        inUmsetzung: proposals.filter(row => ['bestaetigt', 'in_umsetzung'].includes(row.status)).length,
        abgeschlossen, verworfen,
        erfolgsquote: abgeschlossen + verworfen ? Math.round(abgeschlossen / (abgeschlossen + verworfen) * 100) : null,
      } };
    }
    await client.query('COMMIT');
    return report;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { destroy = true; }
    throw error;
  } finally { client.release(destroy); }
}

export function createReadinessServer({ key, pool }) {
  if (!keyShape.test(key ?? '')) throw new Error('invalid_bridge_key');
  const expected = digest(key);
  let inFlight = 0;
  let windowStart = 0;
  let count = 0;
  return createServer({ headersTimeout: 5000, requestTimeout: 8000, maxHeaderSize: 4096 }, async (req, res) => {
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    function send(code, body) { res.statusCode = code; res.end(JSON.stringify(body)); }
    const path = req.url;
    if (!acceptedPaths.has(path)) return send(404, { error: 'not_found' });
    const presented = req.headersDistinct['x-revenue-internal-key'];
    if (presented?.length !== 1 || !keyShape.test(presented[0]) || !timingSafeEqual(expected, digest(presented[0]))) {
      return send(path === scanPath ? 403 : 401, { error: 'unauthorized' });
    }
    if (req.method !== 'GET' || path === scanPath) return send(405, { error: 'read_only' });
    const now = Date.now();
    if (now - windowStart >= 10000) { windowStart = now; count = 0; }
    if (++count > 10 || inFlight >= 2) return send(429, { error: 'rate_limited' });
    inFlight++;
    try {
      const report = await inspectAsReader(pool, path === overviewPath);
      if (report.status !== 'ready' || report.tables !== requiredTables.length) return send(503, { status: 'unavailable' });
      if (path === overviewPath) return send(200, report.overview);
      return send(200, { status: 'ready', mode: 'read_only', tables: report.tables });
    } catch { return send(503, { status: 'unavailable' }); }
    finally { inFlight--; }
  });
}
