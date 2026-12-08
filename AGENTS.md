# TajuUI repository instructions

## Task readiness and ownership

- GitHub issues are the sole source of task status. Start only an open, owner-authorized issue with accepted prerequisites, clear scope and non-goals, applicable requirement and architecture references, ownership, observable acceptance criteria, verification, and no unresolved decision that blocks the work.
- Check for conflicting ownership and capacity before claiming. Claim once, assign the issue owner and apply `in-progress`. Work in a separate worktree and branch.
- There may be at most two occupied execution slots and, independently, at most two open task PRs, including drafts and paused PRs. An investigation, implementation, review or correction still occupies its slot. Only Jesse can pause a task, remove `in-progress` and release its slot. Recheck readiness, capacity and ownership before resuming.
- Serialize overlapping edits to shared contracts, manifests, the lockfile, component registries and entry points. M0-05 and M0-06 must run separately. During M2/M3 overlap, take eligible M2 work first.
- Keep private plans, paths, fixtures and evidence out of the repository, issues, PRs and logs. Use original synthetic fixtures and sanitized results. Keep development guidance under `development/`; `docs/` contains the inherited site. Preserve upstream history and MIT notices.

- During authorized reviews, the reviewer creates or reuses actionable nonblocking `review-finding` issues under the [reviewer rules](development/reviewer-rules.md). The planner explicitly incorporates accepted findings into the target issue's acceptance criteria. The coordinator checks related findings before delegation. Implementers address only findings included in the authorized task's acceptance criteria. Finding creation changes no task authorization, scope, prerequisites or slot use.

## Deliverables and verification

- The issue declares a repository PR or a `private-record` deliverable. Use one PR per repository task. Start the PR and issue titles with the same milestone-form task ID, such as `M0-01:` or `M2-W01:`. Give the PR a primary standalone `Closes #<number>` line, a summary, verification commands/results, skipped checks and reasons, limitations and specification gaps. Apply the linkage and review rules at the PR base. Follow the [finding closure convention](development/plan-template.md#incorporating-and-closing-review-findings) for any additional closing references. Give the independent reviewer the current head.
- Jesse alone approves and merges. Agents submit findings. Shared owner credentials make this a procedural rule. Keep unattended task execution and correction disabled until credential separation and effective enforcement are verified and Jesse authorizes their use.
- A merged, verified PR closes and satisfies its task. For a `private-record`, Jesse accepts evidence privately and manually closes the issue with a sanitized acceptance comment. Cancellation requires a reason, releases the slot, and never satisfies a dependency.
- Verify acceptance criteria and relevant previous behavior, including positive and negative paths, build, lint, types and applicable tests. Check live and offline behavior, security, accessibility and documentation where affected. Escalate new product or architecture decisions to Jesse. Capability exposure requires a separate owner decision and applicable release evidence.
- Until M0-09 establishes mandatory green CI, document inherited failures and show that the change adds none. See [the bootstrap verification record](development/setup-checklist.md#inherited-baseline).

See [reviewer rules](development/reviewer-rules.md) for the correction limit and [LESSONS.md](LESSONS.md) for enforcement evidence.
