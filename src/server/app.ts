import { fileURLToPath } from "node:url";
import type { Server } from "bun";
import { guide } from "../lib/library";
import { createSaver, load, resolveStatePath } from "./persist";
import { buildStandaloneHtml, exportFilename, type ExportFormat } from "./export";
import { guard } from "./guard";

export type RenderDoc = {
  seq: number;
  ui: string;
  title: string | null;
  ts: number;
};

/** A named, independent render stream — its own current view, history and threads. */
export type Canvas = {
  id: string;
  title: string;
  current: RenderDoc | null;
  history: RenderDoc[];
  /** The canvas this one was forked from, if any. */
  forkedFrom: string | null;
  createdAt: number;
};

/** "submit" carries structured `data` from a Form/Choice the agent rendered. */
export type FeedbackKind = "question" | "comment" | "submit";

/** Who authored a message in the thread. */
export type Author = "user" | "agent";

/** A message in the human⇄agent thread — a user question/comment, or an agent reply. */
export type FeedbackItem = {
  id: string;
  /** "user" for browser messages, "agent" for replies posted back by the agent. */
  author: Author;
  kind: FeedbackKind;
  /** The message text. For "submit", a human-readable summary of `data`. */
  text: string;
  /** The canvas this message belongs to. */
  canvasId: string;
  /** For "comment"/"submit": the statement id of the part it came from. */
  statementId: string | null;
  /** A human label for that part (e.g. "kpis · Grid"). */
  label: string | null;
  /** The render (seq) the message refers to. */
  seq: number | null;
  /** For agent replies: the id of the user message this answers. */
  replyTo: string | null;
  /** For "submit": the field values the human entered, keyed by field name. */
  data: Record<string, unknown> | null;
  ts: number;
};

export type FeedbackInput = {
  kind: FeedbackKind;
  text: string;
  author?: Author;
  canvasId?: string | null;
  statementId?: string | null;
  label?: string | null;
  seq?: number | null;
  replyTo?: string | null;
  data?: Record<string, unknown> | null;
};

/** A one-line rendering of submitted fields, for the browser's Ask log. */
export function summarize(data: Record<string, unknown>): string {
  const parts = Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return parts.length ? `Submitted — ${parts.join(", ")}` : "Submitted an empty form";
}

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
  /** Record feedback from the browser and notify any waiter. */
  addFeedback(input: FeedbackInput): FeedbackItem;
  /** Post an agent reply into the thread (shown in the browser; not fed back to the agent). */
  addReply(input: FeedbackInput): FeedbackItem;
  /** Look up a recorded message by id (e.g. to thread a reply under it). */
  getFeedback(id: string): FeedbackItem | undefined;
  /** Resolve with user feedback not yet handed to the agent, waiting up to timeoutMs. */
  waitForFeedback(timeoutMs: number): Promise<FeedbackItem[]>;
  /** Number of user feedback items not yet consumed by the agent. */
  pendingFeedback(): number;
  /** Whether an agent is blocked in await_feedback right now. */
  isListening(): boolean;
  /**
   * Record that the agent just did something (called any tool). Drives the
   * browser's "working / idle" presence — a message typed now is heard soon if
   * the agent is active, and may wait if it has gone quiet.
   */
  touchAgent(): void;
  /**
   * Called for each message the *human* sends (never for agent replies).
   * Lets a transport that can push — an MCP channel — deliver it without
   * waiting for the agent to poll.
   */
  onUserFeedback(cb: (item: FeedbackItem) => void): void;
  stop(): void;
}

/**
 * Who is at the other end of the canvas, for the browser to show honestly.
 * `lastActiveTs` is when the agent last called any tool (null if never this
 * session); the browser turns it into a "working / idle" state on a local clock.
 */
export type Presence = { listening: boolean; pending: number; lastActiveTs: number | null };

