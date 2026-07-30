import { describe, expect, test } from "bun:test";
import { COMPONENTS, COMPONENT_GROUPS } from "../src/lib/components";
import { EXAMPLES, guide } from "../src/lib/library";
import { check, validate } from "../src/lib/validate";

describe("component library", () => {
  test("every component has a unique name", () => {
    const names = COMPONENTS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("every component carries a description for the agent", () => {
    for (const c of COMPONENTS) {
      expect(c.description?.length ?? 0).toBeGreaterThan(0);
    }
  });

  // The groups drive the guide's table of contents; a component missing from
  // them is invisible to the agent even though it renders.
  test("groups and components cover exactly the same names", () => {
    const grouped = COMPONENT_GROUPS.flatMap((g) => g.components).sort();
    const defined = COMPONENTS.map((c) => c.name).sort();
    expect(grouped).toEqual(defined);
  });

  test("guide names every component", () => {
    const text = guide();
    for (const c of COMPONENTS) expect(text).toContain(c.name);
  });

  test("guide states the root rule", () => {
    expect(guide()).toContain("root");
  });
});

describe("validate", () => {
  test("accepts a well-formed program", () => {
    expect(validate('root = Page("t", [s])\ns = Stat("Revenue", "$1M")')).toEqual([]);
  });

  test("reports an unknown component", () => {
    const [warning] = validate('root = NotAComponent("x")');
    expect(warning).toContain("unknown-component");
    expect(warning).toContain("NotAComponent");
  });

  test("reports a reference that is never defined", () => {
    const [warning] = validate('root = Page("t", [missing])');
    expect(warning).toContain("unresolved-reference");
    expect(warning).toContain("missing");
  });

  test("reports a statement that nothing references", () => {
    const warnings = validate('root = Page("t", [a])\na = Text("hi")\nb = Text("never")');
    expect(warnings.join()).toContain("orphaned-statement");
    expect(warnings.join()).toContain("'b'");
  });

  // The agent copies these; if one drifts out of sync with the components it
  // teaches a program that does not parse.
  test("the guide's own examples validate cleanly", () => {
    expect(EXAMPLES.length).toBeGreaterThan(0);
    for (const ex of EXAMPLES) expect(validate(ex)).toEqual([]);
  });
});

// One real program per component the agent is most likely to get wrong, kept
// here so a prop rename that breaks the shape shows up as a failing test rather
// than as a blank area on someone's canvas.
describe("programs using the newer components", () => {
  const PROGRAMS: Record<string, string> = {
    Graph: [
      'root = Page("Architecture", [g])',
      'g = Graph([n1, n2], [e1], "Request path")',
      'n1 = { id: "cli", label: "lumen CLI" }',
      'n2 = { id: "srv", label: "Bun server", tone: "info" }',
      'e1 = { from: "cli", to: "srv", label: "POST /api/render" }',
    ].join("\n"),
    AnnotatedCode: [
      'root = Page("The leak", [ac])',
      'ac = AnnotatedCode(src, [note], "ts", "src/server/app.ts")',
      'src = "const cache = new Map()\\ncache.set(key, value)"',
      'note = { line: 2, note: "Never evicted — this is the leak.", tone: "danger" }',
    ].join("\n"),
    Compare: [
      'root = Page("Pick a store", [cmp])',
      'cmp = Compare([o1, o2], [r1], "SQLite")',
      'o1 = { label: "SQLite", note: "one file" }',
      'o2 = { label: "Postgres", note: "a service" }',
      'r1 = { label: "Ops cost", values: ["none", "a server to run"] }',
    ].join("\n"),
    JsonTree: [
      'root = Page("Response", [jt])',
      'jt = JsonTree(body, "GET /api/state", 2)',
      "body = { ok: true, canvases: [c1] }",
      'c1 = { id: "main", seq: 12 }',
    ].join("\n"),
    StackTrace: [
      'root = Page("It threw", [st])',
      'st = StackTrace([f1, f2], "canvas is not defined", "ReferenceError")',
      'f1 = { function: "render", file: "src/server/app.ts", line: 271 }',
      'f2 = { function: "handle", file: "node_modules/bun/serve.js", vendor: true }',
    ].join("\n"),
    DiffStat: [
      'root = Page("The change", [ds])',
      'ds = DiffStat([f1, f2], "3 files changed")',
      'f1 = { path: "src/lib/graph.tsx", added: 312, removed: 0 }',
      'f2 = { path: "src/lib/components.tsx", added: 40, removed: 6 }',
    ].join("\n"),
    Board: [
      'root = Page("Where things stand", [b])',
      "b = Board([col1, col2])",
      'col1 = { title: "In progress", cards: [c1] }',
      'col2 = { title: "Done", cards: [] }',
      'c1 = { title: "Graph component", note: "layout done", tone: "info" }',
    ].join("\n"),
    Video: [
      'root = Page("Repro", [v])',
      'v = Video("./repro.mp4", "The crash", "Click at 0:12 blanks the canvas")',
    ].join("\n"),
    FileRef: [
      'root = Page("Where it is", [row])',
      "row = Row([lead, ref])",
      'lead = Text("The leak is in")',
      'ref = FileRef("src/server/app.ts", 271)',
    ].join("\n"),
    Review: [
      'root = Page("12 findings", [rv])',
      'rv = Review([i1, i2], "findings")',
      'i1 = { id: "leak", title: "Cache is never evicted", detail: "src/server/app.ts:271", tone: "danger" }',
      'i2 = { id: "naming", title: "boundPort could be a getter", tone: "info" }',
    ].join("\n"),
    Rank: [
      'root = Form([rk], "Send order", "Priorities")',
      'rk = Rank("order", ["Fix the leak", "Add the test", "Update the docs"], "Drag into the order you want")',
    ].join("\n"),
    MultiSelect: [
      'root = Form([ms], "Go", "Scope")',
      'ms = MultiSelect("targets", ["web", "cli", "mcp"], "Which surfaces?", ["cli"], true)',
    ].join("\n"),
    FilePicker: [
      'root = Form([fp], "Go", "Which files?")',
      'fp = FilePicker("files", ["src/lib/graph.tsx", "src/lib/inputs.tsx"], "Touch these")',
    ].join("\n"),
  };

  for (const [name, program] of Object.entries(PROGRAMS)) {
    test(`${name} validates cleanly`, () => {
      expect(validate(program)).toEqual([]);
    });
  }
});

describe("check", () => {
  test("flags a program with no usable root as fatal", () => {
    const { fatal } = check("root = = Page(");
    expect(fatal).toContain("nothing-to-render");
  });

  test("a well-formed program is not fatal", () => {
    expect(check('root = Page("t")').fatal).toBeNull();
  });

  test("advisory problems are warnings, not fatal", () => {
    const result = check('root = Page("t", [ghost])');
    expect(result.fatal).toBeNull();
    expect(result.warnings.join()).toContain("unresolved-reference");
  });
});
