import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const workflow = await Bun.file(
  new URL("../.github/workflows/pr-task.yml", import.meta.url),
).text();
const command = /^ {10}node --input-type=module <<'JS'\r?\n([\s\S]*?)^ {10}JS$/m.exec(
  workflow,
)?.[1];
if (!command) throw new Error("Cannot extract the PR task workflow's Node entry point.");

const primary = "Closes #101";
const summary = "## Summary\nVerify the task contract.";
const title = "M0-42: Synthetic task";
const label = (name: string) => ({ name });
const task = { title, state: "open", labels: [label("authorized")] };
const finding = {
  title: "Portable fixture evidence gap",
  state: "open",
  labels: [label("review-finding")],
};
const incorporation = "- [ ] Incorporates review finding #102";
const acceptedTask = { ...task, body: "## Acceptance criteria\n" + incorporation };

type Issue = typeof task & { body?: string; pull_request?: object };
type Issues = Partial<Record<string, Issue>>;
type Case = {
  name: string;
  title?: string;
  body?: string | null;
  issues?: Issues;
  error?: string;
  requests?: string[];
};

const cases: Case[] = [
  { name: "accepts a single matching open task", requests: ["101"] },
  {
    name: "accepts CRLF and a task issue without workflow labels",
    body: primary + "\r\n\r\n" + summary,
    issues: { 101: { ...task, labels: [] } },
  },
  {
    name: "accepts milestone work package IDs",
    title: "M2-W03: Work package",
    issues: { 101: { ...task, title: "M2-W03: Task record" } },
  },
  {
    name: "accepts milestone split task IDs",
    title: "M1-12b: Split task",
    issues: { 101: { ...task, title: "M1-12b: Task record" } },
  },
  {
    name: "rejects a missing task title",
    title: "Fix the parser",
    error: "Start the PR title",
    requests: [],
  },
  {
    name: "rejects a task title without a description",
    title: "M0-42: ",
    error: "Start the PR title",
  },
  {
    name: "rejects a missing closing reference",
    body: summary,
    error: "distinct standalone",
    requests: [],
  },
  { name: "rejects a missing body", body: null, error: "distinct standalone" },
  {
    name: "rejects an inline primary reference",
    body: "This work " + primary + "\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects a malformed primary reference",
    body: "Closes #0101\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects repeated closing references",
    body: primary + "\n" + primary + "\n\n" + summary,
    error: "distinct standalone",
    requests: [],
  },
  {
    name: "rejects an alternative directive using GitHub's case and colon forms",
    body: primary + "\nFIXES: #102\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects a comma-separated closing directive",
    body: primary + ", resolves #102\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects a cross-repository directive",
    body: primary + "\nCloses example/elsewhere#102\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects a URL directive in a list",
    body:
      primary +
      "\n- Resolves https://github.com/example/elsewhere/issues/102\n\n" +
      summary,
    error: "distinct standalone",
  },
  {
    name: "accepts ordinary mentions in prose, tables, and examples",
    body:
      primary +
      "\n\n## Summary\nRelated issue: #4. Issue #5 is outside scope." +
      "\n\n| Related issue |\n| --- |\n| #9 |\n" +
      "\n<!-- Ordinary note about #10 -->\n~~~markdown\nSee #11 for context.\n~~~",
    requests: ["101"],
  },
  ...[
    ["running prose", "This also closes #104."],
    ["negated prose", "This does not fix #104."],
    ["a table cell", "| Result | Fixes #104 |"],
    ["a quoted list", "> - Resolves #104"],
    ["inline code", "The example is \x60fixes #104\x60."],
    ["emphasis", "The example is **Fixes** **#104**."],
    [
      "a Markdown link label",
      "The example is [fixes](https://example.invalid/) [#104](https://example.invalid/104).",
    ],
    ["a reference-style link", "The example is [fixes][closing] [#104][issue]."],
    ["a wrapped phrase", "This resolves\n#104."],
    ["a qualified reference in prose", "This resolves example/an_issue#104."],
    ["a URL in prose", "This closes <https://github.com/example/project/issues/104>."],
    ["HTML and numeric entities", "It <b>fix&#101;s</b> &#35;104."],
    ["named entities", "It fixes&colon;&nbsp;&num;104."],
    ["HTML comments", "<!-- Closes #104 -->"],
    ["a split keyword around a comment", "This fi<!-- note -->xes #104."],
    ["fenced code", "~~~markdown\nCloses #104\n~~~"],
    ["indented code", "    Closes #104"],
    ["an HTML block", "<pre>\nCloses #104\n</pre>"],
    ["a decorated heading", "## Closes #104"],
    ["a paragraph continuation", "The rest of this paragraph follows\nCloses #104"],
    ["a backslash escape", "It fixes \\#104."],
    [
      "a link with indirect issue text",
      "It fixes [the issue](https://github.com/example/project/issues/104).",
    ],
  ].map(([context, phrase]) => ({
    name: "rejects another closing phrase in " + context,
    body: primary + "\n\n" + summary + "\n\n" + phrase,
    error: "distinct standalone",
    requests: [],
  })),
  {
    name: "rejects a closing reference that exists only in a comment",
    body: "<!-- " + primary + " -->\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects a closing reference that exists only in a fence",
    body: "~~~markdown\n" + primary + "\n~~~\n\n" + summary,
    error: "distinct standalone",
  },
  {
    name: "rejects a missing summary",
    body: primary + "\n\n## Verification\nTests passed.",
    error: "nonempty PR summary",
    requests: [],
  },
  {
    name: "rejects a template-only summary",
    body:
      primary + "\n\n## Summary\n<!-- Add details -->\n\n## Verification\nTests passed.",
    error: "nonempty PR summary",
  },
  {
    name: "rejects a closed task",
    issues: { 101: { ...task, state: "closed" } },
    error: "open task issue",
  },
  { name: "rejects a missing task", issues: {}, error: "HTTP 404", requests: ["101"] },
  {
    name: "rejects a task with the wrong ID",
    issues: { 101: { ...task, title: "M0-43: Other task" } },
    error: "same task ID",
  },
  {
    name: "rejects a pull request as the primary target",
    issues: { 101: { ...task, pull_request: {} } },
    error: "open task issue",
  },
  {
    name: "rejects a finding as the primary target",
    issues: { 101: { ...task, labels: [label("review-finding")] } },
    error: "open task issue",
  },
];

