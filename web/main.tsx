import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Renderer } from "@openuidev/react-lang";
import { webLibrary } from "./webLibrary";
import { AnnotateProvider, CommentPopover, type AnnotateCtx } from "./annotate";
import { SubmitProvider, type SubmitFn } from "@lib/inputs";
import { AutoTextarea } from "./AutoTextarea";
import { isComposing } from "./ime";
import { receiptOf, Receipt } from "./receipts";
import type { Canvas, Feedback, Presence, RenderDoc } from "./types";
import "./styles.css";

/** A shared empty array: `?? []` would mint a new identity every render and
 *  quietly defeat the memos that depend on it. */
const NO_HISTORY: RenderDoc[] = [];

/* --------------------------------------------------------------- theming */

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState<string>(() => {
    const saved = localStorage.getItem("lumen-theme");
    if (saved) return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("lumen-theme", theme);
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

/* ------------------------------------------------------------ websocket */

function useLumenSocket() {
  const [canvases, setCanvases] = useState<Canvas[]>([]);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [connected, setConnected] = useState(false);
  // Whether an agent is blocked in await_feedback, how many of the human's
  // messages it has not read yet, and when it last did anything.
  const [presence, setPresence] = useState<Presence>({
    listening: false,
    pending: 0,
    lastActiveTs: null,
  });
  // Ids of the human's messages the agent has already read.
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;

    // Upsert a canvas, preserving tab (creation) order for existing ones.
    const upsert = (canvas: Canvas) =>
      setCanvases((cs) =>
        cs.some((c) => c.id === canvas.id)
          ? cs.map((c) => (c.id === canvas.id ? canvas : c))
          : [...cs, canvas],
      );

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry.current = setTimeout(connect, 1000);
      };
      ws.onerror = () => ws?.close();
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "init") {
          setCanvases(msg.canvases ?? []);
          setFeedback(msg.feedback ?? []);
          setReadIds(new Set<string>(msg.readIds ?? []));
          setPresence({
            listening: !!msg.listening,
            pending: msg.pending ?? 0,
            lastActiveTs: msg.lastActiveTs ?? null,
          });
        } else if (msg.type === "presence") {
          setPresence({
            listening: !!msg.listening,
            pending: msg.pending ?? 0,
            lastActiveTs: msg.lastActiveTs ?? null,
          });
        } else if (msg.type === "read") {
          setReadIds((prev) => {
            const next = new Set(prev);
            for (const id of msg.ids ?? []) next.add(id);
            return next;
          });
        } else if (msg.type === "canvas") {
          upsert(msg.canvas);
        } else if (msg.type === "canvas-closed") {
          setCanvases((cs) => cs.filter((c) => c.id !== msg.id));
        } else if (msg.type === "feedback") {
          setFeedback((f) => (f.some((x) => x.id === msg.item.id) ? f : [...f, msg.item]));
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (retry.current) clearTimeout(retry.current);
      ws?.close();
    };
  }, []);

  return { canvases, feedback, connected, presence, readIds };
}

/** A clock that ticks every `ms`, so time-relative UI (the presence chip's
 *  "working → idle" fade) re-evaluates without waiting for a server event. */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** How long after its last tool call the agent still counts as "working". */
const ACTIVE_WINDOW_MS = 45_000;

/* --------------------------------------------------------------- helpers */

function fmtTime(ts: number) {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// Derive the commentable "parts" of a view from its OpenUI Lang source: every
// `id = Component(...)` statement becomes a labelled part.
function parsePartLabels(ui: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of (ui ?? "").split("\n")) {
    const m = /^\s*(\w+)\s*=\s*([A-Z]\w*)\s*\(/.exec(line);
    if (m && !map[m[1]]) map[m[1]] = `${m[1]} · ${m[2]}`;
  }
  return map;
}

// One statement per line: `id = <source>`. Maps each part id to its RHS source,
// so two renders can be diffed statement-by-statement.
function parseStatements(ui: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of (ui ?? "").split("\n")) {
    const m = /^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(line);
    if (m && !(m[1] in map)) map[m[1]] = m[2];
  }
  return map;
}

export type PartDiff = { before: string | null; after: string; seq: number };

