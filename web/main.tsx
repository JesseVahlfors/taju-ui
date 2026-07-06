import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Renderer } from "@openuidev/react-lang";
import { webLibrary } from "./webLibrary";
import { AnnotateProvider, CommentPopover, type AnnotateCtx } from "./annotate";
import type { Feedback } from "./types";
import "./styles.css";

type RenderDoc = { seq: number; ui: string; title: string | null; ts: number };

/* --------------------------------------------------------------- theming */

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState<string>(() => {
    const saved = localStorage.getItem("lumen-theme");
    if (saved) return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("lumen-theme", theme);
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

/* ------------------------------------------------------------ websocket */

function useLumenSocket() {
  const [current, setCurrent] = useState<RenderDoc | null>(null);
  const [history, setHistory] = useState<RenderDoc[]>([]);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [connected, setConnected] = useState(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;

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
          setCurrent(msg.current);
          setHistory(msg.history ?? []);
          setFeedback(msg.feedback ?? []);
        } else if (msg.type === "render") {
          setCurrent(msg.current);
          if (msg.current) {
            setHistory((h) =>
              [msg.current, ...h.filter((d) => d.seq !== msg.current.seq)].slice(
                0,
                50,
              ),
            );
          }
        } else if (msg.type === "feedback") {
          setFeedback((f) =>
            f.some((x) => x.id === msg.item.id) ? f : [...f, msg.item],
          );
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

  return { current, history, feedback, connected };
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

function postFeedback(body: Partial<Feedback> & { kind: string; text: string }) {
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

/** The always-visible overall-question bar (form #1). */
function QuestionBar({ onAsk }: { onAsk: (text: string) => void }) {
  const [q, setQ] = useState("");
  const ask = () => {
    if (!q.trim()) return;
    onAsk(q.trim());
    setQ("");
  };
  return (
    <div className="flex items-center gap-2 border-t border-black/10 bg-white/80 px-4 py-3 backdrop-blur dark:border-white/10 dark:bg-slate-900/80">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && ask()}
        placeholder="Ask your agent about this view…"
        className="flex-1 rounded-full border border-black/10 bg-white px-4 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
      />
      <button
        onClick={ask}
        disabled={!q.trim()}
        className="rounded-full bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
      >
        Ask
      </button>
    </div>
  );
}

function App() {
  const [theme, toggleTheme] = useTheme();
  const { current, history, feedback, connected } = useLumenSocket();
  const [viewingSeq, setViewingSeq] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [mode, setMode] = useState(false);
  const [active, setActive] = useState<{ sid: string; el: HTMLElement } | null>(
    null,
  );
  const [flash, setFlash] = useState<string | null>(null);

  const shown = useMemo(() => {
    if (viewingSeq == null) return current;
    return history.find((d) => d.seq === viewingSeq) ?? current;
  }, [viewingSeq, current, history]);

  const isLive = viewingSeq == null || viewingSeq === current?.seq;

  // Leaving comment mode or switching docs closes any open popover.
  useEffect(() => setActive(null), [mode, shown?.seq]);

  const labels = useMemo(() => parsePartLabels(shown?.ui ?? ""), [shown?.ui]);
  const comments = useMemo(
    () => feedback.filter((f) => f.kind === "comment" && f.seq === shown?.seq),
    [feedback, shown?.seq],
  );

  const toggle = useCallback(
    (sid: string, el: HTMLElement) =>
      setActive((prev) => (prev?.sid === sid ? null : { sid, el })),
    [],
  );
  const close = useCallback(() => setActive(null), []);
  const commentsFor = useCallback(
    (sid: string) => comments.filter((c) => c.statementId === sid),
    [comments],
  );
  const labelFor = useCallback((sid: string) => labels[sid] ?? sid, [labels]);
  const addComment = useCallback(
    (sid: string, text: string) =>
      postFeedback({
        kind: "comment",
        text,
        statementId: sid,
        label: labels[sid] ?? sid,
        seq: shown?.seq ?? null,
      }),
    [labels, shown?.seq],
  );

  const ctx: AnnotateCtx = {
    mode,
    active,
    toggle,
    close,
    commentsFor,
    add: addComment,
    labelFor,
  };

  const showFlash = (m: string) => {
    setFlash(m);
    setTimeout(() => setFlash(null), 2200);
  };
  const clear = () => fetch("/api/clear", { method: "POST" }).catch(() => {});
  const askQuestion = (text: string) => {
    postFeedback({ kind: "question", text, seq: shown?.seq ?? null });
    showFlash("Question sent to your agent");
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
              onClick={() => setMode((m) => !m)}
              title="Toggle comment mode — then click any part of the view to comment"
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                mode
                  ? "bg-indigo-600 text-white"
                  : "bg-black/5 text-slate-600 hover:bg-black/10 dark:bg-white/10 dark:text-slate-200"
              }`}
            >
              💬 Comment{comments.length ? ` (${comments.length})` : ""}
            </button>
          )}
          {shown && (
            <button
              onClick={clear}
              className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-black/5 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              Clear
            </button>
          )}
          <button
            onClick={toggleTheme}
            className="rounded-md px-2 py-1 text-base hover:bg-black/5 dark:hover:bg-white/10"
            title="Toggle theme"
          >
            {theme === "dark" ? "☀️" : "🌙"}
          </button>
        </div>
      </header>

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
                    <span className="text-xs text-slate-400">
                      {fmtTime(d.ts)}
                    </span>
                  </button>
                );
              })}
            </aside>
          )}

          {/* canvas + question bar */}
          <div className="flex min-w-0 flex-1 flex-col">
            {mode && shown && (
              <div className="border-b border-indigo-200/60 bg-indigo-50/70 px-6 py-1.5 text-xs text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-300">
                Comment mode — hover a part and click the 💬, or click the part
                itself. Press <kbd>Esc</kbd> to close.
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
                ) : (
                  <EmptyState />
                )}
              </div>
            </main>
            {shown && <QuestionBar onAsk={askQuestion} />}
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

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
