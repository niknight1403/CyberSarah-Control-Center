/** Keep no receipts, unavailable data, and an actual zero balance distinct. */
export function verifiedSalesTotals(input: {
  receipts: string; charges: string; grossCents: string; refundedCents: string;
}) {
  if (!Object.values(input).every(value => /^\d+$/.test(value))) return null;
  const { receipts, charges, grossCents, refundedCents } = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, Number(value)]),
  );
  if (![receipts, charges, grossCents, refundedCents].every(Number.isSafeInteger) ||
      receipts !== charges || refundedCents > grossCents ||
      (charges === 0 && (grossCents !== 0 || refundedCents !== 0))) return null;
  return { count: charges, afterRefundsCents: grossCents - refundedCents };
}

export function cockpitValue<T>(query: {
  data?: T; isError: boolean; isLoading: boolean;
}, format: (value: T) => string) {
  if (query.isError) return "Nicht verfügbar";
  if (query.isLoading) return "Lädt …";
  return query.data === undefined ? "Nicht verfügbar" : format(query.data);
}
