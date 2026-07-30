# Changelog

Notable changes to lumen. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Releases are cut by tagging: `git tag vX.Y.Z && git push --tags` runs
[`.github/workflows/release.yml`](.github/workflows/release.yml), which publishes
to npm with provenance and opens the GitHub Release.

## [Unreleased]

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

[Unreleased]: https://github.com/Shinyaigeek/lumen/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Shinyaigeek/lumen/releases/tag/v0.1.0
