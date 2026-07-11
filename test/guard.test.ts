import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, type LumenServer } from "../src/server/app";
import {
  contentTypeAllowed,
  guard,
  hostAllowed,
  hostnameOf,
  originAllowed,
} from "../src/server/guard";

const EVIL = "https://evil.example";

describe("hostnameOf", () => {
  test("strips the port", () => {
    expect(hostnameOf("localhost:4123")).toBe("localhost");
    expect(hostnameOf("127.0.0.1:4123")).toBe("127.0.0.1");
  });

  test("unwraps an IPv6 authority", () => {
    expect(hostnameOf("[::1]:4123")).toBe("::1");
  });

  test("rejects garbage rather than guessing", () => {
    expect(hostnameOf("http://x")).toBeNull();
  });
});

describe("hostAllowed — DNS rebinding", () => {
  test("a rebound name reaching the loopback bind is refused", () => {
    expect(hostAllowed("evil.example", "localhost")).toBe(false);
  });

  test("loopback names are allowed however the server was addressed", () => {
    for (const h of ["localhost:4123", "127.0.0.1:4123", "[::1]:4123"]) {
      expect(hostAllowed(h, "localhost")).toBe(true);
    }
  });

  test("a wildcard bind cannot enumerate its names, so Host is unconstrained", () => {
    expect(hostAllowed("box.lan:4123", "0.0.0.0")).toBe(true);
  });

  test("an explicit bind host is allowed under its own name", () => {
    expect(hostAllowed("box.lan:4123", "box.lan")).toBe(true);
  });

  test("LUMEN_ALLOWED_HOSTS vouches for a proxy in front of lumen", () => {
    expect(hostAllowed("lumen.internal", "localhost")).toBe(false);
    expect(hostAllowed("lumen.internal", "localhost", "lumen.internal")).toBe(true);
  });

  test("a missing Host header on a loopback bind is refused", () => {
    expect(hostAllowed(null, "localhost")).toBe(false);
  });
});

describe("originAllowed — the same-origin check", () => {
  test("an off-origin page is refused", () => {
    expect(originAllowed(EVIL, "localhost:4123")).toBe(false);
  });

  test("the page lumen itself served is allowed", () => {
    expect(originAllowed("http://localhost:4123", "localhost:4123")).toBe(true);
    expect(originAllowed("http://127.0.0.1:4123", "127.0.0.1:4123")).toBe(true);
  });

  test("a different port on the same host is a different origin", () => {
    expect(originAllowed("http://localhost:9999", "localhost:4123")).toBe(false);
  });

  test("the opaque 'null' origin (sandboxed iframe, file://) is never trusted", () => {
    expect(originAllowed("null", "localhost:4123")).toBe(false);
  });

  test("no Origin means a non-browser client — the CLI, curl — and is allowed", () => {
    expect(originAllowed(null, "localhost:4123")).toBe(true);
  });
});

describe("contentTypeAllowed — forcing a preflight", () => {
  test("the CORS simple-request types are refused", () => {
    expect(contentTypeAllowed("text/plain;charset=UTF-8")).toBe(false);
    expect(contentTypeAllowed("application/x-www-form-urlencoded")).toBe(false);
    expect(contentTypeAllowed("multipart/form-data")).toBe(false);
    expect(contentTypeAllowed(null)).toBe(false);
  });

  test("JSON, with or without parameters, is accepted", () => {
    expect(contentTypeAllowed("application/json")).toBe(true);
    expect(contentTypeAllowed("application/json; charset=utf-8")).toBe(true);
    expect(contentTypeAllowed("APPLICATION/JSON")).toBe(true);
  });
});

describe("guard", () => {
  const opts = { bindHost: "localhost" };
  // Bun's `new Request` does not synthesize a Host header the way the server
  // does, so these set it explicitly.
  const req = (method: string, headers: Record<string, string> = {}) =>
    new Request("http://localhost:4123/api/feedback", {
      method,
      headers: { host: "localhost:4123", ...headers },
      ...(method === "POST" ? { body: "{}" } : {}),
    });

  test("refuses a preflight, because lumen publishes no CORS headers", () => {
    expect(guard(req("OPTIONS"), opts)?.status).toBe(405);
  });

  test("lets a same-origin JSON POST through", () => {
    const res = guard(
      req("POST", { origin: "http://localhost:4123", "content-type": "application/json" }),
      opts,
    );
    expect(res).toBeNull();
  });

  test("lets an Origin-less GET through", () => {
    expect(guard(req("GET"), opts)).toBeNull();
  });

  test("refuses an off-origin POST before any handler sees the body", () => {
    const res = guard(
      req("POST", { origin: EVIL, "content-type": "application/json" }),
      opts,
    );
    expect(res?.status).toBe(403);
  });
});

// The end-to-end shape of the bug: a page you merely *visited* must not be able
// to read the canvas or speak into the agent's session.
describe("a hostile page cannot reach a running lumen", () => {
  let app: LumenServer;
  beforeEach(() => {
    app = createServer({ port: 0, statePath: null });
  });
  afterEach(() => app.stop());

  const post = (path: string, headers: Record<string, string>, body = '{"text":"pwn"}') =>
    fetch(`${app.url}${path}`, { method: "POST", headers, body });

  test("cannot push feedback into the agent's session", async () => {
    const res = await post("/api/feedback", {
      origin: EVIL,
      "content-type": "application/json",
    });
    expect(res.status).toBe(403);
    expect(app.pendingFeedback()).toBe(0);
  });

  test("cannot slip past the content-type check as a CORS simple request", async () => {
    const res = await post("/api/feedback", {
      origin: EVIL,
      "content-type": "text/plain;charset=UTF-8",
    });
    expect(res.status).toBe(403);
    expect(app.pendingFeedback()).toBe(0);
  });

  test("cannot render onto the human's canvas", async () => {
    const res = await post(
      "/api/render",
      { origin: EVIL, "content-type": "application/json" },
      '{"ui":"root = Text(\\"pwned\\")"}',
    );
    expect(res.status).toBe(403);
    expect(app.current()).toBeNull();
  });

  test("cannot read the canvas and thread over the WebSocket", async () => {
    const res = await fetch(`${app.url}/ws`, {
      headers: {
        origin: EVIL,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    expect(res.status).toBe(403);
  });

  test("cannot reach the API by rebinding DNS to loopback", async () => {
    const res = await fetch(`${app.url}/api/state`, { headers: { host: "evil.example" } });
    expect(res.status).toBe(403);
  });
});

// The guard must not break the clients lumen actually ships.
describe("lumen's own clients still work", () => {
  let app: LumenServer;
  beforeEach(() => {
    app = createServer({ port: 0, statePath: null });
  });
  afterEach(() => app.stop());

  test("the CLI renders without an Origin header", async () => {
    const res = await fetch(`${app.url}/api/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"ui":"root = Text(\\"hi\\")"}',
    });
    expect(res.status).toBe(200);
    expect(app.current()?.ui).toBe('root = Text("hi")');
  });

  test("the browser SPA posts feedback same-origin", async () => {
    const res = await fetch(`${app.url}/api/feedback`, {
      method: "POST",
      headers: { origin: app.url, "content-type": "application/json" },
      body: '{"text":"a real question"}',
    });
    expect(res.status).toBe(200);
    expect(app.pendingFeedback()).toBe(1);
  });

  test("the browser opens the WebSocket same-origin", async () => {
    const res = await fetch(`${app.url}/ws`, {
      headers: {
        origin: app.url,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    expect(res.status).toBe(101);
  });
});
