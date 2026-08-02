# Changelog

Notable changes to lumen. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Releases are cut by tagging: `git tag vX.Y.Z && git push --tags` runs
[`.github/workflows/release.yml`](.github/workflows/release.yml), which publishes
to npm with provenance and opens the GitHub Release.

## [Unreleased]

### Changed

- **Titles are sized by where they sit**, not by what the program asks for. One
  four-step scale runs through every component — page (big, ruled off), section
  (accent bar and hairline), panel (plain semibold on its own surface), label
  (small caps) — and each titled container renders its children a step down. A
  `Heading`'s `level` is now relative to its container, so a heading inside a
  Card can no longer outshout the Card, and Markdown headings are measured from
  wherever the prose sits.
- **The web shell fits a phone.** The top bar wraps instead of pushing the page
  wider than the viewport, which used to leave a dead strip of scroll down the
  right of every other row; the feedback tray gives its note box a full row on
  narrow screens.

### Added

- A render with no title of its own takes the title of the `Page` it draws, so
  the history rail and the top bar name the view instead of "Render #7".
- **History on a phone.** The rail is hidden below `md`, which left past renders
  unreachable there; a 🕘 button in the top bar now opens them as a drawer.

## [0.1.1] — 2026-07-30

### Added

- **13 components**, for the shapes an agent kept flattening into prose:
  `Graph` (nodes and edges, laid out by lumen — architecture, dependencies, a
  state machine), `AnnotatedCode` (notes pinned to the lines they are about),
  `Compare` (options × criteria, with your recommendation marked), `JsonTree`,
  `StackTrace` (library frames collapsed), `DiffStat`, `Board`, `Video`,
  `FileRef`, and four inputs: `Review` (one verdict per finding, in a single
  answer), `Rank` (drag to prioritise), `MultiSelect` and `FilePicker`.
- **`patch_ui`** — update only the statements you name, so a long job's view can
  stay live (`Spinner`, `Steps`, `Progress`, a filling `Terminal`) without
  re-sending the whole program. A patch takes the current history slot rather
  than adding one, so ticking a progress bar does not bury the renders before
  it. Also `lumen patch <file|->`.
- **`await_input`** — the one, opt-in way an answer reaches the agent without
  the clipboard: it blocks until you submit a `Choice`/`Form`/`Review`, and the
  browser tells you it is waiting. Bounded by a timeout, never carries comments,
  and with no wait outstanding everything batches for the clipboard as before.
- **Data by reference** — `Table(src: "./bench.csv")` reads a
  `.csv`/`.tsv`/`.json`/`.jsonl` file inside the working directory instead of
  making the agent transcribe every row. Confined to the workspace (symlinks
  resolved first), extension-limited, and capped at 8MB / 5000 rows.
- **Editor links** — `FileRef("src/app.ts", 88)`, and the paths in `Diff`,
  `FileTree` and `StackTrace`, open in your editor at the line. lumen builds the
  URI from a fixed table of schemes; an agent-written `vscode://` href is still
  refused. `LUMEN_EDITOR` picks the editor, `none` turns links off.
- **`Table(filterable: true)`** — a search box for tables whose length you could
  not predict. Filtering spans the whole table, not the visible page.
- **Resolve on a comment** — mark a point addressed and it drops out of the next
  Copy feedback, so round two does not re-send what round one fixed. The comment
  stays in the popover; a part with nothing outstanding shows ✓ instead of 💬.
- **`lumen setup --client`** — register with Cursor, Windsurf, VS Code, Gemini
  CLI, Zed or Codex CLI, each in the config shape it actually reads. Asking for
  a scope a client does not have is an error rather than a file nothing reads.
  The skill stays Claude Code specific.
- **`LUMEN_HOST` / `lumen setup --host`** — bind the canvas to an address other
  than `localhost` (`0.0.0.0` to serve every interface) so another device can
  open it: a container, a VM, a remote dev box, a second screen. `setup --host`
  records it in the MCP entry, which is the only channel a client-spawned server
  has. Startup prints the LAN addresses, and warns that a wildcard bind puts the
  canvas in reach of anyone who can reach the port.

### Fixed

- A server bound to `0.0.0.0` no longer publishes `http://0.0.0.0:<port>` as its
  URL — to the agent, to the browser it auto-opens, and in the MCP instructions.
  That is a bind address, not a destination, and it does not connect on macOS or
  Windows. It now publishes `localhost`, which a wildcard bind also answers.

## [0.1.0] — 2026-07-30

First public release, on npm as
[`@shinyaigeek/lumen`](https://www.npmjs.com/package/@shinyaigeek/lumen).

### Added

- **A live canvas on localhost.** An agent describes a view in OpenUI Lang and it
  renders at http://localhost:4123 over a WebSocket — each render replaces the
  view, live, with no page reload.
- **50 components** — layout (`Page`, `Grid`, `Card`, `Tabs`, `Accordion`),
  data (`Table`, `Stat`, `BarChart`, `LineChart`, `Donut`, `Gauge`, `Heatmap`),
  coding (`Diff`, `FileTree`, `Terminal`, `Code`, `Steps`, `Checklist`), prose
  (`Markdown`), media (`Image`, `Audio`) and inputs.
- **An MCP server + a CLI.** `lumen setup` registers lumen with Claude Code so
  it spawns the server for you, and installs a `lumen` skill holding the language
  guide; `lumen serve|render|export|fork|canvases|clear|prompt` drive it by hand.
- **Feedback by clipboard, difit-style.** Comment on any part of a view, or
  select text to comment on just that passage; answer any `Form`/`Choice`; then
  **Copy feedback** turns the whole batch into one prompt you paste into your
  agent. Comments live in the browser's localStorage and never touch the server.
- **Diff mode.** The **± Diff** toggle swaps the canvas for a GitHub-style
  unified diff of a render against its predecessor, and each part's comment
  popover shows its own before → after source.
- **Canvases.** Multiple named views as browser tabs, each with its own history,
  branchable with **⑂ Branch** (or `fork_canvas`) to keep alternatives side by
  side.
- **Export.** Download any view as a single self-contained HTML file, inert by
  construction — no websocket, no inputs, no comment layer.
- **Origin-checked by default.** A localhost bind is not a trust boundary, so
  every request and WebSocket upgrade is origin-checked, `Host` is pinned to
  loopback (DNS-rebinding safe), and POSTs must be JSON. The four end-to-end
  attacks are pinned in `test/guard.test.ts`.

[Unreleased]: https://github.com/Shinyaigeek/lumen/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/Shinyaigeek/lumen/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Shinyaigeek/lumen/releases/tag/v0.1.0
