/** Verify the latest real applied marker against the checked-in migration history.
 * A missing, unreadable or mismatching journal must not imply a completed migration.
 * @param {{hash:string,folderMillis:number}[]} migrations
 * @param {{hash?:unknown,created_at?:unknown}[]} rows
 */
export function verifyJournalHighWater(migrations, rows) {
  if (!rows.length) throw new Error("Kein verifizierbarer historischer Migrationsstand.");
  const normalized = rows.map(row => ({ hash: row.hash, created_at: Number(row.created_at) }));
  if (normalized.some(row => typeof row.hash !== "string" || !Number.isSafeInteger(row.created_at) || row.created_at <= 0))
    throw new Error("Ungueltige historische Migrationsdaten.");
  const latest = normalized.reduce((a,b) => a.created_at > b.created_at ? a : b);
  const known = migrations.find(m => m.folderMillis === latest.created_at);
  if (!known || known.hash !== latest.hash || normalized.some(row => row.created_at === latest.created_at && row.hash !== latest.hash))
    throw new Error("Historischer Migrationsstand stimmt nicht mit dem Repository ueberein.");
  return { hash: known.hash, created_at: known.folderMillis };
}
