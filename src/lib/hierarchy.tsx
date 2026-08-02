import React from "react";

/**
 * How loud a title is, decided by where it sits — not by the program.
 *
 * Every titled container renders its own title at its level and its children one
 * level deeper, so a Card inside a Section can never outshout the Section, and
 * an agent that asks for `Heading(text, 1)` three boxes deep still gets a
 * three-boxes-deep heading. The four levels differ in kind, not just in size, so
 * one glance is enough to place a title in the hierarchy:
 *
 *   0  page     big and bold, ruled off underneath — the document
 *   1  section  accent bar + hairline running to the edge — a group
 *   2  panel    plain semibold, held by the surface it sits on — a box
 *   3  label    small caps, muted — a part of a box
 */
const LevelCtx = React.createContext(0);

export const MAX_LEVEL = 3;

export const useLevel = (): number => React.useContext(LevelCtx);

const clamp = (n: number): number =>
  Math.min(MAX_LEVEL, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));

/**
 * The level a container's title renders at: its own floor (page 0, section 1,
 * panel 2), pushed down when it is nested deeper than that.
 */
export const useTitleLevel = (floor: number): number => clamp(Math.max(floor, useLevel()));

/** Render `children` at `level` — containers pass their own title level + 1. */
export function Level({
  level,
  children,
}: {
  level: number;
  children: React.ReactNode;
}): React.ReactElement {
  return <LevelCtx.Provider value={clamp(level)}>{children}</LevelCtx.Provider>;
}

/** The type scale. Each step changes weight, size *and* treatment. */
export const TITLE_CLASS: Record<number, string> = {
  0: "text-2xl leading-tight font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-slate-50",
  1: "text-lg leading-snug font-bold tracking-tight text-slate-900 dark:text-slate-100",
  2: "text-[0.9375rem] leading-snug font-semibold text-slate-900 dark:text-slate-100",
  3: "text-[0.6875rem] leading-snug font-semibold tracking-[0.12em] text-slate-500 uppercase dark:text-slate-400",
};

/**
 * One step below the last level, for prose that nests deeper than the component
 * scale goes — `###` inside a Card, say. Muted and lower case, so it still reads
 * as a heading without competing with the small caps above it.
 */
export const SUBLABEL_CLASS = "text-xs font-semibold text-slate-500 dark:text-slate-400";

const SUBTITLE_CLASS: Record<number, string> = {
  0: "text-sm text-slate-500 sm:text-base dark:text-slate-400",
  1: "text-sm text-slate-500 dark:text-slate-400",
  2: "text-sm text-slate-500 dark:text-slate-400",
  3: "text-xs text-slate-500 dark:text-slate-400",
};

const TAGS = ["h1", "h2", "h3", "h4"] as const;

/**
 * A title (plus its optional subtitle) rendered at `level`. Use this instead of
 * a hand-rolled `<h3 className="font-semibold …">` so every title in the library
 * lands on the same four-step scale.
 */
export function TitleBlock({
  level,
  title,
  subtitle,
  trailing,
}: {
  level: number;
  title?: string;
  subtitle?: string;
  /** Rendered on the title's own row, pushed to the right (counts, actions). */
  trailing?: React.ReactNode;
}): React.ReactElement | null {
  const lvl = clamp(level);
  if (!title && !subtitle) return null;
  const Tag = TAGS[lvl];

  // The page banner is ruled off from the body; a section is marked by an
  // accent bar with a hairline running to the far edge. Levels 2 and 3 need no
  // furniture — the card border and the small caps already place them.
  const rule = lvl === 1;
  const indent = rule ? "pl-3.5" : "";

  return (
    <div
      className={`flex min-w-0 flex-col gap-1 ${
        lvl === 0 ? "border-b border-black/10 pb-4 dark:border-white/10" : ""
      }`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {rule && (
          <span aria-hidden className="h-4 w-1 shrink-0 rounded-full bg-indigo-500" />
        )}
        {title && <Tag className={`min-w-0 ${TITLE_CLASS[lvl]}`}>{title}</Tag>}
        {rule && (
          <span aria-hidden className="h-px min-w-4 flex-1 bg-black/10 dark:bg-white/10" />
        )}
        {trailing && <span className="ml-auto shrink-0">{trailing}</span>}
      </div>
      {subtitle && <p className={`${SUBTITLE_CLASS[lvl]} ${indent}`}>{subtitle}</p>}
    </div>
  );
}
