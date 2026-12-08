import { readFileSync, realpathSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";

/**
 * Reading a data file so the agent does not have to transcribe it.
 *
 * A 200-row benchmark inlined into a `render_ui` call costs tokens twice — once
 * to write, once every time the view is re-rendered — and every row is a chance
 * to mistype a number that the human will then read as fact. Pointing at the
 * file the numbers already live in is cheaper and truthful.
 *
 * The file is read by the server, which means this is a way to read files
 * through lumen, so it is deliberately narrow: inside the working directory,
 * a short list of data extensions, and a size cap. Nothing else is reachable.
 */

/** Extensions we know how to turn into rows. Anything else is refused. */
const READABLE = new Set([".csv", ".tsv", ".json", ".jsonl", ".ndjson"]);

/** A generous ceiling for "a data file", and a firm one for "a whole disk". */
export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_ROWS = 5000;

export class DataError extends Error {}

type PathStyle = typeof posix;

function validateWindowsPath(path: string): void {
  const normalized = path.replaceAll("/", "\\");
  const { root } = win32.parse(normalized);
  const driveRoot = /^[a-z]:\\$/i.test(root);
  const uncRoot = /^\\\\[^\\]+\\[^\\]+\\?$/.test(root);
  if (root && !driveRoot && !uncRoot) throw new DataError("invalid Windows path");

  const parts = normalized.slice(driveRoot ? root.length : uncRoot ? 2 : 0).split("\\");
  for (const [index, part] of parts.entries()) {
    // UNC server and share names cannot be dot components.
    if (!(uncRoot && index < 2) && (part === "" || part === "." || part === "..")) continue;
    if (
      /[<>:"|?*]/.test(part) ||
      [...part].some((character) => character.charCodeAt(0) < 32) ||
      /[. ]$/.test(part) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(part)
    ) {
      throw new DataError("invalid Windows path");
    }
  }
}

function requireDataExtension(paths: PathStyle, path: string): void {
  const name = paths.basename(path);
  const dot = name.lastIndexOf(".");
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : "";
  if (!READABLE.has(extension)) {
    throw new DataError("only " + [...READABLE].join(", ") + " files can be read");
  }
}

function containsRequestedPath(paths: PathStyle, root: string, path: string): boolean {
  const relative = paths.relative(root, path);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(".." + paths.sep) &&
    !paths.isAbsolute(relative)
  );
}

function canonicalSpelling(paths: PathStyle, path: string): string {
  const normalized = paths.normalize(path);
  // A drive letter is case-insensitive even on a case-sensitive Windows volume.
  if (paths === win32 && /^[a-z]:/i.test(normalized)) {
    return normalized[0]!.toUpperCase() + normalized.slice(1);
  }
  return normalized;
}

/** Check the workspace policy before inspecting or opening a data file. */
export function resolveDataPathPolicy(
  cwd: string,
  requested: string,
  paths: PathStyle,
  realpath: (path: string) => string,
): string {
  if (!requested?.trim()) throw new DataError("no path given");
  if (requested.includes("\0")) throw new DataError("invalid path");
  if (paths === win32) validateWindowsPath(requested);
  requireDataExtension(paths, requested);

  const workspace = paths.resolve(cwd);
  let root: string;
  try {
    root = realpath(workspace);
  } catch {
    throw new DataError("working directory could not be resolved");
  }
  if (paths === win32) validateWindowsPath(root);
  if (!paths.isAbsolute(root)) throw new DataError("invalid working directory");

  const candidate = paths.resolve(root, requested);
  if (
    !containsRequestedPath(paths, root, candidate) &&
    !containsRequestedPath(paths, workspace, candidate)
  ) {
    throw new DataError("path is outside the working directory");
  }

  let real: string;
  try {
    real = realpath(candidate);
  } catch {
    throw new DataError("no such file: " + requested);
  }

  if (paths === win32) validateWindowsPath(real);
  const canonicalRoot = canonicalSpelling(paths, root);
  const canonicalPath = canonicalSpelling(paths, real);
  const prefix = canonicalRoot.endsWith(paths.sep)
    ? canonicalRoot
    : canonicalRoot + paths.sep;
  // Native realpath gives the on-disk spelling. Keep that case to distinguish
  // directories on Windows filesystems that support case-sensitive lookup.
  if (
    !paths.isAbsolute(real) ||
    canonicalPath === canonicalRoot ||
    !canonicalPath.startsWith(prefix)
  ) {
    throw new DataError("path is outside the working directory");
  }
  requireDataExtension(paths, real);
  return real;
}

/** The absolute path to read, after checking both requested and resolved paths. */
export function resolveDataPath(cwd: string, requested: string): string {
  const paths = process.platform === "win32" ? win32 : posix;
  const real = resolveDataPathPolicy(cwd, requested, paths, realpathSync.native);
  const stat = statSync(real);
  if (!stat.isFile()) throw new DataError("not a file");
  if (stat.size > MAX_BYTES) {
    throw new DataError(`file is larger than ${Math.round(MAX_BYTES / 1024 / 1024)}MB`);
  }
  return real;
}

/**
 * Split one delimited line, honouring quoted fields.
 *
 * Real CSV has commas and newlines inside quotes; splitting on the delimiter
 * would shred a column of prose into nonsense, silently.
 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        // A doubled quote inside a quoted field is one literal quote.
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || (r[0] ?? "") !== "");
}

export type DataSet = {
  columns: string[];
  rows: Array<Array<string | number>>;
  truncated: boolean;
  path: string;
};

/** Rows out of a record: the union of every object's keys, in first-seen order. */
function fromRecords(records: Array<Record<string, unknown>>): {
  columns: string[];
  rows: Array<Array<string | number>>;
} {
  const columns: string[] = [];
  for (const r of records) {
    for (const k of Object.keys(r ?? {})) if (!columns.includes(k)) columns.push(k);
  }
  const rows = records.map((r) =>
    columns.map((c) => {
      const v = (r ?? {})[c];
      if (v === null || v === undefined) return "";
      return typeof v === "number" || typeof v === "string" ? v : JSON.stringify(v);
    }),
  );
  return { columns, rows };
}

/** Read a data file into columns and rows, however it happens to be spelled. */
export function readData(cwd: string, requested: string, maxRows = MAX_ROWS): DataSet {
  const path = resolveDataPath(cwd, requested);
  const text = readFileSync(path, "utf8");
  const lower = path.toLowerCase();

  let columns: string[] = [];
  let rows: Array<Array<string | number>> = [];

  if (lower.endsWith(".json")) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      throw new DataError(`not valid JSON: ${(e as Error).message}`);
    }
    const list = Array.isArray(value)
      ? value
      : // A common shape: { rows: [...] } / { data: [...] } / { items: [...] }
        ((value as any)?.rows ?? (value as any)?.data ?? (value as any)?.items);
    if (!Array.isArray(list)) {
      throw new DataError(
        "expected an array of objects, or { rows | data | items: [...] }",
      );
    }
    ({ columns, rows } = fromRecords(list as Array<Record<string, unknown>>));
  } else if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) {
    const records = text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l, i) => {
        try {
          return JSON.parse(l);
        } catch {
          throw new DataError(`line ${i + 1} is not valid JSON`);
        }
      });
    ({ columns, rows } = fromRecords(records));
  } else {
    const table = parseDelimited(text, lower.endsWith(".tsv") ? "\t" : ",");
    columns = table[0] ?? [];
    // Numbers arrive as text from a delimited file; keep them numbers so the
    // table can sort and right-align them.
    rows = table.slice(1).map((r) =>
      r.map((cell) => {
        const t = cell.trim();
        return t !== "" && Number.isFinite(Number(t)) ? Number(t) : cell;
      }),
    );
  }

  const truncated = rows.length > maxRows;
  return { columns, rows: truncated ? rows.slice(0, maxRows) : rows, truncated, path };
}
