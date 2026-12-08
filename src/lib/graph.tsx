import React from "react";
import { z } from "zod";
import { defineComponent } from "@openuidev/react-lang";

/**
 * A node-and-edge diagram: architecture, dependencies, a state machine, a data
 * flow. The one shape an agent explaining a codebase reaches for constantly and
 * could not express — `FileTree` covers hierarchy, and everything else was
 * collapsing into a Markdown bullet list.
 *
 * The layout is computed here rather than delegated to a diagram language, so
 * what crosses the wire stays *data*: a list of nodes and a list of edges, with
 * no source for anything to interpret. Same property as the rest of lumen — no
 * eval, no raw-HTML sink.
 */

type R = { props: any; renderNode: (v: unknown) => React.ReactNode };

export type GraphNode = { id: string; label?: string; tone?: string; note?: string };
export type GraphEdge = { from: string; to: string; label?: string };

export type PlacedNode = {
  id: string;
  label: string;
  note?: string;
  tone: string;
  x: number;
  y: number;
  w: number;
  h: number;
};
export type PlacedEdge = {
  from: string;
  to: string;
  label?: string;
  path: string;
  /** Midpoint of the curve, where a label sits. */
  lx: number;
  ly: number;
};
export type GraphLayout = {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
  /** Edge endpoints naming a node that does not exist — reported, not hidden. */
  dangling: string[];
};

const NODE_H = 40;
const NOTE_H = 14;
const GAP_MAIN = 56; // between layers
const GAP_CROSS = 24; // between siblings in a layer
const PAD = 8;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Room for the label at ~7px per character, bounded so one long name can't own the canvas. */
function nodeWidth(label: string, note?: string): number {
  const chars = Math.max(label.length, (note?.length ?? 0) * 0.85);
  return clamp(Math.round(chars * 7.2) + 28, 96, 240);
}

/**
 * Longest-path layering. Roots (nothing points at them) sit at layer 0 and every
 * node lands one past its deepest parent, which is what makes a dependency graph
 * read top-down.
 *
 * A cycle has no topological order at all, and an agent describing a real system
 * will hand us one eventually (mutual imports, a retry loop). Kahn's algorithm
 * drops those nodes; we place them after, one past whichever parent was already
 * placed. The picture stays honest and the function still terminates.
 */
export function layerize(nodes: GraphNode[], edges: GraphEdge[]): Map<string, number> {
  const ids = new Set(nodes.map((n) => n.id));
  const real = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const layer = new Map<string, number>();
  const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const out = new Map<string, string[]>();
  for (const e of real) {
    indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  }

  const queue = nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  for (const id of queue) layer.set(id, 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const next of out.get(id) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, (layer.get(id) ?? 0) + 1));
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if ((indegree.get(next) ?? 0) === 0) queue.push(next);
    }
  }

  // Whatever the topological pass could not reach is in a cycle.
  for (const n of nodes) {
    if (layer.has(n.id)) continue;
    const parents = real.filter((e) => e.to === n.id).map((e) => layer.get(e.from));
    const known = parents.filter((l): l is number => l !== undefined);
    layer.set(n.id, known.length ? Math.max(...known) + 1 : 0);
  }
  return layer;
}

