# Milestone planning and task issues

Record milestones, task IDs, issue links and dependencies in the private implementation plan. GitHub issues carry task status. Refine later milestone issues using accepted evidence from earlier work.

| Task ID example | Type | Deliverable | Prerequisite evidence |
| --- | --- | --- | --- |
| M0-08 | Investigation | Private record | Verified, merged M0-01 PR |
| M2-W01 | Investigation | As declared in the issue | Accepted prerequisite evidence from the issue |

Use the [task issue form](../.github/ISSUE_TEMPLATE/task.yml) to record the objective, scope and non-goals, ownership, requirements, prerequisites and their required completion evidence, acceptance criteria, verification and open decisions. Apply workflow labels only when applicable.

| Label | Meaning |
| --- | --- |
| `authorized` | Jesse authorized execution subject to current readiness and capacity. |
| `in-progress` | The issue occupies a slot until accepted closure, cancellation or an explicit owner pause. |
| `paused` | Jesse released the execution slot while work is blocked. Remove `in-progress` and reassess readiness before resuming. |
| `deliverable: private-record` | Jesse accepts evidence privately and manually closes the issue with a sanitized comment. |
| `review-finding` | Linked nonblocking finding for milestone triage. |

## Incorporating and closing review findings

The planner reconciles related findings, records approved decisions in the authoritative scope, and lists every accepted finding in the target task's `## Acceptance criteria` (or the issue form's `### Acceptance criteria`) with its observable outcome and an exact checklist entry:

```markdown
- [ ] Incorporates review finding #123
```

The coordinator checks relevant findings before delegation. Codex works only on findings explicitly incorporated in the delegated authorized task. A candidate nomination or a new finding changes neither task scope nor authorization, prerequisites or slot use.

For a PR whose base includes the workflow refinement, put the primary task's exact `Closes #<number>` line first. Within GitHub's limit of ten linked issues per PR, put each incorporated and resolved finding on a separate `Closes #<number>` line. The check requires distinct references in this format and checks the matching open primary task, authorization for additional closures, an exact acceptance checklist entry and an open issue labeled `review-finding` for each additional target. Independent review verifies the resolution at the current head. Jesse's merge into the default branch closes the linked issues.

GitHub also interprets closing keywords in default-branch PR descriptions and commit messages, including case and colon variants and repository-qualified issue references. The task check recognizes standalone directives. For ordinary links use `Related issue: #123` or `Issue #123 is outside scope` in PR descriptions and commits. Wording such as `does not fix #123` contains a GitHub closing phrase and should be rewritten before submission. Check the PR's linked issues and commit messages for unintended closures. See [GitHub's closing keyword documentation](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue).

At milestone acceptance (M0-10 for M0), enumerate every outstanding milestone finding and record Jesse's decision to resolve, defer or dismiss each with its reason. Route implementation through explicitly scoped, authorized work. Review [lessons](../LESSONS.md) using the actual verification and rework evidence.
