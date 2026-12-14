import { describe, expect, it } from "vitest";
import { revenueSystemCellWidth, revenueSystemColumns } from "../lib/revenue-system-tabs";

describe("Revenue OS system switcher geometry", () => {
  it.each([228, 266, 288, 320, 360, 393, 520, 720, 980])("fits the measured container at %i points", (width) => {
    const columns = revenueSystemColumns(width, 1);
    const cell = revenueSystemCellWidth(width, columns)!;
    expect(columns * cell + (columns - 1) * 8).toBeLessThanOrEqual(width);
  });
  it("uses 2 columns on phones, not a row of clipped tabs", () => {
    expect(revenueSystemColumns(228, 1)).toBe(1);
    expect(revenueSystemColumns(266, 1)).toBe(2);
    expect(revenueSystemColumns(288, 1)).toBe(2);
    expect(revenueSystemColumns(720, 1)).toBe(5);
  });
  it("expands the labels' area for large text and avoids partial initial widths", () => {
    expect(revenueSystemColumns(320, 2)).toBe(1);
    expect(revenueSystemColumns(580, 2)).toBe(2);
    expect(revenueSystemColumns(0, 1)).toBe(1);
    expect(revenueSystemCellWidth(0, 1)).toBeUndefined();
  });
});
