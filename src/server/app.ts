import { fileURLToPath } from "node:url";
import type { Server } from "bun";
import { guide } from "../lib/library";

export type RenderDoc = {
  seq: number;
  ui: string;
  title: string | null;
  ts: number;
};

const DIST_DIR = fileURLToPath(new URL("../../dist", import.meta.url));
const HISTORY_CAP = 50;

// All logs go to stderr so stdout stays clean for the MCP stdio transport.
export const logInfo = (...a: unknown[]) => console.error("[lumen]", ...a);

export interface LumenServer {
  url: string;
  port: number;
  /** Push a new UI document to every connected browser. Returns the new doc. */
  render(ui: string, title?: string | null): RenderDoc;
  clear(): void;
  current(): RenderDoc | null;
  stop(): void;
}

export function createServer(opts: { port?: number; host?: string } = {}): LumenServer {
  const host = opts.host ?? "localhost";
  let current: RenderDoc | null = null;
  const history: RenderDoc[] = [];
  let seq = 0;

  const distIndex = Bun.file(`${DIST_DIR}/index.html`);

  const server: Server<undefined> = Bun.serve({
    port: opts.port ?? 4123,
    hostname: host,
    async fetch(req, srv): Promise<Response | undefined> {
      const url = new URL(req.url);
      const path = url.pathname;

      // --- WebSocket upgrade -------------------------------------------------
      if (path === "/ws") {
        if (srv.upgrade(req)) return undefined;
        return new Response("Expected a WebSocket upgrade", { status: 426 });
      }

      // --- REST API ----------------------------------------------------------
      if (path === "/api/state") {
        return json({ current, history });
      }
      if (path === "/api/prompt") {
        return new Response(guide(), {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      if (path === "/api/render" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as {
          ui?: string;
          title?: string | null;
        };
        if (!body.ui || typeof body.ui !== "string") {
          return json({ ok: false, error: "Missing 'ui' string" }, 400);
        }
        const doc = render(body.ui, body.title ?? null);
        return json({ ok: true, seq: doc.seq, url: publicUrl() });
      }
      if (path === "/api/clear" && req.method === "POST") {
        clear();
        return json({ ok: true });
      }

      // --- Static SPA --------------------------------------------------------
      if (await distIndex.exists()) {
        const rel = path === "/" ? "/index.html" : path;
        const file = Bun.file(`${DIST_DIR}${rel}`);
        if (rel !== "/index.html" && (await file.exists())) {
          return new Response(file);
        }
        return new Response(distIndex, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response(
        "lumen: web assets not built yet. Run `bun run build` first.",
        { status: 503 },
      );
    },
    websocket: {
      open(ws) {
        ws.subscribe("doc");
        ws.send(JSON.stringify({ type: "init", current, history }));
      },
      message() {
        /* clients don't send anything meaningful yet */
      },
      close(ws) {
        ws.unsubscribe("doc");
      },
    },
  });

  function publicUrl(): string {
    return `http://${host}:${server.port}`;
  }

  function broadcast(doc: RenderDoc | null): void {
    server.publish("doc", JSON.stringify({ type: "render", current: doc }));
  }

  function render(ui: string, title: string | null): RenderDoc {
    seq += 1;
    const doc: RenderDoc = { seq, ui, title, ts: Date.now() };
    current = doc;
    history.unshift(doc);
    if (history.length > HISTORY_CAP) history.pop();
    broadcast(doc);
    return doc;
  }

  function clear() {
    current = null;
    broadcast(null);
  }

  return {
    url: publicUrl(),
    port: server.port ?? opts.port ?? 4123,
    render,
    clear,
    current: () => current,
    stop: () => server.stop(true),
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Open a URL in the system default browser (best-effort). */
export function openBrowser(url: string) {
  const cmd =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : ["xdg-open", url];
  try {
    Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
  } catch {
    /* ignore — headless environments have no browser */
  }
}
