export const requiredTables = [
  'hara_proposals', 'hara_performance', 'subscription_plans',
  'customer_subscriptions', 'subscription_invoices',
  'cross_sell_rules', 'cross_sell_recommendations', 'expansion_chancen',
];
const routeQueries = [
  'SELECT id, titel, status, kanal, geschaetzter_monatsumsatz, created_at FROM public.hara_proposals LIMIT 0',
  'SELECT id, resultat, created_at FROM public.hara_performance LIMIT 0',
  'SELECT id, name, preis, waehrung, intervall, trial_tage, aktiv, reihenfolge FROM public.subscription_plans LIMIT 0',
  'SELECT status, trial_ende, plan_id, created_at FROM public.customer_subscriptions LIMIT 0',
  'SELECT betrag, status, bezahlt_am, created_at, waehrung FROM public.subscription_invoices LIMIT 0',
  'SELECT id, quell_produkt, ziel_produkt, aktiv, anzahl_empfohlen, anzahl_konvertiert FROM public.cross_sell_rules LIMIT 0',
  'SELECT status FROM public.cross_sell_recommendations LIMIT 0',
  'SELECT id, titel, status, kategorie, geschaetzter_umsatz, validiert, prioritaet, created_at FROM public.expansion_chancen LIMIT 0',
];

export async function inspectRevenueSchema(client) {
  const marker = await client.query('SELECT to_regclass($1)::text AS name', ['public.hara_proposals']);
  if (!marker.rows[0]?.name) return { status: 'schema_mismatch', tables: 0 };
  const tables = await client.query(
    "SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[])",
    [requiredTables],
  );
  const found = new Set(tables.rows.map((row) => row.tablename));
  if (requiredTables.some((name) => !found.has(name))) return { status: 'schema_incomplete', tables: found.size };
  for (const sql of routeQueries) await client.query(sql);
  return { status: 'ready', tables: found.size };
}
