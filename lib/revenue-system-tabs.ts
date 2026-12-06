/** Width of the actual container (not the whole screen), in layout points. */
export function revenueSystemColumns(width: number, fontScale: number): number {
  const scale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;
  if (!Number.isFinite(width) || width < 1) return 1;
  const minCell = Math.round(124 * scale);
  const fitting = Math.floor((width + 8) / (minCell + 8));
  if (fitting >= 5) return 5;
  return Math.max(1, Math.min(3, fitting));
}

export function revenueSystemCellWidth(width: number, columns: number): number | undefined {
  if (!Number.isFinite(width) || width < 1 || !Number.isInteger(columns) || columns < 1) return undefined;
  return Math.max(1, Math.floor((width - 8 * (columns - 1)) / columns));
}
