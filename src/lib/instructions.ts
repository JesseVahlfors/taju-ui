/**
 * The `instructions` an MCP server hands its client at connect time. Claude Code
 * folds them into the system prompt, so they are the one place lumen can bias
 * the agent *before* it decides how to answer.
 *
 * That budget is permanent — it costs tokens on every turn of every session. So
 * this stays a policy ("when to render"), not a manual. The manual is
 * `get_ui_guide` (14k chars) and the skill `lumen setup` installs, both of which
 * the agent reads only when it is about to render.
 */

/** When the canvas beats prose. The list is the whole point of the file. */
const WHEN_TO_RENDER = [
  "explaining a code change — render the real patch as a `Diff`, and a `FileTree` of what you touched",
  "walking through a plan or a process — `Steps`, plus a `Checklist` of what is left",
  "asking the human to choose — render a `Choice`, never a question in prose",
  "asking for more than one answer — a `Form` of fields; the values come back to you as data",
  "reporting numbers: benchmarks, timings, coverage, counts — `Table`, `Stat`, or a chart",
  "showing output the human should actually read — `Terminal`",
  "any long explanation with headings, lists and code — `Page` of `Markdown` and `Code`",
];

export function serverInstructions(opts: { url: string; channel: boolean }): string {
  const parts = [
    `lumen gives you a live view in the human's browser at ${opts.url}. Prefer showing ` +
      "over telling: when an answer has structure, render it with render_ui instead of " +
      "flattening it into terminal prose. Do this on your own initiative — the human " +
      "should not have to ask for a view.",
    `Reach for the canvas when you are:\n${WHEN_TO_RENDER.map((s) => `- ${s}`).join("\n")}`,
    "Put the substance in the view and keep your terminal reply to a sentence or two " +
      "that says what changed and what you want from the human. The canvas is not a " +
      "summary of your answer — it is your answer.",
    // Without this the policy above reads as "always render", and a one-line
    // answer becomes a browser tab the human has to go look at.
    "Do not render for a short factual answer, a yes/no, or a single command — a view " +
      "the human must switch windows to read costs them more than the sentence saved.",
    "Call get_ui_guide before your first render_ui: it has the OpenUI Lang syntax and " +
      "the full component list. After a render, the human can ask about the view or " +
      "comment on any part of it; await_feedback returns those messages and " +
      "reply_feedback answers them in the same thread.",
  ];

  if (opts.channel) {
    parts.push(
      'Messages the human types in the browser arrive as <channel source="lumen" ...> ' +
        "events, carrying the canvas and, for a comment, the part id they target. " +
        "Answer with reply_feedback, passing the message_id from the tag as reply_to, " +
        "and/or update the view with render_ui. Call await_feedback if you want to block " +
        "and wait for the next message rather than acting on this one.",
    );
  }

  return parts.join("\n\n");
}
