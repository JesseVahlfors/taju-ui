# Security policy

## Reporting a vulnerability

**Please don't open a public issue for a security bug.**

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/Shinyaigeek/lumen/security/advisories/new)
form. If that isn't available to you, open a public issue that says only *"I have
a security report, please provide a contact"* — with no details — and you'll get
a private channel.

Please include what you'd want to receive yourself: what an attacker can do, the
steps to reproduce it, and the version or commit you saw it on. A proof of
concept helps a lot.

Expect an acknowledgement within a few days. lumen is a personal project, not a
funded one, so there is no formal SLA and no bug bounty — but reports are taken
seriously and fixed in the open, and you'll be credited in the release notes
unless you'd rather not be.

## Supported versions

lumen is pre-1.0. Only `main` receives security fixes; there are no backports.

## What lumen's threat model actually is

lumen runs on your machine and renders what your coding agent asks it to; what
you type stays in the browser until you carry it to the agent yourself on the
clipboard. So the interesting attacks are not about the network — they are about
**who gets to put views in front of you, and who gets to read what the agent put
on screen.**

Two properties carry most of the weight:

**A localhost bind is not a trust boundary.** It keeps lumen off the network but
not away from your browser: any page you have open can send requests to
`http://localhost:4123`, WebSockets ignore the same-origin policy entirely, and a
`text/plain` POST is a CORS *simple request* needing no preflight. lumen
therefore checks the origin of every request and WebSocket upgrade, pins `Host`
to loopback (against DNS rebinding), and requires `application/json` on POSTs.
See `src/server/guard.ts` and `test/guard.test.ts`, and the
[Security section of the README](README.md#security).

**The agent's output is untrusted input.** An agent that has read a hostile file,
issue or web page can be induced to render whatever the attacker wants. So the
renderer produces React nodes and never raw HTML (no `eval`, no
`dangerouslySetInnerHTML`), and link targets are restricted to navigable schemes
so a `javascript:` URL can't run in lumen's origin (`src/lib/href.ts`).

Things that are **in scope**:

- Any page on the internet reading your canvases.
- Any page on the internet rendering views onto your canvas (a lie shown to you
  is a prompt-injection surface once you copy feedback about it to your agent).
- Script execution in lumen's origin from agent-authored content.
- An exported HTML file that turns out not to be inert.
- Path traversal out of `dist/` when serving static assets.

Things that are **out of scope**:

- Anything reachable only because you ran `lumen serve --host 0.0.0.0` and put it
  on a hostile network. That flag is an explicit opt-out of the localhost
  default.
- An agent rendering content you told it to render. lumen faithfully displays
  what the agent describes; it is not a content filter.
- Anything requiring an attacker who already runs code as your user — at that
  point they can read `~/.lumen/state.json` directly, and much else besides.
