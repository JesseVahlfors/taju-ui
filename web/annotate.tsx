import type React from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Feedback } from "./types";
import { receiptOf, Receipt } from "./receipts";
import { AutoTextarea } from "./AutoTextarea";
import { isComposing } from "./ime";

/** Per-part source diff of the current render vs. its predecessor. */
export type PartDiff = { before: string | null; after: string; seq: number };

export type AnnotateCtx = {
  /** Comment layer on — parts become selectable (toggled from the header). */
  mode: boolean;
  /** The part whose comment popover is open, with its anchor element. */
  active: { sid: string; el: HTMLElement } | null;
  /** Open the popover for a part (toggles closed if it is already open). */
  toggle: (sid: string, el: HTMLElement) => void;
  close: () => void;
  commentsFor: (sid: string) => Feedback[];
  /** How this part changed in the current render, or null if unchanged. */
  diffFor: (sid: string) => PartDiff | null;
  add: (sid: string, text: string) => void;
  labelFor: (sid: string) => string;
  /** Ids of the human's messages the agent has read / answered, for receipts. */
  readIds: Set<string>;
  answeredIds: Set<string>;
};

const Ctx = createContext<AnnotateCtx>({
  mode: false,
  active: null,
  toggle: () => {},
  close: () => {},
  commentsFor: () => [],
  diffFor: () => null,
  add: () => {},
  labelFor: (s) => s,
  readIds: new Set(),
  answeredIds: new Set(),
});

export const AnnotateProvider = Ctx.Provider;
export const useAnnotate = () => useContext(Ctx);

/**
 * Wraps a rendered part so that, in comment mode, it can be clicked to open an
 * anchored comment popover (Notion-style). Commented parts stay highlighted.
 * Outside comment mode it is a no-op fragment, so normal viewing is untouched.
 */
export function Annotatable({
  statementId,
  children,
}: {
  statementId?: string;
  children?: React.ReactNode;
}) {
  const c = useAnnotate();
  const ref = useRef<HTMLDivElement>(null);
  const diff = statementId ? c.diffFor(statementId) : null;
  // Wrap when commenting is on, or to flag a part the latest render changed —
  // otherwise stay a transparent fragment so normal viewing is untouched.
  if (!statementId || (!c.mode && !diff)) return <>{children}</>;

  const count = c.commentsFor(statementId).filter((f) => f.author === "user").length;
  const isActive = c.active?.sid === statementId;
  const ring = isActive
    ? "ring-2 ring-indigo-400"
    : count
      ? "ring-1 ring-amber-300/70 bg-amber-50/50 dark:bg-amber-400/[0.06] dark:ring-amber-400/25"
      : diff
        ? "ring-1 ring-emerald-300/70 bg-emerald-50/40 dark:bg-emerald-400/[0.06] dark:ring-emerald-400/25"
        : "hover:bg-black/[0.03] dark:hover:bg-white/[0.05]";

  // A just-rendered part is wrapped to show its ✨ diff badge even outside
  // comment mode — so a click there must still reach a form field underneath.
  // In comment mode, commenting wins: that is what the mode is for.
  const isInput = (e: React.MouseEvent) =>
    !c.mode && !!(e.target as HTMLElement | null)?.closest?.("[data-lumen-input]");

  return (
    // Clicking anywhere on a part opens its comment — a mouse convenience that
    // cannot become a control: a part wraps arbitrary content, so a role and a
    // tab stop here would nest the forms and buttons inside it in a widget. The
    // 💬 button below is the keyboard-reachable equivalent, and it toggles the
    // same popover.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- keyboard path is the 💬 button
    <div
      ref={ref}
      className={`lumen-part group/annot relative cursor-pointer rounded-lg transition-colors ${ring}`}
      onClick={(e) => {
        if (isInput(e)) return;
        e.stopPropagation();
        if (ref.current) c.toggle(statementId, ref.current);
      }}
    >
      {children}
      {diff && !count && (
        <span
          className="pointer-events-none absolute -left-2 -top-2.5 z-10 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-sm"
          title={diff.before == null ? "Added in this render" : "Updated in this render"}
        >
          {diff.before == null ? "✨ new" : "✨ updated"}
        </span>
      )}
      <button
        type="button"
        title={count ? `${count} comment(s)` : "Comment"}
        onClick={(e) => {
          e.stopPropagation();
          if (ref.current) c.toggle(statementId, ref.current);
        }}
        className={`absolute -right-2.5 -top-2.5 z-10 flex h-6 items-center justify-center gap-0.5 rounded-full px-1.5 text-xs font-semibold shadow-sm transition-opacity ${
          count
            ? "bg-indigo-600 text-white opacity-100"
            : "bg-white text-slate-500 opacity-0 ring-1 ring-black/10 group-hover/annot:opacity-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10"
        }`}
      >
        <span aria-hidden>💬</span>
        {count > 0 && <span className="tabular-nums">{count}</span>}
      </button>
    </div>
  );
}

