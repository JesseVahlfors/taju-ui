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

export type Feedback = {
  id: string;
  author: "user" | "agent";
  kind: "question" | "comment" | "submit";
  text: string;
  canvasId: string;
  statementId: string | null;
  label: string | null;
  seq: number | null;
  replyTo: string | null;
  /** For "submit": the field values the human entered, keyed by field name. */
  data: Record<string, unknown> | null;
  ts: number;
};
