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

At milestone close, verify applicable acceptance criteria and capability release gates, then obtain Jesse's disposition. Triage each outstanding review finding by creating a scoped task, deferring it with a reason or closing it with a reason. Review [lessons](../LESSONS.md) using the actual verification and rework evidence.