function postFeedback(body: Partial<Feedback> & { kind: Feedback["kind"]; text: string }) {
  return fetch("/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {});
}

/* ----------------------------------------------------------------- views */

function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-500 text-3xl shadow-lg shadow-indigo-500/20">
        ✦
      </div>
      <div>
        <p className="text-lg font-semibold text-slate-800 dark:text-slate-100">
          Waiting for your agent…
        </p>
        <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
          Ask your coding agent to call the{" "}
          <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
            render_ui
          </code>{" "}
          tool (or run{" "}
          <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-xs dark:bg-white/10">
            lumen render
          </code>
          ) and the result appears here, live.
        </p>
      </div>
    </div>
  );
}

/** Conversation log for overall questions and the agent's answers. */
function Conversation({
  items,
  onReply,
  readIds,
  answeredIds,
}: {
  items: Feedback[];
  onReply: (m: Feedback) => void;
  readIds: Set<string>;
  answeredIds: Set<string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const count = items.length;
  // Follow the tail as the conversation grows.
  useEffect(() => {
    if (!count) return;
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [count]);
  if (!count) return null;
  return (
    <div
      ref={ref}
      className="max-h-44 overflow-y-auto border-t border-black/10 bg-white/60 px-4 py-3 dark:border-white/10 dark:bg-slate-900/40"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-2.5">
        {items.map((m) => {
          const agent = m.author === "agent";
          return (
            <div
              key={m.id}
              className={`group/msg flex gap-2 ${agent ? "flex-row-reverse text-right" : ""}`}
            >
              <span
                className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${
                  agent
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200"
                }`}
              >
                {agent ? "🤖" : "🧑"}
              </span>
              <div
                className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-sm ${
                  agent
                    ? "bg-indigo-50 text-slate-800 dark:bg-indigo-500/15 dark:text-slate-100"
                    : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                }`}
              >
                <p className="whitespace-pre-wrap">{m.text}</p>
                <div
                  className={`mt-0.5 flex items-center gap-2 ${agent ? "justify-end" : ""}`}
                >
                  <span className="text-[11px] text-slate-400">{fmtTime(m.ts)}</span>
                  {!agent && <Receipt state={receiptOf(m, readIds, answeredIds)} />}
                  {agent && (
                    <button
                      type="button"
                      onClick={() => onReply(m)}
                      className="text-[11px] font-medium text-indigo-500 opacity-0 transition-opacity hover:underline group-hover/msg:opacity-100"
                    >
                      ↩ Reply
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Says where a message actually goes. The agent only receives messages while it
 * is blocked in await_feedback; the rest of the time they queue. Saying so
 * beats an Ask bar that looks like a chat and answers like a void.
 */
function Presence({ listening, pending, lastActiveTs }: Presence) {
  const now = useNow(2000);
  const queued =
    pending > 0
      ? `${pending} queued — the agent will see ${pending === 1 ? "it" : "them"} when it next checks`
      : null;

  // Listening: blocked in await_feedback, so a message lands instantly.
  if (listening) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
        Agent is listening
      </span>
    );
  }

  // Working: not blocked, but it called a tool recently — mid-task, so it will
  // pick a queued message up very soon.
  if (lastActiveTs !== null && now - lastActiveTs < ACTIVE_WINDOW_MS) {
    return (
      <span
        className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400"
        title="The agent is mid-task. A message queues and it will see it shortly."
      >
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
        {queued ?? "Agent is working…"}
      </span>
    );
  }

  // Idle: gone quiet. Honest that a message may wait.
  return (
    <span
      className="flex items-center gap-1.5 text-xs text-slate-400"
      title="lumen cannot push to the agent. It will see this the next time it checks for feedback."
    >
      <span className="h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
      {queued ?? "Agent is idle right now"}
    </span>
  );
}

/** The always-visible overall-question bar (form #1). */
function QuestionBar({
  onAsk,
  replyTo,
  onClearReply,
  presence,
}: {
  onAsk: (text: string) => void;
  replyTo: Feedback | null;
  onClearReply: () => void;
  presence: Presence;
}) {
  const [q, setQ] = useState("");
  const ask = () => {
    if (!q.trim()) return;
    onAsk(q.trim());
    setQ("");
  };
  return (
    <div className="border-t border-black/10 bg-white/80 backdrop-blur dark:border-white/10 dark:bg-slate-900/80">
      <div className="flex items-center justify-end px-4 pt-1.5">
        <Presence {...presence} />
      </div>
      {replyTo && (
        <div className="flex items-center gap-2 border-b border-black/5 px-4 py-1.5 text-xs text-slate-500 dark:border-white/5 dark:text-slate-400">
          <span className="text-indigo-500">↩ Replying to agent:</span>
          <span className="min-w-0 flex-1 truncate italic">“{replyTo.text}”</span>
          <button
            type="button"
            onClick={onClearReply}
            className="rounded px-1 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10"
            title="Cancel reply"
          >
            ✕
          </button>
        </div>
      )}
      <div className="flex items-end gap-2 px-4 py-3">
        <AutoTextarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter is a newline. Never send mid-conversion.
            if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
              e.preventDefault();
              ask();
            }
          }}
          maxRows={8}
          placeholder={replyTo ? "Reply to the agent…" : "Ask your agent about this view…"}
          className="flex-1 resize-none rounded-2xl border border-black/10 bg-white px-4 py-2 text-sm leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
        />
        <button
          type="button"
          onClick={ask}
          disabled={!q.trim()}
          className="rounded-full bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
        >
          {replyTo ? "Reply" : "Ask"}
        </button>
      </div>
    </div>
  );
}

/** Canvas tabs — switch between open views, branch, or close one. */
function TabBar({
  canvases,
  activeId,
  counts,
  onSelect,
  onFork,
  onClose,
}: {
  canvases: Canvas[];
  activeId: string | null;
  counts: Record<string, number>;
  onSelect: (id: string) => void;
  onFork: () => void;
  onClose: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-black/10 bg-white/50 px-2 dark:border-white/10 dark:bg-slate-900/40">
      {canvases.map((c) => {
        const active = c.id === activeId;
        const n = counts[c.id] ?? 0;
        return (
          <div
            key={c.id}
            className={`group/tab flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${
              active
                ? "border-indigo-500 text-slate-900 dark:text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            }`}
          >
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              className="flex max-w-[11rem] items-center gap-1.5"
            >
              {c.forkedFrom && (
                <span
                  title={`forked from ${c.forkedFrom}`}
                  className="text-xs text-slate-400"
                >
                  ⑂
                </span>
              )}
              <span className="truncate">{c.title}</span>
              {n > 0 && (
                <span className="rounded-full bg-indigo-100 px-1.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                  💬{n}
                </span>
              )}
            </button>
            {canvases.length > 1 && (
              <button
                type="button"
                onClick={() => onClose(c.id)}
                title="Close canvas"
                className="rounded text-slate-400 opacity-0 hover:bg-black/10 hover:text-slate-700 group-hover/tab:opacity-100 dark:hover:bg-white/10 dark:hover:text-slate-200"
              >
                ✕
              </button>
            )}
          </div>
        );
      })}
      <button
        type="button"
        onClick={onFork}
        title="Branch the current canvas into a new tab"
        className="ml-1 shrink-0 rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-black/5 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-slate-100"
      >
        ⑂ Branch
      </button>
    </div>
  );
}

function App() {
  const [theme, toggleTheme] = useTheme();
  const { canvases, feedback, connected, presence, readIds } = useLumenSocket();
  // The user messages an agent reply points back at, so the browser can mark
  // them "answered" — a stronger receipt than merely "read".
  const answeredIds = useMemo(() => {
    const s = new Set<string>();
    for (const f of feedback) if (f.author === "agent" && f.replyTo) s.add(f.replyTo);
    return s;
  }, [feedback]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [viewingSeq, setViewingSeq] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [mode, setMode] = useState(false);
  const [active, setActive] = useState<{ sid: string; el: HTMLElement } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Feedback | null>(null);

  // Keep a valid active canvas as tabs come and go.
  const activeCanvas = useMemo(
    () => canvases.find((c) => c.id === activeId) ?? canvases[0] ?? null,
    [canvases, activeId],
  );
  useEffect(() => {
    if (activeCanvas && activeCanvas.id !== activeId) setActiveId(activeCanvas.id);
  }, [activeCanvas, activeId]);

  const canvasId = activeCanvas?.id ?? null;
  const current = activeCanvas?.current ?? null;
  const history = activeCanvas?.history ?? NO_HISTORY;

  // Switching canvases returns to that tab's live view. Resetting during render
  // rather than in an effect keeps the new tab from painting a frame of the old
  // tab's history entry.
  const [viewingCanvas, setViewingCanvas] = useState(canvasId);
  if (canvasId !== viewingCanvas) {
    setViewingCanvas(canvasId);
    setViewingSeq(null);
  }

  const shown = useMemo(() => {
    if (viewingSeq == null) return current;
    return history.find((d) => d.seq === viewingSeq) ?? current;
  }, [viewingSeq, current, history]);

  const isLive = viewingSeq == null || viewingSeq === current?.seq;

  // Leaving comment mode or switching docs closes any open popover.
  const popoverKey = `${mode}:${shown?.seq ?? ""}`;
  const [popoverFor, setPopoverFor] = useState(popoverKey);
  if (popoverKey !== popoverFor) {
    setPopoverFor(popoverKey);
    setActive(null);
  }

  // Feedback scoped to the active canvas — each tab has its own threads.
  const canvasFeedback = useMemo(
    () => feedback.filter((f) => f.canvasId === canvasId),
    [feedback, canvasId],
  );

  const labels = useMemo(() => parsePartLabels(shown?.ui ?? ""), [shown?.ui]);
  // Comment threads are keyed by part id, not render seq — an annotation on a
  // part persists across re-renders (Notion-style), so a user comment and the
  // agent's reply (posted against a later render) stay in the same thread.
  // Form/Choice submissions are page-level events like an overall question, so
  // they share the Ask log rather than hiding inside a part's comment thread.
  const questions = useMemo(
    () =>
      canvasFeedback
        .filter((f) => f.kind === "question" || f.kind === "submit")
        .sort((a, b) => a.ts - b.ts),
    [canvasFeedback],
  );
  const userCommentCount = useMemo(
    () =>
      canvasFeedback.filter(
        (f) =>
          f.kind === "comment" &&
          f.author === "user" &&
          f.statementId != null &&
          f.statementId in labels,
      ).length,
    [canvasFeedback, labels],
  );
  // User-comment count per canvas, for the tab badges.
  const commentCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const f of feedback) {
      if (f.kind === "comment" && f.author === "user")
        m[f.canvasId] = (m[f.canvasId] ?? 0) + 1;
    }
    return m;
  }, [feedback]);

  // Both memos below key off the shown render's seq and source, not the whole
  // doc: a re-render that reuses the same program must not rebuild the diff.
  const shownSeq = shown?.seq ?? null;
  const shownUi = shown?.ui ?? null;

  // The render immediately preceding the one on screen — the diff baseline.
  const prevDoc = useMemo(() => {
    if (shownSeq == null) return null;
    let best: RenderDoc | null = null;
    for (const d of history) {
      if (d.seq < shownSeq && (!best || d.seq > best.seq)) best = d;
    }
    return best;
  }, [history, shownSeq]);

  const prevUi = prevDoc?.ui ?? null;

  // Per-part source diff of the shown render vs. its predecessor.
  const diffMap = useMemo(() => {
    const out: Record<string, PartDiff> = {};
    if (shownUi == null || prevUi == null || shownSeq == null) return out;
    const cur = parseStatements(shownUi);
    const prev = parseStatements(prevUi);
    for (const [id, src] of Object.entries(cur)) {
      const before = id in prev ? prev[id] : null;
      if (before !== src) out[id] = { before, after: src, seq: shownSeq };
    }
    return out;
  }, [shownUi, prevUi, shownSeq]);

  const toggle = useCallback(
    (sid: string, el: HTMLElement) =>
      setActive((prev) => (prev?.sid === sid ? null : { sid, el })),
    [],
  );
  const close = useCallback(() => setActive(null), []);
  const commentsFor = useCallback(
    (sid: string) =>
      canvasFeedback
        .filter((f) => f.kind === "comment" && f.statementId === sid)
        .sort((a, b) => a.ts - b.ts),
    [canvasFeedback],
  );
  const diffFor = useCallback((sid: string) => diffMap[sid] ?? null, [diffMap]);
  const labelFor = useCallback((sid: string) => labels[sid] ?? sid, [labels]);
  const addComment = useCallback(
    (sid: string, text: string) => {
      // Thread an explicit reply onto the agent's latest turn in this part's
      // thread, so the agent sees the follow-up as answering its own reply.
      const lastAgent = [...canvasFeedback]
        .reverse()
        .find((f) => f.kind === "comment" && f.statementId === sid && f.author === "agent");
      return postFeedback({
        kind: "comment",
        text,
        canvasId: canvasId ?? undefined,
        statementId: sid,
        label: labels[sid] ?? sid,
        seq: shown?.seq ?? null,
        replyTo: lastAgent?.id ?? null,
      });
    },
    [canvasFeedback, canvasId, labels, shown?.seq],
  );

  const ctx: AnnotateCtx = {
    mode,
    active,
    toggle,
    close,
    commentsFor,
    diffFor,
    add: addComment,
    labelFor,
    readIds,
    answeredIds,
  };

  // Stable, so the callbacks that flash a toast don't change identity each
  // render. The timer is tracked so a second flash restarts the countdown
  // instead of being cut short by the first one's pending timeout.
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showFlash = useCallback((m: string) => {
    setFlash(m);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 2200);
  }, []);
  const post = (url: string, body: unknown) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  // Values a Form/Choice collected, on their way to the agent. Only the live
  // render can submit — a form in the history rail is a record, not an input.
  const isLatest = !!shown && shown.seq === activeCanvas?.current?.seq;
  const submitData = useCallback<SubmitFn>(
    async ({ data, summary, statementId }) => {
      await postFeedback({
        kind: "submit",
        text: summary,
        canvasId: canvasId ?? undefined,
        statementId: statementId ?? null,
        label: statementId ? (labels[statementId] ?? statementId) : null,
        seq: shownSeq,
        data,
      });
      showFlash("Sent to the agent");
    },
    [canvasId, labels, shownSeq, showFlash],
  );

  const clear = () => post("/api/clear", { canvas: canvasId }).catch(() => {});
  const forkCanvas = async () => {
    if (!canvasId) return;
    try {
      const res = await post("/api/fork", { from: canvasId });
      const data = await res.json();
      if (data.ok) {
        setActiveId(data.canvas);
        showFlash(`Branched into “${data.canvas}”`);
      }
    } catch {
      /* ignore */
    }
  };
  const closeCanvas = (id: string) => {
    // Fall back to a neighbouring tab before this one disappears.
    if (id === canvasId) {
      const i = canvases.findIndex((c) => c.id === id);
      const next = canvases[i + 1] ?? canvases[i - 1] ?? null;
      setActiveId(next?.id ?? null);
    }
    post("/api/close", { canvas: id }).catch(() => {});
  };
  const askQuestion = (text: string) => {
    postFeedback({
      kind: "question",
      text,
      canvasId: canvasId ?? undefined,
      seq: shown?.seq ?? null,
      replyTo: replyTo?.id ?? null,
    });
    showFlash(replyTo ? "Reply sent to your agent" : "Question sent to your agent");
    setReplyTo(null);
  };

  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* top bar */}
      <header className="flex items-center gap-3 border-b border-black/10 bg-white/70 px-4 py-2.5 backdrop-blur dark:border-white/10 dark:bg-slate-900/70">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-sm text-white">
          ✦
        </span>
        <span className="font-semibold tracking-tight">lumen</span>
        {shown?.title && (
          <>
            <span className="text-slate-300 dark:text-slate-600">/</span>
            <span className="truncate text-sm text-slate-600 dark:text-slate-300">
              {shown.title}
            </span>
          </>
        )}
        <div className="ml-auto flex items-center gap-3 text-sm">
          {!isLive && (
            <button
              type="button"
              onClick={() => setViewingSeq(null)}
              className="rounded-md bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300"
            >
              ← Back to live
            </button>
          )}
          <span
            className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400"
            title={connected ? "connected" : "reconnecting…"}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"
              }`}
            />
            {connected ? "live" : "reconnecting"}
          </span>
          {shown && (
            <button
              type="button"
              onClick={() => setMode((m) => !m)}
              title="Toggle comment mode — then click any part of the view to comment"
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                mode
                  ? "bg-indigo-600 text-white"
                  : "bg-black/5 text-slate-600 hover:bg-black/10 dark:bg-white/10 dark:text-slate-200"
              }`}
            >
              💬 Comment{userCommentCount ? ` (${userCommentCount})` : ""}
            </button>
          )}
          {shown && canvasId && (
            <a
              href={`/api/export?canvas=${encodeURIComponent(canvasId)}&format=html`}
              download
              title="Download this view as a self-contained HTML file"
              className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-black/5 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              ⇩ Export
            </a>
          )}
          {shown && (
            <button
              type="button"
              onClick={clear}
              className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-black/5 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-md px-2 py-1 text-base hover:bg-black/5 dark:hover:bg-white/10"
            title="Toggle theme"
          >
            {theme === "dark" ? "☀️" : "🌙"}
          </button>
        </div>
      </header>

      {canvases.length > 0 && (
        <TabBar
          canvases={canvases}
          activeId={canvasId}
          counts={commentCounts}
          onSelect={setActiveId}
          onFork={forkCanvas}
          onClose={closeCanvas}
        />
      )}

      <AnnotateProvider value={ctx}>
        <div className="flex min-h-0 flex-1">
          {/* history sidebar */}
          {history.length > 0 && (
            <aside className="hidden w-56 shrink-0 overflow-y-auto border-r border-black/10 bg-white/40 p-2 md:block dark:border-white/10 dark:bg-slate-900/40">
              <p className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                History
              </p>
              {history.map((d) => {
                const activeItem = d.seq === (shown?.seq ?? -1);
                return (
                  <button
                    type="button"
                    key={d.seq}
                    onClick={() => setViewingSeq(d.seq)}
                    className={`flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left transition-colors ${
                      activeItem
                        ? "bg-indigo-100 dark:bg-indigo-500/20"
                        : "hover:bg-black/5 dark:hover:bg-white/5"
                    }`}
                  >
                    <span className="truncate text-sm font-medium text-slate-700 dark:text-slate-200">
                      {d.title || `Render #${d.seq}`}
                    </span>
                    <span className="text-xs text-slate-400">{fmtTime(d.ts)}</span>
                  </button>
                );
              })}
            </aside>
          )}

          {/* canvas + question bar */}
          <div className="flex min-w-0 flex-1 flex-col">
            {mode && shown && (
              <div className="border-b border-indigo-200/60 bg-indigo-50/70 px-6 py-1.5 text-xs text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300">
                Comment mode — hover a part and click the 💬, or click the part itself.
                Press <kbd>Esc</kbd> to close.
              </div>
            )}
            {errors.length > 0 && shown && (
              <div className="border-b border-amber-300/50 bg-amber-50 px-6 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                {errors.length} rendering issue{errors.length > 1 ? "s" : ""}:{" "}
                {errors.slice(0, 3).join("; ")}
                {errors.length > 3 ? "…" : ""}
              </div>
            )}
            <main className="min-h-0 flex-1 overflow-y-auto">
              <div className="@container mx-auto min-h-full w-full max-w-5xl p-6 md:p-10">
                {shown ? (
                  <SubmitProvider value={isLatest ? submitData : null}>
                    <Renderer
                      key={shown.seq}
                      response={shown.ui}
                      library={webLibrary}
                      onError={(errs) =>
                        setErrors(
                          (errs ?? [])
                            .filter(
                              (e: any) =>
                                e.code === "unknown-component" ||
                                e.code === "missing-required",
                            )
                            .map((e: any) => e.message ?? String(e.code)),
                        )
                      }
                    />
                  </SubmitProvider>
                ) : (
                  <EmptyState />
                )}
              </div>
            </main>
            {shown && (
              <Conversation
                items={questions}
                onReply={(m) => setReplyTo(m)}
                readIds={readIds}
                answeredIds={answeredIds}
              />
            )}
            {shown && (
              <QuestionBar
                onAsk={askQuestion}
                replyTo={replyTo}
                onClearReply={() => setReplyTo(null)}
                presence={presence}
              />
            )}
          </div>
        </div>

        <CommentPopover />
      </AnnotateProvider>

      {/* flash toast */}
      {flash && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg dark:bg-white dark:text-slate-900">
          {flash}
        </div>
      )}
    </div>
  );
}

/**
 * A snapshot exported to a single HTML file: no websocket, no canvases, no
 * inputs. The comment layer and the submit provider are simply absent, so
 * Annotatable falls through and every Form/Choice renders disabled.
 */
function ExportedView({ doc }: { doc: { ui: string; title: string | null } }) {
  useEffect(() => {
    if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
      document.documentElement.classList.add("dark");
    }
  }, []);
  return (
    <div className="min-h-full bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="@container mx-auto w-full max-w-5xl p-6 md:p-10">
        <Renderer response={doc.ui} library={webLibrary} />
      </div>
      <footer className="pb-6 text-center text-xs text-slate-400">
        Exported from lumen ✦
      </footer>
    </div>
  );
}

const exported = (
  window as unknown as { __LUMEN_DOC__?: { ui: string; title: string | null } }
).__LUMEN_DOC__;

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {exported ? <ExportedView doc={exported} /> : <App />}
  </React.StrictMode>,
);
