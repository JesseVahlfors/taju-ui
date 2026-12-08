# Independent review

Read [AGENTS.md](../AGENTS.md), the linked issue and the current PR head. Apply the rules on the PR's base. Review scope and acceptance against the approved product and architecture decisions available to you. Review relevant positive and negative checks, regressions, and the reported CI result. During foundation remediation, compare failures against the documented baseline. Check instantiated PR text and deliverables for placeholders. Check relevant open findings and verify claimed resolutions at the actual head.

- **Blocking** findings include an acceptance failure, regression, violated architecture or missing verification for a material new path. Report the affected behavior and evidence at the reviewed head. Address blocking findings within the authorized scope in the bounded correction round.
- **Nonblocking** findings that are actionable and outstanding go in linked `review-finding` issues. During an authorized review, the independent reviewer may create a finding with its initial label and milestone and cite existing findings in the PR review without individual owner approval. This is the full issue-write authority. Issue comments, edits, post-creation metadata changes and closure require separate authority. Jesse alone approves and merges.
- **Informational** findings stay in the detailed PR review. When the same issue appears on two distinct PRs, consider a finding issue or a [LESSONS.md](../LESSONS.md) proposal. Reuse existing remediation tasks where applicable. Any implementation still requires explicit authorization.
- **Specification or architecture gaps** block acceptance only when material to the PR. Record other gaps and escalate to Jesse before dependent work relies on a decision. Record approved decisions in the authoritative scope.

Before filing, check all open findings and closed findings from the current and previous milestones. Compare the affected behavior or problem and the relevant file or component. Cite an existing record in the PR review when it covers the same problem. If a resolved problem genuinely regressed, cite the old record in the new finding and distinguish the new evidence. Record the source PR and review, full reviewed commit, code location, problem and evidence, observable acceptance expectation, milestone, and candidate task if there is a clear match. Sanitize evidence before posting.

Submit a formal GitHub PR review with counts and a marker on its own line. Use the task ID, the full reviewed commit SHA, and the `verdict=blocking:<count>,nonblocking:<count>,informational:<count>,gaps:<count>` field for finding counts. Use `round=initial` for the first review and `round=correction` for the focused review after a correction.

```html
<!-- vera-review task=M0-01 round=initial head=0123456789abcdef0123456789abcdef01234567 verdict=blocking:0,nonblocking:1,informational:2,gaps:0 -->
```

Confirm the author against the authorized reviewer identity and check the submitted PR review and its commit against the current PR head using GitHub metadata. The marker provides a summary. Real review metadata determines identity and the reviewed commit. In chat, summarize verification, merge blockers by count or none, correction status and decisions Jesse needs to make. Keep nonblocking details and informational findings in the PR review and linked backlog. Jesse alone approves and merges. Review private evidence in the authorized private record.

Allow at most one autonomous round of blocking corrections in the same PR. Re-review the blockers and regressions introduced by the fix at the new head. A clean rebase with passing checks uses no correction round. Verify substantive conflict resolutions and obtain focused review at the changed head. Escalate remaining blockers and any further round to Jesse. Keep unattended execution and correction disabled until credential separation and effective enforcement are verified and Jesse authorizes their use.
