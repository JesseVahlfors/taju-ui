import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createServer,
  DEFAULT_CANVAS,
  isWildcardHost,
  lanUrls,
  pageTitle,
  publicUrlFor,
  type LumenServer,
} from "../src/server/app";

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

describe("titles", () => {
  test("an untitled render takes the Page's own title", () => {
    const { doc } = app.render(
      'root = Page("Release readiness", [a])\na = Text("hi")',
      null,
      null,
    );
    expect(doc.title).toBe("Release readiness");
  });

  test("an explicit title wins over the Page's", () => {
    const { doc } = app.render('root = Page("Ignored")', "From the agent", null);
    expect(doc.title).toBe("From the agent");
  });

  test("a patch keeps the title of the render it updates", () => {
    app.render('root = Page("First")', null, null);
    const patched = app.patch('root = Page("Second")', null, null)!;
    expect(patched.doc.title).toBe("First");
  });

  test("pageTitle reads only a Page root, and unescapes it", () => {
    expect(pageTitle('root = Page("Say \\"hi\\"", [])')).toBe('Say "hi"');
    expect(pageTitle('root = Card([a], "Not a page")')).toBeNull();
    expect(pageTitle('root = Page("   ")')).toBeNull();
    expect(pageTitle("root = Page()")).toBeNull();
  });
});

describe("/api/render validation", () => {
  const post = async (ui: string) => {
    const res = await fetch(`${app.url}/api/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ui }),
    });
    return { status: res.status, data: (await res.json()) as any };
  };

  test("refuses a program with no usable root instead of blanking the canvas", async () => {
    app.render('root = Page("kept")', null, null);
    const { status, data } = await post("root = = Page(");
    expect(status).toBe(422);
    expect(data.ok).toBe(false);
    expect(data.error).toContain("nothing-to-render");
    // The canvas kept its previous view and its history gained no junk entry.
    expect(app.current()?.ui).toBe('root = Page("kept")');
    expect(app.listCanvases()[0]!.history).toHaveLength(1);
  });

  test("renders permissively but returns warnings for advisory problems", async () => {
    const { status, data } = await post('root = Page("t", [a])\na = Wombat("hi")');
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.warnings.join()).toContain("unknown-component");
  });

  test("a clean program renders with no warnings", async () => {
    const { data } = await post('root = Page("t", [s])\ns = Stat("MRR", "$1M")');
    expect(data.ok).toBe(true);
    expect(data.warnings).toEqual([]);
  });
});

describe("bind host", () => {
  test("0.0.0.0 and :: are wildcards; a name or an address is not", () => {
    expect(isWildcardHost("0.0.0.0")).toBe(true);
    expect(isWildcardHost("::")).toBe(true);
    expect(isWildcardHost("localhost")).toBe(false);
    expect(isWildcardHost("192.168.1.10")).toBe(false);
  });

  test("a wildcard bind is published as localhost — 0.0.0.0 is not a destination", () => {
    expect(publicUrlFor("0.0.0.0", 4123)).toBe("http://localhost:4123");
    expect(publicUrlFor("::", 4123)).toBe("http://localhost:4123");
  });

  test("an explicit host is published as itself, IPv6 in brackets", () => {
    expect(publicUrlFor("localhost", 4123)).toBe("http://localhost:4123");
    expect(publicUrlFor("192.168.1.10", 80)).toBe("http://192.168.1.10:80");
    expect(publicUrlFor("::1", 4123)).toBe("http://[::1]:4123");
  });

  test("LAN addresses are offered only for a wildcard bind", () => {
    expect(lanUrls("localhost", 4123)).toEqual([]);
    for (const u of lanUrls("0.0.0.0", 4123)) {
      expect(u).toMatch(/^http:\/\/[\d.]+:4123$/);
      expect(u).not.toContain("127.0.0.1");
    }
  });

  test("a server bound to every interface serves, and reports a reachable url", async () => {
    const wide = createServer({ port: 0, host: "0.0.0.0", statePath: null });
    try {
      expect(wide.url).toBe(`http://localhost:${wide.port}`);
      expect(wide.lan).toEqual(lanUrls("0.0.0.0", wide.port));
      const res = await fetch(`${wide.url}/api/state`);
      expect(res.status).toBe(200);
    } finally {
      wide.stop();
    }
  });

  test("LUMEN_HOST binds when no host is passed — the MCP-spawned path", async () => {
    const prev = process.env.LUMEN_HOST;
    process.env.LUMEN_HOST = "0.0.0.0";
    const fromEnv = createServer({ port: 0, statePath: null });
    try {
      expect(fromEnv.lan).toEqual(lanUrls("0.0.0.0", fromEnv.port));
      expect((await fetch(`${fromEnv.url}/api/state`)).status).toBe(200);
    } finally {
      fromEnv.stop();
      if (prev === undefined) delete process.env.LUMEN_HOST;
      else process.env.LUMEN_HOST = prev;
    }
  });
});
