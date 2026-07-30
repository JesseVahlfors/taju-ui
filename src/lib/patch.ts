/**
 * Updating part of a view instead of re-sending all of it.
 *
 * Every render replaces the whole program, which is right when the answer
 * changed and wasteful when one number did. Work that reports as it goes — a
 * test run, a build, 40 files being migrated — otherwise costs a full re-send of
 * a large program per tick, and `Spinner`, `Steps` and `Progress` end up as
 * things an agent renders once and never updates.
 *
 * A patch is a program too: the same one-statement-per-line syntax, holding only
 * the statements that changed. Merging is textual and line-based, exactly as
 * OpenUI Lang is defined, so nothing here has to understand the language.
 */

/** `id = expression` — the only statement shape the language has. */
const STATEMENT = /^\s*([A-Za-z_]\w*)\s*=\s*(.+?)\s*$/;

/** The statement id a line defines, or null for a blank line or a comment. */
export function statementId(line: string): string | null {
  const m = STATEMENT.exec(line);
  return m ? m[1]! : null;
}

export type MergeResult = {
  /** The merged program. */
  ui: string;
  /** Statements the patch replaced. */
  replaced: string[];
  /** Statements the patch introduced, appended in the order they were given. */
  added: string[];
};

/**
 * Replace the statements the patch names, append the ones it introduces, and
 * leave everything else — including blank lines and ordering — untouched.
 *
 * A later definition of the same id wins within a patch, matching the "one
 * statement per id" rule: the last thing the agent wrote is what it meant.
 */
export function mergeProgram(base: string, patch: string): MergeResult {
  const updates = new Map<string, string>();
  for (const line of patch.split("\n")) {
    const id = statementId(line);
    if (id) updates.set(id, line.trim());
  }

  const replaced: string[] = [];
  const lines = base.split("\n").map((line) => {
    const id = statementId(line);
    if (!id || !updates.has(id)) return line;
    replaced.push(id);
    return updates.get(id)!;
  });

  const added = [...updates.keys()].filter((id) => !replaced.includes(id));
  if (added.length) {
    // A program that ends in a newline splits to a trailing empty line; append
    // past it and every patch leaves another blank line in the source the human
    // reads in the diff and the comment popover.
    while (lines.length && lines.at(-1)!.trim() === "") lines.pop();
    // Appending keeps `root` first, which is what makes a view stream top-down.
    for (const id of added) lines.push(updates.get(id)!);
  }

  return { ui: lines.join("\n"), replaced, added };
}
