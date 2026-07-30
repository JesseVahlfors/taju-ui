import React from "react";
import { z } from "zod";
import { defineComponent } from "@openuidev/react-lang";
import { highlight } from "./highlight";
import { EditorLink } from "./editor";

/**
 * Components for what a coding agent actually has to show: a patch it wrote,
 * the files it touched, a command it ran, and where it is in its own plan.
 */

type R = { props: any; renderNode: (v: unknown) => React.ReactNode };

/* -------------------------------------------------------------------- diff */

type DiffLine = {
  kind: "add" | "del" | "context" | "hunk" | "meta";
  text: string;
  oldNo: number | null;
  newNo: number | null;
};

/**
 * Parse a unified diff into displayable lines, tracking the old/new line
 * numbers across hunks. Anything it does not recognise is shown verbatim as
 * meta, so a malformed patch still renders as the text the agent sent.
 */
export function parseUnifiedDiff(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  if (!patch) return out;
  let oldNo = 0;
  let newNo = 0;

  for (const text of patch.replace(/\n$/, "").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      out.push({ kind: "hunk", text, oldNo: null, newNo: null });
    } else if (
      /^(diff --git |index |--- |\+\+\+ |new file|deleted file|similarity|rename |Binary )/.test(
        text,
      )
    ) {
      out.push({ kind: "meta", text, oldNo: null, newNo: null });
    } else if (text.startsWith("+")) {
      out.push({ kind: "add", text: text.slice(1), oldNo: null, newNo: newNo++ });
    } else if (text.startsWith("-")) {
      out.push({ kind: "del", text: text.slice(1), oldNo: oldNo++, newNo: null });
    } else if (text.startsWith("\\")) {
      out.push({ kind: "meta", text, oldNo: null, newNo: null });
    } else {
      const body = text.startsWith(" ") ? text.slice(1) : text;
      out.push({ kind: "context", text: body, oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return out;
}

const DIFF_ROW: Record<DiffLine["kind"], string> = {
  add: "bg-emerald-500/10 text-emerald-200",
  del: "bg-rose-500/10 text-rose-200",
  context: "text-slate-300",
  hunk: "bg-slate-800 text-slate-400",
  meta: "text-slate-500",
};
const SIGIL: Record<DiffLine["kind"], string> = {
  add: "+",
  del: "−",
  context: " ",
  hunk: "",
  meta: "",
};

const Diff = defineComponent({
  name: "Diff",
  description:
    "A unified diff, syntax-coloured with +/− gutters and line numbers. `patch` is the raw output of `git diff` / `diff -u` (hunk headers included). Use it to show the human exactly what a change does.",
  props: z.object({
    patch: z.string().describe("A unified diff, e.g. the output of `git diff`"),
    filename: z.string().optional().describe("Shown as the header"),
    language: z.string().optional().describe("For syntax colouring the code"),
  }),
  component: ({ props }: R) => {
    const lines = parseUnifiedDiff(props.patch ?? "");
    const adds = lines.filter((l) => l.kind === "add").length;
    const dels = lines.filter((l) => l.kind === "del").length;
    return (
      <div className="overflow-hidden rounded-xl ring-1 ring-white/10">
        <div className="flex items-center justify-between gap-3 bg-slate-800 px-4 py-1.5">
          <span className="truncate font-mono text-xs text-slate-300">
            {props.filename ? <EditorLink path={props.filename} /> : "diff"}
          </span>
          <span className="shrink-0 font-mono text-xs">
            <span className="text-emerald-400">+{adds}</span>{" "}
            <span className="text-rose-400">−{dels}</span>
          </span>
        </div>
        <div className="overflow-x-auto bg-slate-900 py-1 font-mono text-sm leading-relaxed">
          {lines.map((l, i) => (
            <div key={i} className={`flex ${DIFF_ROW[l.kind]}`}>
              <span className="w-10 shrink-0 select-none pr-2 text-right text-xs text-slate-600">
                {l.oldNo ?? ""}
              </span>
              <span className="w-10 shrink-0 select-none pr-2 text-right text-xs text-slate-600">
                {l.newNo ?? ""}
              </span>
              <span className="w-4 shrink-0 select-none text-center">{SIGIL[l.kind]}</span>
              <span className="whitespace-pre pr-4">
                {l.kind === "hunk" || l.kind === "meta"
                  ? l.text
                  : highlight(l.text, props.language)}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  },
});

/* ---------------------------------------------------------------- filetree */

type TreeNode = {
  name: string;
  /** Full path from the root, so a leaf can be handed to the editor. */
  path: string;
  status?: string;
  children: Map<string, TreeNode>;
};

/** Fold `a/b/c.ts` paths into a nested tree; a status marks the leaf only. */
export function buildTree(items: Array<{ path: string; status?: string }>): TreeNode {
  const root: TreeNode = { name: "", path: "", children: new Map() };
  for (const { path, status } of items) {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((name, i) => {
      let next = node.children.get(name);
      if (!next) {
        next = { name, path: parts.slice(0, i + 1).join("/"), children: new Map() };
        node.children.set(name, next);
      }
      if (i === parts.length - 1 && status) next.status = status;
      node = next;
    });
  }
  return root;
}

const STATUS_MARK: Record<string, { mark: string; cls: string }> = {
  added: { mark: "A", cls: "text-emerald-600 dark:text-emerald-400" },
  modified: { mark: "M", cls: "text-amber-600 dark:text-amber-400" },
  removed: { mark: "D", cls: "text-rose-600 dark:text-rose-400" },
  renamed: { mark: "R", cls: "text-sky-600 dark:text-sky-400" },
};

function TreeRows({ node, depth }: { node: TreeNode; depth: number }) {
  // Directories before files, each alphabetical — the order a file browser uses.
  const kids = [...node.children.values()].sort((a, b) => {
    const aDir = a.children.size > 0;
    const bDir = b.children.size > 0;
    if (aDir !== bDir) return aDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return (
    <>
      {kids.map((kid) => {
        const isDir = kid.children.size > 0;
        const status = kid.status ? STATUS_MARK[kid.status] : undefined;
        return (
          <React.Fragment key={kid.name}>
            <div
              className="flex items-center gap-2 rounded px-2 py-0.5 font-mono text-sm hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
              style={{ paddingLeft: 8 + depth * 16 }}
            >
              <span aria-hidden className="text-slate-400">
                {isDir ? "📁" : "📄"}
              </span>
              {isDir ? (
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {kid.name}
                </span>
              ) : (
                <EditorLink path={kid.path} className="text-slate-600 dark:text-slate-300">
                  {kid.name}
                </EditorLink>
              )}
              {status && (
                <span className={`ml-auto text-xs font-bold ${status.cls}`}>
                  {status.mark}
                </span>
              )}
            </div>
            {isDir && <TreeRows node={kid} depth={depth + 1} />}
          </React.Fragment>
        );
      })}
    </>
  );
}

const FileTree = defineComponent({
  name: "FileTree",
  description:
    "A file tree built from a flat list of paths. `items` is an array of { path, status? } where status is added|modified|removed|renamed and marks the file A/M/D/R. Use it to show which files a change touches.",
  props: z.object({
    items: z
      .array(
        z.object({
          path: z.string().describe('e.g. "src/lib/components.tsx"'),
          status: z.enum(["added", "modified", "removed", "renamed"]).optional(),
        }),
      )
      .describe("Array of { path, status? }"),
    title: z.string().optional(),
  }),
  component: ({ props }: R) => (
    <div className="rounded-xl border border-black/10 bg-white p-2 dark:border-white/10 dark:bg-slate-900">
      {props.title && (
        <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
          {props.title}
        </p>
      )}
      <TreeRows node={buildTree(props.items ?? [])} depth={0} />
    </div>
  ),
});

/* ---------------------------------------------------------------- terminal */

const Terminal = defineComponent({
  name: "Terminal",
  description:
    "A terminal transcript: the command you ran and its output, in a monospaced window. Set `exitCode` to show pass/fail.",
  props: z.object({
    output: z.string().describe("Captured stdout/stderr"),
    command: z.string().optional().describe("The command that produced it"),
    exitCode: z.number().optional().describe("0 renders green, non-zero red"),
  }),
  component: ({ props }: R) => {
    const code = props.exitCode;
    const failed = typeof code === "number" && code !== 0;
    return (
      <div className="overflow-hidden rounded-xl ring-1 ring-white/10">
        <div className="flex items-center gap-2 bg-slate-800 px-4 py-2">
          <span className="flex gap-1.5" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
          </span>
          {typeof code === "number" && (
            <span
              className={`ml-auto font-mono text-xs ${failed ? "text-rose-400" : "text-emerald-400"}`}
            >
              exit {code}
            </span>
          )}
        </div>
        <div className="overflow-x-auto bg-slate-900 p-4 font-mono text-sm leading-relaxed">
          {props.command && (
            <div className="mb-1 flex gap-2">
              <span className="select-none text-emerald-400">$</span>
              <span className="whitespace-pre-wrap text-slate-100">{props.command}</span>
            </div>
          )}
          <pre className="whitespace-pre-wrap break-words text-slate-400">
            {props.output}
          </pre>
        </div>
      </div>
    );
  },
});

/* ------------------------------------------------------------------- steps */

const Steps = defineComponent({
  name: "Steps",
  description:
    "A numbered plan with per-step state. `items` is an array of { title, status?, description? } where status is done|current|pending. Use it to show the human where you are in a multi-step task.",
  props: z.object({
    items: z.array(
      z.object({
        title: z.string(),
        status: z.enum(["done", "current", "pending"]).optional(),
        description: z.string().optional(),
      }),
    ),
    title: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const items = props.items ?? [];
    return (
      <div className="flex flex-col gap-3">
        {props.title && (
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">
            {props.title}
          </h3>
        )}
        <ol className="flex flex-col">
          {items.map((it: any, i: number) => {
            const status = it.status ?? "pending";
            const done = status === "done";
            const current = status === "current";
            const last = i === items.length - 1;
            return (
              <li key={i} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                      done
                        ? "bg-emerald-500 text-white"
                        : current
                          ? "bg-indigo-600 text-white ring-4 ring-indigo-500/20"
                          : "bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400"
                    }`}
                  >
                    {done ? "✓" : i + 1}
                  </span>
                  {!last && (
                    <span
                      className={`w-px flex-1 ${done ? "bg-emerald-500/40" : "bg-black/10 dark:bg-white/10"}`}
                    />
                  )}
                </div>
                <div className={last ? "pb-0" : "pb-5"}>
                  <p
                    className={`font-medium ${
                      current
                        ? "text-slate-900 dark:text-slate-50"
                        : done
                          ? "text-slate-600 dark:text-slate-400"
                          : "text-slate-500 dark:text-slate-500"
                    }`}
                  >
                    {it.title}
                  </p>
                  {it.description && (
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      {it.description}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    );
  },
});

/* --------------------------------------------------------------- checklist */

const Checklist = defineComponent({
  name: "Checklist",
  description:
    "A read-only list of checked/unchecked items — `items` is an array of { label, checked?, note? }. For a checkbox the human can toggle and send back, use Checkbox inside a Form instead.",
  props: z.object({
    items: z.array(
      z.object({
        label: z.string(),
        checked: z.boolean().optional(),
        note: z.string().optional(),
      }),
    ),
  }),
  component: ({ props }: R) => (
    <ul className="flex flex-col gap-1.5">
      {(props.items ?? []).map((it: any, i: number) => (
        <li key={i} className="flex items-baseline gap-2.5 text-sm">
          <span
            aria-hidden
            className={
              it.checked
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-300 dark:text-slate-600"
            }
          >
            {it.checked ? "☑" : "☐"}
          </span>
          <span
            className={
              it.checked
                ? "text-slate-400 line-through dark:text-slate-500"
                : "text-slate-700 dark:text-slate-300"
            }
          >
            {it.label}
          </span>
          {it.note && <span className="text-xs text-slate-400">— {it.note}</span>}
        </li>
      ))}
    </ul>
  ),
});

/* -------------------------------------------------------- annotated code */

/**
 * Code with the explanation attached to the line it is about.
 *
 * `Code` + a `Markdown` paragraph underneath makes the human do the join
 * themselves — read "the retry in the loop body" and then go hunt for the loop.
 * Here the note sits under its own line, the way a review comment does.
 */
const AnnotatedCode = defineComponent({
  name: "AnnotatedCode",
  description:
    "A code block with a note pinned to individual lines — the review-comment layout. `notes` is an array of { line, note, tone? } where `line` is 1-based within `code` (or counts from `startLine` when the snippet comes from the middle of a file). Prefer this over Code + prose whenever the explanation is about specific lines.",
  props: z.object({
    code: z.string().describe("The snippet"),
    notes: z
      .array(
        z.object({
          line: z.number().describe("1-based line this note is about"),
          note: z.string().describe("What to say about it"),
          tone: z
            .enum(["neutral", "info", "success", "warning", "danger"])
            .optional()
            .describe("danger for a bug, success for the fix, info to explain"),
        }),
      )
      .describe("Notes pinned to lines"),
    language: z.string().optional().describe('e.g. "ts", "python"'),
    filename: z.string().optional().describe("Shown as the header"),
    startLine: z
      .number()
      .optional()
      .describe("Line number of the first line, when the snippet starts mid-file"),
  }),
  component: ({ props }: R) => {
    const lines = (props.code ?? "").replace(/\n$/, "").split("\n");
    const start = Number.isFinite(props.startLine) ? Number(props.startLine) : 1;
    const notes = new Map<number, Array<{ note: string; tone?: string }>>();
    for (const n of props.notes ?? []) {
      const at = Number(n?.line);
      if (!Number.isFinite(at)) continue;
      notes.set(at, [...(notes.get(at) ?? []), { note: n.note, tone: n.tone }]);
    }
    // A note past the end of the snippet would silently vanish; show it instead.
    const stray = [...notes.keys()].filter((l) => l < start || l >= start + lines.length);

    return (
      <div className="overflow-hidden rounded-lg ring-1 ring-white/10">
        {(props.filename || props.language) && (
          <div className="flex items-center justify-between bg-slate-800 px-4 py-1.5 font-mono text-xs text-slate-400">
            <span className="truncate">{props.filename ?? props.language}</span>
            {props.filename && props.language && (
              <span className="shrink-0 text-slate-500">{props.language}</span>
            )}
          </div>
        )}
        <div className="overflow-x-auto bg-slate-900 py-2 font-mono text-sm leading-relaxed text-slate-100">
          {lines.map((line: string, i: number) => {
            const no = start + i;
            const mine = notes.get(no) ?? [];
            return (
              <div key={i}>
                <div className={`flex ${mine.length ? "bg-indigo-500/10" : ""}`}>
                  <span className="w-12 shrink-0 select-none pr-4 text-right text-xs text-slate-600">
                    {no}
                  </span>
                  <span className="whitespace-pre pr-4">
                    {highlight(line, props.language)}
                  </span>
                </div>
                {mine.map((n, j) => (
                  <div key={j} className="flex">
                    <span className="w-12 shrink-0 select-none pr-4 text-right text-slate-600">
                      {NOTE_ICON[n.tone ?? "info"] ?? "▸"}
                    </span>
                    <span
                      className={`my-0.5 mr-4 rounded-md border-l-2 px-3 py-1.5 font-sans text-xs ${
                        NOTE_TONE[n.tone ?? "info"] ?? NOTE_TONE.info
                      }`}
                    >
                      {n.note}
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        {stray.length > 0 && (
          <p className="bg-slate-800 px-4 py-1.5 text-xs text-rose-400">
            {stray.length} note(s) point at lines outside this snippet: {stray.join(", ")}
          </p>
        )}
      </div>
    );
  },
});

const NOTE_TONE: Record<string, string> = {
  neutral: "border-slate-500 bg-slate-800 text-slate-300",
  info: "border-sky-400 bg-sky-500/10 text-sky-200",
  success: "border-emerald-400 bg-emerald-500/10 text-emerald-200",
  warning: "border-amber-400 bg-amber-500/10 text-amber-200",
  danger: "border-rose-400 bg-rose-500/10 text-rose-200",
};
const NOTE_ICON: Record<string, string> = {
  neutral: "▸",
  info: "▸",
  success: "✓",
  warning: "!",
  danger: "✕",
};

/* ------------------------------------------------------------- stack trace */

/**
 * A stack trace pasted into `Terminal` is a wall of monospace in which the two
 * frames that matter are indistinguishable from the thirty that do not. Here the
 * library frames fold away by default and what is left is the path through the
 * human's own code.
 */
const StackTrace = defineComponent({
  name: "StackTrace",
  description:
    "An error and the frames that led to it. `frames` is an array of { function?, file?, line?, column?, vendor? } ordered innermost-first; mark `vendor: true` on library frames and they collapse behind a toggle, leaving the human's own code visible. Prefer this over pasting a raw trace into `Terminal`.",
  props: z.object({
    frames: z
      .array(
        z.object({
          function: z.string().optional().describe("Function or method name"),
          file: z.string().optional().describe("Path, e.g. src/server/app.ts"),
          line: z.number().optional(),
          column: z.number().optional(),
          vendor: z
            .boolean()
            .optional()
            .describe("True for node_modules / stdlib frames — collapsed by default"),
        }),
      )
      .describe("Frames, innermost (where it threw) first"),
    message: z.string().optional().describe("The error message"),
    kind: z.string().optional().describe('Error class, e.g. "TypeError"'),
  }),
  component: ({ props }: R) => {
    const frames: Array<{
      function?: string;
      file?: string;
      line?: number;
      column?: number;
      vendor?: boolean;
    }> = props.frames ?? [];
    const [showVendor, setShowVendor] = React.useState(false);
    const hidden = frames.filter((f) => f.vendor).length;
    const shown = showVendor ? frames : frames.filter((f) => !f.vendor);

    return (
      <div className="overflow-hidden rounded-xl ring-1 ring-white/10">
        {(props.kind || props.message) && (
          <div className="bg-rose-950/60 px-4 py-2">
            {props.kind && (
              <span className="font-mono text-sm font-semibold text-rose-300">
                {props.kind}
                {props.message ? ": " : ""}
              </span>
            )}
            {props.message && (
              <span className="font-mono text-sm text-rose-200">{props.message}</span>
            )}
          </div>
        )}
        <ol className="bg-slate-900 py-1">
          {shown.map((f, i) => (
            <li
              key={i}
              className={`flex gap-3 px-4 py-1 font-mono text-sm ${
                f.vendor ? "text-slate-500" : "text-slate-200"
              }`}
            >
              <span className="w-6 shrink-0 select-none text-right text-xs text-slate-600">
                {i}
              </span>
              <span className="truncate">
                {f.function ?? "<anonymous>"}
                {f.file && (
                  <span className="text-slate-500">
                    {" — "}
                    <EditorLink path={f.file} line={f.line} column={f.column}>
                      {`${f.file}${f.line != null ? `:${f.line}` : ""}${
                        f.column != null ? `:${f.column}` : ""
                      }`}
                    </EditorLink>
                  </span>
                )}
              </span>
            </li>
          ))}
          {!shown.length && (
            <li className="px-4 py-2 font-mono text-sm text-slate-500">
              every frame is a vendor frame
            </li>
          )}
        </ol>
        {hidden > 0 && (
          <button
            type="button"
            onClick={() => setShowVendor((v) => !v)}
            className="w-full bg-slate-800 px-4 py-1.5 text-left text-xs text-slate-400 hover:text-slate-200"
          >
            {showVendor ? "▾ hide" : `▸ show`} {hidden} library frame
            {hidden === 1 ? "" : "s"}
          </button>
        )}
      </div>
    );
  },
});

/* ---------------------------------------------------------------- diffstat */

const DiffStat = defineComponent({
  name: "DiffStat",
  description:
    "The shape of a change before its contents: `files` is an array of { path, added, removed }, drawn as `git diff --stat` bars. Use it above a `Diff` (or instead of one, when the point is how big the change is and where it lands).",
  props: z.object({
    files: z
      .array(
        z.object({
          path: z.string(),
          added: z.number().optional().describe("Lines added"),
          removed: z.number().optional().describe("Lines removed"),
        }),
      )
      .describe("One entry per file"),
    title: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const files: Array<{ path: string; added?: number; removed?: number }> =
      props.files ?? [];
    const total = (f: { added?: number; removed?: number }) =>
      (f.added ?? 0) + (f.removed ?? 0);
    const widest = Math.max(1, ...files.map(total));
    const adds = files.reduce((n, f) => n + (f.added ?? 0), 0);
    const dels = files.reduce((n, f) => n + (f.removed ?? 0), 0);

    return (
      <div className="flex flex-col gap-2 rounded-xl border border-black/10 p-3 dark:border-white/10">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {props.title ?? `${files.length} file${files.length === 1 ? "" : "s"} changed`}
          </h3>
          <span className="font-mono text-xs">
            <span className="text-emerald-600 dark:text-emerald-400">+{adds}</span>{" "}
            <span className="text-rose-600 dark:text-rose-400">−{dels}</span>
          </span>
        </div>
        {files.map((f, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className="w-1/2 truncate font-mono text-xs text-slate-600 dark:text-slate-300">
              {f.path}
            </span>
            <span className="w-12 shrink-0 text-right font-mono text-xs text-slate-400">
              {total(f)}
            </span>
            {/* One bar, split by ratio — the eye compares files, not absolutes. */}
            <span className="flex h-2 flex-1 gap-px overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <span
                className="bg-emerald-500"
                style={{ width: `${((f.added ?? 0) / widest) * 100}%` }}
              />
              <span
                className="bg-rose-500"
                style={{ width: `${((f.removed ?? 0) / widest) * 100}%` }}
              />
            </span>
          </div>
        ))}
      </div>
    );
  },
});

/* ----------------------------------------------------------------- fileref */

const FileRef = defineComponent({
  name: "FileRef",
  description:
    "A path the human can click to open in their editor at the right line — `path` is repo-relative (or absolute), `line`/`column` optional. Use it inline whenever you name a file you want them to look at. With no editor configured (LUMEN_EDITOR=none) it renders as plain monospace text, so it is always safe to use.",
  props: z.object({
    path: z.string().describe("Repo-relative or absolute path"),
    line: z.number().optional().describe("1-based line to open at"),
    column: z.number().optional(),
    label: z.string().optional().describe("Text to show instead of the path"),
  }),
  component: ({ props }: R) => (
    <EditorLink
      path={props.path}
      line={props.line}
      column={props.column}
      className="font-mono text-sm text-indigo-600 dark:text-indigo-400"
    >
      {props.label ?? `${props.path}${props.line ? `:${props.line}` : ""}`}
    </EditorLink>
  ),
});

export const CODING_COMPONENTS = [
  Diff,
  DiffStat,
  FileTree,
  Terminal,
  Steps,
  Checklist,
  AnnotatedCode,
  StackTrace,
  FileRef,
];
export const CODING_COMPONENT_NAMES = CODING_COMPONENTS.map((c) => c.name);
