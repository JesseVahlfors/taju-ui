# Lessons

The initial observations come from earlier project work. Record TajuUI incidents with the affected issue or PR, root cause, proposed safeguard, actual enforcement status and verification evidence. Prefer architecture, types or schemas, tests, lint or CI, templates, then prose. Open an issue for stronger enforcement when a lesson recurs twice with prose as its only safeguard.

| ID | Inherited observation | TajuUI safeguard and evidence |
| --- | --- | --- |
| L-01 | Task status drifted between records | GitHub issues are the status authority. M0-01 defines slot labels and explicit accepted and canceled dispositions. Capacity checks are manual. |
| L-02 | Agents wrote approvals | Owner-only approval and merge are procedural with shared owner credentials. M0-01 requires an effective credential and repository settings audit. |
| L-03 | Nonblocking findings led to repeated review | M0-01 reviewer rules classify findings, limit corrections and bound re-review. Enforcement is procedural. |
| L-04 | PRs omitted task IDs | M0-01 adds the read-only task linkage check and verifies it against valid and invalid samples. |
| L-05 | Changed behavior went untested | PR evidence is required by the template. M0-07 and M0-09 add behavior-specific checks. M0-09 reports coverage as evidence without imposing a percentage threshold. |
| L-06 | Specification gaps appeared during review | M0-01 task and PR templates expose open decisions and gaps. |
| L-07 | Dependency problems surfaced late | M0-03 adds `bun run deps:preflight` to contributor setup and existing CI. Frozen installation fails when a dependency change requires updating the lockfile. |
| L-08 | Code broke on a supported runtime | M0-03 declares Bun 1.4.5 in `package.json`, pins it in CI, and checks the running version before installing dependencies. M0-09 establishes the platform matrix. |
| L-09 | PRs #11–13 exposed unclear finding ownership and missing committed checker regressions. PRs #11 and #17 exposed inconsistent handling of closing phrases in prose. | M0-11 assigns finding ownership and adds committed tests that run the read-only PR checker against synthetic event and issue data. CI checks standalone closing directives, finding incorporation and target eligibility. Deduplication and verification of resolved findings remain review duties. |
| L-10 | PR #11's hosted PR task workflow failed to start. Root cause unconfirmed. | The [hosted verification record](development/setup-checklist.md#historical-hosted-verification) records the incident and subsequent successful hosted checks on PRs #12 and #13. Record a new issue if it recurs. |

At milestone acceptance and at project close, record a resolve, defer or dismiss decision with reasons for each outstanding review finding and examine recurring failures, review effort, wait time, conflicts, rework and agent usage per merged task. Use the evidence to decide which safeguards need stronger enforcement.
