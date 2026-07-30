import React, { useState } from "react";
import { z } from "zod";
import { defineComponent } from "@openuidev/react-lang";
import { safeHref } from "./href";
import { Markdown } from "./markdown";
import { AreaChart, BarChart, Donut, Gauge, Heatmap, LineChart, Sparkline } from "./charts";
import { INPUT_COMPONENTS, INPUT_COMPONENT_NAMES } from "./inputs";
import { CODING_COMPONENTS, CODING_COMPONENT_NAMES } from "./coding";
import { STATUS_COMPONENTS, STATUS_COMPONENT_NAMES } from "./status";
import { GRAPH_COMPONENTS, GRAPH_COMPONENT_NAMES } from "./graph";
import { highlight } from "./highlight";
import { useRemoteData } from "./data";

// Every component renderer receives { props, renderNode, statementId }.
// `props` are the named props mapped from OpenUI Lang positional args, and
// `renderNode(child)` renders a nested component/element node.
type R = { props: any; renderNode: (v: unknown) => React.ReactNode };

const many = (renderNode: R["renderNode"], children: unknown): React.ReactNode =>
  Array.isArray(children)
    ? children.map((c, i) => <React.Fragment key={i}>{renderNode(c)}</React.Fragment>)
    : null;

const gapClass: Record<string, string> = {
  none: "gap-0",
  sm: "gap-2",
  md: "gap-4",
  lg: "gap-6",
  xl: "gap-8",
};

/* ------------------------------------------------------------------ layout */

const Page = defineComponent({
  name: "Page",
  description:
    "Top-level page wrapper with an optional title and subtitle, followed by its child components. Use as the root for a full view.",
  props: z.object({
    title: z.string().optional().describe("Page title shown as an H1"),
    children: z.array(z.any()).describe("Child components rendered in order"),
    subtitle: z.string().optional().describe("Muted line under the title"),
  }),
  component: ({ props, renderNode }: R) => (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      {props.title && (
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {props.title}
          </h1>
          {props.subtitle && (
            <p className="text-slate-500 dark:text-slate-400">{props.subtitle}</p>
          )}
        </header>
      )}
      {many(renderNode, props.children)}
    </div>
  ),
});

const Stack = defineComponent({
  name: "Stack",
  description:
    "Vertical stack of child components. `gap` controls spacing (none|sm|md|lg|xl).",
  props: z.object({
    children: z.array(z.any()).describe("Child components"),
    gap: z.enum(["none", "sm", "md", "lg", "xl"]).optional(),
  }),
  component: ({ props, renderNode }: R) => (
    <div className={`flex flex-col ${gapClass[props.gap] ?? "gap-4"}`}>
      {many(renderNode, props.children)}
    </div>
  ),
});

const Row = defineComponent({
  name: "Row",
  description:
    "Horizontal row of child components that wraps on small screens. `align` is start|center|end|between.",
  props: z.object({
    children: z.array(z.any()).describe("Child components"),
    gap: z.enum(["none", "sm", "md", "lg", "xl"]).optional(),
    align: z.enum(["start", "center", "end", "between"]).optional(),
  }),
  component: ({ props, renderNode }: R) => {
    const align: Record<string, string> = {
      start: "justify-start",
      center: "justify-center",
      end: "justify-end",
      between: "justify-between",
    };
    return (
      <div
        className={`flex flex-wrap items-center ${gapClass[props.gap] ?? "gap-4"} ${align[props.align] ?? ""}`}
      >
        {many(renderNode, props.children)}
      </div>
    );
  },
});

const Grid = defineComponent({
  name: "Grid",
  description:
    "Responsive grid of child components. `columns` sets the max column count (1-4), collapsing on narrow screens.",
  props: z.object({
    children: z.array(z.any()).describe("Child components"),
    columns: z.number().optional().describe("1-4, default 2"),
  }),
  component: ({ props, renderNode }: R) => {
    // Container-query based, so grids collapse to fewer columns when the
    // available width shrinks (e.g. when the comments panel is open) rather
    // than tracking the viewport.
    const cols: Record<number, string> = {
      1: "",
      2: "@md:grid-cols-2",
      3: "@md:grid-cols-2 @3xl:grid-cols-3",
      4: "@md:grid-cols-2 @3xl:grid-cols-4",
    };
    const c = cols[Math.min(4, Math.max(1, Math.round(props.columns ?? 2)))];
    return (
      <div className={`grid grid-cols-1 gap-4 ${c}`}>
        {many(renderNode, props.children)}
      </div>
    );
  },
});

const Section = defineComponent({
  name: "Section",
  description: "A titled section grouping child components under a heading.",
  props: z.object({
    title: z.string().describe("Section heading"),
    children: z.array(z.any()).describe("Child components"),
    subtitle: z.string().optional(),
  }),
  component: ({ props, renderNode }: R) => (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          {props.title}
        </h2>
        {props.subtitle && (
          <p className="text-sm text-slate-500 dark:text-slate-400">{props.subtitle}</p>
        )}
      </div>
      {many(renderNode, props.children)}
    </section>
  ),
});

const Card = defineComponent({
  name: "Card",
  description:
    "A bordered surface for grouping content, with an optional title/subtitle header and an accent color bar.",
  props: z.object({
    children: z.array(z.any()).describe("Child components inside the card"),
    title: z.string().optional(),
    subtitle: z.string().optional(),
    accent: z.enum(["none", "indigo", "emerald", "amber", "rose", "sky"]).optional(),
  }),
  component: ({ props, renderNode }: R) => {
    const accents: Record<string, string> = {
      none: "",
      indigo: "border-t-4 border-t-indigo-500",
      emerald: "border-t-4 border-t-emerald-500",
      amber: "border-t-4 border-t-amber-500",
      rose: "border-t-4 border-t-rose-500",
      sky: "border-t-4 border-t-sky-500",
    };
    return (
      <div
        className={`rounded-xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-slate-900 ${accents[props.accent] ?? ""}`}
      >
        {(props.title || props.subtitle) && (
          <div className="mb-3">
            {props.title && (
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                {props.title}
              </h3>
            )}
            {props.subtitle && (
              <p className="text-sm text-slate-500 dark:text-slate-400">{props.subtitle}</p>
            )}
          </div>
        )}
        <div className="flex flex-col gap-3">{many(renderNode, props.children)}</div>
      </div>
    );
  },
});

