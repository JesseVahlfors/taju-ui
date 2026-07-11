# lumen ✦

**A live canvas that lets a coding agent describe rich UI — and see it rendered in your browser.**

Your agent doesn't return a wall of text. It calls a tool, describes an interface
in a compact declarative language ([OpenUI Lang](https://openui.com) by
thesys), and lumen renders it live on `localhost` with a polished,
Tailwind-styled component set: stat cards, tables, charts, timelines, tabs,
markdown, callouts, and more.

```
 agent ──(render_ui / lumen render)──▶  lumen server ──WebSocket──▶  your browser
        OpenUI Lang program                (Bun)                     live rich UI
```

- **Two ways in** — an **MCP server** (for Claude Code & other agents) and a **CLI**.
- **Rich components** — ~29 Tailwind components (layout, data, charts, feedback, interactive).
- **Live** — every render hot-swaps the browser view over a WebSocket; a history rail keeps past renders.
- **Self-correcting** — `render_ui` validates the program server-side and reports unknown components / missing props back to the agent.
- **No API keys, offline** — the agent *is* the model, so lumen just parses and renders. Nothing leaves your machine.

---

## Quick start

Requires [Bun](https://bun.sh) ≥ 1.1.

```bash
bun install
bun run build        # bundles the web UI into ./dist
```

### Use it from the CLI

```bash
bun run serve                        # starts http://localhost:4123 and opens your browser
echo 'root = Page("Hello", [s])
s = Stat("Revenue", "$1.2M", "+12%", "up")' | bun src/cli/lumen.ts render -
```

The browser updates instantly. See `lumen prompt` for the full language + component guide.

### Use it from Claude Code (MCP)

```bash
bun src/cli/lumen.ts setup          # this project;  --user for every project
```

`setup` registers lumen as an MCP server, so Claude Code **spawns it for you** —
you never run `lumen serve` yourself. It merges into an existing config (backing
it up first) and pre-approves the server so there's no first-run prompt. Pass
`--dry-run` to see what it would write.

It also installs a `lumen` skill at `.claude/skills/lumen/SKILL.md` (`~/.claude`
with `--user`), holding the OpenUI Lang guide and worked recipes for the cases
where a view beats prose. That pairs with the instructions the MCP server sends
on connect, which are what make the agent reach for the canvas **unprompted** —
rendering a `Diff` when it explains a change, `Steps` for a plan, a `Choice`
when it needs you to decide — instead of waiting to be asked. The split is
deliberate: the instructions are short because they sit in the system prompt
every turn; the skill is long because it is read only when the agent is about to
render.

It then prints the one thing it cannot do for you:

```bash
claude --dangerously-load-development-channels server:lumen
```

That flag turns on the [channel](#who-is-listening--and-pushing-to-the-agent), which
is what lets lumen push your messages into the session. It is required every
session: channels cannot be enabled from `settings.json` (its `channelsEnabled`
key is a managed-settings org gate, not an opt-in), Claude Code has no way to set
default CLI flags, and custom channels aren't on the research-preview allowlist —
*“Being in `.mcp.json` isn't enough to push messages: a server also has to be
named in `--channels`.”* Without the flag lumen still works; the agent just polls
`await_feedback` instead of being told.

To register it by hand instead, add to `~/.claude.json` (or a project
`.mcp.json`):

```json
{
  "mcpServers": {
    "lumen": {
      "command": "bun",
      "args": ["/absolute/path/to/lumen/src/cli/lumen.ts", "mcp"],
      "env": { "LUMEN_PORT": "4123" }
    }
  }
}
```

Registered by hand you get the tools and the instructions, but not the skill —
copy it in with `lumen setup` when you want one.

Then just work as usual, or ask for a view explicitly (*"show me X with lumen"*).
Either way the agent will:

1. call **`get_ui_guide`** to learn the component vocabulary,
2. call **`render_ui`** with an OpenUI Lang program,
3. — and the UI appears at `http://localhost:4123` (opened automatically on the first render).

Tools exposed: `render_ui`, `get_ui_guide`, `clear_ui`, `await_feedback`,
`reply_feedback`, `fork_canvas`, `list_canvases`, `close_canvas`, `export_canvas`.

### Multiple canvases (tabs) — branch a conversation

Renders live on named **canvases**, shown as tabs in the browser. `render_ui`
targets the `"main"` canvas unless you pass a `canvas` name (an unknown name
creates a new tab). Each canvas keeps its own current view, history, comment
threads and Ask log — independent from the others.

To explore an alternative without losing the original, **`fork_canvas`** branches
a canvas into a new one seeded with its current view; render to the new canvas to
change it. The human can do the same from the browser with the **⑂ Branch** button.
`list_canvases` shows what's open; `close_canvas` (or the tab's ✕) removes one.
`await_feedback` reports which canvas each message came from, so the agent acts on
the right tab.

### Talking back to the agent — both ways

The rendered view has two inputs so the human can reply:

1. **Ask** — a simple bar at the bottom for an **overall question** about the view.
2. **Comment** — toggle **Comment** mode, then click any part of the view to open an **inline comment popover anchored to that block**, Notion-style: leave a comment, read the thread, and the part stays highlighted with a 💬 count. Each comment carries the part's statement id back to the agent.

And the conversation goes **back** to the human, not just a re-render:

- **The agent replies in words** — after `await_feedback` returns a message (with its `message_id`), the agent calls **`reply_feedback`** to answer. Comment replies appear as an agent turn (🤖) in that part's popover thread; answers to an overall question appear in the **Ask conversation log** above the bar. A part's thread persists across re-renders, so a comment and its reply stay together.
- **Changes quote their diff** — every `render_ui` is diffed against the previous render per part. Changed parts get an **✨ updated** marker on the canvas, and their popover shows the exact **before → after** source — so the human sees precisely what their comment changed, no manual diffing.

### Who is listening — and pushing to the agent

lumen delivers the human's messages to the agent two ways.

**Channels (push).** lumen declares the [`claude/channel`](https://code.claude.com/docs/en/channels-reference)
capability, so when you type in the browser the message is pushed straight into
your Claude Code session as a `<channel source="lumen">` event — the agent hears
it without polling, even between turns. Channels are a research preview: you need
Claude Code ≥ 2.1.80 and, since custom channels aren't allowlisted yet, must start
it with `--dangerously-load-development-channels server:lumen`.

The push is **on for a localhost bind and off otherwise**. A channel puts text in
front of the agent that it never asked for, so exposing the Ask bar to a network
with `--host 0.0.0.0` would hand anyone who can reach it a prompt-injection
channel. `LUMEN_CHANNEL=1` forces it on, `0` off. See [Security](#security) for
why the localhost bind alone is not what makes this safe.

**Polling (fallback).** Without channels, the agent only receives messages while
blocked in `await_feedback`. The Ask bar says which it is — *“Agent is listening”*
or *“N queued — the agent will see them when it next checks”* — rather than
looking like a chat and answering like a void. If a message is still unread,
**every other tool result carries the unread count**, so whatever the agent does
next it finds out someone is waiting. Rendering a `Form` or a `Choice` also tells
the agent to go wait on `await_feedback`.

Either way `await_feedback` stays the read path: a channel event is the doorbell,
not the delivery, so the message keeps its `message_id` and part id.

The agent receives feedback via **`await_feedback`** (long-polls until the user replies); each message includes a `message_id` and, for comments, the exact part id it targets. A typical loop:

```
render_ui  →  (user asks / comments)  →  await_feedback  →  reply_feedback and/or render_ui  →  …
```

### Asking with UI, not prose — inputs that come back as data

The agent can also **ask a question by rendering it**. `Choice` is a row of buttons
that post their value the moment they're clicked; `Form` wraps `TextInput`,
`Textarea`, `Select`, `Checkbox`, `RadioGroup` and `Slider` fields and posts them
all on submit.

```
root = Page("Deploy review", [pick, cfg])
pick = Choice([yes, no], "Ship it?", "approved")
yes = { label: "Deploy", value: "true", tone: "primary" }
no  = { label: "Hold",   value: "false", tone: "danger" }
cfg = Form([region, replicas], "Create", "Environment")
region = Select("region", ["us-east-1", "eu-west-1"], "Region")
replicas = Slider("replicas", "Replicas", 1, 9, 1, 3)
```

The human's answers arrive at `await_feedback` as structured `data`, keyed by each
field's `name` — no parsing of prose:

```json
{ "approved": "true" }
{ "region": "eu-west-1", "replicas": 3 }
```

Fields only submit from inside a `Form`, and only the live render accepts input —
a form scrolled back to in the history rail is a record, not an input.

---

## The language (OpenUI Lang)

One statement per line, positional args, `root` is the entry point:

```
root = Page("Quarterly Review", [kpis, note], "Q4 FY26")
kpis = Grid([r, u, c], 3)
r = Stat("Revenue", "$1.24M", "+18% QoQ", "up")
u = Stat("Active users", "451k", "+9%", "up")
c = Stat("Churn", "2.1%", "-0.3pp", "down")
note = Callout([body], "📈", "Takeaway")
body = Markdown("Revenue growth is **accelerating**.")
```

`BarChart`, `LineChart` and `AreaChart` also take a `series` array to plot
several series at once (bars group, or stack with `stacked`). `Table` cells may
be strings, numbers, or `{ text, tone }` pills, with per-column `align` and an
optional `sortable` header and a `pageSize` that pages long tables. Sorting
spans the whole table, not the visible page.

Run `lumen prompt` (or the `get_ui_guide` tool) to print the authoritative,
always-in-sync catalog. Component families:

| Family | Components |
| --- | --- |
| **Layout** | `Page` `Stack` `Row` `Grid` `Section` `Card` `Divider` |
| **Text** | `Heading` `Text` `Markdown` `Code` `Badge` |
| **Data** | `Stat` `Table` `KeyValue` `List` `Timeline` `Progress` |
| **Feedback** | `Alert` `Callout` |
| **Interactive** | `Button` `Link` `Tabs` `Accordion` |
| **Charts** | `BarChart` `LineChart` `AreaChart` `Donut` `Sparkline` `Gauge` `Heatmap` |
| **Media** | `Image` `Avatar` |
| **Code & change** | `Diff` `FileTree` `Terminal` `Steps` `Checklist` |
| **Input** | `Form` `TextInput` `Textarea` `Select` `Checkbox` `RadioGroup` `Slider` `Choice` |

---

## CLI reference

```
lumen setup [--user] [--dry-run]       Register lumen with Claude Code (it then starts lumen for you)
lumen serve [--port <n>] [--no-open]   Start the web UI server
lumen mcp   [--port <n>]               Run as an MCP server over stdio
lumen render <file|-> [--title <t>]    Send an OpenUI Lang doc to a running server
lumen clear                            Clear the current view
lumen feedback [--wait <secs>]         Drain pending user questions/comments ('--wait' long-polls)
lumen export [canvas] [--format html|oui] [--out <file>]   Save a canvas to a file
lumen prompt                           Print the OpenUI Lang guide + catalog
```

Env: `LUMEN_PORT` (default `4123`), `LUMEN_OPEN` (`0` = never open a browser, `1` = force),
`LUMEN_STATE` (snapshot path, default `~/.lumen/state.json`; `0` disables persistence),
`LUMEN_ALLOWED_HOSTS` (extra `Host` values to accept — see [Security](#security)).

### Export — keep a view after the server is gone

Hit **⇩ Export** in the header, run `lumen export`, or have the agent call
**`export_canvas`**. `html` writes a **self-contained page** — the script and
styles are inlined, so it opens straight from disk with no server and no
network. It renders read-only: there is no websocket, and with no submit or
comment providers the forms and comment layer are inert by construction.
`oui` writes the OpenUI Lang source instead, which `lumen render` will replay.

```bash
lumen export main --out report.html     # a snapshot you can email
lumen export main --format oui          # the program that produced it
```

### Persistence

Canvases, their history, and the whole human⇄agent thread are snapshotted to
`~/.lumen/state.json` and restored on startup — restarting your editor or MCP
client no longer throws the session away. The agent's read cursor is saved too,
so it isn't handed every past message again on the next `await_feedback`.
Writes are debounced and atomic. Set `LUMEN_STATE=0` to run purely in memory.

---

## Security

lumen binds to `localhost`, but **a localhost bind is not a trust boundary** —
it keeps lumen off the network, not away from your browser. Any page you happen
to have open can send requests to `http://localhost:4123`; WebSockets aren't
covered by the same-origin policy at all, and a `text/plain` POST is a CORS
*simple request* that needs no preflight. Left open, a page on `evil.example`
could read every canvas and the entire human⇄agent thread over `/ws`, and POST
`/api/feedback` to speak into your agent's session.

So lumen treats the **origin** as the boundary (`src/server/guard.ts`):

- **Every request and WebSocket upgrade is origin-checked.** A browser always
  sends `Origin` on cross-origin requests, on POSTs and on WS handshakes; lumen
  requires it to match the `Host` the request arrived on. That is the
  same-origin rule, and it needs no configuration — `localhost`, `127.0.0.1` and
  a LAN address all work. The opaque `null` origin is never trusted.
- **`Host` is pinned to loopback**, so a page whose DNS points at `127.0.0.1`
  (DNS rebinding) is refused too. Set `LUMEN_ALLOWED_HOSTS=a.example,b.example`
  if you front lumen with a reverse proxy.
- **POST bodies must be `application/json`.** That takes the request out of the
  CORS simple-request set, so the browser has to preflight — and lumen answers
  no preflight, because it publishes no CORS headers.
- A request with **no `Origin`** is allowed: that's a non-browser client (the
  lumen CLI, curl), which this cannot defend against anyway — a program making
  raw requests sets whatever headers it likes.

`test/guard.test.ts` pins all of the above, including the four end-to-end
attacks it prevents.

Beyond that: lumen makes **no network calls and needs no API keys** — the agent
is the model. Rendered output is data, not code: `render_ui` parses OpenUI Lang
and renders a fixed component set; there is no `eval` and no raw-HTML sink.
Exported HTML is inert by construction (no websocket, no submit or comment
providers).

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## How it works

- **`src/lib/`** — the component library: Zod-typed [`defineComponent`](https://openui.com) definitions with React + Tailwind renderers, shared by the browser (to render) and the server (to generate the guide, so the two never drift).
- **`src/server/app.ts`** — a `Bun.serve` server: static SPA + `/api/render` + a WebSocket that broadcasts each new document.
- **`src/mcp/mcp.ts`** — the MCP stdio server; hosts the web server in-process and validates programs with `@openuidev/lang-core`'s parser.
- **`web/`** — a Vite + React SPA that subscribes over WebSocket and renders the current program with `<Renderer>` from `@openuidev/react-lang`.

Built on the MIT-licensed [OpenUI](https://github.com/thesysdev/openui) by thesys.

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for
how to get set up, what CI checks, and how to add a component. By participating
you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Security reports go
through [SECURITY.md](SECURITY.md), not the public issue tracker.

## License

MIT — see [LICENSE](LICENSE). Built on the MIT-licensed
[OpenUI](https://github.com/thesysdev/openui) by thesys.
