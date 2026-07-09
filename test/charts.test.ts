import { describe, expect, test } from "bun:test";
import { toSeries } from "../src/lib/charts";
import { compareCells } from "../src/lib/components";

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
