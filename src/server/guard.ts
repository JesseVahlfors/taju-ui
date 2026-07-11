/**
 * Origin / Host validation for the local HTTP + WebSocket surface.
 *
 * Binding to localhost keeps lumen off the network, but it does *not* keep it
 * away from the browser: any page you visit while lumen runs can talk to
 * `http://localhost:4123`. WebSockets aren't subject to the same-origin policy
 * at all, and a `text/plain` POST is a CORS "simple request" that needs no
 * preflight. Without the checks here, a page on evil.example could
 *
 *   - open `ws://localhost:4123/ws` and read every canvas and the whole
 *     human⇄agent thread (the socket sends both on connect), and
 *   - POST `/api/feedback`, which — with the channel on, the default for a
 *     localhost bind — pushes attacker-controlled text straight into the
 *     agent's session.
 *
 * So the trust boundary is the origin, not the interface.
 */

/** Hostnames that always mean "this machine". */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/** Bind addresses that mean "every interface", where the Host header is unconstrained. */
const WILDCARD = new Set(["0.0.0.0", "::", ""]);

/** Strip the port and any IPv6 brackets from a Host header or origin authority. */
export function hostnameOf(authority: string): string | null {
  // `new URL("http://" + x)` happily parses "http://x" or "user@host/path" into
  // something that looks like a hostname. A Host header is an authority and
  // nothing more, so anything with structure in it is not one.
  if (!authority || /[/?#@\\]/.test(authority)) return null;
  try {
    const { hostname } = new URL(`http://${authority}`);
    return hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Extra hostnames the operator vouches for (e.g. a reverse proxy in front of lumen). */
function extraHosts(env: string | undefined): string[] {
  return (env ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Guard against DNS rebinding: a page on evil.example whose DNS points at
 * 127.0.0.1 reaches us with `Host: evil.example`. On a loopback bind only
 * loopback names are legitimate.
 */
export function hostAllowed(
  hostHeader: string | null,
  bindHost: string,
  env?: string,
): boolean {
  // A wildcard bind is reachable under any name the operator chose; we cannot
  // enumerate them, and they opted into the network explicitly.
  if (WILDCARD.has(bindHost)) return true;
  if (!hostHeader) return false;
  const name = hostnameOf(hostHeader);
  if (!name) return false;
  if (LOOPBACK.has(name)) return true;
  if (name === bindHost.toLowerCase()) return true;
  return extraHosts(env).includes(name);
}

/**
 * A browser sends `Origin` on every cross-origin request, on every POST, and on
 * every WebSocket handshake. Requiring it to equal the authority the request
 * arrived on *is* the same-origin check — and it needs no configuration, so it
 * holds for `localhost`, `127.0.0.1` and a LAN address alike.
 *
 * A missing Origin means a non-browser client (the lumen CLI, curl), which is
 * not the attacker this defends against: a program that can make raw requests
 * can set any header it likes.
 */
export function originAllowed(origin: string | null, hostHeader: string | null): boolean {
  if (origin === null) return true;
  // "null" is a real Origin value — sandboxed iframes, file:// pages. Never trust it.
  if (origin === "null" || !hostHeader) return false;
  try {
    return new URL(origin).host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Reject bodies that aren't JSON. Every real lumen client sends
 * `application/json`, and demanding it means a cross-origin POST stops being a
 * CORS simple request: the browser must preflight, and we answer no preflight.
 */
export function contentTypeAllowed(contentType: string | null): boolean {
  if (!contentType) return false;
  return contentType.split(";")[0]!.trim().toLowerCase() === "application/json";
}

export type GuardOpts = { bindHost: string; env?: string };

/**
 * Vet a request before any handler sees it.
 * Returns a rejection Response, or `null` when the request may proceed.
 */
export function guard(req: Request, { bindHost, env }: GuardOpts): Response | null {
  const hostHeader = req.headers.get("host");

  if (!hostAllowed(hostHeader, bindHost, env)) {
    return deny("Host not allowed");
  }
  if (!originAllowed(req.headers.get("origin"), hostHeader)) {
    return deny("Cross-origin request refused");
  }
  // We publish no CORS headers, so there is nothing to preflight.
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
  }
  if (req.method === "POST" && !contentTypeAllowed(req.headers.get("content-type"))) {
    return deny("Expected content-type: application/json");
  }
  return null;
}

function deny(error: string): Response {
  return new Response(JSON.stringify({ ok: false, error }), {
    status: 403,
    headers: { "content-type": "application/json" },
  });
}
