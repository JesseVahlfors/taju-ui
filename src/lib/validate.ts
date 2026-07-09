import { createParser } from "@openuidev/lang-core";
import { library } from "./library";

/**
 * Check an OpenUI Lang program against the component library and return
 * human-readable warnings the agent can act on (unknown components, missing
 * required props, unresolved references). Rendering is permissive, so these
 * are advisory — but surfacing them lets the agent self-correct.
 */
export function validate(ui: string): string[] {
  try {
    const parser = createParser(library.toJSONSchema(), "Page");
    const result: any = parser.parse(ui);
    const out: string[] = [];
    for (const e of result?.meta?.errors ?? []) {
      out.push(`${e.code ?? "error"}: ${e.message ?? JSON.stringify(e)}`);
    }
    for (const ref of result?.meta?.unresolved ?? []) {
      out.push(`unresolved-reference: '${ref}' is used but never defined`);
    }
    return out;
  } catch {
    return [];
  }
}
