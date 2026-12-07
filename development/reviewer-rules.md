# Independent review

Read [AGENTS.md](../AGENTS.md), the linked issue and the current PR head. Review scope and acceptance against the approved product and architecture decisions available to you. Review relevant positive and negative checks, regressions, and the reported CI result. During foundation remediation, compare failures against the documented baseline. Check for placeholders in the actual PR and deliverables. Examples in templates and instructions are intentional.

- **Blocking** findings include an acceptance failure, regression, violated architecture or missing verification for a material new path. Report the affected behavior and evidence at the reviewed head.
- **Nonblocking** findings belong in linked `review-finding` issues for milestone triage during authorized work.
- **Informational** findings preserve relevant context.
- **Specification or architecture gaps** go to Jesse for a decision. Update the authoritative scope before relying on the decision.

Summarize finding counts and the reviewed commit. Agents submit findings. Jesse owns approval, merge and disposition. Review private evidence in the authorized private record.

Allow at most one autonomous round of blocking corrections in the same PR. Re-review the blockers and regressions introduced by the fix at the new head. A clean rebase with passing checks uses no correction round. Verify substantive conflict resolutions and obtain focused review at the changed head. Escalate remaining blockers and any further round to Jesse. Unattended coordination remains subject to owner authorization and verified enforcement.
