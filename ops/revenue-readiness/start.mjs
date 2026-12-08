import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createReadinessServer } from './bridge.mjs';

try {
  const dsn = new URL(process.env.REVENUE_OS_DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(dsn.protocol) || dsn.username !== 'revenue_os_ro'
    || !dsn.password || dsn.search || dsn.hash) throw new Error('invalid_dsn');
  const port = Number(process.env.REVENUE_READONLY_PORT ?? 18742);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('invalid_port');
  const hostname = dsn.hostname.replace(/^\[|\]$/g, '');
  const ssl = { rejectUnauthorized: true, servername: hostname };
  if (process.env.REVENUE_DB_CA_FILE) ssl.ca = readFileSync(process.env.REVENUE_DB_CA_FILE, 'utf8');
  const pool = new pg.Pool({ connectionString: dsn.toString(), ssl, max: 2, connectionTimeoutMillis: 2500, query_timeout: 3500 });
  pool.on('error', () => {});
  const app = createReadinessServer({ key: process.env.REVENUE_OS_API_KEY, pool });
  app.on('error', () => { console.error('Revenue readiness bridge listener unavailable'); process.exit(1); });
  app.listen(port, '127.0.0.1', () => console.log('Revenue readiness bridge listening on loopback'));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close(() => void pool.end()));
} catch {
  console.error('Revenue readiness bridge configuration invalid');
  process.exitCode = 1;
}
