import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataError, parseDelimited, readData, resolveDataPath } from "../src/server/data";
import { createServer } from "../src/server/app";

const dirs: string[] = [];
const workspace = () => {
  const d = mkdtempSync(join(tmpdir(), "lumen-data-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("parseDelimited", () => {
  test("splits a plain table", () => {
    expect(parseDelimited("a,b\n1,2\n", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  // Splitting on the delimiter would shred a column of prose, silently.
  test("honours quoted fields containing the delimiter", () => {
    expect(parseDelimited('name,note\nx,"a, b"\n', ",")).toEqual([
      ["name", "note"],
      ["x", "a, b"],
    ]);
  });

  test("a doubled quote inside a quoted field is one literal quote", () => {
    expect(parseDelimited('a\n"say ""hi"""\n', ",")).toEqual([["a"], ['say "hi"']]);
  });

  test("tolerates CRLF and a missing trailing newline", () => {
    expect(parseDelimited("a,b\r\n1,2", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("resolveDataPath", () => {
  test("resolves a relative path inside the workspace", () => {
    const dir = workspace();
    writeFileSync(join(dir, "bench.csv"), "a\n1\n");
    expect(resolveDataPath(dir, "bench.csv")).toEndWith("/bench.csv");
    expect(resolveDataPath(dir, "./bench.csv")).toEndWith("/bench.csv");
  });

  test("refuses to climb out of the workspace", () => {
    const dir = workspace();
    expect(() => resolveDataPath(dir, "../secrets.csv")).toThrow(DataError);
    expect(() => resolveDataPath(dir, "/etc/passwd")).toThrow(/only .* files/);
  });

  // A link inside the workspace pointing outside it is the interesting case:
  // containment has to be checked after the link is followed, not before.
  test("refuses a symlink that escapes the workspace", () => {
    const dir = workspace();
    const outside = workspace();
    writeFileSync(join(outside, "secret.csv"), "a\n1\n");
    symlinkSync(join(outside, "secret.csv"), join(dir, "link.csv"));
    expect(() => resolveDataPath(dir, "link.csv")).toThrow(/outside the working directory/);
  });

  test("reads only data extensions", () => {
    const dir = workspace();
    writeFileSync(join(dir, "id_rsa"), "-----BEGIN");
    writeFileSync(join(dir, "notes.md"), "# hi");
    expect(() => resolveDataPath(dir, "id_rsa")).toThrow(/only/);
    expect(() => resolveDataPath(dir, "notes.md")).toThrow(/only/);
  });

  test("refuses a directory and a file that is not there", () => {
    const dir = workspace();
    mkdirSync(join(dir, "sub.csv"));
    expect(() => resolveDataPath(dir, "sub.csv")).toThrow(/not a file/);
    expect(() => resolveDataPath(dir, "ghost.csv")).toThrow(/no such file/);
  });
});

describe("readData", () => {
  test("reads a csv, with its header as the columns", () => {
    const dir = workspace();
    writeFileSync(join(dir, "bench.csv"), "name,ms\nparse,12\nrender,4\n");
    const data = readData(dir, "bench.csv");
    expect(data.columns).toEqual(["name", "ms"]);
    expect(data.rows).toEqual([
      ["parse", 12],
      ["render", 4],
    ]);
  });

  // Numbers that arrive as text sort as text: "10" before "9".
  test("numeric cells come back as numbers", () => {
    const dir = workspace();
    writeFileSync(join(dir, "n.csv"), "v\n10\n9\nnot-a-number\n");
    expect(readData(dir, "n.csv").rows).toEqual([[10], [9], ["not-a-number"]]);
  });

  test("reads a tsv", () => {
    const dir = workspace();
    writeFileSync(join(dir, "t.tsv"), "a\tb\n1\t2\n");
    expect(readData(dir, "t.tsv").columns).toEqual(["a", "b"]);
  });

  test("reads an array of objects, unioning their keys", () => {
    const dir = workspace();
    writeFileSync(join(dir, "d.json"), JSON.stringify([{ a: 1 }, { b: "x" }]));
    const data = readData(dir, "d.json");
    expect(data.columns).toEqual(["a", "b"]);
    expect(data.rows).toEqual([
      [1, ""],
      ["", "x"],
    ]);
  });

  test("accepts the common wrapper shapes", () => {
    const dir = workspace();
    writeFileSync(join(dir, "w.json"), JSON.stringify({ rows: [{ a: 1 }] }));
    expect(readData(dir, "w.json").rows).toEqual([[1]]);
  });

  test("reads jsonl", () => {
    const dir = workspace();
    writeFileSync(join(dir, "l.jsonl"), '{"a":1}\n{"a":2}\n');
    expect(readData(dir, "l.jsonl").rows).toEqual([[1], [2]]);
  });

  test("says so rather than lying when the file is not what it claims", () => {
    const dir = workspace();
    writeFileSync(join(dir, "bad.json"), "{not json");
    expect(() => readData(dir, "bad.json")).toThrow(/not valid JSON/);
  });

  test("caps the rows it returns and admits it truncated", () => {
    const dir = workspace();
    writeFileSync(
      join(dir, "big.csv"),
      `v\n${Array.from({ length: 20 }, (_, i) => i).join("\n")}\n`,
    );
    const data = readData(dir, "big.csv", 5);
    expect(data.rows).toHaveLength(5);
    expect(data.truncated).toBe(true);
  });
});

describe("/api/data", () => {
  test("serves the rows a Table(src:) asks for, and refuses the rest", async () => {
    const dir = workspace();
    writeFileSync(join(dir, "bench.csv"), "name,ms\nparse,12\n");
    const app = createServer({ port: 0, statePath: null, cwd: dir });
    try {
      const get = async (path: string) => {
        const res = await fetch(`${app.url}/api/data?path=${encodeURIComponent(path)}`);
        return { status: res.status, body: (await res.json()) as any };
      };

      const ok = await get("bench.csv");
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ ok: true, columns: ["name", "ms"] });
      expect(ok.body.rows).toEqual([["parse", 12]]);

      // A refusal is a 400 with a reason, never a 500 or a silent empty table.
      for (const bad of ["../escape.csv", "/etc/passwd", "ghost.csv", ""]) {
        const res = await get(bad);
        expect(res.status).toBe(400);
        expect(res.body.ok).toBe(false);
        expect(res.body.error.length).toBeGreaterThan(0);
      }
    } finally {
      app.stop();
    }
  });
});
