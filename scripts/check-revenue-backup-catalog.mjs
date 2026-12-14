import { spawn } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const REQUIRED_REVENUE_TABLES = Object.freeze([
  'hara_proposals', 'hara_performance', 'subscription_plans', 'customer_subscriptions',
  'subscription_invoices', 'cross_sell_rules', 'cross_sell_recommendations', 'expansion_chancen',
]);
const required = new Set(REQUIRED_REVENUE_TABLES);

export function inspectCatalogLine(line, catalog) {
  const match = /^\d+;\s+\d+\s+\d+\s+TABLE( DATA)?\s+public\s+([a-z_]+)\s+/.exec(line);
  if (!match || !required.has(match[2])) return;
  (match[1] ? catalog.data : catalog.schema).add(match[2]);
}

export function evidenceSummary(catalog) {
  const missing = REQUIRED_REVENUE_TABLES.filter(name => !catalog.schema.has(name) || !catalog.data.has(name));
  return { ok: missing.length === 0, expected: required.size, verified: required.size - missing.length, missing };
}

async function main(args) {
  const [backup] = args;
  if (!backup || args.length !== 1) {
    console.error('Usage: node scripts/check-revenue-backup-catalog.mjs <authorized pg_dump custom-format file>');
    return 2;
  }
  const stat = await lstat(backup);
  if (!stat.isFile() || stat.size === 0) throw new Error('not a nonempty regular file');
  const pgRestore = spawn('pg_restore', ['--list', '--', resolve(backup)], { stdio: ['ignore', 'pipe', 'ignore'] });
  const result = new Promise((resolveStatus) => {
    pgRestore.once('error', () => resolveStatus(2));
    pgRestore.once('close', (status) => resolveStatus(status === 0 ? 0 : 2));
  });
  const catalog = { schema: new Set(), data: new Set() };
  for await (const line of createInterface({ input: pgRestore.stdout, crlfDelay: Infinity })) inspectCatalogLine(line, catalog);
  if (await result) throw new Error('pg_restore inspection failed');
  const proof = evidenceSummary(catalog);
  console.log(`REVENUE_BACKUP_CATALOG: ${proof.verified}/${proof.expected} tables with schema and data entries`);
  if (proof.missing.length) console.log(`Missing: ${proof.missing.join(', ')}`);
  console.log('CATALOG_ONLY: does not prove freshness, nonempty data or successful restore.');
  return proof.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch { console.error('REVENUE_BACKUP_CATALOG: cannot inspect the backup; verify pg_restore and the file.'); process.exitCode = 2; }
}