/* -------------------------------------------------------------------- text */

const Heading = defineComponent({
  name: "Heading",
  description: "A heading. `level` 1-4 controls size.",
  props: z.object({
    text: z.string(),
    level: z.number().optional().describe("1-4, default 2"),
  }),
  component: ({ props }: R) => {
    const lvl = Math.min(4, Math.max(1, Math.round(props.level ?? 2)));
    const sizes: Record<number, string> = {
      1: "text-2xl font-bold",
      2: "text-xl font-bold",
      3: "text-lg font-semibold",
      4: "text-base font-semibold",
    };
    return (
      <p className={`${sizes[lvl]} text-slate-900 dark:text-slate-100`}>{props.text}</p>
    );
  },
});

const Text = defineComponent({
  name: "Text",
  description: "A paragraph of plain text. Set `muted` for secondary text.",
  props: z.object({
    text: z.string(),
    muted: z.boolean().optional(),
  }),
  component: ({ props }: R) => (
    <p
      className={`leading-relaxed ${props.muted ? "text-slate-500 dark:text-slate-400" : "text-slate-700 dark:text-slate-300"}`}
    >
      {props.text}
    </p>
  ),
});

const MarkdownC = defineComponent({
  name: "Markdown",
  description:
    "Render Markdown text (headings, lists, code fences, blockquotes, bold/italic/links). Prefer this for any rich prose.",
  props: z.object({
    content: z.string().describe("Markdown source"),
  }),
  component: ({ props }: R) => <Markdown text={props.content ?? ""} />,
});

const Code = defineComponent({
  name: "Code",
  description:
    "A syntax-highlighted code block. Set `filename` to head it, `lineNumbers` to number the lines, and `highlightLines` to call out specific lines (1-based).",
  props: z.object({
    code: z.string(),
    language: z.string().optional().describe('e.g. "ts", "python"'),
    filename: z.string().optional(),
    lineNumbers: z.boolean().optional(),
    highlightLines: z
      .array(z.number())
      .optional()
      .describe("1-based line numbers to emphasize"),
  }),
  component: ({ props }: R) => {
    const code: string = props.code ?? "";
    const header = props.filename ?? props.language;
    const marked = new Set<number>(props.highlightLines ?? []);
    const lines = code.replace(/\n$/, "").split("\n");
    const gutter = props.lineNumbers || marked.size > 0;

    return (
      <div className="overflow-hidden rounded-lg ring-1 ring-white/10">
        {header && (
          <div className="flex items-center justify-between bg-slate-800 px-4 py-1.5 font-mono text-xs text-slate-400">
            <span className="truncate">{header}</span>
            {props.filename && props.language && (
              <span className="shrink-0 text-slate-500">{props.language}</span>
            )}
          </div>
        )}
        <pre className="overflow-x-auto bg-slate-900 py-4 text-sm leading-relaxed text-slate-100">
          <code className="font-mono">
            {gutter ? (
              lines.map((line, i) => (
                <div
                  key={i}
                  className={`flex ${marked.has(i + 1) ? "bg-indigo-500/15" : ""}`}
                >
                  {props.lineNumbers !== false && (
                    <span className="w-12 shrink-0 select-none pr-4 text-right text-slate-600">
                      {i + 1}
                    </span>
                  )}
                  <span className="whitespace-pre pr-4">
                    {highlight(line, props.language)}
                  </span>
                </div>
              ))
            ) : (
              <span className="block px-4 whitespace-pre">
                {highlight(code, props.language)}
              </span>
            )}
          </code>
        </pre>
      </div>
    );
  },
});

