import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
    const prev = process.env.TAJU_STATE;
    if (value === undefined) delete process.env.TAJU_STATE;
    else process.env.TAJU_STATE = value;
    try {
      fn();
    } finally {
      if (prev === undefined) delete process.env.TAJU_STATE;
      else process.env.TAJU_STATE = prev;
    }
  };

  test("an explicit value always wins, including null for in-memory", () => {
    const explicit = join(tmpdir(), "explicit.json");
    withEnv(join(tmpdir(), "from-env.json"), () => {
      expect(resolveStatePath(null)).toBeNull();
      expect(resolveStatePath(explicit)).toBe(explicit);
    });
  });

  test("TAJU_STATE takes a path, or switches persistence off", () => {
    const path = join(tmpdir(), "x.json");
    withEnv(path, () => expect(resolveStatePath()).toBe(path));
    for (const off of ["0", "off", "none"]) {
      withEnv(off, () => expect(resolveStatePath()).toBeNull());
    }
  });

  test("the default lives under the home directory", () => {
    withEnv(undefined, () => {
      expect(resolveStatePath()).toBe(join(homedir(), ".tajuui", "state.json"));
    });
  });
});

describe("load", () => {
  test("a missing or unreadable file is a fresh start, not a crash", () => {
    expect(load(null)).toBeNull();
    expect(load(statePath())).toBeNull();
  });

  test("a corrupt or foreign snapshot is discarded rather than half-restored", () => {
    const path = statePath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "{ not json");
    expect(load(path)).toBeNull();
    writeFileSync(path, JSON.stringify({ version: 99, canvases: [] }));
    expect(load(path)).toBeNull();
  });
});

describe("persistence across restarts", () => {
  test("canvases and their history survive a restart", async () => {
    const path = statePath();

    const first = createServer({ port: 0, statePath: path });
    first.render("root = Page()", "one", null);
    first.render("root = Card()", "two", null);
    first.render("root = Stat()", null, "scratch");
    first.stop();

    const second = createServer({ port: 0, statePath: path });
    try {
      expect(second.listCanvases().map((c) => c.id)).toEqual(["main", "scratch"]);
      expect(second.current()?.ui).toBe("root = Card()");
      expect(second.current("scratch")?.ui).toBe("root = Stat()");
      // History is what makes the rail useful after a restart.
      expect(second.listCanvases()[0]!.history.map((d) => d.title)).toEqual(["two", "one"]);
      // seq keeps climbing, so a restored render is never confused with a new one.
      expect(second.render("root = Page()", null, null).doc.seq).toBe(4);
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
