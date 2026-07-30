import { describe, expect, test } from "bun:test";
import { toSeries } from "../src/lib/charts";
import { compareCells, filterRows, paginate } from "../src/lib/components";

describe("toSeries", () => {
  test("wraps a single data array as one unnamed series", () => {
    expect(toSeries([{ label: "a", value: 1 }])).toEqual([
      { data: [{ label: "a", value: 1 }] },
    ]);
  });

  test("prefers `series` when both are given", () => {
    const series = [{ name: "A", data: [{ value: 1 }] }];
    expect(toSeries([{ value: 99 }], series)).toEqual(series);
  });

  test("an empty `series` falls back to `data`", () => {
    expect(toSeries([{ value: 7 }], [])).toEqual([{ data: [{ value: 7 }] }]);
  });

  test("missing data never yields undefined to a renderer", () => {
    expect(toSeries()).toEqual([{ data: [] }]);
    expect(toSeries(undefined, [{ name: "A" }])).toEqual([{ name: "A", data: [] }]);
  });
});

describe("compareCells", () => {
  // The reason to sort a column of counts at all is that "10" < "9" as text.
  test("sorts numbers numerically, not lexically", () => {
    expect(compareCells(9, 10)).toBeLessThan(0);
    expect(compareCells("9", "10")).toBeLessThan(0);
  });

  test("sees through the formatting agents emit", () => {
    expect(compareCells("$1,240", "$980")).toBeGreaterThan(0);
    expect(compareCells("3.1%", "12%")).toBeLessThan(0);
    expect(compareCells("-5", "2")).toBeLessThan(0);
  });

  test("falls back to text when a cell is not numeric", () => {
    expect(compareCells("apple", "banana")).toBeLessThan(0);
    expect(compareCells("10", "apple")).toBeLessThan(0);
  });

  test("compares badge cells by their text", () => {
    expect(compareCells({ text: "3" }, { text: "20" })).toBeLessThan(0);
    expect(compareCells({ text: "failed", tone: "danger" }, "passed")).toBeLessThan(0);
  });
});

describe("paginate", () => {
  const rows = Array.from({ length: 7 }, (_, i) => [String(i)]);

  test("without a pageSize every row is one page", () => {
    const p = paginate(rows, 1, undefined);
    expect(p).toMatchObject({ pages: 1, from: 1, to: 7, total: 7 });
    expect(p.rows).toHaveLength(7);
  });

  test("a pageSize at or above the row count does not page", () => {
    expect(paginate(rows, 1, 7).pages).toBe(1);
    expect(paginate(rows, 1, 99).pages).toBe(1);
  });

  test("slices into pages and reports the visible range", () => {
    expect(paginate(rows, 1, 3)).toMatchObject({ page: 1, pages: 3, from: 1, to: 3 });
    expect(paginate(rows, 2, 3).rows.flat()).toEqual(["3", "4", "5"]);
    // The last page is short, and `to` must not run past the end.
    expect(paginate(rows, 3, 3)).toMatchObject({ from: 7, to: 7 });
    expect(paginate(rows, 3, 3).rows.flat()).toEqual(["6"]);
  });

  // Rows shrink under a stale page whenever the agent re-renders with less data;
  // an empty last page reads as a broken table.
  test("clamps a page that has fallen out of range", () => {
    expect(paginate(rows, 99, 3).page).toBe(3);
    expect(paginate(rows, 99, 3).rows).toHaveLength(1);
    expect(paginate(rows, 0, 3).page).toBe(1);
    expect(paginate(rows, -5, 3).page).toBe(1);
  });

  test("degenerate inputs never produce an empty view of a non-empty table", () => {
    expect(paginate(rows, 1, 0).rows).toHaveLength(7);
    expect(paginate(rows, 1, -3).rows).toHaveLength(7);
    expect(paginate([], 1, 5)).toMatchObject({ from: 0, to: 0, total: 0, pages: 1 });
  });
});

describe("filterRows", () => {
  const rows = [
    ["react", "18.3.1", { text: "ok", tone: "success" }],
    ["react-dom", "18.3.1", { text: "ok", tone: "success" }],
    ["zod", "3.23.8", { text: "outdated", tone: "warning" }],
  ] as any[][];

  test("an empty query keeps every row, by identity", () => {
    expect(filterRows(rows, "")).toBe(rows);
    expect(filterRows(rows, "   ")).toBe(rows);
  });

  test("keeps rows matching in any column, case-insensitively", () => {
    expect(filterRows(rows, "REACT")).toHaveLength(2);
    expect(filterRows(rows, "3.23")).toHaveLength(1);
  });

  // A pill is { text, tone }; matching its object form would find nothing.
  test("matches the text of a badge cell, not its shape", () => {
    expect(filterRows(rows, "outdated")).toHaveLength(1);
    expect(filterRows(rows, "warning")).toHaveLength(0);
  });

  test("no match is an empty table, not the unfiltered one", () => {
    expect(filterRows(rows, "svelte")).toEqual([]);
  });
});
