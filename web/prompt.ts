import type { Comment } from "./types";

/** Keep a quoted passage to one readable line in the prompt. */
function oneLine(quote: string, max = 300): string {
  const flat = quote.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * Turn the recorded comments into the prompt the human pastes into their coding
 * agent — the whole feedback path, difit-style. The agent knows the OpenUI Lang
 * program it rendered, so a statement id plus the part's source line is enough
 * to locate every remark; submissions carry their exact field values.
 */
export function buildPrompt(comments: Comment[]): string {
  // A resolved comment has already been acted on: re-sending it makes the agent
  // redo work it has done, and report the fix a second time.
  const pending = comments.filter((c) => !c.resolved);
  if (!pending.length) return "";
  const ordered = [...pending].sort((a, b) => a.ts - b.ts);
  const canvases = [...new Set(ordered.map((c) => c.canvasId))];
  const multi = canvases.length > 1;

  const blocks = ordered.map((c) => {
    // Only name the canvas when more than one is involved — the common case is
    // a single canvas, already named in the preamble.
    const at = [
      multi ? `canvas "${c.canvasId}"` : null,
      c.seq != null ? `render #${c.seq}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    const suffix = at ? ` (${at})` : "";

    const lines: string[] = [];
    if (c.statementId) {
      lines.push(`Part \`${c.statementId}\`${suffix}:`);
      if (c.source) lines.push(`  ${c.statementId} = ${c.source}`);
    } else {
      lines.push(`Overall${suffix}:`);
    }
    // A quote narrows the target from the whole part to the passage the human
    // had selected — the rendered text, not the source, so it may be prose the
    // part's source only produces indirectly.
    if (c.quote) lines.push(`  selected: “${oneLine(c.quote)}”`);
    if (c.data) lines.push(`  data: ${JSON.stringify(c.data)}`);
    else lines.push(...c.text.split("\n").map((l) => `  > ${l}`));
    return lines.join("\n");
  });

  const where = multi
    ? `canvases ${canvases.map((c) => `"${c}"`).join(", ")}`
    : `canvas "${canvases[0]}"`;

  return [
    `Feedback on your TajuUI view (${where}). Parts are named by their statement ` +
      "id in the OpenUI Lang program you rendered; a `selected:` line means the " +
      "comment is about that passage of the rendered part, not the whole part; " +
      "`data:` lines are Form/Choice answers. Address each point, then update the " +
      "view with render_ui.",
    ...blocks,
  ].join("\n\n");
}