const Badge = defineComponent({
  name: "Badge",
  description: "A small status pill. `tone` is neutral|info|success|warning|danger.",
  props: z.object({
    label: z.string(),
    tone: z.enum(["neutral", "info", "success", "warning", "danger"]).optional(),
  }),
  component: ({ props }: R) => {
    const tones: Record<string, string> = {
      neutral: "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
      info: "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
      success:
        "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
      warning: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
      danger: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
    };
    return (
      <span
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[props.tone ?? "neutral"]}`}
      >
        {props.label}
      </span>
    );
  },
});

const Divider = defineComponent({
  name: "Divider",
  description: "A horizontal divider line.",
  props: z.object({}),
  component: () => <hr className="border-black/10 dark:border-white/10" />,
});

/* -------------------------------------------------------------------- data */

const Stat = defineComponent({
  name: "Stat",
  description:
    "A KPI stat card: a label, a big value, and an optional delta with an up|down|flat trend that colors the delta.",
  props: z.object({
    label: z.string(),
    value: z.string(),
    delta: z.string().optional(),
    trend: z.enum(["up", "down", "flat"]).optional(),
  }),
  component: ({ props }: R) => {
    const trendCls: Record<string, string> = {
      up: "text-emerald-600 dark:text-emerald-400",
      down: "text-rose-600 dark:text-rose-400",
      flat: "text-slate-500 dark:text-slate-400",
    };
    const arrow: Record<string, string> = { up: "▲", down: "▼", flat: "—" };
    const t = props.trend ?? "flat";
    return (
      <div className="rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
        <div className="text-sm text-slate-500 dark:text-slate-400">{props.label}</div>
        <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
          {props.value}
        </div>
        {props.delta && (
          <div className={`mt-1 text-sm font-medium ${trendCls[t]}`}>
            {arrow[t]} {props.delta}
          </div>
        )}
      </div>
    );
  },
});

/** A cell is text, a number, or a coloured pill. */
const tableCell = z.union([
  z.string(),
  z.number(),
  z.object({
    text: z.string(),
    tone: z.enum(["neutral", "info", "success", "warning", "danger"]).optional(),
  }),
]);

type Cell = string | number | { text: string; tone?: string };

/** Shared empty rows: `?? []` would change identity every render, so the sort
 *  memo below would re-sort a table that never changed. */
const NO_ROWS: Cell[][] = [];

const cellText = (c: Cell): string =>
  c != null && typeof c === "object" ? c.text : String(c ?? "");

const BADGE_TONES: Record<string, string> = {
  neutral: "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
  info: "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
  success: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  danger: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

/**
 * Sort numerically when both cells are numbers — "10" must not sort before
 * "9" in a column of counts. Falls back to a locale compare.
 */
export function compareCells(a: Cell, b: Cell): number {
  const [ta, tb] = [cellText(a), cellText(b)];
  // Tolerate the formatting agents actually emit: "$1,240", "3.1%", "-12".
  const numeric = (s: string) => {
    const stripped = s.replace(/[$,%\s,]/g, "");
    return stripped !== "" && Number.isFinite(Number(stripped)) ? Number(stripped) : null;
  };
  const [na, nb] = [numeric(ta), numeric(tb)];
  if (na !== null && nb !== null) return na - nb;
  return ta.localeCompare(tb);
}

/**
 * Keep the rows that mention `query` in any cell.
 *
 * Sorting answers "which is biggest"; a table whose length the agent could not
 * predict — dependencies, log lines, test results — is usually a question of
 * "where is the one I care about", and that is filtering. Spans the whole table
 * rather than the visible page, for the same reason sorting does.
 */
export function filterRows(rows: Cell[][], query: string): Cell[][] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((row) => row.some((c) => cellText(c).toLowerCase().includes(q)));
}

export type Page = {
  /** The rows to render for this page. */
  rows: Cell[][];
  /** The requested page, clamped into range. 1-based. */
  page: number;
  pages: number;
  /** 1-based inclusive row range, for the "x–y of z" caption. */
  from: number;
  to: number;
  total: number;
};

/**
 * Slice already-sorted rows into a page. Sorting must span the whole table, not
 * the visible page, or paging through a sorted column shows nonsense.
 *
 * `page` is clamped rather than trusted: rows can shrink under a stale page
 * when the agent re-renders, and an empty last page reads as a broken table.
 */
export function paginate(rows: Cell[][], page: number, pageSize?: number): Page {
  const total = rows.length;
  if (!pageSize || pageSize <= 0 || total <= pageSize) {
    return { rows, page: 1, pages: 1, from: total ? 1 : 0, to: total, total };
  }
  const pages = Math.ceil(total / pageSize);
  const clamped = Math.min(Math.max(1, Math.floor(page)), pages);
  const start = (clamped - 1) * pageSize;
  return {
    rows: rows.slice(start, start + pageSize),
    page: clamped,
    pages,
    from: start + 1,
    to: Math.min(start + pageSize, total),
    total,
  };
}

const Table = defineComponent({
  name: "Table",
  description:
    "A data table. `src` reads the rows from a local file instead — a .csv/.tsv/.json/.jsonl path inside the working directory — so you never have to transcribe data you already have on disk (`columns` then defaults to the file's own headers). Otherwise `columns` is an array of header strings and `rows` is an array of row arrays. A cell is a string, a number, or { text, tone } to render a coloured pill (neutral|info|success|warning|danger). `align` sets per-column alignment; `sortable` lets the human click a header to sort; `filterable` adds a search box that keeps rows matching in any cell; `pageSize` pages long tables instead of rendering hundreds of rows at once.",
  props: z.object({
    columns: z.array(z.string()).optional().describe("Header cells; omit when using `src`"),
    rows: z
      .array(z.array(tableCell))
      .optional()
      .describe("Row cells; omit when using `src`"),
    src: z
      .string()
      .optional()
      .describe(
        "Path to a .csv/.tsv/.json/.jsonl file under the working directory; the server reads it and fills the table",
      ),
    align: z
      .array(z.enum(["left", "center", "right"]))
      .optional()
      .describe("Per-column alignment; use right for numbers"),
    sortable: z.boolean().optional(),
    filterable: z
      .boolean()
      .optional()
      .describe("Adds a search box; use it when the row count is not predictable"),
    pageSize: z
      .number()
      .optional()
      .describe("Rows per page; omit to show every row at once"),
  }),
  component: ({ props }: R) => {
    const remote = useRemoteData(props.src);
    const loaded = remote.status === "ready" ? remote.data : null;
    // Reaching `src` positionally means writing `Table([], [], "bench.csv")`, so
    // an empty `columns` has to mean "take the file's own headers" — otherwise
    // the common call renders a table with no header row at all.
    const columns: string[] = props.columns?.length
      ? props.columns
      : (loaded?.columns ?? []);
    const rows: Cell[][] = (loaded?.rows as Cell[][]) ?? props.rows ?? NO_ROWS;
    const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
    const [page, setPage] = useState(1);
    const [query, setQuery] = useState("");

    const filtered = React.useMemo(() => filterRows(rows, query), [rows, query]);
    const sorted = React.useMemo(() => {
      if (!sort) return filtered;
      return [...filtered].sort(
        (a, b) => compareCells(a[sort.col] ?? "", b[sort.col] ?? "") * sort.dir,
      );
    }, [filtered, sort]);

    const view = paginate(sorted, page, props.pageSize);
    const paged = view.pages > 1;

    const alignOf = (i: number) => {
      const a = props.align?.[i];
      return a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left";
    };

    const toggle = (i: number) => {
      setSort((s) =>
        s?.col === i ? (s.dir === 1 ? { col: i, dir: -1 } : null) : { col: i, dir: 1 },
      );
      // Re-sorting reorders every row, so the old page number means nothing.
      setPage(1);
    };

    if (remote.status === "error") {
      return (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300">
          Could not read <span className="font-mono">{props.src}</span> — {remote.error}
        </div>
      );
    }
    if (remote.status === "loading") {
      return (
        <div className="rounded-xl border border-black/10 p-4 text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
          Reading <span className="font-mono">{props.src}</span>…
        </div>
      );
    }

    return (
      <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
        {loaded?.truncated && (
          <p className="border-b border-amber-300/40 bg-amber-50 px-4 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            Showing the first {rows.length} rows of {props.src} — the file is longer.
          </p>
        )}
        {props.filterable && (
          <div
            data-lumen-input
            className="flex items-center gap-3 border-b border-black/5 px-3 py-2 dark:border-white/10"
          >
            <input
              type="search"
              value={query}
              placeholder="Filter rows…"
              onChange={(e) => {
                setQuery(e.target.value);
                // The old page number indexes into a set of rows that no
                // longer exists.
                setPage(1);
              }}
              className="w-full rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
            />
            {query && (
              <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {filtered.length} / {rows.length}
              </span>
            )}
          </div>
        )}
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800/60">
            <tr>
              {columns.map((c: string, i: number) => (
                <th
                  key={i}
                  aria-sort={
                    sort?.col === i
                      ? sort.dir === 1
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                  className={`px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-200 ${alignOf(i)}`}
                >
                  {props.sortable ? (
                    <button
                      type="button"
                      data-lumen-input
                      onClick={() => toggle(i)}
                      className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-indigo-400"
                    >
                      {c}
                      <span className="text-xs text-slate-400">
                        {sort?.col === i ? (sort.dir === 1 ? "▲" : "▼") : "⇅"}
                      </span>
                    </button>
                  ) : (
                    c
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5 dark:divide-white/5">
            {view.rows.map((row: Cell[], ri: number) => (
              <tr key={ri} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className={`px-4 py-2.5 text-slate-600 dark:text-slate-300 ${alignOf(ci)} ${
                      typeof cell === "number" ? "tabular-nums" : ""
                    }`}
                  >
                    {cell != null && typeof cell === "object" ? (
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          BADGE_TONES[cell.tone ?? "neutral"]
                        }`}
                      >
                        {cell.text}
                      </span>
                    ) : (
                      cell
                    )}
                  </td>
                ))}
              </tr>
            ))}
            {!view.rows.length && (
              <tr>
                <td
                  colSpan={Math.max(1, columns.length)}
                  className="px-4 py-6 text-center text-sm text-slate-400"
                >
                  {query ? `No row matches “${query}”.` : "No rows."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {paged && (
          <div
            data-lumen-input
            className="flex items-center justify-between gap-3 border-t border-black/5 bg-slate-50/60 px-4 py-2 text-xs dark:border-white/10 dark:bg-slate-800/40"
          >
            <span className="tabular-nums text-slate-500 dark:text-slate-400">
              {view.from}–{view.to} of {view.total}
            </span>
            <div className="flex items-center gap-1">
              <PageButton
                disabled={view.page === 1}
                onClick={() => setPage(view.page - 1)}
                label="Previous page"
              >
                ‹ Prev
              </PageButton>
              <span className="px-2 tabular-nums text-slate-500 dark:text-slate-400">
                {view.page} / {view.pages}
              </span>
              <PageButton
                disabled={view.page === view.pages}
                onClick={() => setPage(view.page + 1)}
                label="Next page"
              >
                Next ›
              </PageButton>
            </div>
          </div>
        )}
      </div>
    );
  },
});

