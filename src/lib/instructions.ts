/**
 * The `instructions` an MCP server hands its client at connect time. Claude Code
 * folds them into the system prompt, so they are the one place TajuUI can bias
 * the agent *before* it decides how to answer.
 *
 * That budget is permanent — it costs tokens on every turn of every session. So
 * this stays a policy ("when to render"), not a manual. The manual is
 * `get_ui_guide` (14k chars) and the skill `taju setup` installs, both of which
 * the agent reads only when it is about to render.
 */

/** When the canvas beats prose. The list is the whole point of the file. */
const WHEN_TO_RENDER = [
  "explaining a code change — render the real patch as a `Diff`, and a `FileTree` of what you touched",
  "explaining how parts connect — a `Graph`, not a paragraph of arrows",
  "walking through a plan or a process — `Steps`, plus a `Checklist` of what is left",
  "asking the human to choose — render a `Choice` alongside your question",
  "asking for more than one answer — a `Form` of fields; the values come back to you as data",
  "reporting numbers: benchmarks, timings, coverage, counts — `Table`, `Stat`, or a chart",
  "showing output the human should actually read — `Terminal`",
  "any long explanation with headings, lists and code — `Page` of `Markdown` and `Code`",
  "triaging several findings at once — one `Review`, not one `Choice` each",
];

export function serverInstructions(opts: { url: string }): string {
  const parts = [
    `TajuUI gives you a live view in the human's browser at ${opts.url}. Prefer showing ` +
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
    "`patch_ui` updates only the statements you name, to keep a long job's view live; " +
      "`await_input` blocks until the human answers a Form/Choice, for when you cannot " +
      "continue without it.",
    "Call get_ui_guide before your first render_ui: it has the OpenUI Lang syntax and " +
      "the full component list. After a render the human can comment on any part — or on " +
      "a passage inside one — and answer any Form/Choice; TajuUI batches it into one " +
      "feedback message they paste back, naming each part by its statement id and quoting " +
      "any passage on a `selected:` line. Address it, then render again.",
  ];

  return parts.join("\n\n");
}
