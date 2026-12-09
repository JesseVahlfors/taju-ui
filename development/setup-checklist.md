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

During [PR #11](https://github.com/JesseVahlfors/taju-ui/pull/11), [run 47899734132](https://github.com/JesseVahlfors/taju-ui/actions/runs/47899734132) was observed queued with no jobs and [run 47900541032](https://github.com/JesseVahlfors/taju-ui/actions/runs/47900541032) ended in startup failure with no jobs. The root cause remains unconfirmed. Both CI and PR task checks subsequently completed successfully on [PR #12](https://github.com/JesseVahlfors/taju-ui/pull/12/checks) and [PR #13](https://github.com/JesseVahlfors/taju-ui/pull/13/checks). Track a new incident issue if this recurs. M0-09 records the verified cross-platform baseline below.

## Inherited baseline

At the fork baseline `68b6f20837dfa49d264e12acc41ee71418c25d0b`, a frozen install, the web build and application type-check succeeded. The original Windows run recorded 238 passing tests and 14 failures. Eleven failures concerned Windows data paths, one concerned symlink privileges, and two assumed POSIX persistence paths. The checkout formatter reported CRLF mismatches. At that baseline, inherited CI ran on Ubuntu with floating Bun. PR #13 subsequently pinned Bun 1.4.5.

The Windows data-path and symlink cases are tracked in [#4](https://github.com/JesseVahlfors/taju-ui/issues/4), and persistence cases in [#5](https://github.com/JesseVahlfors/taju-ui/issues/5).

## Hosted CI baseline

The [M0-09 candidate run](https://github.com/JesseVahlfors/taju-ui/actions/runs/48164643987)
passed on the tested PR merge commit `41c0a73d4e29ff0aab488194417a4d35176aa604`.
Both jobs used Bun 1.4.5, frozen preflight, lint and format, strict TypeScript
checking (including the preflight script and both test suites), the full Bun suite
with coverage, the production build, and all three browser tests with Playwright 1.65.2
and Node 24.22.3. The two preflight refusal tests passed on both platforms.

| GitHub check name | Runner | Bun passed / skipped / failed | Function / line coverage | Browser (3 passed per platform) |
| --- | --- | --- | --- | --- |
| [Verify Ubuntu](https://github.com/JesseVahlfors/taju-ui/actions/runs/48164643987/job/147826096525) | `ubuntu-latest` (Ubuntu 26.04) | 329 / 2 / 0 | 69.12% / 73.52% | Playwright-managed Chromium headless shell 159.0.8154.6 (build 1255) with OS dependencies |
| [Verify Windows](https://github.com/JesseVahlfors/taju-ui/actions/runs/48164643987/job/147826097425) | `windows-2025` (Windows Server 2025) | 331 / 0 / 0 | 69.12% / 73.52% | Installed Google Chrome 158.0.8127.89 |

- Checkout lint and format passed on both runner images under the repository's LF policy.
- All eleven former data-path failure behaviors passed through the current data
  and HTTP tests, including relative resolution, directory and missing-file diagnostics,
  all eight data reader cases, and the Table HTTP response and refusals.
- The default persistence path and corrupt or foreign snapshot cases passed on
  both platforms.
- Real file-symlink tests for approved in-workspace reads, sibling workspace refusal,
  and disallowed in-workspace extensions passed on both hosted runners, including the
  escape behavior in the former Windows symlink failure. Local Windows runs can skip
  those three cases if link creation returns `EPERM`.
- Ubuntu skipped reading approved data through a real in-workspace directory
  junction and refusing a real directory junction to a sibling workspace. Both
  cases require Windows and passed in the Windows job. The Windows job skipped
  the Linux-only browser provisioning step and ran the full browser suite with Chrome.

The verified matrix supersedes the inherited baseline exception when M0-09 is
merged. Review policy requires green `Verify Ubuntu`, `Verify Windows` and
[`task-contract`](https://github.com/JesseVahlfors/taju-ui/actions/runs/48164644182/job/147826096635).
Coverage is supporting evidence without a percentage gate. GitHub branch
protection is a separate, owner-controlled setting.
