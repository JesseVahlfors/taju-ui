import { describe, expect, test } from "bun:test";
import { diffLines } from "../web/diff";

const render = (ls: ReturnType<typeof diffLines>) =>
  ls.map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`);

describe("diffLines", () => {
  test("identical sources are all context", () => {
    const out = diffLines("a = Text('hi')\nb = Card(a)", "a = Text('hi')\nb = Card(a)");
    expect(out.every((l) => l.type === "ctx")).toBe(true);
  });

  test("a changed statement shows the deletion before the addition", () => {
    const out = diffLines("a = Text('hi')\nb = Card(a)", "a = Text('yo')\nb = Card(a)");
    expect(render(out)).toEqual(["-a = Text('hi')", "+a = Text('yo')", " b = Card(a)"]);
  });

  test("added and removed lines keep the surrounding context", () => {
    const out = diffLines("a = 1\nb = 2\nc = 3", "a = 1\nc = 3\nd = 4");
    expect(render(out)).toEqual(
      ["a = 1", "-b = 2", "c = 3", "+d = 4"].map((s) =>
        s.startsWith("-") || s.startsWith("+") ? s : ` ${s}`,
      ),
    );
  });

  // The gutters must count each side independently, like GitHub's two-column
  // line numbers: deletions advance only the old side, additions only the new.
  test("line numbers track each side independently", () => {
    const out = diffLines("a\nb\nc", "a\nx\nc");
    expect(out).toEqual([
      { type: "ctx", text: "a", oldLine: 1, newLine: 1 },
      { type: "del", text: "b", oldLine: 2, newLine: null },
      { type: "add", text: "x", oldLine: null, newLine: 2 },
      { type: "ctx", text: "c", oldLine: 3, newLine: 3 },
    ]);
  });

  test("an empty previous source is all additions", () => {
    const out = diffLines("", "a = 1");
    expect(out.filter((l) => l.type === "add").map((l) => l.text)).toEqual(["a = 1"]);
  });
});
