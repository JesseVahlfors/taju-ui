export type Feedback = {
  id: string;
  author: "user" | "agent";
  kind: "question" | "comment";
  text: string;
  statementId: string | null;
  label: string | null;
  seq: number | null;
  replyTo: string | null;
  ts: number;
};
