import { fileURLToPath } from "node:url";
import type { Server } from "bun";
import { guide } from "../lib/library";

export type RenderDoc = {
  seq: number;
  ui: string;
  title: string | null;
  ts: number;
};

export type FeedbackKind = "question" | "comment";

/** A message the human sends back from the browser to the agent. */
export type FeedbackItem = {
  id: string;
  kind: FeedbackKind;
  /** The user's text. */
  text: string;
  /** For "comment": the statement id of the part being commented on. */
  statementId: string | null;
  /** A human label for that part (e.g. "kpis · Grid"). */
  label: string | null;
  /** The render (seq) the feedback refers to. */
  seq: number | null;
  ts: number;
};

export type FeedbackInput = {
  kind: FeedbackKind;
  text: string;
  statementId?: string | null;
  label?: string | null;
  seq?: number | null;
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
  /** Record feedback from the browser and notify any waiter. */
  addFeedback(input: FeedbackInput): FeedbackItem;
  /** Resolve with feedback not yet handed to the agent, waiting up to timeoutMs. */
  waitForFeedback(timeoutMs: number): Promise<FeedbackItem[]>;
  /** Number of feedback items not yet consumed by the agent. */
  pendingFeedback(): number;
  stop(): void;
}

export function createServer(opts: { port?: number; host?: string } = {}): LumenServer {
  const host = opts.host ?? "localhost";
  let current: RenderDoc | null = null;
  const history: RenderDoc[] = [];
  let seq = 0;

  // Feedback: a growing log (for display) plus a "consumed" cursor marking how
  // far the agent has read. Waiters let the agent long-poll for new items.
  const feedback: FeedbackItem[] = [];
  let consumed = 0;
  let fbCounter = 0;
  const FEEDBACK_CAP = 200;
  const waiters: Array<(items: FeedbackItem[]) => void> = [];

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
        return json({ current, history, feedback });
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
      if (path === "/api/feedback" && req.method === "POST") {
        const body = (await req.json().catch(() => ({}))) as FeedbackInput;
        if (!body.text || typeof body.text !== "string" || !body.text.trim()) {
          return json({ ok: false, error: "Missing 'text'" }, 400);
        }
        const item = addFeedback({
          kind: body.kind === "comment" ? "comment" : "question",
          text: body.text,
          statementId: body.statementId ?? null,
          label: body.label ?? null,
          seq: body.seq ?? null,
        });
        return json({ ok: true, id: item.id });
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
      return new Response(
        "lumen: web assets not built yet. Run `bun run build` first.",
        { status: 503 },
      );
    },
    websocket: {
      open(ws) {
        ws.subscribe("doc");
        ws.send(JSON.stringify({ type: "init", current, history, feedback }));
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

  function takePending(): FeedbackItem[] {
    const pending = feedback.slice(consumed);
    consumed = feedback.length;
    return pending;
  }

  function addFeedback(input: FeedbackInput): FeedbackItem {
    fbCounter += 1;
    const item: FeedbackItem = {
      id: `f${Date.now()}-${fbCounter}`,
      kind: input.kind,
      text: input.text.trim(),
      statementId: input.statementId ?? null,
      label: input.label ?? null,
      seq: input.seq ?? current?.seq ?? null,
      ts: Date.now(),
    };
    feedback.push(item);
    if (feedback.length > FEEDBACK_CAP) {
      feedback.shift();
      if (consumed > 0) consumed -= 1;
    }
    server.publish("doc", JSON.stringify({ type: "feedback", item }));
    if (waiters.length) {
      const batch = takePending();
      waiters.splice(0).forEach((w) => w(batch));
    }
    return item;
  }

  function waitForFeedback(timeoutMs: number): Promise<FeedbackItem[]> {
    const pending = takePending();
    if (pending.length) return Promise.resolve(pending);
    return new Promise((resolve) => {
      const w = (items: FeedbackItem[]) => {
        clearTimeout(timer);
        resolve(items);
      };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(w);
        if (i >= 0) waiters.splice(i, 1);
        resolve([]);
      }, timeoutMs);
      waiters.push(w);
    });
  }

  return {
    url: publicUrl(),
    port: server.port ?? opts.port ?? 4123,
    render,
    clear,
    current: () => current,
    addFeedback,
    waitForFeedback,
    pendingFeedback: () => feedback.length - consumed,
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
