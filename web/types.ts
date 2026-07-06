export type Feedback = {
  id: string;
  kind: "question" | "comment";
  text: string;
  statementId: string | null;
  label: string | null;
  seq: number | null;
  ts: number;
};
