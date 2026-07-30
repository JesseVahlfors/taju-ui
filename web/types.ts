export type RenderDoc = {
  seq: number;
  ui: string;
  title: string | null;
  ts: number;
};

export type Canvas = {
  id: string;
  title: string;
  current: RenderDoc | null;
  history: RenderDoc[];
  forkedFrom: string | null;
  createdAt: number;
};

/**
 * A locally-recorded piece of feedback, on its way to the clipboard. Comments
 * never touch the server: the browser batches them into a prompt the human
 * copies and pastes into their coding agent.
 */
export type Comment = {
  id: string;
  canvasId: string;
  /** The part it targets, or null for an overall note. */
  statementId: string | null;
  /** A human label for that part (e.g. "kpis · Grid"). */
  label: string | null;
  /** The render (seq) on screen when it was written. */
  seq: number | null;
  /** The part's source line at comment time, quoted in the copied prompt. */
  source: string | null;
  /**
   * The exact passage the human had selected, for a comment on part of a part.
   * Null when the comment targets the whole part (or is an overall note).
   */
  quote: string | null;
  /** The note itself. For a submission, a one-line summary of `data`. */
  text: string;
  /** For a Form/Choice submission: the exact field values. */
  data: Record<string, unknown> | null;
  /**
   * Marked addressed by the human. Kept (so the popover still shows the
   * history of a part) but left out of the copied prompt.
   */
  resolved?: boolean;
  ts: number;
};
