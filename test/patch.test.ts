import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mergeProgram, statementId } from "../src/lib/patch";
import { createServer, type LumenServer } from "../src/server/app";

describe("statementId", () => {
  test("reads the id a line defines", () => {
    expect(statementId('bar = Progress(70, "7/10")')).toBe("bar");
    expect(statementId("  root=Page()")).toBe("root");
  });

  test("a blank or unparsable line defines nothing", () => {
    expect(statementId("")).toBeNull();
    expect(statementId("   ")).toBeNull();
    expect(statementId("just some text")).toBeNull();
  });
});

describe("mergeProgram", () => {
  const base = [
    'root = Page("Tests", [bar, note])',
    "bar = Progress(10)",
    'note = Text("running")',
  ].join("\n");

  test("replaces the statements the patch names, in place", () => {
    const { ui, replaced, added } = mergeProgram(base, "bar = Progress(70)");
    expect(ui.split("\n")[1]).toBe("bar = Progress(70)");
    expect(replaced).toEqual(["bar"]);
    expect(added).toEqual([]);
  });

  test("leaves every other statement exactly as it was", () => {
    const { ui } = mergeProgram(base, "bar = Progress(70)");
    expect(ui.split("\n")[0]).toBe('root = Page("Tests", [bar, note])');
    expect(ui).toContain('note = Text("running")');
  });

  test("appends a statement the base did not have", () => {
    const { ui, added } = mergeProgram(base, 'extra = Text("new")');
    expect(added).toEqual(["extra"]);
    expect(ui.split("\n").at(-1)).toBe('extra = Text("new")');
    // Appending keeps root first, which is what makes a view stream top-down.
    expect(ui.split("\n")[0]).toStartWith("root =");
  });

  test("handles several statements at once", () => {
    const { replaced } = mergeProgram(base, 'bar = Progress(90)\nnote = Text("2 failing")');
    expect(replaced.sort()).toEqual(["bar", "note"]);
  });

  // One statement per id is the rule; the last line is what the agent meant.
  test("a patch defining an id twice keeps the last one", () => {
    const { ui } = mergeProgram(base, "bar = Progress(1)\nbar = Progress(2)");
    expect(ui).toContain("bar = Progress(2)");
    expect(ui).not.toContain("bar = Progress(1)");
  });

  test("an empty patch changes nothing", () => {
    const { ui, replaced, added } = mergeProgram(base, "");
    expect(ui).toBe(base);
    expect(replaced).toEqual([]);
    expect(added).toEqual([]);
  });
});

describe("patching a canvas", () => {
  let app: LumenServer;
  beforeEach(() => {
    app = createServer({ port: 0, statePath: null });
  });
  afterEach(() => app.stop());

  const post = async (body: unknown) => {
    const res = await fetch(`${app.url}/api/patch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as any };
  };

  test("updates the current view and advances seq", async () => {
    app.render('root = Page("t", [bar])\nbar = Progress(10)', null, null);
    const { status, data } = await post({ ui: "bar = Progress(80)" });
    expect(status).toBe(200);
    expect(data.replaced).toEqual(["bar"]);
    expect(app.current()?.ui).toContain("bar = Progress(80)");
    expect(app.current()?.seq).toBe(data.seq);
  });

  // Twenty progress ticks must not bury the twenty renders before them.
  test("takes the current history slot instead of adding one", async () => {
    app.render('root = Page("a")', null, null);
    app.render('root = Page("b", [bar])\nbar = Progress(10)', null, null);
    await post({ ui: "bar = Progress(50)" });
    await post({ ui: "bar = Progress(90)" });
    const history = app.listCanvases()[0]!.history;
    expect(history).toHaveLength(2);
    expect(history[0]!.ui).toContain("Progress(90)");
    expect(history[1]!.ui).toBe('root = Page("a")');
  });

  test("keeps the render's title unless the patch replaces it", async () => {
    app.render('root = Page("t", [bar])\nbar = Progress(10)', "Test run", null);
    await post({ ui: "bar = Progress(50)" });
    expect(app.current()?.title).toBe("Test run");
    await post({ ui: "bar = Progress(60)", title: "Test run — done" });
    expect(app.current()?.title).toBe("Test run — done");
  });

  test("refuses to patch a canvas that has never rendered", async () => {
    const { status, data } = await post({ ui: "bar = Progress(80)" });
    expect(status).toBe(409);
    expect(data.error).toContain("nothing to patch");
  });

  // A fragment only means something merged into the view it lands in, so the
  // merged program is what gets validated — a broken merge must not blank a
  // live view.
  test("a patch that breaks the merged program is refused and changes nothing", async () => {
    app.render('root = Page("t", [bar])\nbar = Progress(10)', null, null);
    const before = app.current()!;
    const { status } = await post({ ui: "root = = Page(" });
    expect(status).toBe(422);
    expect(app.current()).toEqual(before);
  });

  test("targets the named canvas, not just main", async () => {
    app.render('root = Page("t", [bar])\nbar = Progress(10)', null, "side");
    await post({ ui: "bar = Progress(42)", canvas: "side" });
    expect(app.current("side")?.ui).toContain("Progress(42)");
  });
});

// The merged source is what the human reads in the diff and the comment
// popover, so a patch must not leave debris in it.
describe("merged source stays clean", () => {
  test("appending does not accumulate blank lines", () => {
    let ui = 'root = Page("t", [a])\na = Text("x")\n';
    for (const id of ["b", "c", "d"]) {
      ui = mergeProgram(ui, `${id} = Text("${id}")`).ui;
    }
    expect(ui).not.toContain("\n\n");
    expect(ui.split("\n").filter((l) => l.trim() === "")).toHaveLength(0);
  });

  test("a patch that only replaces leaves the text untouched otherwise", () => {
    const base = 'root = Page("t", [a])\na = Text("x")\n';
    expect(mergeProgram(base, 'a = Text("y")').ui).toBe(
      'root = Page("t", [a])\na = Text("y")\n',
    );
  });
});