function PageButton({
  disabled,
  onClick,
  label,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded-md px-2 py-1 font-medium text-slate-600 hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:text-slate-300 dark:hover:bg-white/10"
    >
      {children}
    </button>
  );
}

/**
 * The decision layout: options across the top, the criteria you judged them on
 * down the side, and the one you recommend marked as such.
 *
 * A `Table` can hold the same cells, but it says nothing about which column
 * wins — so the agent ends up repeating the verdict in prose underneath, and
 * the human reads the prose instead of the comparison. Pair it with a `Choice`
 * to let the human settle it on the spot.
 */
const Compare = defineComponent({
  name: "Compare",
  description:
    "Options side by side, judged on the same criteria, with your recommendation marked. `options` is an array of { label, note? }; `rows` is an array of { label, values } where `values` lines up with `options` and a value is a string or { text, tone }. Set `recommended` to an option's label to highlight that column. Use it for a design decision or a library choice — then render a `Choice` under it so the human can settle it.",
  props: z.object({
    options: z
      .array(
        z.object({
          label: z.string().describe("Column header — the option's name"),
          note: z.string().optional().describe("One-line gloss under the name"),
        }),
      )
      .describe("What is being compared"),
    rows: z
      .array(
        z.object({
          label: z.string().describe("The criterion, e.g. 'Migration cost'"),
          values: z
            .array(z.any())
            .describe("One per option, in the same order; string or { text, tone }"),
        }),
      )
      .describe("The criteria, one row each"),
    recommended: z
      .string()
      .optional()
      .describe("Label of the option you recommend; its column is highlighted"),
    title: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const options: Array<{ label: string; note?: string }> = props.options ?? [];
    const rows: Array<{ label: string; values: Cell[] }> = props.rows ?? [];
    const pick = options.findIndex((o) => o.label === props.recommended);

    return (
      <div className="flex flex-col gap-2">
        {props.title && (
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {props.title}
          </h3>
        )}
        <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-black/10 dark:border-white/10">
                <th className="p-3 text-left font-medium text-slate-400" />
                {options.map((o, i) => (
                  <th
                    key={i}
                    className={`p-3 text-left align-top ${
                      i === pick ? "bg-emerald-50 dark:bg-emerald-500/10" : ""
                    }`}
                  >
                    <span className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                      {o.label}
                      {i === pick && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                          ✓ recommended
                        </span>
                      )}
                    </span>
                    {o.note && (
                      <span className="mt-0.5 block text-xs font-normal text-slate-500 dark:text-slate-400">
                        {o.note}
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {rows.map((r, ri) => (
                <tr key={ri}>
                  <th className="p-3 text-left align-top text-sm font-medium text-slate-500 dark:text-slate-400">
                    {r.label}
                  </th>
                  {options.map((_, ci) => {
                    const cell = (r.values ?? [])[ci];
                    return (
                      <td
                        key={ci}
                        className={`p-3 align-top text-slate-700 dark:text-slate-200 ${
                          ci === pick ? "bg-emerald-50 dark:bg-emerald-500/10" : ""
                        }`}
                      >
                        {cell != null && typeof cell === "object" ? (
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                              BADGE_TONES[cell.tone ?? "neutral"]
                            }`}
                          >
                            {cell.text}
                          </span>
                        ) : (
                          (cell ?? "—")
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {props.recommended && pick < 0 && (
          <p className="text-xs text-rose-600 dark:text-rose-400">
            `recommended` names “{props.recommended}”, which is not one of the options.
          </p>
        )}
      </div>
    );
  },
});

const KeyValue = defineComponent({
  name: "KeyValue",
  description:
    "A definition list of key/value pairs. `items` is an array of { key, value } objects.",
  props: z.object({
    items: z.array(z.object({ key: z.string(), value: z.string() })),
  }),
  component: ({ props }: R) => (
    <dl className="divide-y divide-black/5 rounded-xl border border-black/10 dark:divide-white/5 dark:border-white/10">
      {(props.items ?? []).map((it: { key: string; value: string }, i: number) => (
        <div key={i} className="flex justify-between gap-4 px-4 py-2.5">
          <dt className="text-sm text-slate-500 dark:text-slate-400">{it.key}</dt>
          <dd className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {it.value}
          </dd>
        </div>
      ))}
    </dl>
  ),
});

const ListC = defineComponent({
  name: "List",
  description: "A bulleted or numbered list. `items` is an array of strings.",
  props: z.object({
    items: z.array(z.string()),
    ordered: z.boolean().optional(),
  }),
  component: ({ props }: R) => {
    const items = props.items ?? [];
    const cls =
      "space-y-1 pl-6 text-slate-700 dark:text-slate-300 " +
      (props.ordered ? "list-decimal" : "list-disc");
    return props.ordered ? (
      <ol className={cls}>
        {items.map((it: string, i: number) => (
          <li key={i}>{it}</li>
        ))}
      </ol>
    ) : (
      <ul className={cls}>
        {items.map((it: string, i: number) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    );
  },
});

const Timeline = defineComponent({
  name: "Timeline",
  description:
    "A vertical timeline. `items` is an array of { title, time?, description? }.",
  props: z.object({
    items: z.array(
      z.object({
        title: z.string(),
        time: z.string().optional(),
        description: z.string().optional(),
      }),
    ),
  }),
  component: ({ props }: R) => (
    <ol className="relative ml-3 border-l border-black/10 dark:border-white/10">
      {(props.items ?? []).map((it: any, i: number) => (
        <li key={i} className="mb-5 ml-5">
          <span className="absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full bg-indigo-500 ring-4 ring-white dark:ring-slate-950" />
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-medium text-slate-900 dark:text-slate-100">{it.title}</p>
            {it.time && <span className="text-xs text-slate-400">{it.time}</span>}
          </div>
          {it.description && (
            <p className="text-sm text-slate-500 dark:text-slate-400">{it.description}</p>
          )}
        </li>
      ))}
    </ol>
  ),
});

const Progress = defineComponent({
  name: "Progress",
  description: "A progress bar. `value` and optional `max` (default 100).",
  props: z.object({
    value: z.number(),
    label: z.string().optional(),
    max: z.number().optional(),
  }),
  component: ({ props }: R) => {
    const max = props.max ?? 100;
    const pct = Math.max(0, Math.min(100, (props.value / max) * 100));
    return (
      <div>
        <div className="mb-1 flex justify-between text-sm">
          <span className="text-slate-600 dark:text-slate-300">{props.label ?? ""}</span>
          <span className="tabular-nums text-slate-500 dark:text-slate-400">
            {Math.round(pct)}%
          </span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className="h-full rounded-full bg-indigo-500 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  },
});

/* ---------------------------------------------------------------- feedback */

const Alert = defineComponent({
  name: "Alert",
  description:
    "A callout banner. `tone` is info|success|warning|danger, with an optional bold title.",
  props: z.object({
    message: z.string(),
    tone: z.enum(["info", "success", "warning", "danger"]).optional(),
    title: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const tones: Record<string, string> = {
      info: "bg-sky-50 border-sky-200 text-sky-800 dark:bg-sky-500/10 dark:border-sky-500/30 dark:text-sky-200",
      success:
        "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/30 dark:text-emerald-200",
      warning:
        "bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-200",
      danger:
        "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-500/10 dark:border-rose-500/30 dark:text-rose-200",
    };
    const icons: Record<string, string> = {
      info: "ℹ️",
      success: "✅",
      warning: "⚠️",
      danger: "⛔",
    };
    const tone = props.tone ?? "info";
    return (
      <div className={`flex gap-3 rounded-lg border p-4 ${tones[tone]}`}>
        <span aria-hidden>{icons[tone]}</span>
        <div>
          {props.title && <p className="font-semibold">{props.title}</p>}
          <p className="text-sm">{props.message}</p>
        </div>
      </div>
    );
  },
});

const Callout = defineComponent({
  name: "Callout",
  description:
    "A highlighted box with an emoji icon and optional title, wrapping child components.",
  props: z.object({
    children: z.array(z.any()),
    icon: z.string().optional().describe("An emoji"),
    title: z.string().optional(),
  }),
  component: ({ props, renderNode }: R) => (
    <div className="flex gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-500/30 dark:bg-indigo-500/10">
      <span className="text-xl" aria-hidden>
        {props.icon ?? "💡"}
      </span>
      <div className="flex flex-col gap-2">
        {props.title && (
          <p className="font-semibold text-slate-900 dark:text-slate-100">{props.title}</p>
        )}
        {many(renderNode, props.children)}
      </div>
    </div>
  ),
});

/* ------------------------------------------------------------- interactive */

const Button = defineComponent({
  name: "Button",
  description:
    "A button (visual). `tone` is primary|secondary|danger|ghost. Optional `href` turns it into a link.",
  props: z.object({
    label: z.string(),
    tone: z.enum(["primary", "secondary", "danger", "ghost"]).optional(),
    href: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const tones: Record<string, string> = {
      primary: "bg-indigo-600 text-white hover:bg-indigo-500",
      secondary:
        "bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600",
      danger: "bg-rose-600 text-white hover:bg-rose-500",
      ghost:
        "text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10",
    };
    const cls = `inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors ${tones[props.tone ?? "primary"]}`;
    const href = props.href ? safeHref(props.href) : null;
    return href ? (
      <a href={href} target="_blank" rel="noreferrer noopener" className={cls}>
        {props.label}
      </a>
    ) : (
      <button type="button" className={cls}>
        {props.label}
      </button>
    );
  },
});

const Link = defineComponent({
  name: "Link",
  description: "An inline hyperlink.",
  props: z.object({
    label: z.string(),
    href: z.string(),
  }),
  component: ({ props }: R) => {
    const href = safeHref(props.href);
    const cls =
      "font-medium text-indigo-600 underline decoration-indigo-400/50 underline-offset-2 hover:decoration-indigo-500 dark:text-indigo-400";
    // Without a safe href the words still belong on the canvas; the navigation
    // does not.
    return href ? (
      <a href={href} target="_blank" rel="noreferrer noopener" className={cls}>
        {props.label}
      </a>
    ) : (
      <span className={cls}>{props.label}</span>
    );
  },
});

const Tabs = defineComponent({
  name: "Tabs",
  description:
    "A tabbed panel. `tabs` is an array of { label, content } where content is any single component.",
  props: z.object({
    tabs: z.array(z.object({ label: z.string(), content: z.any() })),
  }),
  component: ({ props, renderNode }: R) => {
    const [active, setActive] = useState(0);
    const tabs = props.tabs ?? [];
    return (
      <div>
        <div className="flex gap-1 border-b border-black/10 dark:border-white/10">
          {tabs.map((t: any, i: number) => (
            <button
              key={i}
              type="button"
              onClick={() => setActive(i)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                active === i
                  ? "border-indigo-500 text-indigo-600 dark:text-indigo-400"
                  : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="pt-4">{renderNode(tabs[active]?.content)}</div>
      </div>
    );
  },
});

const Accordion = defineComponent({
  name: "Accordion",
  description:
    "Collapsible sections. `items` is an array of { title, content } where content is any single component.",
  props: z.object({
    items: z.array(z.object({ title: z.string(), content: z.any() })),
  }),
  component: ({ props, renderNode }: R) => {
    const [open, setOpen] = useState<number | null>(0);
    return (
      <div className="divide-y divide-black/10 overflow-hidden rounded-xl border border-black/10 dark:divide-white/10 dark:border-white/10">
        {(props.items ?? []).map((it: any, i: number) => (
          <div key={i}>
            <button
              type="button"
              onClick={() => setOpen(open === i ? null : i)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800/50"
            >
              <span>{it.title}</span>
              <span className={`transition-transform ${open === i ? "rotate-180" : ""}`}>
                ▾
              </span>
            </button>
            {open === i && <div className="px-4 pb-4 pt-1">{renderNode(it.content)}</div>}
          </div>
        ))}
      </div>
    );
  },
});

/* ------------------------------------------------------------------ charts */

/** Every chart sits in the same titled card. */
const chartCard =
  (body: (props: any) => React.ReactNode) =>
  ({ props }: R) => (
    <div className="rounded-xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-slate-900">
      {props.title && (
        <h3 className="mb-4 font-semibold text-slate-900 dark:text-slate-100">
          {props.title}
        </h3>
      )}
      {body(props)}
    </div>
  );

const chartData = z
  .array(
    z.object({
      label: z.string().optional(),
      value: z.number().optional(),
      color: z.string().optional(),
    }),
  )
  .describe("Array of { label, value, color? } points");

const chartSeries = z
  .array(
    z.object({
      name: z.string().optional().describe("Legend label"),
      color: z.string().optional(),
      data: chartData,
    }),
  )
  .optional()
  .describe(
    "Several series to compare: array of { name, data, color? }. Pass [] as `data` when you use this.",
  );

const BarChartC = defineComponent({
  name: "BarChart",
  description:
    "A vertical bar chart. `data` is an array of { label, value }. For several series pass `data` as [] and give `series`; set `stacked` to stack them instead of grouping.",
  props: z.object({
    data: chartData,
    title: z.string().optional(),
    series: chartSeries,
    stacked: z.boolean().optional(),
  }),
  component: chartCard((p) => (
    <BarChart data={p.data} series={p.series} stacked={p.stacked} />
  )),
});

const LineChartC = defineComponent({
  name: "LineChart",
  description:
    "A line chart. `data` is an array of { label, value }. For several lines pass `data` as [] and give `series`.",
  props: z.object({
    data: chartData,
    title: z.string().optional(),
    series: chartSeries,
  }),
  component: chartCard((p) => <LineChart data={p.data} series={p.series} />),
});

const AreaChartC = defineComponent({
  name: "AreaChart",
  description:
    "A line chart with the area under it filled. Same data shape as LineChart; good for volumes over time.",
  props: z.object({
    data: chartData,
    title: z.string().optional(),
    series: chartSeries,
  }),
  component: chartCard((p) => <AreaChart data={p.data} series={p.series} />),
});

const DonutC = defineComponent({
  name: "Donut",
  description: "A donut/pie chart with a legend. `data` is an array of { label, value }.",
  props: z.object({ data: chartData, title: z.string().optional() }),
  component: chartCard((p) => <Donut data={p.data ?? []} />),
});

const SparklineC = defineComponent({
  name: "Sparkline",
  description:
    "A compact metric card: a label, a big value, and a tiny trend line. `values` is an array of plain numbers.",
  props: z.object({
    values: z.array(z.number()).describe("The trend, e.g. [3, 5, 4, 9]"),
    label: z.string().optional(),
    value: z.string().optional().describe('The headline number, e.g. "$1.2M"'),
    color: z.string().optional(),
  }),
  component: ({ props }: R) => (
    <div className="rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
      {props.label && (
        <div className="text-sm text-slate-500 dark:text-slate-400">{props.label}</div>
      )}
      {props.value && (
        <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
          {props.value}
        </div>
      )}
      <div className="mt-2">
        <Sparkline values={props.values ?? []} color={props.color} />
      </div>
    </div>
  ),
});

const GaugeC = defineComponent({
  name: "Gauge",
  description:
    "A semicircular gauge showing `value` as a percentage of `max` (default 100). Use for utilisation, coverage, progress toward a target.",
  props: z.object({
    value: z.number(),
    label: z.string().optional(),
    max: z.number().optional().describe("Default 100"),
    color: z.string().optional(),
  }),
  component: ({ props }: R) => (
    <div className="flex flex-col items-center rounded-xl border border-black/10 bg-white p-4 dark:border-white/10 dark:bg-slate-900">
      <Gauge value={props.value} max={props.max} color={props.color} />
      {props.label && (
        <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">{props.label}</div>
      )}
    </div>
  ),
});

const HeatmapC = defineComponent({
  name: "Heatmap",
  description:
    "A grid of values shaded by magnitude. `rows` is an array of { label, values: number[] }; `columns` names the columns. Missing cells stay blank rather than reading as zero.",
  props: z.object({
    rows: z.array(
      z.object({
        label: z.string().optional(),
        values: z.array(z.number()),
      }),
    ),
    columns: z.array(z.string()).optional(),
    title: z.string().optional(),
  }),
  component: chartCard((p) => <Heatmap rows={p.rows ?? []} columns={p.columns} />),
});

/* ------------------------------------------------------------------- media */

const Image = defineComponent({
  name: "Image",
  description: "An image with an optional caption.",
  props: z.object({
    src: z.string(),
    alt: z.string().optional(),
    caption: z.string().optional(),
  }),
  component: ({ props }: R) => (
    <figure className="overflow-hidden rounded-xl border border-black/10 dark:border-white/10">
      <img src={props.src} alt={props.alt ?? ""} className="h-auto w-full object-cover" />
      {props.caption && (
        <figcaption className="bg-slate-50 px-4 py-2 text-center text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          {props.caption}
        </figcaption>
      )}
    </figure>
  ),
});

const Avatar = defineComponent({
  name: "Avatar",
  description:
    "A circular avatar showing an image, or the initials of `name` when no `src` is given.",
  props: z.object({
    name: z.string(),
    src: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const initials = (props.name ?? "?")
      .split(/\s+/)
      .map((w: string) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
    return props.src ? (
      <img
        src={props.src}
        alt={props.name}
        className="h-10 w-10 rounded-full object-cover"
      />
    ) : (
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-100 text-sm font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
        {initials}
      </span>
    );
  },
});

const Audio = defineComponent({
  name: "Audio",
  description:
    "An audio player so the human can listen to a clip. `src` is a URL or a data: URI (e.g. `data:audio/mpeg;base64,…`). Optional `label` above and `caption` below.",
  props: z.object({
    src: z.string().describe("Audio URL or data: URI"),
    label: z.string().optional().describe("Title shown above the player"),
    caption: z.string().optional().describe("Small caption shown below the player"),
  }),
  component: ({ props }: R) => (
    <figure className="rounded-xl border border-black/10 p-3 dark:border-white/10">
      {props.label && (
        <figcaption className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          {props.label}
        </figcaption>
      )}
      <audio controls src={props.src} className="w-full">
        <track kind="captions" />
      </audio>
      {props.caption && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{props.caption}</p>
      )}
    </figure>
  ),
});

const Video = defineComponent({
  name: "Video",
  description:
    "A video player, for a screen recording or a repro of the bug. `src` is a URL or a data: URI (e.g. `data:video/mp4;base64,…`). Optional `poster` still, `label` above and `caption` below.",
  props: z.object({
    src: z.string().describe("Video URL or data: URI (mp4/webm)"),
    label: z.string().optional().describe("Title shown above the player"),
    caption: z.string().optional().describe("Small caption shown below the player"),
    poster: z.string().optional().describe("Image shown before playback starts"),
  }),
  component: ({ props }: R) => (
    <figure className="rounded-xl border border-black/10 p-3 dark:border-white/10">
      {props.label && (
        <figcaption className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          {props.label}
        </figcaption>
      )}
      <video
        controls
        src={props.src}
        poster={props.poster}
        className="w-full rounded-lg bg-black"
      >
        <track kind="captions" />
      </video>
      {props.caption && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{props.caption}</p>
      )}
    </figure>
  ),
});

/* ---------------------------------------------------------------- json tree */

/**
 * `KeyValue` is flat, and an API response, a config or a resolved dependency
 * tree is not. Printing it as JSON in a `Code` block makes the human scroll
 * past the 40 keys they do not care about; here every branch folds.
 */
function JsonNode({
  name,
  value,
  depth,
  open,
}: {
  name: string | null;
  value: unknown;
  depth: number;
  open: number;
}) {
  const [expanded, setExpanded] = useState(depth < open);
  const isArray = Array.isArray(value);
  const isObject = !isArray && value !== null && typeof value === "object";

  if (!isArray && !isObject) {
    const cls =
      typeof value === "string"
        ? "text-emerald-700 dark:text-emerald-300"
        : typeof value === "number"
          ? "text-sky-700 dark:text-sky-300"
          : typeof value === "boolean"
            ? "text-violet-700 dark:text-violet-300"
            : "text-slate-400";
    return (
      <div className="flex gap-2 py-0.5" style={{ paddingLeft: depth * 14 }}>
        {name !== null && (
          <span className="text-slate-500 dark:text-slate-400">{name}:</span>
        )}
        <span className={cls}>
          {typeof value === "string" ? `"${value}"` : String(value)}
        </span>
      </div>
    );
  }

  const entries: Array<[string, unknown]> = isArray
    ? (value as unknown[]).map((v, i) => [String(i), v])
    : Object.entries(value as Record<string, unknown>);
  const brackets = isArray ? "[]" : "{}";

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full gap-2 rounded py-0.5 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
        style={{ paddingLeft: depth * 14 }}
      >
        <span className="w-3 shrink-0 text-slate-400">{expanded ? "▾" : "▸"}</span>
        {name !== null && (
          <span className="text-slate-500 dark:text-slate-400">{name}:</span>
        )}
        <span className="text-slate-400">
          {brackets[0]}
          {expanded ? "" : ` ${entries.length} `}
          {expanded ? "" : brackets[1]}
        </span>
      </button>
      {expanded && (
        <>
          {entries.map(([k, v]) => (
            <JsonNode key={k} name={k} value={v} depth={depth + 1} open={open} />
          ))}
          <div className="text-slate-400" style={{ paddingLeft: depth * 14 + 20 }}>
            {brackets[1]}
          </div>
        </>
      )}
    </div>
  );
}

const JsonTree = defineComponent({
  name: "JsonTree",
  description:
    "Nested data as a foldable tree — an API response, a config file, a resolved dependency graph. `data` is any JSON value. Prefer this over dumping JSON into `Code`: the human can collapse the parts they do not care about. `expandDepth` controls how much is open on arrival (default 2).",
  props: z.object({
    data: z.any().describe("Any JSON value: object, array, string, number…"),
    title: z.string().optional(),
    expandDepth: z.number().optional().describe("Levels expanded on arrival, default 2"),
  }),
  component: ({ props }: R) => (
    <div className="flex flex-col gap-2">
      {props.title && (
        <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          {props.title}
        </h3>
      )}
      <div className="overflow-x-auto rounded-xl border border-black/10 bg-slate-50 p-3 font-mono text-xs dark:border-white/10 dark:bg-slate-900/60">
        <JsonNode
          name={null}
          value={props.data}
          depth={0}
          open={Number.isFinite(props.expandDepth) ? Number(props.expandDepth) : 2}
        />
      </div>
    </div>
  ),
});

/* -------------------------------------------------------------------- board */

const Board = defineComponent({
  name: "Board",
  description:
    "A kanban board: `columns` is an array of { title, cards } where a card is { title, note?, tone? }. Use it to show work split into states — backlog / in progress / done, or per-owner lanes. For a linear plan use `Steps` instead.",
  props: z.object({
    columns: z
      .array(
        z.object({
          title: z.string().describe("Column heading, e.g. 'In progress'"),
          cards: z
            .array(
              z.object({
                title: z.string(),
                note: z.string().optional().describe("Second line on the card"),
                tone: z
                  .enum(["neutral", "info", "success", "warning", "danger"])
                  .optional(),
              }),
            )
            .describe("Cards in this column, in order"),
        }),
      )
      .describe("The columns, left to right"),
    title: z.string().optional(),
  }),
  component: ({ props }: R) => {
    const columns: Array<{
      title: string;
      cards?: Array<{ title: string; note?: string; tone?: string }>;
    }> = props.columns ?? [];
    return (
      <div className="flex flex-col gap-2">
        {props.title && (
          <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {props.title}
          </h3>
        )}
        <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
          {columns.map((col, i) => (
            <div
              key={i}
              className="flex flex-col gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-900/60"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  {col.title}
                </h4>
                <span className="text-xs text-slate-400">{(col.cards ?? []).length}</span>
              </div>
              {(col.cards ?? []).map((card, j) => (
                <div
                  key={j}
                  className={`rounded-lg border-l-4 bg-white p-2.5 shadow-sm dark:bg-slate-800 ${
                    CARD_TONES[card.tone ?? "neutral"]
                  }`}
                >
                  <p className="text-sm text-slate-800 dark:text-slate-100">{card.title}</p>
                  {card.note && (
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {card.note}
                    </p>
                  )}
                </div>
              ))}
              {!(col.cards ?? []).length && (
                <p className="px-1 py-2 text-xs text-slate-400">empty</p>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  },
});

const CARD_TONES: Record<string, string> = {
  neutral: "border-l-slate-300 dark:border-l-slate-600",
  info: "border-l-sky-400",
  success: "border-l-emerald-400",
  warning: "border-l-amber-400",
  danger: "border-l-rose-400",
};

/* --------------------------------------------------------------- library */

export const COMPONENTS = [
  Page,
  Stack,
  Row,
  Grid,
  Section,
  Card,
  Heading,
  Text,
  MarkdownC,
  Code,
  Badge,
  Divider,
  Stat,
  Table,
  Compare,
  KeyValue,
  ListC,
  Timeline,
  Progress,
  Alert,
  Callout,
  Button,
  Link,
  Tabs,
  Accordion,
  BarChartC,
  LineChartC,
  AreaChartC,
  DonutC,
  SparklineC,
  GaugeC,
  HeatmapC,
  Image,
  Avatar,
  Audio,
  Video,
  JsonTree,
  Board,
  ...GRAPH_COMPONENTS,
  ...CODING_COMPONENTS,
  ...STATUS_COMPONENTS,
  ...INPUT_COMPONENTS,
];

export const COMPONENT_GROUPS = [
  {
    name: "Layout",
    components: ["Page", "Stack", "Row", "Grid", "Section", "Card", "Divider"],
  },
  { name: "Text", components: ["Heading", "Text", "Markdown", "Code", "Badge"] },
  {
    name: "Data",
    components: [
      "Stat",
      "Table",
      "Compare",
      "KeyValue",
      "JsonTree",
      "List",
      "Timeline",
      "Board",
      "Progress",
    ],
  },
  { name: "Feedback", components: ["Alert", "Callout"] },
  { name: "Interactive", components: ["Button", "Link", "Tabs", "Accordion"] },
  {
    name: "Charts",
    components: [
      "BarChart",
      "LineChart",
      "AreaChart",
      "Donut",
      "Sparkline",
      "Gauge",
      "Heatmap",
    ],
  },
  { name: "Media", components: ["Image", "Avatar", "Audio", "Video"] },
  { name: "Diagram", components: GRAPH_COMPONENT_NAMES },
  { name: "Code & change", components: CODING_COMPONENT_NAMES },
  { name: "Status", components: STATUS_COMPONENT_NAMES },
  { name: "Input (sends data back to you)", components: INPUT_COMPONENT_NAMES },
];
