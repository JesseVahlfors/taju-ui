import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import {
  DataError,
  parseDelimited,
  readData,
  resolveDataPath,
  resolveDataPathPolicy,
} from "../src/server/data";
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

type WorkspaceLinkType = "file" | "junction";

function workspaceLinkFixture(dir: string, type: WorkspaceLinkType) {
  const reports = join(dir, "reports");
  mkdirSync(reports);
  const file = join(reports, "sample.csv");
  writeFileSync(file, "value\n7\n");

  const name = type === "file" ? "sample-link.csv" : "linked-reports";
  const link = join(dir, name);
  return {
    file,
    requested: type === "file" ? name : name + "/sample.csv",
    create: () => symlinkSync(type === "file" ? file : reports, link, type),
    remove: () => (type === "file" ? unlinkSync(link) : rmdirSync(link)),
  };
}

function workspaceLinkSkipReason(type: WorkspaceLinkType): string | undefined {
  if (type === "junction" && process.platform !== "win32") return "requires Windows";

  const dir = mkdtempSync(join(tmpdir(), "lumen-data-link-check-"));
  try {
    const fixture = workspaceLinkFixture(dir, type);
    try {
      fixture.create();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code && ["EPERM", "EACCES", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(code)) {
        return "link creation unavailable (" + code + ")";
      }
      throw error;
    }
    fixture.remove();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// All refusal fixtures are disposable and contain only synthetic data.
function boundaryFixture() {
  const parent = workspace();
  const dir = join(parent, "project");
  const sibling = join(parent, "project-next");
  mkdirSync(dir);
  mkdirSync(sibling);
  const csv = join(sibling, "sample.csv");
  const note = join(sibling, "note.txt");
  writeFileSync(csv, "value\n42\n");
  writeFileSync(note, "synthetic note\n");
  return { dir, sibling, csv, note };
}

async function expectDataRefusal(dir: string, requested: string, reason: RegExp) {
  const app = createServer({ host: "127.0.0.1", port: 0, statePath: null, cwd: dir });
  try {
    const url = app.url + "/api/data?path=" + encodeURIComponent(requested);
    const response = await fetch(url);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      error: expect.stringMatching(reason),
    });
  } finally {
    app.stop();
  }
}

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

