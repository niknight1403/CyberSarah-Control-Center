import pg from 'pg';
import { createBridge, createRevenueReader, isBridgeKey, productionDbOptions } from './bridge.mjs';

try {
  const key = process.env.BRIDGE_KEY;
  if (!isBridgeKey(key)) throw new Error('Unapproved bridge key');
  const port = Number(process.env.PORT ?? 10000);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Unapproved port');
  const pool = new pg.Pool(productionDbOptions(process.env.BRIDGE_DATABASE_URL));
  pool.on('error', () => console.error('Revenue standby database connection lost'));
  const server = createBridge({ key, reader: createRevenueReader(pool) });
  server.on('error', () => { console.error('Revenue standby listener failed'); void pool.end(); process.exitCode = 1; });
  server.listen(port, '0.0.0.0', () => console.log('Revenue standby listening (read only)'));
  process.once('SIGTERM', () => { server.close(() => void pool.end()); });
} catch {
  console.error('Revenue standby startup refused: check key, verified TLS DSN and PORT');
  process.exitCode = 1;
}
