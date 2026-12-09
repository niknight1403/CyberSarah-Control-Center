import test from 'node:test';
import assert from 'node:assert/strict';
import { REQUIRED_REVENUE_TABLES, inspectCatalogLine, evidenceSummary } from './check-revenue-backup-catalog.mjs';

const parse = (lines) => {
  const catalog = { schema: new Set(), data: new Set() };
  lines.forEach(line => inspectCatalogLine(line, catalog));
  return evidenceSummary(catalog);
};
const schema = REQUIRED_REVENUE_TABLES.map((name, i) => `${i + 1}; 1259 42 TABLE public ${name} readonly`);
const data = REQUIRED_REVENUE_TABLES.map((name, i) => `${i + 100}; 0 42 TABLE DATA public ${name} readonly`);

test('all eight tables must have a schema and data entry', () => {
  assert.deepEqual(parse([...schema, ...data]), { ok: true, expected: 8, verified: 8, missing: [] });
});
test('schema-only and data-only dumps do not qualify', () => {
  assert.equal(parse(schema).verified, 0);
  assert.equal(parse(data).verified, 0);
});
test('wrong schemas, comments, lookalikes and duplicates cannot replace an entry', () => {
  const missing = REQUIRED_REVENUE_TABLES[0];
  const proof = parse([...schema, ...data.slice(1), data[1], data[0].replace(' public ', ' staging '),
    `;${data[0]}`, data[0].replace(missing, `${missing}_old`)]);
  assert.deepEqual(proof.missing, [missing]);
  assert.equal(proof.ok, false);
});
