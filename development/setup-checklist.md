# Repository setup and verification

- Preserve the inherited Lumen history, [MIT license](../LICENSE) and site files in `docs/`.
- Establish approved GitHub milestones and labels, verify the existing task links privately, and use the task and PR forms under `.github/`.
- Keep inherited Pages, release and Dependabot version update definitions out of the active checkout. No workflow in M0-01 deploys or publishes. Any future publishing authorization covers the fork-owned identity, actual package contents, effective credentials and delivery paths.
- Jesse verifies effective Pages source, publishing secret presence or absence by name, Actions and Dependabot settings, installed apps, main branch rules and bypasses. After the bootstrap merge, Jesse confirms that no deployment or release resulted.
- Audit implementer, independent reviewer and coordinator identities and effective approval, merge and bypass permissions without attempting any protected operation. Keep execution supervised until credential separation and enforcement are verified. Jesse decides whether and when to require repository checks.
- Verify new positive and refusal paths using narrowly scoped checks. Document skipped checks and enforcement still pending.

## Browser regression suite

1. On Bun 1.4.5, run `bun run deps:preflight` and `bun run build`.
2. Run `bun run test:browser` with Node.js 24 on PATH. The pinned Playwright 1.65.2 package requires Node.js 20 or later. Node.js runs Playwright, and Bun runs TajuUI.

On Windows the suite uses installed Google Chrome. On Linux, provision the pinned
Chromium headless shell and its OS dependencies after the frozen install with
`node ./node_modules/@playwright/test/cli.js install --with-deps --only-shell chromium`.
The suite reports the actual runner and browser versions. Playwright cases use
`e2e/*.pw.ts` and run separately from `bun test`. Both suites are included in
`bun run check`. Playwright retains traces for failed cases under `test-results/`.

## Historical hosted verification

During [PR #11](https://github.com/JesseVahlfors/taju-ui/pull/11), [run 47899734132](https://github.com/JesseVahlfors/taju-ui/actions/runs/47899734132) was observed queued with no jobs and [run 47900541032](https://github.com/JesseVahlfors/taju-ui/actions/runs/47900541032) ended in startup failure with no jobs. The root cause remains unconfirmed. Both CI and PR task checks subsequently completed successfully on [PR #12](https://github.com/JesseVahlfors/taju-ui/pull/12/checks) and [PR #13](https://github.com/JesseVahlfors/taju-ui/pull/13/checks). Track a new incident issue if this recurs. M0-09 verifies hosted enforcement before requiring green checks.

## Inherited baseline

At the fork baseline `68b6f20837dfa49d264e12acc41ee71418c25d0b`, a frozen install, the web build and application type-check succeeded. The original Windows run recorded 238 passing tests and 14 failures. Eleven failures concerned Windows data paths, one concerned symlink privileges, and two assumed POSIX persistence paths. The checkout formatter reported CRLF mismatches. At that baseline, inherited CI ran on Ubuntu with floating Bun. PR #13 subsequently pinned Bun 1.4.5.

The Windows data-path and symlink cases are tracked in [#4](https://github.com/JesseVahlfors/taju-ui/issues/4), and persistence cases in [#5](https://github.com/JesseVahlfors/taju-ui/issues/5).

Until M0-09 establishes mandatory green CI, compare against the inherited baseline under equivalent conditions. Report actual results for each PR and require that it introduces no new failures. The original Windows results can vary with checkout configuration and symlink privileges.
