import React from "react";
import { z } from "zod";
import { defineComponent } from "@openuidev/react-lang";

/**
 * States a view can be in other than "here is the data": nothing to show, or
 * something still on its way. Without these an agent mid-task can only render
 * a blank canvas, which is indistinguishable from a crash.
 */

type R = { props: any; renderNode: (v: unknown) => React.ReactNode };

const Spinner = defineComponent({
  name: "Spinner",
  description:
    "An indeterminate loading spinner with an optional caption. Render it while you fetch or compute, then re-render the real view.",
  props: z.object({
    label: z.string().optional().describe('e.g. "Running tests…"'),
  }),
  component: ({ props }: R) => (
    <div className="flex items-center justify-center gap-3 py-6">
      <span
        role="status"
        aria-label={props.label ?? "Loading"}
        className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent"
      />
      {props.label && (
        <span className="text-sm text-slate-500 dark:text-slate-400">
          {props.label}
        </span>
      )}
    </div>
  ),
});

const Skeleton = defineComponent({
  name: "Skeleton",
  description:
    "Shimmering placeholder bars standing in for content that has not arrived. `lines` is how many (default 3); set `variant` to card for a block.",
  props: z.object({
    lines: z.number().optional().describe("Default 3"),
    variant: z.enum(["text", "card"]).optional(),
  }),
  component: ({ props }: R) => {
    const bar = "animate-pulse rounded bg-slate-200 dark:bg-slate-700";
    if (props.variant === "card") {
      return <div className={`h-32 w-full ${bar}`} aria-hidden />;
    }
    const lines = Math.max(1, Math.round(props.lines ?? 3));
    return (
      <div className="flex flex-col gap-2" aria-hidden>
        {Array.from({ length: lines }, (_, i) => (
          <div
            key={i}
            className={`h-3.5 ${bar}`}
            // Taper the last line so the block reads as prose, not a table.
            style={{ width: i === lines - 1 && lines > 1 ? "60%" : "100%" }}
          />
        ))}
      </div>
    );
  },
});

const Empty = defineComponent({
  name: "Empty",
  description:
    "An empty state: an icon, a title, an optional explanation, and optional child components (e.g. a Button or Choice) to offer a next step.",
  props: z.object({
    title: z.string(),
    description: z.string().optional(),
    icon: z.string().optional().describe("An emoji, default 📭"),
    children: z.array(z.any()).optional().describe("Optional call to action"),
  }),
  component: ({ props, renderNode }: R) => (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-black/10 px-6 py-12 text-center dark:border-white/15">
      <span className="text-4xl" aria-hidden>
        {props.icon ?? "📭"}
      </span>
      <div>
        <p className="font-semibold text-slate-800 dark:text-slate-100">
          {props.title}
        </p>
        {props.description && (
          <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            {props.description}
          </p>
        )}
      </div>
      {Array.isArray(props.children) && props.children.length > 0 && (
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {props.children.map((c: unknown, i: number) => (
            <React.Fragment key={i}>{renderNode(c)}</React.Fragment>
          ))}
        </div>
      )}
    </div>
  ),
});

export const STATUS_COMPONENTS = [Spinner, Skeleton, Empty];
export const STATUS_COMPONENT_NAMES = STATUS_COMPONENTS.map((c) => c.name);