/** Anchored comment popover — rendered once at document.body via a portal. */
function place(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const W = 320;
  const M = 12;
  const H = 260;
  let left: number;
  let top: number;
  if (r.right + M + W <= window.innerWidth) {
    left = r.right + M; // to the right of the part, like Notion's margin
    top = r.top;
  } else {
    left = Math.min(Math.max(M, r.left), window.innerWidth - W - M);
    top = r.bottom + 8; // fall back to below
  }
  top = Math.max(M, Math.min(top, window.innerHeight - H));
  return { top, left, width: W };
}

function fmtTime(ts: number) {
  return new Date(ts).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Shows what the latest render changed for this part — before struck, after added. */
function DiffCard({ diff }: { diff: PartDiff }) {
  return (
    <div className="rounded-lg border border-emerald-300/60 bg-emerald-50/60 p-2 dark:border-emerald-400/25 dark:bg-emerald-400/[0.06]">
      <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
        ✨ {diff.before == null ? "Added" : "Updated"} in render #{diff.seq}
      </p>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
        {diff.before != null && (
          <div className="rounded bg-rose-500/10 px-1.5 text-rose-700 line-through decoration-rose-400/60 dark:text-rose-300">
            − {diff.before}
          </div>
        )}
        <div className="rounded bg-emerald-500/10 px-1.5 text-emerald-800 dark:text-emerald-200">
          + {diff.after}
        </div>
      </pre>
    </div>
  );
}

export function CommentPopover() {
  const c = useAnnotate();
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [text, setText] = useState("");
  const sid = c.active?.sid ?? null;

  // Reset the draft whenever a different part is opened. Adjusting state during
  // render beats an effect: the popover never paints one frame with the old
  // part's half-typed comment in it.
  const [draftFor, setDraftFor] = useState(sid);
  if (sid !== draftFor) {
    setDraftFor(sid);
    setText("");
  }

  // Track the anchor's position through scroll/resize.
  useEffect(() => {
    if (!c.active) {
      setPos(null);
      return;
    }
    const compute = () => setPos(place(c.active!.el));
    compute();
    window.addEventListener("scroll", compute, true);
    window.addEventListener("resize", compute);
    return () => {
      window.removeEventListener("scroll", compute, true);
      window.removeEventListener("resize", compute);
    };
  }, [c.active]);

  // Close on Escape or a click outside the popover / any part.
  const close = c.close;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape during composition cancels the conversion, not the popover.
      if (e.key === "Escape" && !e.isComposing) close();
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.(".lumen-popover") || t?.closest?.(".lumen-part")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [close]);

  if (!sid || !pos) return null;
  const comments = c.commentsFor(sid);
  const diff = c.diffFor(sid);
  const submit = () => {
    if (!text.trim()) return;
    c.add(sid, text.trim());
    setText("");
  };

  return createPortal(
    <div
      className="lumen-popover fixed z-[60] flex max-h-[70vh] flex-col overflow-hidden rounded-xl border border-black/10 bg-white shadow-xl shadow-black/10 dark:border-white/10 dark:bg-slate-900"
      style={{ top: pos.top, left: pos.left, width: pos.width }}
    >
      <div className="flex items-center justify-between border-b border-black/5 px-3 py-2 dark:border-white/10">
        <span className="truncate text-xs font-semibold uppercase tracking-wide text-slate-400">
          {c.labelFor(sid)}
        </span>
        <button
          type="button"
          onClick={c.close}
          className="rounded px-1 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10"
        >
          ✕
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {diff && <DiffCard diff={diff} />}
        {comments.length ? (
          comments.map((cm) => {
            const agent = cm.author === "agent";
            return (
              <div key={cm.id} className={`flex gap-2 ${agent ? "flex-row-reverse" : ""}`}>
                <span
                  className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                    agent
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200"
                  }`}
                >
                  {agent ? "🤖" : "🧑"}
                </span>
                <div className={agent ? "text-right" : ""}>
                  <p
                    className={`whitespace-pre-wrap rounded-2xl px-3 py-1.5 text-sm ${
                      agent
                        ? "bg-indigo-50 text-slate-800 dark:bg-indigo-500/15 dark:text-slate-100"
                        : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    {cm.text}
                  </p>
                  <p className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                    <span>
                      {agent ? "agent · " : ""}
                      {fmtTime(cm.ts)}
                    </span>
                    {!agent && <Receipt state={receiptOf(cm, c.readIds, c.answeredIds)} />}
                  </p>
                </div>
              </div>
            );
          })
        ) : diff ? null : (
          <p className="text-sm text-slate-400">No comments yet. Start the thread below.</p>
        )}
      </div>

      <div className="border-t border-black/5 p-2 dark:border-white/10">
        {/* The rule guards against stealing focus on page load. This popover
            only exists because the human just clicked a part to comment on it,
            so the comment box is exactly where they meant to land. */}
        {/* oxlint-disable jsx-a11y/no-autofocus */}
        <AutoTextarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
              e.preventDefault();
              submit();
            }
          }}
          minRows={2}
          maxRows={8}
          placeholder="Add a comment…  (Enter to send)"
          className="w-full resize-none rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none dark:border-white/10 dark:bg-slate-800 dark:text-slate-100"
        />
        {/* oxlint-enable jsx-a11y/no-autofocus */}
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            onClick={submit}
            disabled={!text.trim()}
            className="rounded-lg bg-indigo-600 px-3 py-1 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            Comment
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
