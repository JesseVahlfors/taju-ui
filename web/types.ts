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
  kind: "question" | "comment";
  text: string;
  canvasId: string;
  statementId: string | null;
  label: string | null;
  seq: number | null;
  replyTo: string | null;
  ts: number;
};