export function createServer(
  opts: { port?: number; host?: string; statePath?: string | null } = {},
): LumenServer {
  const host = opts.host ?? "localhost";
  // Canvases in insertion order — this is the browser's tab order.
  const canvases = new Map<string, Canvas>();
  let seq = 0;

  // Feedback: a growing log (for display) plus a "consumed" cursor marking how
  // far the agent has read. Waiters let the agent long-poll for new items.
  const feedback: FeedbackItem[] = [];
  let consumed = 0;
  let fbCounter = 0;
  const FEEDBACK_CAP = 200;
  const waiters: Array<(items: FeedbackItem[]) => void> = [];
  const userFeedbackSubs: Array<(item: FeedbackItem) => void> = [];
  // When the agent last called any tool. Ephemeral — a fresh session starts
  // "idle" until the first tool call, which is honest.
  let lastActiveTs: number | null = null;

  // Restore the previous session, if any, before serving a single request.
  const statePath = resolveStatePath(opts.statePath);
  const restored = load(statePath);
  if (restored) {
    for (const c of restored.canvases) canvases.set(c.id, c);
    feedback.push(...restored.feedback);
    seq = restored.seq;
    consumed = Math.min(restored.consumed, feedback.length);
    fbCounter = restored.fbCounter;
    logInfo(
      `restored ${canvases.size} canvas(es) and ${feedback.length} message(s) from ${statePath}`,
    );
  }
  const saver = createSaver(statePath, () => ({
    seq,
    consumed,
    fbCounter,
    canvases: [...canvases.values()],
    feedback,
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

      // The canvas and the agent's ear are both reachable from any page the
      // human happens to have open. Vet every request before a handler runs.
      const denied = guard(req, { bindHost: host, env: process.env.LUMEN_ALLOWED_HOSTS });
      if (denied) return denied;

      // --- WebSocket upgrade -------------------------------------------------
      if (path === "/ws") {
        if (srv.upgrade(req)) return undefined;
        return new Response("Expected a WebSocket upgrade", { status: 426 });
      }

      // --- REST API ----------------------------------------------------------
      if (path === "/api/state") {
        return json({
          canvases: listCanvases(),
          feedback,
          readIds: readIds(),
          ...presence(),
        });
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
        const { doc, canvasId } = render(body.ui, body.title ?? null, body.canvas ?? null);
        return json({ ok: true, seq: doc.seq, canvas: canvasId, url: publicUrl() });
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
      if (path === "/api/feedback" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as FeedbackInput;
        const kind: FeedbackKind =
          body.kind === "comment" || body.kind === "submit" ? body.kind : "question";
        const data =
          kind === "submit" && body.data && typeof body.data === "object"
            ? body.data
            : null;
        // A submit is fully described by its data, so let it stand in for text.
        const text = body.text?.trim() || (data ? summarize(data) : "");
        if (!text) {
          return json({ ok: false, error: "Missing 'text'" }, 400);
        }
        const item = addFeedback({
          kind,
          text,
          canvasId: body.canvasId ?? null,
          statementId: body.statementId ?? null,
          label: body.label ?? null,
          seq: body.seq ?? null,
          replyTo: body.replyTo ?? null,
          data,
        });
        return json({ ok: true, id: item.id });
      }
      if (path === "/api/reply" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as FeedbackInput;
        if (!body.text || typeof body.text !== "string" || !body.text.trim()) {
          return json({ ok: false, error: "Missing 'text'" }, 400);
        }
        // A reply inherits its target part / canvas from the message it answers,
        // unless overridden explicitly. Only a comment anchors a reply to a part;
        // a submit is page-level, so its reply belongs in the Ask log.
        const target = body.replyTo
          ? feedback.find((f) => f.id === body.replyTo)
          : undefined;
        const statementId =
          body.statementId ?? (target?.kind === "comment" ? target.statementId : null);
        const item = addReply({
          kind: statementId ? "comment" : "question",
          text: body.text,
          canvasId: body.canvasId ?? target?.canvasId ?? null,
          statementId,
          label: body.label ?? target?.label ?? null,
          seq: body.seq ?? target?.seq ?? null,
          replyTo: body.replyTo ?? null,
        });
        return json({ ok: true, id: item.id });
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
      if (path === "/api/feedback/pending") {
        const waitSec = Number(url.searchParams.get("wait") ?? 0);
        const items = waitSec > 0 ? await waitForFeedback(waitSec * 1000) : takePending();
        return json({ items });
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
        ws.send(
          JSON.stringify({
            type: "init",
            canvases: listCanvases(),
            feedback,
            readIds: readIds(),
            ...presence(),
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

  function publicUrl(): string {
    return `http://${host}:${server.port}`;
  }

  function pendingCount(): number {
    return feedback.slice(consumed).filter((f) => f.author === "user").length;
  }

  function presence(): Presence {
    return { listening: waiters.length > 0, pending: pendingCount(), lastActiveTs };
  }

  // Ids of the human's messages the agent has already read (consumed). The
  // browser turns these into "read" receipts; ids that scroll out of the buffer
  // simply stop mattering.
  function readIds(): string[] {
    return feedback
      .slice(0, consumed)
      .filter((f) => f.author === "user")
      .map((f) => f.id);
  }

  /**
   * lumen cannot push to the agent — it only answers when it calls
   * await_feedback. Telling the browser whether anyone is listening is what
   * keeps the Ask bar from lying about where a message just went.
   */
  function broadcastPresence(): void {
    server.publish("doc", JSON.stringify({ type: "presence", ...presence() }));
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

  // Only *user* messages are handed to the agent. Agent replies live in the same
  // log (so the browser shows one thread) but are skipped here; advancing the
  // cursor past them is fine since they never need re-delivery to the agent.
  function takePending(): FeedbackItem[] {
    const pending = feedback.slice(consumed).filter((f) => f.author === "user");
    consumed = feedback.length;
    // The cursor must survive a restart too, or the agent is handed every past
    // message again the next time it polls.
    if (pending.length) {
      saver.schedule();
      // The agent is taking delivery now: tell the browser to mark these read.
      server.publish(
        "doc",
        JSON.stringify({ type: "read", ids: pending.map((p) => p.id) }),
      );
    }
    return pending;
  }

  function record(input: FeedbackInput): FeedbackItem {
    fbCounter += 1;
    const item: FeedbackItem = {
      id: `f${Date.now()}-${fbCounter}`,
      author: input.author ?? "user",
      kind: input.kind,
      text: input.text.trim(),
      canvasId: (input.canvasId ?? "").trim() || DEFAULT_CANVAS,
      statementId: input.statementId ?? null,
      label: input.label ?? null,
      seq: input.seq ?? current(input.canvasId)?.seq ?? null,
      replyTo: input.replyTo ?? null,
      data: input.data ?? null,
      ts: Date.now(),
    };
    feedback.push(item);
    if (feedback.length > FEEDBACK_CAP) {
      feedback.shift();
      if (consumed > 0) consumed -= 1;
    }
    server.publish("doc", JSON.stringify({ type: "feedback", item }));
    // The unread count just moved, so the Ask bar needs to hear about it.
    broadcastPresence();
    saver.schedule();
    return item;
  }

  function addFeedback(input: FeedbackInput): FeedbackItem {
    const item = record({ ...input, author: "user" });
    for (const cb of userFeedbackSubs) {
      // A failing subscriber must not swallow the human's message.
      try {
        cb(item);
      } catch (e) {
        logInfo("feedback subscriber threw:", (e as Error).message);
      }
    }
    if (waiters.length) {
      const batch = takePending();
      for (const w of waiters.splice(0)) w(batch);
    }
    return item;
  }

  /** Agent-authored reply: recorded and broadcast, but never fed back to the agent. */
  function addReply(input: FeedbackInput): FeedbackItem {
    return record({ ...input, author: "agent" });
  }

  function waitForFeedback(timeoutMs: number): Promise<FeedbackItem[]> {
    const pending = takePending();
    if (pending.length) {
      broadcastPresence();
      return Promise.resolve(pending);
    }
    return new Promise((resolve) => {
      const w = (items: FeedbackItem[]) => {
        clearTimeout(timer);
        resolve(items);
        // The agent has its answer and has stopped listening.
        broadcastPresence();
      };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
        resolve([]);
        broadcastPresence();
      }, timeoutMs);
      waiters.push(w);
      broadcastPresence();
    });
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
    addFeedback,
    addReply,
    getFeedback: (id: string) => feedback.find((f) => f.id === id),
    waitForFeedback,
    pendingFeedback: pendingCount,
    isListening: () => waiters.length > 0,
    touchAgent: () => {
      lastActiveTs = Date.now();
      broadcastPresence();
    },
    onUserFeedback: (cb) => void userFeedbackSubs.push(cb),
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
