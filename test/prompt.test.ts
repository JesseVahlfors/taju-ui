import { describe, expect, test } from "bun:test";
import { buildPrompt } from "../web/prompt";
import type { Comment } from "../web/types";

const base: Omit<Comment, "id" | "ts" | "text"> = {
  canvasId: "main",
  statementId: null,
  label: null,
  seq: null,
  source: null,
  quote: null,
  data: null,
};

let n = 0;
const c = (over: Partial<Comment>): Comment => ({
  ...base,
  text: "",
  id: `c${++n}`,
  ts: n,
  ...over,
});

describe("buildPrompt", () => {
  test("no comments means no prompt", () => {
    expect(buildPrompt([])).toBe("");
  });

  // The agent knows the program it rendered; the statement id plus its source
  // line is the whole locator, difit-style.
  test("a part comment names the part and quotes its source", () => {
    const out = buildPrompt([
      c({
        statementId: "kpis",
        label: "kpis · Grid",
        seq: 12,
        source: "Grid([r, u], 2)",
        text: "make this blue",
      }),
    ]);
    expect(out).toContain('canvas "main"');
    expect(out).toContain("Part `kpis` (render #12):");
    expect(out).toContain("kpis = Grid([r, u], 2)");
    expect(out).toContain("> make this blue");
    expect(out).toContain("render_ui");
  });

  // A comment on selected text targets a passage of the rendered part, which
  // the source line alone cannot point at — so the passage is quoted verbatim.
  test("a comment on selected text quotes the passage", () => {
    const out = buildPrompt([
      c({
        statementId: "intro",
        source: 'Markdown("Ship it on **Friday**, after the freeze.")',
        quote: "Ship it on Friday",
        text: "too risky, say Monday",
      }),
    ]);
    expect(out).toContain("Part `intro`:");
    expect(out).toContain("selected: “Ship it on Friday”");
    expect(out).toContain("> too risky, say Monday");
  });

  test("a quoted passage is flattened to one line and truncated", () => {
    const long = buildPrompt([c({ statementId: "a", quote: "x".repeat(400) })]);
    expect(long).toContain(`selected: “${"x".repeat(300)}…”`);

    const wrapped = buildPrompt([c({ statementId: "a", quote: " first\n\n  second " })]);
    expect(wrapped).toContain("selected: “first second”");
  });

  test("an overall note has no part header", () => {
    const out = buildPrompt([c({ text: "add a legend", seq: 3 })]);
    expect(out).toContain("Overall (render #3):");
    expect(out).toContain("> add a legend");
    expect(out).not.toContain("Part `");
  });

  test("a submission carries its exact field values", () => {
    const out = buildPrompt([
      c({
        statementId: "pick",
        text: 'Chose "Deploy"',
        data: { approved: "true" },
      }),
    ]);
    expect(out).toContain('data: {"approved":"true"}');
  });

  test("multi-line comments stay quoted line by line", () => {
    const out = buildPrompt([c({ text: "first\nsecond" })]);
    expect(out).toContain("> first\n  > second");
  });

  test("comments are ordered by time, not insertion", () => {
    const late = { ...c({ text: "late" }), ts: 100 };
    const early = { ...c({ text: "early" }), ts: 1 };
    const out = buildPrompt([late, early]);
    expect(out.indexOf("early")).toBeLessThan(out.indexOf("late"));
  });

  // A single canvas is the common case and is named once in the preamble;
  // spreading across canvases must name each block's canvas instead.
  test("blocks name their canvas only when more than one is involved", () => {
    const one = buildPrompt([c({ statementId: "a", text: "x" })]);
    expect(one).toContain("Part `a`:");
    expect(one).not.toContain("Part `a` (canvas");

    const two = buildPrompt([
      c({ statementId: "a", text: "x" }),
      c({ canvasId: "scratch", statementId: "b", text: "y" }),
    ]);
    expect(two).toContain('canvases "main", "scratch"');
    expect(two).toContain('Part `a` (canvas "main"):');
    expect(two).toContain('Part `b` (canvas "scratch"):');
  });
});

// Round two of a review must not re-send what round one already fixed: the
// agent would redo the work and report the same change twice.
describe("resolved comments", () => {
  test("a resolved comment is left out of the prompt", () => {
    const out = buildPrompt([
      c({ statementId: "a", text: "fixed already", resolved: true }),
      c({ statementId: "b", text: "still wrong" }),
    ]);
    expect(out).toContain("still wrong");
    expect(out).not.toContain("fixed already");
    expect(out).not.toContain("`a`");
  });

  test("a batch with nothing left outstanding produces no prompt at all", () => {
    expect(buildPrompt([c({ text: "done", resolved: true })])).toBe("");
  });

  test("the canvas list only names canvases that still have something to say", () => {
    const out = buildPrompt([
      c({ canvasId: "side", text: "done", resolved: true }),
      c({ canvasId: "main", text: "open" }),
    ]);
    expect(out).toContain('canvas "main"');
    expect(out).not.toContain("side");
  });
});