/** Place every node on a grid of layers and route each edge between two of them. */
export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  direction: "down" | "right" = "down",
): GraphLayout {
  const clean = nodes.filter((n) => n && typeof n.id === "string" && n.id);
  const ids = new Set(clean.map((n) => n.id));
  const dangling = [
    ...new Set(
      edges
        .flatMap((e) => [e.from, e.to])
        .filter((id) => typeof id === "string" && !ids.has(id)),
    ),
  ];
  if (!clean.length) {
    return { nodes: [], edges: [], width: 0, height: 0, dangling };
  }

  const layer = layerize(clean, edges);
  const byLayer = new Map<number, GraphNode[]>();
  for (const n of clean) {
    const l = layer.get(n.id) ?? 0;
    byLayer.set(l, [...(byLayer.get(l) ?? []), n]);
  }
  const layers = [...byLayer.keys()].sort((a, b) => a - b);
  const down = direction !== "right";

  const placed = new Map<string, PlacedNode>();
  // Each layer is laid out along the cross axis and centred; the main axis just
  // steps one layer at a time.
  const sizes = new Map<string, number>();
  for (const n of clean) sizes.set(n.id, nodeWidth(n.label ?? n.id, n.note));

  const spans: number[] = [];
  for (const l of layers) {
    const row = byLayer.get(l)!;
    const span = down
      ? row.reduce((sum, n) => sum + sizes.get(n.id)!, 0) + GAP_CROSS * (row.length - 1)
      : row.length * NODE_H + GAP_CROSS * (row.length - 1);
    spans.push(span);
  }
  const crossMax = Math.max(...spans);

  let main = PAD;
  layers.forEach((l, li) => {
    const row = byLayer.get(l)!;
    const height = down ? NODE_H : Math.max(...row.map((n) => sizes.get(n.id)!));
    let cross = PAD + (crossMax - spans[li]!) / 2;
    for (const n of row) {
      const w = sizes.get(n.id)!;
      const h = n.note ? NODE_H + NOTE_H : NODE_H;
      placed.set(n.id, {
        id: n.id,
        label: n.label ?? n.id,
        note: n.note,
        tone: n.tone ?? "neutral",
        x: down ? cross : main,
        y: down ? main : cross,
        w,
        h,
      });
      cross += (down ? w : NODE_H) + GAP_CROSS;
    }
    main +=
      (down
        ? Math.max(height, ...row.map((n) => (n.note ? NODE_H + NOTE_H : NODE_H)))
        : height) + GAP_MAIN;
  });

  const routed: PlacedEdge[] = [];
  for (const e of edges) {
    const a = placed.get(e.from);
    const b = placed.get(e.to);
    if (!a || !b || a === b) continue;
    const [sx, sy] = down ? [a.x + a.w / 2, a.y + a.h] : [a.x + a.w, a.y + a.h / 2];
    const [ex, ey] = down ? [b.x + b.w / 2, b.y] : [b.x, b.y + b.h / 2];
    const bend = down ? Math.abs(ey - sy) / 2 : Math.abs(ex - sx) / 2;
    const path = down
      ? `M ${sx} ${sy} C ${sx} ${sy + bend}, ${ex} ${ey - bend}, ${ex} ${ey}`
      : `M ${sx} ${sy} C ${sx + bend} ${sy}, ${ex - bend} ${ey}, ${ex} ${ey}`;
    routed.push({
      from: e.from,
      to: e.to,
      label: e.label,
      path,
      lx: (sx + ex) / 2,
      ly: (sy + ey) / 2,
    });
  }

  const all = [...placed.values()];
  return {
    nodes: all,
    edges: routed,
    width: Math.max(...all.map((n) => n.x + n.w)) + PAD,
    height: Math.max(...all.map((n) => n.y + n.h)) + PAD,
    dangling,
  };
}

const TONE_BOX: Record<string, string> = {
  neutral: "fill-slate-50 stroke-slate-300 dark:fill-slate-800 dark:stroke-slate-600",
  info: "fill-sky-50 stroke-sky-400 dark:fill-sky-950 dark:stroke-sky-700",
  success:
    "fill-emerald-50 stroke-emerald-400 dark:fill-emerald-950 dark:stroke-emerald-700",
  warning: "fill-amber-50 stroke-amber-400 dark:fill-amber-950 dark:stroke-amber-700",
  danger: "fill-rose-50 stroke-rose-400 dark:fill-rose-950 dark:stroke-rose-700",
};
const TONE_TEXT: Record<string, string> = {
  neutral: "fill-slate-700 dark:fill-slate-100",
  info: "fill-sky-800 dark:fill-sky-100",
  success: "fill-emerald-800 dark:fill-emerald-100",
  warning: "fill-amber-800 dark:fill-amber-100",
  danger: "fill-rose-800 dark:fill-rose-100",
};

