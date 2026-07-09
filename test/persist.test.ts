import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server/app";
import { load, resolveStatePath } from "../src/server/persist";

const dirs: string[] = [];
const statePath = () => {
  const dir = mkdtempSync(join(tmpdir(), "lumen-test-"));
  dirs.push(dir);
  return join(dir, "nested", "state.json");
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("resolveStatePath", () => {
  const withEnv = (value: string | undefined, fn: () => void) => {
    const prev = process.env.LUMEN_STATE;
    if (value === undefined) delete process.env.LUMEN_STATE;
    else process.env.LUMEN_STATE = value;
    try {
      fn();
    } finally {
      if (prev === undefined) delete process.env.LUMEN_STATE;
      else process.env.LUMEN_STATE = prev;
    }
  };

  test("an explicit value always wins, including null for in-memory", () => {
    withEnv("/from/env.json", () => {
      expect(resolveStatePath(null)).toBeNull();
      expect(resolveStatePath("/explicit.json")).toBe("/explicit.json");
    });
  });

  test("LUMEN_STATE takes a path, or switches persistence off", () => {
    withEnv("/tmp/x.json", () => expect(resolveStatePath()).toBe("/tmp/x.json"));
    for (const off of ["0", "off", "none"]) {
      withEnv(off, () => expect(resolveStatePath()).toBeNull());
    }
  });

  test("the default lives under the home directory", () => {
    withEnv(undefined, () => expect(resolveStatePath()).toMatch(/\.lumen\/state\.json$/));
  });
});

describe("load", () => {
  test("a missing or unreadable file is a fresh start, not a crash", () => {
    expect(load(null)).toBeNull();
    expect(load("/definitely/not/here.json")).toBeNull();
  });

  test("a corrupt or foreign snapshot is discarded rather than half-restored", () => {
    const path = statePath();
    const dir = path.replace(/\/state\.json$/, "");
    require("node:fs").mkdirSync(dir, { recursive: true });
    writeFileSync(path, "{ not json");
    expect(load(path)).toBeNull();
    writeFileSync(path, JSON.stringify({ version: 99, canvases: [] }));
    expect(load(path)).toBeNull();
  });
});

describe("persistence across restarts", () => {
  test("canvases, history and the feedback thread survive a restart", async () => {
    const path = statePath();

    const first = createServer({ port: 0, statePath: path });
    first.render("root = Page()", "one", null);
    first.render("root = Card()", "two", null);
    first.render("root = Stat()", null, "scratch");
    first.addFeedback({ kind: "comment", text: "too wide", statementId: "kpis" });
    first.stop();

    const second = createServer({ port: 0, statePath: path });
    try {
      expect(second.listCanvases().map((c) => c.id)).toEqual(["main", "scratch"]);
      expect(second.current()?.ui).toBe("root = Card()");
      expect(second.current("scratch")?.ui).toBe("root = Stat()");
      // History is what makes the rail useful after a restart.
      expect(second.listCanvases()[0]!.history.map((d) => d.title)).toEqual([
        "two",
        "one",
      ]);
      // seq keeps climbing, so a restored render is never confused with a new one.
      expect(second.render("root = Page()", null, null).doc.seq).toBe(4);
    } finally {
      second.stop();
    }
  });

  test("the agent's read cursor survives, so old messages are not redelivered", async () => {
    const path = statePath();

    const first = createServer({ port: 0, statePath: path });
    first.addFeedback({ kind: "question", text: "already read" });
    expect(await first.waitForFeedback(10)).toHaveLength(1);
    first.addFeedback({ kind: "question", text: "still pending" });
    first.stop();

    const second = createServer({ port: 0, statePath: path });
    try {
      const items = await second.waitForFeedback(10);
      expect(items.map((f) => f.text)).toEqual(["still pending"]);
    } finally {
      second.stop();
    }
  });

  test("statePath null leaves nothing behind", () => {
    const a = createServer({ port: 0, statePath: null });
    a.render("root = Page()", null, null);
    a.stop();
    const b = createServer({ port: 0, statePath: null });
    try {
      expect(b.listCanvases()).toHaveLength(0);
    } finally {
      b.stop();
    }
  });
});
