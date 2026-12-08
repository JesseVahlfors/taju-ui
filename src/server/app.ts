import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import type { Server } from "bun";
import { guide } from "../lib/library";
import { check } from "../lib/validate";
import { createSaver, load, resolveStatePath } from "./persist";
import { buildStandaloneHtml, exportFilename, type ExportFormat } from "./export";
import { guard } from "./guard";
import { resolveEditor, type EditorId } from "../lib/editor";
import { mergeProgram } from "../lib/patch";
import { DataError, readData } from "./data";

export type RenderDoc = {
  seq: number;
  ui: string;
  title: string | null;
  ts: number;
};

/**
 * What the human sent back from a Form, Choice or Review, when the agent asked
 * to wait for it.
 */
export type Submission = {
  canvasId: string;
  data: Record<string, unknown>;
  summary: string;
  statementId?: string;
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

/**
 * The title of the `Page` a program renders, for callers that did not pass one.
 * Without it every entry in the history rail reads "Render #7" and the top bar
 * has nothing to name the view with — the program already said what this is.
 */
export function pageTitle(ui: string): string | null {
  const m = /^\s*root\s*=\s*Page\(\s*"((?:[^"\\]|\\.)*)"/m.exec(ui ?? "");
  if (!m) return null;
  const text = m[1].replace(/\\(["\\nt])/g, (_, c) =>
    c === "n" ? "\n" : c === "t" ? "\t" : c,
  );
  return text.trim() || null;
}

export const DIST_DIR = fileURLToPath(new URL("../../dist", import.meta.url));
const HISTORY_CAP = 50;
export const DEFAULT_CANVAS = "main";

/** Bind addresses that mean "every interface" rather than one you can connect to. */
const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", ""]);

export function isWildcardHost(host: string): boolean {
  return WILDCARD_HOSTS.has(host);
}

/**
 * The URL to hand out. `0.0.0.0` is a bind address, not a destination — pasting
 * `http://0.0.0.0:4130` into a browser is undefined at best and fails outright
 * on macOS and Windows. A wildcard bind is always reachable on loopback too, so
 * that is the address we name; `lanUrls` covers the other machines.
 */
export function publicUrlFor(host: string, port: number): string {
  const name = isWildcardHost(host) ? "localhost" : host.includes(":") ? `[${host}]` : host;
  return `http://${name}:${port}`;
}

/**
 * The addresses a wildcard bind is reachable at from other devices — the point
 * of binding `0.0.0.0` in the first place (a phone, another laptop, the host of
 * a VM or dev container). Empty for a loopback bind.
 */
export function lanUrls(host: string, port: number): string[] {
  if (!isWildcardHost(host)) return [];
  const urls: string[] = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      // `family` is "IPv4" on current Node/Bun, 4 on older ones.
      const v4 = a.family === "IPv4" || (a.family as unknown as number) === 4;
      if (v4 && !a.internal) urls.push(`http://${a.address}:${port}`);
    }
  }
  return urls;
}

export const DEFAULT_PORT = 4130;

// All logs go to stderr so stdout stays clean for the MCP stdio transport.
export const logInfo = (...a: unknown[]) => console.error("[taju]", ...a);

