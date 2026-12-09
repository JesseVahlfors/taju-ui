# Contributing to TajuUI

Thanks for being here. TajuUI is small, and that's on purpose — a change that
makes it easier to explain is usually the right one.

## Getting set up

Use [Bun 1.4.5](https://bun.sh) for this checkout. The dependency preflight checks
that exact version and installs dependencies from `bun.lock` in frozen mode.

```bash
git clone https://github.com/JesseVahlfors/taju-ui.git
cd taju-ui
bun run deps:preflight
bun run build        # the server and the exporter both read ./dist at runtime
bun run serve        # http://localhost:4130
```

Render something into it from another terminal:

```bash
echo 'root = Page("Hello", [s])
s = Stat("Revenue", "$1.2M", "+12%", "up")' | bun src/cli/taju.ts render -
```

For UI work, `bun run dev` gives you Vite with hot reload; run `bun run serve` at
the same time so there's a server to talk to.

## Before you open a pull request

```bash
bun run lint     # oxlint + oxfmt --check, the same command CI runs
bun run check    # tsc --noEmit
bun test --coverage
bun run build
bun run test:browser
```

`bun run format` applies the formatter and every safe fix. Hosted CI runs frozen
dependency preflight and the verification commands on Ubuntu and Windows.
Use Node 24 and follow the [browser setup](development/setup-checklist.md#browser-regression-suite)
for your platform. Coverage appears in the Bun test output as supporting evidence.

Linting is [oxlint](https://oxc.rs) (`.oxlintrc.json`) and formatting is oxfmt
(`.oxfmtrc.json`); Markdown is left alone. Warnings fail the build, so a rule we
don't want is turned off in the config rather than ignored in passing. Two are
off on purpose: `jsx-a11y/prefer-tag-over-role`, because a chart built from divs
carries `role="img"` and cannot become an `<img>`; and
`jsx-a11y/control-has-associated-label`, which flags a table's empty corner cell.
Where a rule is right in general but wrong on one line, suppress it there with an
`oxlint-disable-next-line` comment that says why.

## The shape of the codebase

| Path | What lives there |
| --- | --- |
| `src/lib/` | The component library: Zod-typed `defineComponent` definitions with React + Tailwind renderers. Shared by the browser (to render) and the server (to generate the guide), so the two cannot drift. |
| `src/server/` | The `Bun.serve` server: static SPA, the REST API, the WebSocket broadcast, persistence, export, and the origin guard. |
| `src/mcp/` | The MCP stdio server. Hosts the web server in-process. |
| `src/cli/` | The `taju` command. |
| `web/` | The Vite + React SPA — tabs, history rail, comment layer, Copy-feedback tray. |

### Adding a component

Add it in `src/lib/`, and that is genuinely all: the browser renders it and
`taju prompt` / `get_ui_guide` documents it from the same definition. Give it a
real `description` and `.describe()` each prop — that text *is* the guide the
agent reads, and it's the only thing standing between the agent and a guess.

Add a test in `test/library.test.ts`, and prefer props that fail loudly over
props that render something misleading. A blank canvas is indistinguishable from
a crash.

## Things worth knowing

**Security changes.** Read [SECURITY.md](SECURITY.md) first. `src/server/guard.ts`
is load-bearing: the origin check is what keeps a random web page from reading
your canvases and speaking into your agent's session. `test/guard.test.ts` pins
it, including the attacks it prevents. If you touch it, add the attack you
thought of to that file.

**Log to stderr, never stdout.** The MCP transport owns stdout. Use `logInfo`
from `src/server/app.ts`.

**Lint severities aren't all `error`.** `noExplicitAny` and `noArrayIndexKey` are
off — the render tree is a static, generic structure where both fire constantly
and mean nothing. The `a11y` rules and `useExhaustiveDependencies` are `warn`:
they're real, they're a known backlog, and they don't block your PR. Fixing one
is a very welcome PR on its own.

**Tests are `bun test`.** They run the real server on port 0, so they never
collide with a TajuUI you have open, and they pass `statePath: null` so they never
touch your `~/.tajuui/state.json`. Please keep both properties.

## Commits and pull requests

Write a commit subject that says what changed for a *user* of TajuUI — "Page long
tables", "Fix IME Enter" — rather than what you did to the code. Explain the why
in the body if it isn't obvious.

Keep a pull request to one idea. If you're planning something large, open an
issue first so we can agree on the shape before you spend the evening on it.

## Distribution

TajuUI is a private package. Consumer runtime support and distribution are
deferred to release planning.

## License

By contributing you agree that your contributions are licensed under the
[MIT License](LICENSE), the same as the rest of TajuUI.
