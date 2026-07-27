import { fileURLToPath } from "node:url";
import type { Server } from "bun";
import { guide } from "../lib/library";
import { check } from "../lib/validate";
import { createSaver, load, resolveStatePath } from "./persist";
import { buildStandaloneHtml, exportFilename, type ExportFormat } from "./export";
import { guard } from "./guard";

export type RenderDoc = {
  seq: number;
  ui: string;
  title: string | null;
  ts: number;
};

/** A named, independent render stream — its own current view and history. */
export type Canvas = {
  id: string;
  title: string;
  current: RenderDoc | null;
  history: RenderDoc[];
  /** The canvas this one was forked from, if any. */
  forkedFrom: string | null;
  createdAt: number;
};

export const DIST_DIR = fileURLToPath(new URL("../../dist", import.meta.url));
const HISTORY_CAP = 50;
export const DEFAULT_CANVAS = "main";

// All logs go to stderr so stdout stays clean for the MCP stdio transport.
export const logInfo = (...a: unknown[]) => console.error("[lumen]", ...a);

export interface LumenServer {
  url: string;
  port: number;
  /** Render a UI onto a canvas (default: "main"), creating it if needed. */
  render(
    ui: string,
    title?: string | null,
    canvasId?: string | null,
  ): {
    doc: RenderDoc;
    canvasId: string;
  };
  /** Fork a canvas into a new one seeded from its current view. */
  fork(from: string, to?: string | null, title?: string | null): Canvas;
  /** All canvases, in tab order (creation order). */
  listCanvases(): Canvas[];
  /** Remove a canvas and its view. Returns whether it existed. */
  closeCanvas(id: string): boolean;
  /** Empty a canvas's current view (history is kept). */
  clear(canvasId?: string | null): void;
  /** The current view of a canvas (default: "main"). */
  current(canvasId?: string | null): RenderDoc | null;
  stop(): void;
}