describe("resolveDataPathPolicy", () => {
  test("refuses paths outside the workspace before resolving the requested file", () => {
    const root = "/work/project";
    const lookup = mock((path: string) => path);
    for (const path of [
      "../other/sample.csv",
      "/work/project-next/sample.csv",
      "/work/Project/sample.csv",
    ]) {
      expect(() => resolveDataPathPolicy(root, path, posix, lookup)).toThrow(
        /outside the working directory/,
      );
    }
    expect(lookup.mock.calls).toEqual([[root], [root], [root]]);
  });

  test("refuses a requested path without an approved extension before looking it up", () => {
    const lookup = mock((path: string) => path);
    expect(() =>
      resolveDataPathPolicy("/work/project", "reports.csv/notes", posix, lookup),
    ).toThrow(/only .* files/);
    expect(lookup).not.toHaveBeenCalled();
  });

  test("checks the resolved target of a symlink or directory junction", () => {
    const root = "/work/project";
    const lookup = (path: string) =>
      path === root ? root : "/work/project-next/sample.csv";
    expect(() => resolveDataPathPolicy(root, "sample.csv", posix, lookup)).toThrow(
      /outside the working directory/,
    );

    const windowsRoot = "C:\\Work\\Project";
    const windowsLookup = (path: string) =>
      path === windowsRoot ? windowsRoot : "C:\\Work\\Project-next\\reports\\sample.csv";
    expect(() =>
      resolveDataPathPolicy(windowsRoot, "reports/sample.csv", win32, windowsLookup),
    ).toThrow(/outside the working directory/);
  });

  test("requires an approved extension on the resolved target too", () => {
    const root = "/work/project";
    const lookup = (path: string) => (path === root ? root : root + "/reports/notes.txt");
    expect(() => resolveDataPathPolicy(root, "sample.csv", posix, lookup)).toThrow(
      /only .* files/,
    );
  });

  test("accepts an in-workspace target with its own approved extension", () => {
    const root = "/work/project";
    const target = root + "/reports/sample.json";
    const lookup = (path: string) => (path === root ? root : target);
    expect(resolveDataPathPolicy(root, "sample.csv", posix, lookup)).toBe(target);
  });

  test("keeps absolute workspace paths usable when the configured root has an alias", () => {
    const root = "/work/project";
    const alias = "/work/current";
    const target = root + "/reports/sample.csv";
    const lookup = (path: string) => (path === alias ? root : target);
    expect(resolveDataPathPolicy(alias, alias + "/reports/sample.csv", posix, lookup)).toBe(
      target,
    );
  });

  test("accepts Windows separators and requested casing with a matching canonical target", () => {
    const root = "C:\\Work\\Project";
    const target = "c:\\Work\\Project\\reports\\Sample.CSV";
    const lookup = (path: string) => (path === root ? root : target);
    expect(
      resolveDataPathPolicy(root, "c:/work/PROJECT/reports\\sample.csv", win32, lookup),
    ).toBe(target);
    expect(resolveDataPathPolicy(root, "reports\\sample.csv", win32, lookup)).toBe(target);
  });

  test("retains Windows canonical component casing in the containment decision", () => {
    const root = "C:\\Work\\Project";
    const lookup = (path: string) =>
      path === root ? root : "C:\\Work\\project\\sample.csv";
    expect(() => resolveDataPathPolicy(root, "sample.csv", win32, lookup)).toThrow(
      /outside the working directory/,
    );
  });

  test("rejects Windows volume and share mismatches before resolving the requested file", () => {
    const driveRoot = "C:\\Work\\Project";
    const shareRoot = "\\\\files\\team\\project";
    const lookup = mock((path: string) => path);

    expect(() =>
      resolveDataPathPolicy(driveRoot, "D:\\Work\\Project\\sample.csv", win32, lookup),
    ).toThrow(/outside the working directory/);
    expect(() =>
      resolveDataPathPolicy(
        shareRoot,
        "\\\\files\\other\\project\\sample.csv",
        win32,
        lookup,
      ),
    ).toThrow(/outside the working directory/);
    expect(lookup.mock.calls).toEqual([[driveRoot], [shareRoot]]);
  });

  test("accepts fully qualified Windows paths on the same UNC share", () => {
    const root = "\\\\files\\team\\project";
    const target = root + "\\reports\\sample.csv";
    const lookup = (path: string) => (path === root ? root : target);
    expect(
      resolveDataPathPolicy(root, "//files/team/project/reports/sample.csv", win32, lookup),
    ).toBe(target);
  });

  test("refuses ambiguous Windows names before filesystem lookup", () => {
    const lookup = mock((path: string) => path);
    for (const name of [
      "C:sample.csv",
      "\\reports\\sample.csv",
      "\\\\?\\C:\\Work\\Project\\sample.csv",
      "sample.csv:metadata",
      "reports.\\sample.csv",
      "sample.csv ",
      "CON.csv",
    ]) {
      expect(() => resolveDataPathPolicy("C:\\Work\\Project", name, win32, lookup)).toThrow(
        /invalid Windows path/,
      );
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  test("fails closed when the resolver cannot identify the root or target", () => {
    const root = "/work/project";
    const unavailable = () => {
      throw new Error("lookup unavailable");
    };
    expect(() => resolveDataPathPolicy(root, "sample.csv", posix, unavailable)).toThrow(
      DataError,
    );
    const lookup = (path: string) => (path === root ? root : unavailable());
    expect(() => resolveDataPathPolicy(root, "sample.csv", posix, lookup)).toThrow(
      /no such file/,
    );
  });
});

describe("resolveDataPath", () => {
  test("resolves a relative path inside the workspace", () => {
    const dir = workspace();
    mkdirSync(join(dir, "Reports"));
    const file = join(dir, "Reports", "Sample.CSV");
    writeFileSync(file, "a\n1\n");
    const expected = realpathSync.native(file);
    expect(resolveDataPath(dir, "Reports/Sample.CSV")).toBe(expected);
    expect(resolveDataPath(dir, "./Reports/Sample.CSV")).toBe(expected);
    expect(resolveDataPath(dir, file)).toBe(expected);
    if (process.platform === "win32") {
      expect(resolveDataPath(dir, "reports\\sample.csv")).toBe(expected);
      expect(resolveDataPath(dir, file.toLowerCase())).toBe(expected);
    }
  });

  for (const [type, label] of [
    ["file", "file symlink"],
    ["junction", "directory junction"],
  ] as const) {
    const skipReason = workspaceLinkSkipReason(type);
    const title = "reads approved data through a real in-workspace " + label;
    test.skipIf(skipReason !== undefined)(
      skipReason ? title + " — " + skipReason : title,
      () => {
        const dir = workspace();
        const fixture = workspaceLinkFixture(dir, type);
        fixture.create();
        try {
          expect(readData(dir, fixture.requested)).toEqual({
            path: realpathSync.native(fixture.file),
            columns: ["value"],
            rows: [[7]],
            truncated: false,
          });
        } finally {
          fixture.remove();
        }
      },
    );
  }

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

describe("real filesystem and HTTP data refusals", () => {
  const outsideReason = /outside the working directory/;
  const extensionReason = /only .* files can be read/;

  test("refuses relative and absolute paths to a synthetic sibling workspace", async () => {
    const { dir, csv, note } = boundaryFixture();
    const paths = ["../project-next/sample.csv", csv];
    if (process.platform === "win32") paths.push("..\\project-next\\sample.csv");

    for (const requested of paths) {
      expect(() => resolveDataPath(dir, requested)).toThrow(outsideReason);
      await expectDataRefusal(dir, requested, outsideReason);
    }

    expect(() => resolveDataPath(dir, note)).toThrow(extensionReason);
    await expectDataRefusal(dir, note, extensionReason);
  });

  for (const [type, label] of [
    ["file", "file symlink"],
    ["junction", "directory junction"],
  ] as const) {
    const skipReason = workspaceLinkSkipReason(type);
    const title = "refuses a real " + label + " to a synthetic sibling workspace";
    test.skipIf(skipReason !== undefined)(
      skipReason ? title + " — " + skipReason : title,
      async () => {
        const { dir, sibling, csv } = boundaryFixture();
        const name = type === "file" ? "sample-link.csv" : "linked-reports";
        const link = join(dir, name);
        const requested = type === "file" ? name : name + "/sample.csv";
        symlinkSync(type === "file" ? csv : sibling, link, type);
        try {
          expect(() => resolveDataPath(dir, requested)).toThrow(outsideReason);
          await expectDataRefusal(dir, requested, outsideReason);
        } finally {
          if (type === "file") unlinkSync(link);
          else rmdirSync(link);
        }
      },
    );
  }

  const skipReason = workspaceLinkSkipReason("file");
  const title = "refuses a real in-workspace file symlink to a disallowed extension";
  test.skipIf(skipReason !== undefined)(
    skipReason ? title + " — " + skipReason : title,
    async () => {
      const dir = workspace();
      const note = join(dir, "note.txt");
      const link = join(dir, "sample-link.csv");
      writeFileSync(note, "synthetic note\n");
      symlinkSync(note, link, "file");
      try {
        expect(() => resolveDataPath(dir, "sample-link.csv")).toThrow(extensionReason);
        await expectDataRefusal(dir, "sample-link.csv", extensionReason);
      } finally {
        unlinkSync(link);
      }
    },
  );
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
  test("serves nested data requested by Table and reports missing input", async () => {
    const dir = workspace();
    mkdirSync(join(dir, "reports"));
    const file = join(dir, "reports", "run sample.csv");
    writeFileSync(file, "name,ms\nparse,12\n");
    const app = createServer({ host: "127.0.0.1", port: 0, statePath: null, cwd: dir });
    try {
      const get = async (path: string) => {
        const res = await fetch(`${app.url}/api/data?path=${encodeURIComponent(path)}`);
        return { status: res.status, body: (await res.json()) as any };
      };

      const paths = ["reports/run sample.csv", file];
      if (process.platform === "win32") paths.push("reports\\run sample.csv");
      for (const path of paths) {
        const ok = await get(path);
        expect(ok.status).toBe(200);
        expect(ok.body).toEqual({
          ok: true,
          columns: ["name", "ms"],
          rows: [["parse", 12]],
          truncated: false,
          path: realpathSync.native(file),
        });
      }

      for (const missing of ["reports/ghost.csv", ""]) {
        const res = await get(missing);
        expect(res.status).toBe(400);
        expect(res.body.ok).toBe(false);
        expect(res.body.error.length).toBeGreaterThan(0);
      }
    } finally {
      app.stop();
    }
  });

  test("returns an extension refusal for an existing unapproved workspace file", async () => {
    const dir = workspace();
    writeFileSync(join(dir, "notes.txt"), "synthetic workspace note\n");
    const app = createServer({ host: "127.0.0.1", port: 0, statePath: null, cwd: dir });
    try {
      const response = await fetch(app.url + "/api/data?path=notes.txt");
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        ok: false,
        error: expect.stringMatching(/only .* files can be read/),
      });
    } finally {
      app.stop();
    }
  });
});
