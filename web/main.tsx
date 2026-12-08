import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Renderer } from "@openuidev/react-lang";
import { webLibrary } from "./webLibrary";
import {
  AnnotateProvider,
  CommentPopover,
  QuoteHighlights,
  SelectionBubble,
  type AnnotateCtx,
  type Target,
} from "./annotate";
import { DiffView } from "./DiffView";
import { SubmitProvider, type SubmitFn } from "@lib/inputs";
import { EditorProvider, type EditorConfig } from "@lib/editor";
import { AutoTextarea } from "./AutoTextarea";
import { isComposing } from "./ime";
import { buildPrompt } from "./prompt";
import type { Canvas, Comment, RenderDoc } from "./types";
import "./styles.css";

/** A shared empty array: `?? []` would mint a new identity every render and
 *  quietly defeat the memos that depend on it. */
const NO_HISTORY: RenderDoc[] = [];

/* --------------------------------------------------------------- theming */

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState<string>(() => {
    const saved = localStorage.getItem("tajuui-theme");
    if (saved) return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("tajuui-theme", theme);
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

/* ------------------------------------------------------------ websocket */

const NO_EDITOR: EditorConfig = { editor: "none", cwd: "" };

const NO_AWAITING: string[] = [];

function useTajuSocket() {
  const [canvases, setCanvases] = useState<Canvas[]>([]);
  const [awaiting, setAwaiting] = useState<string[]>(NO_AWAITING);
  const [workspace, setWorkspace] = useState<EditorConfig>(NO_EDITOR);
  const [connected, setConnected] = useState(false);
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
          setWorkspace(msg.workspace ?? NO_EDITOR);
          setAwaiting(msg.awaiting ?? NO_AWAITING);
        } else if (msg.type === "awaiting") {
          setAwaiting(msg.canvases ?? NO_AWAITING);
        } else if (msg.type === "canvas") {
          upsert(msg.canvas);
        } else if (msg.type === "canvas-closed") {
          setCanvases((cs) => cs.filter((c) => c.id !== msg.id));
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

  return { canvases, connected, workspace, awaiting };
}

/* ------------------------------------------------------- local comments */

const COMMENTS_KEY = "tajuui-comments";

function loadComments(): Comment[] {
  try {
    const raw = localStorage.getItem(COMMENTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * Comments never touch the server. They live in the browser, survive a reload
 * via localStorage, and leave through one door: the Copy-feedback button, which
 * turns the batch into a prompt the human pastes into their coding agent.
 */
function useComments() {
  const [comments, setComments] = useState<Comment[]>(loadComments);
  useEffect(() => {
    try {
      localStorage.setItem(COMMENTS_KEY, JSON.stringify(comments));
    } catch {
      /* a full or blocked storage only costs reload persistence */
    }
  }, [comments]);

  const record = useCallback((c: Omit<Comment, "id" | "ts">) => {
    const id = `c${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setComments((prev) => [...prev, { ...c, id, ts: Date.now() }]);
  }, []);
  const remove = useCallback(
    (id: string) => setComments((prev) => prev.filter((c) => c.id !== id)),
    [],
  );
  const resolve = useCallback(
    (id: string, resolved: boolean) =>
      setComments((prev) => prev.map((c) => (c.id === id ? { ...c, resolved } : c))),
    [],
  );
  const clear = useCallback(() => setComments([]), []);

  return { comments, record, remove, resolve, clear };
}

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

/**
 * Put text on the clipboard, falling back when the async API is unavailable.
 * The async API can also hang indefinitely (e.g. an unfocused document), which
 * would swallow the "Copied" confirmation — so it races a timeout into the
 * fallback instead. Returns whether a copy visibly succeeded.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    await Promise.race([
      navigator.clipboard.writeText(text),
      new Promise((_, reject) => setTimeout(reject, 1500)),
    ]);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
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
            taju render
          </code>
          ) and the result appears here, live.
        </p>
      </div>
    </div>
  );
}

/**
 * The feedback tray: overall notes for the active canvas, plus the one exit —
 * copy everything recorded as a prompt for the agent. difit-style: TajuUI does
 * not talk to the agent; the human carries the batch across on the clipboard.
 */
function FeedbackBar({
  notes,
  totalCount,
  onAddNote,
  onRemove,
  onCopy,
  onClear,
}: {
  notes: Comment[];
  totalCount: number;
  onAddNote: (text: string) => void;
  onRemove: (id: string) => void;
  onCopy: () => void;
  onClear: () => void;
}) {
  const [q, setQ] = useState("");
  const add = () => {
    if (!q.trim()) return;
    onAddNote(q.trim());
    setQ("");
  };
  return (
    <div className="border-t border-black/10 bg-white/80 backdrop-blur dark:border-white/10 dark:bg-slate-900/80">
      {notes.length > 0 && (
        <div className="max-h-32 space-y-1.5 overflow-y-auto border-b border-black/5 px-4 py-2 dark:border-white/5">
          {notes.map((n) => (
            <div
              key={n.id}
              className="group/note flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200"
            >
              <span className="mt-0.5 text-xs text-slate-400">📝</span>
              <p className="min-w-0 flex-1 whitespace-pre-wrap">{n.text}</p>
              <span className="shrink-0 text-[11px] text-slate-400">{fmtTime(n.ts)}</span>
              <button
                type="button"
                onClick={() => onRemove(n.id)}
                title="Delete this note"
                className="shrink-0 rounded px-1 text-slate-400 opacity-0 transition-opacity hover:bg-black/5 hover:text-rose-500 group-hover/note:opacity-100 dark:hover:bg-white/10"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      {/* On a phone the note box takes its own row: three controls sharing one
          line left it four words wide. */}
      <div className="flex flex-wrap items-end gap-2 px-3 py-3 sm:flex-nowrap sm:px-4">
        <AutoTextarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds; Shift+Enter is a newline. Never add mid-conversion.
            if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
              e.preventDefault();
              add();
            }
          }}
          maxRows={8}
          placeholder="Add an overall note… (💬 to comment on a part)"
          className="w-full min-w-0 flex-1 basis-full resize-none rounded-2xl border border-black/10 bg-white px-4 py-2 text-sm leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none sm:basis-auto dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
        />
        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          <button
            type="button"
            onClick={add}
            disabled={!q.trim()}
            className="shrink-0 rounded-full bg-black/5 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-black/10 disabled:opacity-40 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
          >
            Add
          </button>
          <button
            type="button"
            onClick={onCopy}
            disabled={!totalCount}
            title="Copy all recorded feedback as a prompt, then paste it into your agent"
            className="shrink-0 rounded-full bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            📋 Copy feedback{totalCount ? ` (${totalCount})` : ""}
          </button>
          {totalCount > 0 && (
            <button
              type="button"
              onClick={onClear}
              title="Discard all recorded feedback"
              className="shrink-0 rounded-full px-2 py-2 text-sm text-slate-400 hover:bg-black/5 hover:text-rose-500 dark:hover:bg-white/10"
            >
              🗑
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Past renders of the active canvas, newest first. The same list serves the
 * desktop rail and the drawer a phone opens — one place to keep them in step.
 */
function HistoryList({
  history,
  shownSeq,
  onPick,
}: {
  history: RenderDoc[];
  shownSeq: number | null;
  onPick: (seq: number) => void;
}) {
  return (
    <>
      {history.map((d) => {
        const activeItem = d.seq === shownSeq;
        return (
          <button
            type="button"
            key={d.seq}
            onClick={() => onPick(d.seq)}
            className={`flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left transition-colors ${
              activeItem
                ? "bg-indigo-100 dark:bg-indigo-500/20"
                : "hover:bg-black/5 dark:hover:bg-white/5"
            }`}
          >
            <span className="w-full truncate text-sm font-medium text-slate-700 dark:text-slate-200">
              {d.title || `Render #${d.seq}`}
            </span>
            <span className="text-xs text-slate-400">{fmtTime(d.ts)}</span>
          </button>
        );
      })}
    </>
  );
}

/**
 * The history rail as a drawer, for the widths where the rail itself is hidden.
 * Without it a phone can only ever see the live view — the past renders are
 * there, just unreachable.
 */
function HistoryDrawer({
  history,
  shownSeq,
  onPick,
  onClose,
}: {
  history: RenderDoc[];
  shownSeq: number | null;
  onPick: (seq: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[68] md:hidden" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label="Close history"
        onClick={onClose}
        className="absolute inset-0 bg-black/40"
      />
      <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-black/10 bg-white shadow-xl dark:border-white/10 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-black/10 px-3 py-2.5 dark:border-white/10">
          <p className="text-xs font-semibold tracking-wide text-slate-400 uppercase">
            History
          </p>
          <button
            type="button"
            onClick={onClose}
            title="Close history"
            className="rounded px-2 py-1 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <HistoryList history={history} shownSeq={shownSeq} onPick={onPick} />
        </div>
      </aside>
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
  const { canvases, connected, workspace, awaiting } = useTajuSocket();
  const {
    comments,
    record,
    remove,
    resolve: resolveComment,
    clear: clearComments,
  } = useComments();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [viewingSeq, setViewingSeq] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [mode, setMode] = useState(false);
  // Diff mode swaps the rendered canvas for a GitHub-style source diff of the
  // shown render vs. its predecessor. Off by default: reading a view and
  // reviewing what changed are different jobs, so each gets its own UI.
  const [diffView, setDiffView] = useState(false);
  const [active, setActive] = useState<Target | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  // The history drawer, for the widths where the rail is hidden.
  const [historyOpen, setHistoryOpen] = useState(false);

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

  // Comments scoped to the active canvas — each tab has its own batch.
  const canvasComments = useMemo(
    () => comments.filter((c) => c.canvasId === canvasId),
    [comments, canvasId],
  );

  const labels = useMemo(() => parsePartLabels(shown?.ui ?? ""), [shown?.ui]);
  // Comment batches are keyed by part id, not render seq — an annotation on a
  // part persists across re-renders (Notion-style), so it stays attached while
  // the agent iterates. Overall notes and off-part submissions live in the tray.
  const notes = useMemo(
    () => canvasComments.filter((c) => c.statementId == null).sort((a, b) => a.ts - b.ts),
    [canvasComments],
  );
  const partCommentCount = useMemo(
    () =>
      canvasComments.filter((c) => c.statementId != null && c.statementId in labels).length,
    [canvasComments, labels],
  );
  // Comment count per canvas, for the tab badges.
  const commentCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of comments) m[c.canvasId] = (m[c.canvasId] ?? 0) + 1;
    return m;
  }, [comments]);

  // Both memos below key off the shown render's seq and source, not the whole
  // doc: a re-render that reuses the same program must not rebuild the diff.
  const shownSeq = shown?.seq ?? null;
  const shownUi = shown?.ui ?? null;

  // Part id → RHS source of the shown render, quoted in the copied prompt so
  // the agent sees exactly which statement each comment targets.
  const statements = useMemo(() => parseStatements(shownUi ?? ""), [shownUi]);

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
      // A second click on the same part closes it — but a click on the part
      // behind an open passage comment steps back out to the whole part.
      setActive((prev) =>
        prev?.sid === sid && !prev.quote ? null : { sid, el, quote: null, range: null },
      ),
    [],
  );
  const openQuote = useCallback((t: Target) => setActive(t), []);
  const close = useCallback(() => setActive(null), []);
  const commentsFor = useCallback(
    (sid: string) =>
      canvasComments.filter((c) => c.statementId === sid).sort((a, b) => a.ts - b.ts),
    [canvasComments],
  );
  const diffFor = useCallback((sid: string) => diffMap[sid] ?? null, [diffMap]);
  const labelFor = useCallback((sid: string) => labels[sid] ?? sid, [labels]);
  const addComment = useCallback(
    (sid: string, text: string, quote: string | null) =>
      record({
        canvasId: canvasId ?? "main",
        statementId: sid,
        label: labels[sid] ?? sid,
        seq: shownSeq,
        source: statements[sid] ?? null,
        quote,
        text,
        data: null,
      }),
    [record, canvasId, labels, shownSeq, statements],
  );

  const ctx: AnnotateCtx = {
    mode,
    active,
    toggle,
    openQuote,
    close,
    commentsFor,
    diffFor,
    add: addComment,
    remove,
    resolve: resolveComment,
    labelFor,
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
  // Values a Form/Choice collected, recorded into the batch. Only the live
  // render can submit — a form in the history rail is a record, not an input.
  const isLatest = !!shown && shown.seq === activeCanvas?.current?.seq;
  const isAwaited = awaiting.includes(canvasId ?? "main");
  const submitData = useCallback<SubmitFn>(
    async ({ data, summary, statementId }) => {
      // The batch is the default path and always happens; the POST only when
      // the agent has explicitly parked itself on this canvas waiting for it.
      if (isAwaited) {
        try {
          await post("/api/submit", {
            canvas: canvasId ?? "main",
            data,
            summary,
            statementId,
          });
        } catch {
          /* the clipboard batch below still carries the answer */
        }
      }
      record({
        canvasId: canvasId ?? "main",
        statementId: statementId ?? null,
        label: statementId ? (labels[statementId] ?? statementId) : null,
        seq: shownSeq,
        source: statementId ? (statements[statementId] ?? null) : null,
        quote: null,
        text: summary,
        data,
      });
      showFlash(
        isAwaited
          ? "Sent to your agent — it was waiting for this"
          : "Recorded — copy the feedback when you're done",
      );
    },
    [record, canvasId, labels, shownSeq, statements, showFlash, isAwaited],
  );

  const copyFeedback = async () => {
    const prompt = buildPrompt(comments);
    if (!prompt) return;
    const ok = await copyText(prompt);
    showFlash(
      ok ? "Copied — paste it into your agent" : "Copy failed — is the tab focused?",
    );
  };
  const discardFeedback = () => {
    clearComments();
    showFlash("Feedback discarded");
  };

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
  const addNote = (text: string) => {
    record({
      canvasId: canvasId ?? "main",
      statementId: null,
      label: null,
      seq: shownSeq,
      source: null,
      quote: null,
      text,
      data: null,
    });
  };

  return (
    // `overflow-x-hidden`: nothing in the shell may push the page wider than the
    // viewport — a phone that scrolls sideways shows a dead strip beside every
    // row that *does* fit.
    <div className="flex h-full flex-col overflow-x-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* top bar — wraps rather than overflowing once the toolbar runs out of room */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-black/10 bg-white/70 px-3 py-2 backdrop-blur sm:px-4 sm:py-2.5 dark:border-white/10 dark:bg-slate-900/70">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-sm text-white">
          ✦
        </span>
        <span className="shrink-0 font-semibold tracking-tight">TajuUI</span>
        {shown?.title && (
          // `min-w-32` gives the title first claim on the row: the toolbar wraps
          // to a second line rather than squeezing the name of what you're
          // looking at down to nothing.
          <span className="flex min-w-32 flex-1 items-center gap-3">
            <span className="text-slate-300 dark:text-slate-600">/</span>
            <span className="truncate text-sm text-slate-600 dark:text-slate-300">
              {shown.title}
            </span>
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 text-sm sm:gap-x-3">
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              title="Past renders of this canvas"
              className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-black/5 hover:text-slate-800 md:hidden dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              🕘 {history.length}
            </button>
          )}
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
              className={`h-2 w-2 shrink-0 rounded-full ${
                connected ? "bg-emerald-500" : "bg-amber-400 animate-pulse"
              }`}
            />
            <span className="hidden sm:inline">{connected ? "live" : "reconnecting"}</span>
          </span>
          {shown && prevDoc && (
            <button
              type="button"
              onClick={() => setDiffView((v) => !v)}
              title="Toggle diff mode — see what this render changed, GitHub-style"
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                diffView
                  ? "bg-emerald-600 text-white"
                  : "bg-black/5 text-slate-600 hover:bg-black/10 dark:bg-white/10 dark:text-slate-200"
              }`}
            >
              ±<span className="hidden sm:inline"> Diff</span>
            </button>
          )}
          {shown && (
            <button
              type="button"
              onClick={() => setMode((m) => !m)}
              title="Toggle comment mode — then click any part of the view, or select text inside it, to comment"
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                mode
                  ? "bg-indigo-600 text-white"
                  : "bg-black/5 text-slate-600 hover:bg-black/10 dark:bg-white/10 dark:text-slate-200"
              }`}
            >
              💬<span className="hidden sm:inline"> Comment</span>
              {partCommentCount ? ` (${partCommentCount})` : ""}
            </button>
          )}
          {shown && canvasId && (
            <a
              href={`/api/export?canvas=${encodeURIComponent(canvasId)}&format=html`}
              download
              title="Download this view as a self-contained HTML file"
              className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-black/5 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              ⇩<span className="hidden sm:inline"> Export</span>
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
              <p className="px-2 py-1.5 text-xs font-semibold tracking-wide text-slate-400 uppercase">
                History
              </p>
              <HistoryList
                history={history}
                shownSeq={shown?.seq ?? null}
                onPick={setViewingSeq}
              />
            </aside>
          )}

          {/* canvas + feedback tray */}
          <div className="flex min-w-0 flex-1 flex-col">
            {mode && shown && !(diffView && prevDoc) && (
              <div className="border-b border-indigo-200/60 bg-indigo-50/70 px-4 py-1.5 sm:px-6 text-xs text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300">
                Comment mode — hover a part and click the 💬, or click the part itself.
                Select any text to comment on just that passage. Press <kbd>Esc</kbd> to
                close.
              </div>
            )}
            {isAwaited && (
              <div className="flex items-center gap-2 border-b border-emerald-300/50 bg-emerald-50 px-4 py-2 sm:px-6 text-sm text-emerald-800 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                Your agent is waiting for an answer on this canvas — submitting sends it
                straight back, no copy needed.
              </div>
            )}
            {errors.length > 0 && shown && (
              <div className="border-b border-amber-300/50 bg-amber-50 px-4 py-2 sm:px-6 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                {errors.length} rendering issue{errors.length > 1 ? "s" : ""}:{" "}
                {errors.slice(0, 3).join("; ")}
                {errors.length > 3 ? "…" : ""}
              </div>
            )}
            <main className="min-h-0 flex-1 overflow-y-auto">
              <div className="@container mx-auto min-h-full w-full max-w-5xl p-4 sm:p-6 md:p-10">
                {shown && diffView && prevDoc ? (
                  <DiffView
                    beforeUi={prevDoc.ui}
                    afterUi={shown.ui}
                    beforeSeq={prevDoc.seq}
                    afterSeq={shown.seq}
                  />
                ) : shown ? (
                  <EditorProvider value={workspace}>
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
                  </EditorProvider>
                ) : (
                  <EmptyState />
                )}
              </div>
            </main>
            {shown && (
              <FeedbackBar
                notes={notes}
                totalCount={comments.filter((c) => !c.resolved).length}
                onAddNote={addNote}
                onRemove={remove}
                onCopy={copyFeedback}
                onClear={discardFeedback}
              />
            )}
          </div>
        </div>

        <CommentPopover />
        <SelectionBubble />
        <QuoteHighlights
          comments={canvasComments}
          renderKey={`${canvasId}:${shownSeq}:${diffView ? "diff" : "view"}`}
        />
      </AnnotateProvider>

      {historyOpen && history.length > 0 && (
        <HistoryDrawer
          history={history}
          shownSeq={shown?.seq ?? null}
          onPick={(seq) => {
            setViewingSeq(seq);
            setHistoryOpen(false);
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}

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
      <div className="@container mx-auto w-full max-w-5xl p-4 sm:p-6 md:p-10">
        <Renderer response={doc.ui} library={webLibrary} />
      </div>
      <footer className="pb-6 text-center text-xs text-slate-400">
        Exported from TajuUI ✦
      </footer>
    </div>
  );
}

const exported = (
  window as unknown as { __TAJU_DOC__?: { ui: string; title: string | null } }
).__TAJU_DOC__;

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {exported ? <ExportedView doc={exported} /> : <App />}
  </React.StrictMode>,
);
