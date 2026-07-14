import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, DEFAULT_CANVAS, type LumenServer } from "../src/server/app";

let app: LumenServer;

// Port 0 lets the OS pick a free port, so tests never collide with a running
// lumen; statePath null keeps them off the developer's real ~/.lumen/state.json.
beforeEach(() => {
  app = createServer({ port: 0, statePath: null });
});
afterEach(() => app.stop());

describe("canvases", () => {
  test("render creates the default canvas and becomes its current view", () => {
    const { doc, canvasId } = app.render("root = Page()", "first", null);
    expect(canvasId).toBe(DEFAULT_CANVAS);
    expect(app.current()).toEqual(doc);
    expect(app.listCanvases()).toHaveLength(1);
  });

  test("an unknown canvas name creates a new canvas", () => {
    app.render("root = Page()", null, null);
    app.render("root = Card()", null, "scratch");
    expect(app.listCanvases().map((c) => c.id)).toEqual([DEFAULT_CANVAS, "scratch"]);
    expect(app.current("scratch")?.ui).toBe("root = Card()");
    expect(app.current()?.ui).toBe("root = Page()");
  });

  test("seq is global and monotonic across canvases", () => {
    const a = app.render("root = Page()", null, null).doc;
    const b = app.render("root = Page()", null, "other").doc;
    expect(b.seq).toBe(a.seq + 1);
  });

  test("history keeps past renders newest-first", () => {
    app.render("one", null, null);
    app.render("two", null, null);
    expect(app.listCanvases()[0]!.history.map((d) => d.ui)).toEqual(["two", "one"]);
  });

  test("fork seeds the new canvas with the source's current view", () => {
    app.render("root = Page()", "orig", null);
    const forked = app.fork(DEFAULT_CANVAS, null, null);
    expect(forked.id).toBe("main-2");
    expect(forked.forkedFrom).toBe(DEFAULT_CANVAS);
    expect(forked.current?.ui).toBe("root = Page()");
    // A fork is a copy, not an alias: rendering into it leaves the source alone.
    app.render("root = Card()", null, forked.id);
    expect(app.current()?.ui).toBe("root = Page()");
  });

  test("fork rejects an unknown source and a colliding target", () => {
    expect(() => app.fork("ghost", null, null)).toThrow(/No such canvas/);
    app.render("root = Page()", null, null);
    app.render("root = Page()", null, "taken");
    expect(() => app.fork(DEFAULT_CANVAS, "taken", null)).toThrow(/already exists/);
  });

  test("clear empties the current view but keeps history", () => {
    app.render("root = Page()", null, null);
    app.clear(null);
    expect(app.current()).toBeNull();
    expect(app.listCanvases()[0]!.history).toHaveLength(1);
  });

  test("closeCanvas removes it and reports whether it existed", () => {
    app.render("root = Page()", null, "tmp");
    expect(app.closeCanvas("tmp")).toBe(true);
    expect(app.closeCanvas("tmp")).toBe(false);
    expect(app.listCanvases()).toHaveLength(0);
  });

  test("/api/state lists the canvases for a browser that just connected", async () => {
    app.render("root = Page()", "first", null);
    const state = (await (await fetch(`${app.url}/api/state`)).json()) as {
      canvases: Array<{ id: string }>;
    };
    expect(state.canvases.map((c) => c.id)).toEqual([DEFAULT_CANVAS]);
  });
});
