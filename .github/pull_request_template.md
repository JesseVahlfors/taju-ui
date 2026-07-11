<!--
Thanks for contributing to lumen! Keep a PR to one idea. If this is a large
change, an issue first saves us both time. See CONTRIBUTING.md.
-->

## What this changes

<!-- What does this change for someone *using* lumen? -->

## Why

<!-- The motivation. Link the issue it closes: "Closes #123". -->

## How to see it work

<!--
The program or command a reviewer can run to watch the change. For a new
component, a small OpenUI Lang snippet that exercises it.
-->

## Checklist

- [ ] `bun run lint` passes
- [ ] `bun run check` passes
- [ ] `bun test` passes (new behavior has a test)
- [ ] `bun run build` succeeds
- [ ] A new component documents itself (`description` + `.describe()` on every prop)
- [ ] Security-sensitive code (`src/server/guard.ts`, `src/lib/href.ts`) — if touched, I read SECURITY.md and added the attack to `test/guard.test.ts`
