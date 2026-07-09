import { describe, expect, test } from "bun:test";
import { buildTree, parseUnifiedDiff } from "../src/lib/coding";
import { highlight } from "../src/lib/highlight";

const PATCH = `diff --git a/a.ts b/a.ts
index 111..222 100644
--- a/a.ts
+++ b/a.ts
@@ -10,3 +10,4 @@ function f() {
 const keep = 1;
-const old = 2;
+const fresh = 2;
+const extra = 3;
 return keep;`;

describe("parseUnifiedDiff", () => {
  const lines = parseUnifiedDiff(PATCH);

  test("classifies each line", () => {
    const kinds = lines.map((l) => l.kind);
    expect(kinds.filter((k) => k === "add")).toHaveLength(2);
    expect(kinds.filter((k) => k === "del")).toHaveLength(1);
    expect(kinds.filter((k) => k === "context")).toHaveLength(2);
    expect(kinds.filter((k) => k === "hunk")).toHaveLength(1);
    expect(kinds.filter((k) => k === "meta")).toHaveLength(4);
  });

  test("strips the +/- sigil from the rendered text", () => {
    expect(lines.find((l) => l.kind === "del")!.text).toBe("const old = 2;");
    expect(lines.find((l) => l.kind === "add")!.text).toBe("const fresh = 2;");
  });

  // The gutters are the whole point of showing a diff rather than two blobs.
  test("numbers lines from the hunk header, advancing each side separately", () => {
    const body = lines.filter((l) => l.kind !== "meta" && l.kind !== "hunk");
    expect(body.map((l) => [l.oldNo, l.newNo])).toEqual([
      [10, 10], // context
      [11, null], // del
      [null, 11], // add
      [null, 12], // add
      [12, 13], // context
    ]);
  });

  test("a line starting with --- inside a hunk is meta, not a deletion", () => {
    const [meta] = parseUnifiedDiff("--- a/x.ts");
    expect(meta!.kind).toBe("meta");
  });

  test("an empty patch yields nothing, and a bare line renders as context", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("just text")[0]!.kind).toBe("context");
  });
});

describe("buildTree", () => {
  test("folds paths into nested directories", () => {
    const root = buildTree([
      { path: "src/lib/a.ts", status: "added" },
      { path: "src/lib/b.ts" },
      { path: "README.md", status: "modified" },
    ]);
    expect([...root.children.keys()].sort()).toEqual(["README.md", "src"]);
    const lib = root.children.get("src")!.children.get("lib")!;
    expect([...lib.children.keys()].sort()).toEqual(["a.ts", "b.ts"]);
  });

  test("status marks the leaf, never a directory it passes through", () => {
    const root = buildTree([{ path: "src/a.ts", status: "added" }]);
    const src = root.children.get("src")!;
    expect(src.status).toBeUndefined();
    expect(src.children.get("a.ts")!.status).toBe("added");
  });

  test("shared prefixes merge into one directory", () => {
    const root = buildTree([{ path: "a/b/c" }, { path: "a/b/d" }]);
    expect(root.children.size).toBe(1);
    expect(root.children.get("a")!.children.get("b")!.children.size).toBe(2);
  });
});

describe("highlight", () => {
  // Colouring is cosmetic; losing or reordering characters is not.
  const text = (nodes: unknown[]): string =>
    nodes
      .map((n: any) => (typeof n === "string" ? n : (n?.props?.children ?? "")))
      .join("");

  const cases = [
    'const x = "hi"; // note',
    "def f(n): # comment\n    return n * 2",
    "x = 0xff + 1_000 - 3.14e2",
    "unterminated = 'oops",
    "/* multi\nline */ code",
    "",
  ];
  for (const src of cases) {
    test(`preserves every character of: ${JSON.stringify(src.slice(0, 24))}`, () => {
      expect(text(highlight(src, "ts"))).toBe(src);
      expect(text(highlight(src, "python"))).toBe(src);
    });
  }

  test("plain text is passed through untouched", () => {
    expect(highlight('const x = "hi"', "text")).toEqual(['const x = "hi"']);
  });

  test("# only starts a comment in languages that use it", () => {
    const jsSpans = highlight("a #b", "ts").filter((n: any) => typeof n !== "string");
    expect(jsSpans).toHaveLength(0);
    const pySpans = highlight("a #b", "python").filter((n: any) => typeof n !== "string");
    expect(pySpans).toHaveLength(1);
  });
});
