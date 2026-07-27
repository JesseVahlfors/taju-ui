import { createParser } from "@openuidev/lang-core";
import { library } from "./library";

export type CheckResult = {
  /** Set when the program cannot render at all — the caller should refuse it. */
  fatal: string | null;
  /** Advisory problems: the view still renders what it can. */
  warnings: string[];
};

/**
 * Check an OpenUI Lang program against the component library. Rendering is
 * permissive, so most problems are advisory `warnings` the agent can act on
 * (unknown components, missing props, unresolved or orphaned references).
 * `fatal` is reserved for programs with no usable `root` at all: rendering
 * those would blank the canvas with no explanation, so callers should reject
 * them instead of rendering.
 */
export function check(ui: string): CheckResult {
  let result: any;
  try {
    const parser = createParser(library.toJSONSchema(), "Page");
    result = parser.parse(ui);
  } catch (e) {
    return { fatal: `parse-error: ${(e as Error).message}`, warnings: [] };
  }
  const warnings: string[] = [];
  for (const e of result?.meta?.errors ?? []) {
    warnings.push(`${e.code ?? "error"}: ${e.message ?? JSON.stringify(e)}`);
  }
  for (const ref of result?.meta?.unresolved ?? []) {
    warnings.push(`unresolved-reference: '${ref}' is used but never defined`);
  }
  for (const orphan of result?.meta?.orphaned ?? []) {
    warnings.push(
      `orphaned-statement: '${orphan}' is defined but never referenced, so it will not render`,
    );
  }
  if (result?.meta?.incomplete) {
    warnings.push("incomplete-parse: part of the program could not be parsed");
  }
  // No root AND no diagnostics means the program parsed to silent nothing —
  // rendering it would blank the canvas with no explanation anywhere. When the
  // parser at least reports why (e.g. missing-required), render permissively:
  // the browser surfaces those errors in a banner.
  const fatal =
    !result?.root && (result?.meta?.errors ?? []).length === 0
      ? "nothing-to-render: no usable `root` was parsed — every line must be `name = Component(...)` and the program must define `root`"
      : null;
  return { fatal, warnings };
}

/** The advisory warnings alone; see {@link check}. */
export function validate(ui: string): string[] {
  return check(ui).warnings;
}
