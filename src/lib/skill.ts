import { guide } from "./library";

/**
 * The Claude Code skill `lumen setup` installs.
 *
 * The MCP server's `instructions` say *when* to render; they are short because
 * they cost tokens on every turn. This says *how*, and a skill is only read when
 * the agent decides it needs it — so the full 14k-char OpenUI Lang guide lives
 * here rather than in the system prompt.
 */

/**
 * Worked programs for the cases the instructions name. Exported so a test can
 * run them through `validate` — a recipe that does not parse teaches the agent
 * to write programs that do not parse.
 */
export const RECIPES: Array<{ title: string; when: string; ui: string }> = [
  {
    title: "Explaining a code change",
    when: "You edited files and want the human to actually read the change.",
    ui: `root = Page("Cache the parsed config", [why, files, patch])
why = Callout([note], "💡", "Why")
note = Markdown("\`loadConfig\` re-read and re-parsed the file on **every request**. It is now read once and memoised.")
files = FileTree([f1, f2], "Files touched")
f1 = { path: "src/config.ts", status: "modified" }
f2 = { path: "test/config.test.ts", status: "added" }
patch = Diff(p, "src/config.ts", "typescript")
p = "@@ -1,4 +1,6 @@\\n-export function loadConfig() {\\n-  return JSON.parse(readFileSync(PATH, 'utf8'))\\n+let cached\\n+export function loadConfig() {\\n+  cached ??= JSON.parse(readFileSync(PATH, 'utf8'))\\n+  return cached\\n }"`,
  },
  {
    title: "Walking through a plan",
    when: "The task has several steps and the human wants to see where you are.",
    ui: `root = Page("Migrating to the new auth API", [steps, left])
steps = Steps([s1, s2, s3], "Plan")
s1 = { title: "Inventory call sites", status: "done", description: "14 files, all under src/api" }
s2 = { title: "Port the token exchange", status: "current" }
s3 = { title: "Delete the legacy client", status: "pending" }
left = Checklist([c1, c2])
c1 = { label: "Refresh-token path covered by a test", checked: true }
c2 = { label: "Staging smoke test", checked: false, note: "needs a deploy" }`,
  },
  {
    title: "Asking the human to decide",
    when: "A decision with trade-offs deserves a view: render the comparison and a Choice, then end your turn — the answer comes back pasted from the browser, or typed in the chat.",
    ui: `root = Page("Two ways to fix the leak", [compare, pick])
compare = Table(["", "Pool the client", "Close per request"], [r1, r2])
r1 = ["Latency", "~4ms", "~38ms"]
r2 = ["Risk", "Stale sockets on redeploy", "None"]
pick = Choice([a, b], "Which do you want?", "fix")
a = { label: "Pool the client", value: "pool", tone: "primary" }
b = { label: "Close per request", value: "close" }`,
  },
  {
    title: "Reporting what a command did",
    when: "Test runs, benchmarks, build output the human should see.",
    ui: `root = Page("Test run", [summary, out])
summary = Row([passed, failed, ms])
passed = Stat("Passed", "128", "+3", "up")
failed = Stat("Failed", "0")
ms = Stat("Duration", "1.9s", "-0.4s", "down")
out = Terminal(o, "bun test", 0)
o = "bun test v1.1.0\\n\\n 128 pass\\n 0 fail\\n Ran 128 tests across 9 files. [1.94s]"`,
  },
];

function recipeSection(): string {
  return RECIPES.map((r) => `### ${r.title}\n\n${r.when}\n\n\`\`\`\n${r.ui}\n\`\`\``).join(
    "\n\n",
  );
}

/** The rendered `SKILL.md`, frontmatter included. */
export function skillDoc(): string {
  return `---
name: lumen
description: Render an answer as a live view in the human's browser instead of terminal prose — diffs, file trees, step-by-step plans, tables, charts, terminal output, and forms/choices whose answers come back to you. Use when explaining a code change, presenting results or data, walking through a plan, comparing options, asking the human to decide, or when they say "show me", "render", "図で", "lumen で".
---

# lumen

lumen is an MCP server that renders a view in the human's browser. Prefer showing
over telling: when an answer has structure — a diff, a plan, a comparison, a set
of numbers — put it on the canvas and keep your terminal reply to a sentence or
two. Do not render for a short factual answer or a single command; a view the
human must switch windows to read costs more than the sentence it saves.

## The loop

1. \`render_ui\` with an OpenUI Lang program (the \`ui\` argument). Each call
   replaces the current view of its canvas.
2. The human reviews it in the browser: they comment on parts, leave overall
   notes, and answer any \`Form\`/\`Choice\` you rendered.
3. lumen batches all of that into one feedback prompt the human copies and
   pastes back to you. It names each part by its statement id and quotes the
   part's source, and a submitted \`Form\`/\`Choice\` arrives as a \`data\` object
   of the exact field values.
4. Address the comments and render again; the browser shows the before→after
   diff of each changed part, so reply with the reasoning, not the raw diff.

Render a \`Choice\` or a \`Form\` and you have asked a question: end your turn and
say the answer can be pasted from the browser (or typed straight into the chat).

Use \`fork_canvas\` to explore an alternative without losing the original — both
live as tabs. \`export_canvas\` writes a self-contained HTML file the human keeps.

## Recipes

${recipeSection()}

## OpenUI Lang

Everything below defines the \`ui\` argument of \`render_ui\`. It is generated from
the same component library that renders it, so the signatures are exact.

${guide()}
`;
}
