import type { Comment } from "./types";

/**
 * Turn the recorded comments into the prompt the human pastes into their coding
 * agent — the whole feedback path, difit-style. The agent knows the OpenUI Lang
 * program it rendered, so a statement id plus the part's source line is enough
 * to locate every remark; submissions carry their exact field values.
 */
export function buildPrompt(comments: Comment[]): string {
  if (!comments.length) return "";
  const ordered = [...comments].sort((a, b) => a.ts - b.ts);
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
    if (c.data) lines.push(`  data: ${JSON.stringify(c.data)}`);
    else lines.push(...c.text.split("\n").map((l) => `  > ${l}`));
    return lines.join("\n");
  });

  const where = multi
    ? `canvases ${canvases.map((c) => `"${c}"`).join(", ")}`
    : `canvas "${canvases[0]}"`;

  return [
    `Feedback on your lumen view (${where}). Parts are named by their statement ` +
      "id in the OpenUI Lang program you rendered; `data:` lines are Form/Choice " +
      "answers. Address each point, then update the view with render_ui.",
    ...blocks,
  ].join("\n\n");
}