/** SVG text does not wrap or ellipsize; do it ourselves at ~7px per character. */
function fit(text: string, width: number): string {
  const max = Math.floor((width - 16) / 7);
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

export const Graph = defineComponent({
  name: "Graph",
  description:
    "A node-and-edge diagram: architecture, dependency graph, state machine, data flow. `nodes` is an array of { id, label?, note?, tone? } and `edges` an array of { from, to, label? } naming node ids. TajuUI lays it out — parents above (or left of) what they point at. Use it whenever you would otherwise describe how parts connect in prose.",
  props: z.object({
    nodes: z
      .array(
        z.object({
          id: z.string().describe("Unique id, referenced by edges"),
          label: z.string().optional().describe("Shown in the box; defaults to the id"),
          note: z.string().optional().describe("Small second line, e.g. a file or type"),
          tone: z
            .enum(["neutral", "info", "success", "warning", "danger"])
            .optional()
            .describe("Colours the box — e.g. danger for the part that is broken"),
        }),
      )
      .describe("The boxes"),
    edges: z
      .array(
        z.object({
          from: z.string().describe("Source node id"),
          to: z.string().describe("Target node id"),
          label: z.string().optional().describe("Shown on the arrow, e.g. 'calls'"),
        }),
      )
      .optional()
      .describe("The arrows between them"),
    title: z.string().optional(),
    direction: z
      .enum(["down", "right"])
      .optional()
      .describe("Flow direction (default down)"),
  }),
  component: ({ props }: R) => {
    const nodes: GraphNode[] = Array.isArray(props.nodes) ? props.nodes : [];
    const edges: GraphEdge[] = Array.isArray(props.edges) ? props.edges : [];
    const g = layoutGraph(nodes, edges, props.direction === "right" ? "right" : "down");

    if (!g.nodes.length) {
      return (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
          Graph has no nodes.
        </div>
      );
    }

    return (
      <figure className="flex flex-col gap-2">
        {props.title && (
          <figcaption className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {props.title}
          </figcaption>
        )}
        <div className="overflow-x-auto rounded-xl border border-black/10 bg-white p-3 dark:border-white/10 dark:bg-slate-900">
          <svg
            viewBox={`0 0 ${g.width} ${g.height}`}
            width="100%"
            height={g.height}
            style={{ maxWidth: `${g.width}px` }}
            role="img"
            aria-label={props.title ?? "diagram"}
          >
            <defs>
              <marker
                id="lumen-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" className="fill-slate-400" />
              </marker>
            </defs>
            {g.edges.map((e, i) => (
              <g key={i}>
                <path
                  d={e.path}
                  fill="none"
                  strokeWidth={1.5}
                  className="stroke-slate-300 dark:stroke-slate-600"
                  markerEnd="url(#lumen-arrow)"
                />
                {e.label && (
                  <text
                    x={e.lx}
                    y={e.ly}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    className="fill-slate-500 text-[10px] dark:fill-slate-400"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            ))}
            {g.nodes.map((n) => (
              <g key={n.id}>
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx={8}
                  strokeWidth={1}
                  className={TONE_BOX[n.tone] ?? TONE_BOX.neutral}
                />
                <text
                  x={n.x + n.w / 2}
                  y={n.y + (n.note ? 17 : n.h / 2)}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={`text-xs font-medium ${TONE_TEXT[n.tone] ?? TONE_TEXT.neutral}`}
                >
                  {fit(n.label, n.w)}
                </text>
                {n.note && (
                  <text
                    x={n.x + n.w / 2}
                    y={n.y + 34}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    className="fill-slate-500 text-[10px] dark:fill-slate-400"
                  >
                    {fit(n.note, n.w)}
                  </text>
                )}
              </g>
            ))}
          </svg>
        </div>
        {g.dangling.length > 0 && (
          <p className="text-xs text-rose-600 dark:text-rose-400">
            Edge endpoints with no matching node: {g.dangling.join(", ")}
          </p>
        )}
      </figure>
    );
  },
});

export const GRAPH_COMPONENTS = [Graph];
export const GRAPH_COMPONENT_NAMES = GRAPH_COMPONENTS.map((c) => c.name);