const withFinding = primary + "\nCloses #102\n\n" + summary;
cases.push(
  {
    name: "rejects more than ten linked issues",
    body:
      Array.from({ length: 11 }, (_, index) => "Closes #" + (101 + index)).join("\n") +
      "\n\n" +
      summary,
    error: "at most ten linked issues",
    requests: [],
  },
  {
    name: "accepts a planner-incorporated finding",
    body: withFinding,
    issues: { 101: acceptedTask, 102: finding },
    requests: ["101", "102"],
  },
  {
    name: "accepts multiple incorporated findings and a task form heading",
    body: primary + "\nCloses #102\nCloses #103\n\n" + summary,
    issues: {
      101: {
        ...task,
        body:
          "### Acceptance criteria\n" +
          incorporation +
          "\n- [x] Incorporates review finding #103",
      },
      102: finding,
      103: { ...finding, title: "Second finding" },
    },
    requests: ["101", "102", "103"],
  },
  {
    name: "rejects a finding on a task without authorization",
    body: withFinding,
    issues: { 101: { ...acceptedTask, labels: [] }, 102: finding },
    error: "Only an authorized task",
    requests: ["101"],
  },
  {
    name: "rejects an unincorporated finding",
    body: withFinding,
    issues: { 101: task, 102: finding },
    error: "not incorporated",
    requests: ["101"],
  },
  {
    name: "rejects a marker under the wrong heading",
    body: withFinding,
    issues: {
      101: {
        ...task,
        body: "## Acceptance criteria\nMain task.\n## Verification\n" + incorporation,
      },
      102: finding,
    },
    error: "not incorporated",
  },
  {
    name: "rejects a marker in a comment or code example",
    body: withFinding,
    issues: {
      101: {
        ...task,
        body:
          "## Acceptance criteria\n<!--\n" +
          incorporation +
          "\n-->\n~~~\n" +
          incorporation +
          "\n~~~",
      },
      102: finding,
    },
    error: "not incorporated",
  },
  {
    name: "rejects an unrelated ordinary issue even with a marker",
    body: withFinding,
    issues: { 101: acceptedTask, 102: { ...finding, labels: [] } },
    error: "open review-finding issue",
  },
  {
    name: "rejects an ambiguous second task even if mislabeled and incorporated",
    body: withFinding,
    issues: { 101: acceptedTask, 102: { ...finding, title } },
    error: "open review-finding issue",
  },
  {
    name: "rejects a closed finding",
    body: withFinding,
    issues: { 101: acceptedTask, 102: { ...finding, state: "closed" } },
    error: "open review-finding issue",
  },
  {
    name: "rejects a pull request as an additional target",
    body: withFinding,
    issues: { 101: acceptedTask, 102: { ...finding, pull_request: {} } },
    error: "open review-finding issue",
  },
  {
    name: "rejects a missing finding",
    body: withFinding,
    issues: { 101: acceptedTask },
    error: "HTTP 404",
  },
  {
    name: "rejects a finding listed ahead of the primary task",
    body: "Closes #102\n" + primary + "\n\n" + summary,
    issues: { 101: acceptedTask, 102: finding },
    error: "open task issue",
    requests: ["102"],
  },
);

const defaultIssues: Issues = { 101: task };

test.each(cases)(
  "$name",
  async ({ title: prTitle, body, issues = defaultIssues, error, requests }) => {
    const directory = await mkdtemp(join(tmpdir(), "taju-pr-task-"));
    const eventPath = join(directory, "event.json");
    const requested: string[] = [];
    const api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const issueNumber = /^\/repos\/example\/synthetic\/issues\/(\d+)$/.exec(
          new URL(request.url).pathname,
        )?.[1];
        if (
          request.method !== "GET" ||
          request.headers.get("Authorization") !== "Bearer synthetic" ||
          !issueNumber
        ) {
          return new Response(null, { status: 400 });
        }
        requested.push(issueNumber);
        const issue = issues[issueNumber];
        return issue ? Response.json(issue) : new Response(null, { status: 404 });
      },
    });

    try {
      await writeFile(
        eventPath,
        JSON.stringify({
          repository: { full_name: "example/synthetic" },
          pull_request: {
            title: prTitle ?? title,
            body: body === undefined ? primary + "\n\n" + summary : body,
          },
        }),
      );
      const runner =
        process.env.TAJU_PR_TASK_RUNTIME === "node"
          ? ["node", "--input-type=module"]
          : [process.execPath, "run", "-"];
      const run = Bun.spawn(runner, {
        stdin: new Blob([command]),
        stdout: "ignore",
        stderr: "pipe",
        env: {
          ...process.env,
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_API_URL: api.url.origin,
          GH_TOKEN: "synthetic",
        },
      });
      const [exit, stderr] = await Promise.all([
        run.exited,
        new Response(run.stderr).text(),
      ]);
      const message = /^error: (.*)$/im.exec(stderr)?.[1];
      if (error) expect(message).toContain(error);
      else expect(stderr).toBe("");
      expect(exit).toBe(error ? 1 : 0);
      if (requests) expect(requested).toEqual(requests);
    } finally {
      api.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  },
);
