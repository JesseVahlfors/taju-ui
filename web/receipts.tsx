import type { Feedback } from "./types";

/** The delivery state of one of the human's messages, strongest-truth-first. */
export type ReceiptState = "sent" | "read" | "answered";

/**
 * How far one of the human's messages has got: the agent has answered it, at
 * least read it, or it is still only delivered to the queue.
 */
export function receiptOf(
  item: Feedback,
  readIds: Set<string>,
  answeredIds: Set<string>,
): ReceiptState {
  if (answeredIds.has(item.id)) return "answered";
  if (readIds.has(item.id)) return "read";
  return "sent";
}

/** A small read-receipt marker shown beside a user message's timestamp. */
export function Receipt({ state }: { state: ReceiptState }) {
  if (state === "answered") {
    return (
      <span
        className="text-[11px] font-medium text-indigo-500"
        title="The agent answered this"
      >
        ✓✓ answered
      </span>
    );
  }
  if (state === "read") {
    return (
      <span className="text-[11px] text-emerald-500" title="The agent has read this">
        ✓✓ read
      </span>
    );
  }
  return (
    <span
      className="text-[11px] text-slate-400"
      title="Delivered — the agent will read it when it next checks"
    >
      ✓ sent
    </span>
  );
}