export function createServer(
  opts: { port?: number; host?: string; statePath?: string | null } = {},
): LumenServer {
  const host = opts.host ?? "localhost";
  // Canvases in insertion order — this is the browser's tab order.
  const canvases = new Map<string, Canvas>();
  let seq = 0;

  // Restore the previous session, if any, before serving a single request.
  const statePath = resolveStatePath(opts.statePath);
  const restored = load(statePath);
  if (restored) {
    for (const c of restored.canvases) canvases.set(c.id, c);
    seq = restored.seq;
    logInfo(`restored ${canvases.size} canvas(es) from ${statePath}`);
  }
  const saver = createSaver(statePath, () => ({
    seq,
    canvases: [...canvases.values()],
  }));
  if (statePath) {
    // Ctrl-C must not drop the last render sitting in the debounce window.
    const onExit = () => {
      saver.flush();
      process.exit(0);
    };
    process.once("SIGINT", onExit);
    process.once("SIGTERM", onExit);
  }

  const distIndex = Bun.file(`${DIST_DIR}/index.html`);

  const server: Server<undefined> = Bun.serve({
    port: opts.port ?? 4123,
    hostname: host,
    async fetch(req, srv): Promise<Response | undefined> {
      const url = new URL(req.url);
      const path = url.pathname;

      // The canvas is reachable from any page the human happens to have open.
      // Vet every request before a handler runs.
      const denied = guard(req, { bindHost: host, env: process.env.LUMEN_ALLOWED_HOSTS });
      if (denied) return denied;

      // --- WebSocket upgrade -------------------------------------------------
      if (path === "/ws") {
        if (srv.upgrade(req)) return undefined;
        return new Response("Expected a WebSocket upgrade", { status: 426 });
      }

      // --- REST API ----------------------------------------------------------
      if (path === "/api/state") {
        return json({ canvases: listCanvases() });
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
          canvas?: string | null;
        };
        if (!body.ui || typeof body.ui !== "string") {
          return json({ ok: false, error: "Missing 'ui' string" }, 400);
        }
        // A program with no usable root would blank the canvas with no
        // explanation and pollute the history — refuse it instead.
        const { fatal, warnings } = check(body.ui);
        if (fatal) {
          return json({ ok: false, error: fatal, warnings }, 422);
        }
        const { doc, canvasId } = render(body.ui, body.title ?? null, body.canvas ?? null);
        return json({
          ok: true,
          seq: doc.seq,
          canvas: canvasId,
          url: publicUrl(),
          warnings,
        });
      }
      if (path === "/api/fork" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as {
          from?: string | null;
          to?: string | null;
          title?: string | null;
        };
        try {
          const canvas = fork(
            body.from ?? DEFAULT_CANVAS,
            body.to ?? null,
            body.title ?? null,
          );
          return json({ ok: true, canvas: canvas.id });
        } catch (e) {
          return json({ ok: false, error: (e as Error).message }, 400);
        }
      }
      if (path === "/api/close" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as { canvas?: string };
        const ok = body.canvas ? closeCanvas(body.canvas) : false;
        return json({ ok });
      }
      if (path === "/api/clear" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as { canvas?: string | null };
        clear(body.canvas ?? null);
        return json({ ok: true });
      }
      if (path === "/api/export") {
        const id = (url.searchParams.get("canvas") ?? "").trim() || DEFAULT_CANVAS;
        const format: ExportFormat =
          url.searchParams.get("format") === "oui" ? "oui" : "html";
        const canvas = canvases.get(id);
        if (!canvas?.current) {
          return json({ ok: false, error: `Canvas "${id}" has nothing to export` }, 404);
        }
        const filename = exportFilename(id, format);
        const disposition = `attachment; filename="${filename}"`;
        if (format === "oui") {
          return new Response(canvas.current.ui, {
            headers: {
              "content-type": "text/plain; charset=utf-8",
              "content-disposition": disposition,
            },
          });
        }
        try {
          const html = buildStandaloneHtml(DIST_DIR, canvas.current, canvas.title);
          return new Response(html, {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "content-disposition": disposition,
            },
          });
        } catch {
          return json(
            { ok: false, error: "Web assets not built. Run `bun run build` first." },
            503,
          );
        }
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
      return new Response("lumen: web assets not built yet. Run `bun run build` first.", {
        status: 503,
      });
    },
    websocket: {
      open(ws) {
        ws.subscribe("doc");
        ws.send(JSON.stringify({ type: "init", canvases: listCanvases() }));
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

  function listCanvases(): Canvas[] {
    return [...canvases.values()];
  }

  function broadcastCanvas(canvas: Canvas): void {
    server.publish("doc", JSON.stringify({ type: "canvas", canvas }));
  }

  function ensureCanvas(
    id: string,
    seed?: { title?: string | null; forkedFrom?: string | null },
  ): Canvas {
    let canvas = canvases.get(id);
    if (!canvas) {
      canvas = {
        id,
        title: seed?.title?.trim() || id,
        current: null,
        history: [],
        forkedFrom: seed?.forkedFrom ?? null,
        createdAt: Date.now(),
      };
      canvases.set(id, canvas);
    }
    return canvas;
  }

  function render(
    ui: string,
    title: string | null,
    canvasId: string | null,
  ): { doc: RenderDoc; canvasId: string } {
    const id = (canvasId ?? "").trim() || DEFAULT_CANVAS;
    const canvas = ensureCanvas(id);
    seq += 1;
    const doc: RenderDoc = { seq, ui, title, ts: Date.now() };
    canvas.current = doc;
    canvas.history.unshift(doc);
    if (canvas.history.length > HISTORY_CAP) canvas.history.pop();
    broadcastCanvas(canvas);
    saver.schedule();
    return { doc, canvasId: id };
  }

  function fork(from: string, to: string | null, title: string | null): Canvas {
    const src = canvases.get(from);
    if (!src) throw new Error(`No such canvas: "${from}"`);
    let id = (to ?? "").trim();
    if (id) {
      if (canvases.has(id)) throw new Error(`Canvas "${id}" already exists`);
    } else {
      // Derive a free "<from>-2", "<from>-3", … id.
      let n = 2;
      while (canvases.has(`${from}-${n}`)) n += 1;
      id = `${from}-${n}`;
    }
    const canvas = ensureCanvas(id, {
      title: title ?? `${src.title} (fork)`,
      forkedFrom: from,
    });
    // Seed the fork with the source's current view as its first render.
    if (src.current) {
      seq += 1;
      const doc: RenderDoc = {
        seq,
        ui: src.current.ui,
        title: src.current.title,
        ts: Date.now(),
      };
      canvas.current = doc;
      canvas.history.unshift(doc);
    }
    broadcastCanvas(canvas);
    saver.schedule();
    return canvas;
  }

  function closeCanvas(id: string): boolean {
    const existed = canvases.delete(id);
    if (existed) {
      server.publish("doc", JSON.stringify({ type: "canvas-closed", id }));
      saver.schedule();
    }
    return existed;
  }

  function clear(canvasId: string | null): void {
    const id = (canvasId ?? "").trim() || DEFAULT_CANVAS;
    const canvas = canvases.get(id);
    if (!canvas) return;
    canvas.current = null;
    broadcastCanvas(canvas);
    saver.schedule();
  }

  function current(canvasId?: string | null): RenderDoc | null {
    const id = (canvasId ?? "").trim() || DEFAULT_CANVAS;
    return canvases.get(id)?.current ?? null;
  }

  return {
    url: publicUrl(),
    port: server.port ?? opts.port ?? 4123,
    render,
    fork,
    listCanvases,
    closeCanvas,
    clear,
    current,
    stop: () => {
      saver.flush();
      server.stop(true);
    },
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
