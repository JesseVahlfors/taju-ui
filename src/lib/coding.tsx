import React from "react";
import { z } from "zod";
import { defineComponent } from "@openuidev/react-lang";
import { highlight } from "./highlight";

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
            {props.filename ?? "diff"}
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
              <span className="w-4 shrink-0 select-none text-center">
                {SIGIL[l.kind]}
              </span>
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
  status?: string;
  children: Map<string, TreeNode>;
};

/** Fold `a/b/c.ts` paths into a nested tree; a status marks the leaf only. */
export function buildTree(
  items: Array<{ path: string; status?: string }>,
): TreeNode {
  const root: TreeNode = { name: "", children: new Map() };
  for (const { path, status } of items) {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((name, i) => {
      let next = node.children.get(name);
      if (!next) {
        next = { name, children: new Map() };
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
              <span
                className={
                  isDir
                    ? "font-medium text-slate-700 dark:text-slate-200"
                    : "text-slate-600 dark:text-slate-300"
                }
              >
                {kid.name}
              </span>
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
              <span className="whitespace-pre-wrap text-slate-100">
                {props.command}
              </span>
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
          {it.note && (
            <span className="text-xs text-slate-400">— {it.note}</span>
          )}
        </li>
      ))}
    </ul>
  ),
});

export const CODING_COMPONENTS = [Diff, FileTree, Terminal, Steps, Checklist];
export const CODING_COMPONENT_NAMES = CODING_COMPONENTS.map((c) => c.name);