export interface LumenServer {
  /** A URL that connects from this machine — never the wildcard bind address. */
  url: string;
  /** Extra URLs other devices can use, when bound to every interface. */
  lan: string[];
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
  /**
   * Update named statements of a canvas's current view in place. Returns null
   * when the canvas has nothing to patch.
   */
  patch(
    ui: string,
    canvasId?: string | null,
    title?: string | null,
  ): { doc: RenderDoc; canvasId: string; replaced: string[]; added: string[] } | null;
  /**
   * Wait for the human to submit a Form/Choice on a canvas. Resolves null on
   * timeout. While a wait is live the browser posts submissions to the server
   * instead of only batching them for the clipboard, and says so on screen.
   */
  awaitInput(canvasId: string | null, timeoutMs: number): Promise<Submission | null>;
  /** Hand a submission to whoever is waiting. False when nobody was. */
  submit(sub: Omit<Submission, "ts">): boolean;
  /** Canvas ids with a live wait. */
  awaiting(): string[];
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
  opts: {
    port?: number;
    host?: string;
    statePath?: string | null;
    /** Root for `Table(src:)` reads; defaults to where TajuUI was started. */
    cwd?: string;
  } = {},
): LumenServer {
  // `TAJU_HOST` is how the MCP-spawned server gets one: the agent's client
  // starts TajuUI from a config file, where there is no command line to pass.
  const host = opts.host ?? process.env.TAJU_HOST ?? "localhost";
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

  // What the browser needs to know about the machine TajuUI runs on: where the
  // workspace is, and which editor to hand a clicked path to.
  const workspace: { editor: EditorId; cwd: string } = {
    editor: resolveEditor(process.env),
    cwd: opts.cwd ?? process.cwd(),
  };

  const distIndex = Bun.file(`${DIST_DIR}/index.html`);

  const server: Server<undefined> = Bun.serve({
    port: opts.port ?? DEFAULT_PORT,
    hostname: host,
    async fetch(req, srv): Promise<Response | undefined> {
      const url = new URL(req.url);
      const path = url.pathname;

      // The canvas is reachable from any page the human happens to have open.
      // Vet every request before a handler runs.
      const denied = guard(req, { bindHost: host, env: process.env.TAJU_ALLOWED_HOSTS });
      if (denied) return denied;

      // --- WebSocket upgrade -------------------------------------------------
      if (path === "/ws") {
        if (srv.upgrade(req)) return undefined;
        return new Response("Expected a WebSocket upgrade", { status: 426 });
      }

      // --- REST API ----------------------------------------------------------
      if (path === "/api/state") {
        return json({ canvases: listCanvases(), workspace });
      }
      // The browser asks for the rows behind a `Table(src: "./bench.csv")`, so
      // the numbers never have to travel through the agent's context.
      if (path === "/api/data") {
        const requested = url.searchParams.get("path") ?? "";
        try {
          const data = readData(workspace.cwd, requested);
          return json({ ok: true, ...data });
        } catch (e) {
          const known = e instanceof DataError;
          return json({ ok: false, error: (e as Error).message }, known ? 400 : 500);
        }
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
      if (path === "/api/patch" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as {
          ui?: string;
          title?: string | null;
          canvas?: string | null;
        };
        if (!body.ui || typeof body.ui !== "string") {
          return json({ ok: false, error: "Missing 'ui' string" }, 400);
        }
        const id = (body.canvas ?? "").trim() || DEFAULT_CANVAS;
        const before = canvases.get(id)?.current;
        if (!before) {
          return json(
            { ok: false, error: `Canvas "${id}" has nothing to patch — render first.` },
            409,
          );
        }
        // Validate the *merged* program: a patch is only well-formed in the
        // context it lands in, and a broken merge would blank a live view.
        const merged = mergeProgram(before.ui, body.ui);
        const { fatal, warnings } = check(merged.ui);
        if (fatal) return json({ ok: false, error: fatal, warnings }, 422);

        const result = patch(body.ui, id, body.title ?? null)!;
        return json({
          ok: true,
          seq: result.doc.seq,
          canvas: result.canvasId,
          replaced: result.replaced,
          added: result.added,
          url: publicUrl(),
          warnings,
        });
      }
      // Only reached while the agent is waiting: without a wait the browser
      // keeps the answer local and it leaves via the clipboard, as before.
      if (path === "/api/submit" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as {
          canvas?: string | null;
          data?: Record<string, unknown>;
          summary?: string;
          statementId?: string;
        };
        const delivered = submit({
          canvasId: body.canvas ?? DEFAULT_CANVAS,
          data: body.data ?? {},
          summary: String(body.summary ?? ""),
          statementId: body.statementId,
        });
        return json({ ok: true, delivered });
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
      return new Response("TajuUI: web assets not built yet. Run `bun run build` first.", {
        status: 503,
      });
    },
    websocket: {
      open(ws) {
        ws.subscribe("doc");
        ws.send(
          JSON.stringify({
            type: "init",
            canvases: listCanvases(),
            workspace,
            awaiting: awaitingIds(),
          }),
        );
      },
      message() {
        /* clients don't send anything meaningful yet */
      },
      close(ws) {
        ws.unsubscribe("doc");
      },
    },
  });

  // With `port: 0` the OS picks; `server.port` is the one actually bound.
  const boundPort = server.port ?? opts.port ?? DEFAULT_PORT;

  function publicUrl(): string {
    return publicUrlFor(host, boundPort);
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
    const doc: RenderDoc = { seq, ui, title: title ?? pageTitle(ui), ts: Date.now() };
    canvas.current = doc;
    canvas.history.unshift(doc);
    if (canvas.history.length > HISTORY_CAP) canvas.history.pop();
    broadcastCanvas(canvas);
    saver.schedule();
    return { doc, canvasId: id };
  }

  /**
   * A patch is an update *of* the current render, not a new one, so it takes
   * the same history slot rather than pushing a new entry — twenty progress
   * ticks must not bury the twenty renders before them. `seq` still advances,
   * which is what makes the browser re-render.
   */
  function patch(
    ui: string,
    canvasId: string | null,
    title: string | null,
  ): { doc: RenderDoc; canvasId: string; replaced: string[]; added: string[] } | null {
    const id = (canvasId ?? "").trim() || DEFAULT_CANVAS;
    const canvas = canvases.get(id);
    if (!canvas?.current) return null;
    const merged = mergeProgram(canvas.current.ui, ui);
    seq += 1;
    const doc: RenderDoc = {
      seq,
      ui: merged.ui,
      // A patch keeps the title it was given, then the one it is updating —
      // only an untitled render falls back to the Page's own heading.
      title: title ?? canvas.current.title ?? pageTitle(merged.ui),
      ts: Date.now(),
    };
    canvas.current = doc;
    // Same slot: the history entry this patch updates is the one it came from.
    if (canvas.history.length) canvas.history[0] = doc;
    else canvas.history.unshift(doc);
    broadcastCanvas(canvas);
    saver.schedule();
    return { doc, canvasId: id, replaced: merged.replaced, added: merged.added };
  }

  /* ------------------------------------------------------------- waiting */

  type Waiter = {
    resolve: (s: Submission | null) => void;
    timer: ReturnType<typeof setTimeout>;
  };
  const waiters = new Map<string, Waiter[]>();

  const awaitingIds = () => [...waiters.keys()].filter((id) => waiters.get(id)?.length);

  /**
   * The human has to know an agent is blocked on them — a form nobody says is
   * urgent gets answered whenever, and "the agent is stuck" looks like a bug.
   */
  function broadcastAwaiting(): void {
    server.publish("doc", JSON.stringify({ type: "awaiting", canvases: awaitingIds() }));
  }

  function awaitInput(
    canvasId: string | null,
    timeoutMs: number,
  ): Promise<Submission | null> {
    const id = (canvasId ?? "").trim() || DEFAULT_CANVAS;
    return new Promise<Submission | null>((resolve) => {
      const waiter: Waiter = {
        resolve,
        // A wait is always bounded: an agent parked forever on a question the
        // human never saw is worse than one that gives up and says so.
        timer: setTimeout(() => {
          const list = waiters.get(id) ?? [];
          const at = list.indexOf(waiter);
          if (at >= 0) list.splice(at, 1);
          broadcastAwaiting();
          resolve(null);
        }, timeoutMs),
      };
      waiters.set(id, [...(waiters.get(id) ?? []), waiter]);
      broadcastAwaiting();
    });
  }

  function submit(sub: Omit<Submission, "ts">): boolean {
    const id = (sub.canvasId ?? "").trim() || DEFAULT_CANVAS;
    const list = waiters.get(id) ?? [];
    const waiter = list.shift();
    if (!waiter) return false;
    clearTimeout(waiter.timer);
    broadcastAwaiting();
    waiter.resolve({ ...sub, canvasId: id, ts: Date.now() });
    return true;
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
    lan: lanUrls(host, boundPort),
    port: boundPort,
    render,
    patch,
    awaitInput,
    submit,
    awaiting: awaitingIds,
    fork,
    listCanvases,
    closeCanvas,
    clear,
    current,
    stop: () => {
      // A pending wait would keep the process alive past stop().
      for (const list of waiters.values()) {
        for (const w of list.splice(0)) {
          clearTimeout(w.timer);
          w.resolve(null);
        }
      }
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
