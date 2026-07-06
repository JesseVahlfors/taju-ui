import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Renderer } from "@openuidev/react-lang";
import { webLibrary } from "./webLibrary";
import { AnnotateProvider } from "./annotate";
import "./styles.css";

type RenderDoc = { seq: number; ui: string; title: string | null; ts: number };
type Feedback = {
  id: string;
  kind: "question" | "comment";
  text: string;
  statementId: string | null;
  label: string | null;
  seq: number | null;
  ts: number;
};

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
function parseParts(ui: string): { sid: string; label: string }[] {
  const out: { sid: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const line of (ui ?? "").split("\n")) {
    const m = /^\s*(\w+)\s*=\s*([A-Z]\w*)\s*\(/.exec(line);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      out.push({ sid: m[1], label: `${m[1]} · ${m[2]}` });
    }
  }
  return out;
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

/** The right-hand comment composer + threads (form #2 — comment on a part). */
function CommentsPanel({
  parts,
  comments,
  selected,
  setSelected,
  onClose,
  onSubmit,
}: {
  parts: { sid: string; label: string }[];
  comments: Feedback[];
  selected: string | null;
  setSelected: (s: string | null) => void;
  onClose: () => void;
  onSubmit: (sid: string, label: string, text: string) => void;
}) {
  const [text, setText] = useState("");
  const selectedLabel =
    parts.find((p) => p.sid === selected)?.label ?? selected ?? "";
  const thread = comments.filter((c) => c.statementId === selected);

  const submit = () => {
    if (!selected || !text.trim()) return;
    onSubmit(selected, selectedLabel, text.trim());
    setText("");
  };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-black/10 bg-white dark:border-white/10 dark:bg-slate-900">
      <div className="flex items-center justify-between border-b border-black/10 px-4 py-3 dark:border-white/10">
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          💬 Comments
        </span>
        <button
          onClick={onClose}
          className="rounded-md px-2 py-0.5 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10"
        >
          ✕
        </button>
      </div>

      <div className="border-b border-black/10 p-4 dark:border-white/10">
        <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-slate-400">
          Part
        </label>
        <select
          value={selected ?? ""}
          onChange={(e) => setSelected(e.target.value || null)}
          className="w-full rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-sm text-slate-800 dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="">Click a part in the view, or choose…</option>
          {parts.map((p) => (
            <option key={p.sid} value={p.sid}>
              {p.label}
            </option>
          ))}
        </select>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit();
          }}
          placeholder={
            selected
              ? "Leave a comment on this part… (⌘/Ctrl+Enter)"
              : "Select a part first"
          }
          disabled={!selected}
          rows={3}
          className="mt-2 w-full resize-y rounded-lg border border-black/10 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none disabled:opacity-50 dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
        />
        <button
          onClick={submit}
          disabled={!selected || !text.trim()}
          className="mt-2 w-full rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
        >
          Add comment
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {selected ? (
          thread.length ? (
            <div className="space-y-3">
              {thread.map((c) => (
                <div
                  key={c.id}
                  className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/60"
                >
                  <p className="text-slate-700 dark:text-slate-200">{c.text}</p>
                  <p className="mt-1 text-xs text-slate-400">{fmtTime(c.ts)}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-400">
              No comments on{" "}
              <span className="font-medium">{selectedLabel}</span> yet.
            </p>
          )
        ) : (
          <p className="text-sm text-slate-400">
            Hover a part of the view and click the 💬 badge, or pick one above.
          </p>
        )}
      </div>
    </aside>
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
  const [panelOpen, setPanelOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const shown = useMemo(() => {
    if (viewingSeq == null) return current;
    return history.find((d) => d.seq === viewingSeq) ?? current;
  }, [viewingSeq, current, history]);

  const isLive = viewingSeq == null || viewingSeq === current?.seq;

  // Reset selection when the shown document changes.
  useEffect(() => setSelected(null), [shown?.seq]);

  const parts = useMemo(() => parseParts(shown?.ui ?? ""), [shown?.ui]);

  // Comments belonging to the currently shown render.
  const comments = useMemo(
    () => feedback.filter((f) => f.kind === "comment" && f.seq === shown?.seq),
    [feedback, shown?.seq],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of comments) if (f.statementId) c[f.statementId] = (c[f.statementId] ?? 0) + 1;
    return c;
  }, [comments]);

  const showFlash = (m: string) => {
    setFlash(m);
    setTimeout(() => setFlash(null), 2200);
  };

  const clear = () => fetch("/api/clear", { method: "POST" }).catch(() => {});

  const askQuestion = (text: string) => {
    postFeedback({ kind: "question", text, seq: shown?.seq ?? null });
    showFlash("Question sent to your agent");
  };
  const addComment = (sid: string, label: string, text: string) => {
    postFeedback({
      kind: "comment",
      text,
      statementId: sid,
      label,
      seq: shown?.seq ?? null,
    });
  };

  const selectPart = (sid: string) => {
    setPanelOpen(true);
    setSelected(sid);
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
              onClick={() => setPanelOpen((o) => !o)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                panelOpen
                  ? "bg-indigo-600 text-white"
                  : "bg-black/5 text-slate-600 hover:bg-black/10 dark:bg-white/10 dark:text-slate-200"
              }`}
            >
              💬 Comments{comments.length ? ` (${comments.length})` : ""}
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
                  <span className="text-xs text-slate-400">{fmtTime(d.ts)}</span>
                </button>
              );
            })}
          </aside>
        )}

        {/* canvas + question bar */}
        <div className="flex min-w-0 flex-1 flex-col">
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
                <AnnotateProvider
                  value={{ mode: panelOpen, selected, select: selectPart, counts }}
                >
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
                </AnnotateProvider>
              ) : (
                <EmptyState />
              )}
            </div>
          </main>
          {shown && <QuestionBar onAsk={askQuestion} />}
        </div>

        {/* comments panel */}
        {shown && panelOpen && (
          <CommentsPanel
            parts={parts}
            comments={comments}
            selected={selected}
            setSelected={setSelected}
            onClose={() => setPanelOpen(false)}
            onSubmit={addComment}
          />
        )}
      </div>

      {/* flash toast */}
      {flash && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg dark:bg-white dark:text-slate-900">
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
