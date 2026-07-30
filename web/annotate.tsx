import type React from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Comment } from "./types";
import { AutoTextarea } from "./AutoTextarea";
import { isComposing } from "./ime";

/** Per-part source diff of the current render vs. its predecessor. */
export type PartDiff = { before: string | null; after: string; seq: number };

/**
 * What the open popover is attached to: a whole part, or — when the human
 * selected text first — a passage inside it. The live `range` is kept (not just
 * the rect it had) so the popover can follow the passage through scrolling.
 */
export type Target = {
  sid: string;
  el: HTMLElement;
  quote: string | null;
  range: Range | null;
};

export type AnnotateCtx = {
  /** Comment layer on — parts become selectable (toggled from the header). */
  mode: boolean;
  /** The part whose comment popover is open, with its anchor. */
  active: Target | null;
  /** Open the popover for a part (toggles closed if it is already open). */
  toggle: (sid: string, el: HTMLElement) => void;
  /** Open the popover for a selected passage inside a part. */
  openQuote: (t: Target) => void;
  close: () => void;
  commentsFor: (sid: string) => Comment[];
  /** How this part changed in the current render, or null if unchanged. */
  diffFor: (sid: string) => PartDiff | null;
  add: (sid: string, text: string, quote: string | null) => void;
  remove: (id: string) => void;
  /** Mark a comment addressed, so the next copied prompt leaves it out. */
  resolve: (id: string, resolved: boolean) => void;
  labelFor: (sid: string) => string;
};

const Ctx = createContext<AnnotateCtx>({
  mode: false,
  active: null,
  toggle: () => {},
  openQuote: () => {},
  close: () => {},
  commentsFor: () => [],
  diffFor: () => null,
  add: () => {},
  remove: () => {},
  resolve: () => {},
  labelFor: (s) => s,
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
  // Wrap only while commenting is on — otherwise stay a transparent fragment
  // so normal viewing is untouched. What the latest render changed lives in
  // diff mode and in the popover's diff card, not as decoration on the canvas.
  if (!statementId || !c.mode) return <>{children}</>;

  const all = c.commentsFor(statementId);
  // The badge counts what is still outstanding: a part whose remarks are all
  // resolved should stop shouting, without losing them.
  const count = all.filter((cm) => !cm.resolved).length;
  const settled = !count && all.length > 0;
  const isActive = c.active?.sid === statementId;
  const ring = isActive
    ? "ring-2 ring-indigo-400"
    : count
      ? "ring-1 ring-amber-300/70 bg-amber-50/50 dark:bg-amber-400/[0.06] dark:ring-amber-400/25"
      : settled
        ? "ring-1 ring-emerald-300/60 dark:ring-emerald-400/20"
        : "hover:bg-black/[0.03] dark:hover:bg-white/[0.05]";

  return (
    // Clicking anywhere on a part opens its comment — a mouse convenience that
    // cannot become a control: a part wraps arbitrary content, so a role and a
    // tab stop here would nest the forms and buttons inside it in a widget. The
    // 💬 button below is the keyboard-reachable equivalent, and it toggles the
    // same popover.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- keyboard path is the 💬 button
    <div
      ref={ref}
      data-sid={statementId}
      className={`lumen-part group/annot relative cursor-pointer rounded-lg transition-colors ${ring}`}
      onClick={(e) => {
        e.stopPropagation();
        // A drag that ends in a click is a text selection, not a click on the
        // part: the selection bubble takes it from here.
        if (!window.getSelection()?.isCollapsed) return;
        if (ref.current) c.toggle(statementId, ref.current);
      }}
    >
      {children}
      <button
        type="button"
        title={
          count
            ? `${count} comment(s)`
            : settled
              ? `${all.length} resolved comment(s)`
              : "Comment"
        }
        onClick={(e) => {
          e.stopPropagation();
          if (ref.current) c.toggle(statementId, ref.current);
        }}
        className={`absolute -right-2.5 -top-2.5 z-10 flex h-6 items-center justify-center gap-0.5 rounded-full px-1.5 text-xs font-semibold shadow-sm transition-opacity ${
          count
            ? "bg-indigo-600 text-white opacity-100"
            : settled
              ? "bg-emerald-600 text-white opacity-100"
              : "bg-white text-slate-500 opacity-0 ring-1 ring-black/10 group-hover/annot:opacity-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-white/10"
        }`}
      >
        <span aria-hidden>{settled ? "✓" : "💬"}</span>
        {count > 0 && <span className="tabular-nums">{count}</span>}
      </button>
    </div>
  );
}

/**
 * The rect to anchor to: the whole part, or — for a passage — the part's width
 * at the passage's height. Anchoring to the selection itself would put the
 * popover on top of the text it is about; borrowing the part's edges keeps it in
 * the margin, beside the line, the way a document editor does it. A range whose
 * nodes a re-render replaced measures 0×0, and falls back to the part.
 */
function anchorRect(t: Target): DOMRect {
  const part = t.el.getBoundingClientRect();
  if (t.range) {
    const r = t.range.getBoundingClientRect();
    if (r.width || r.height) return new DOMRect(part.x, r.y, part.width, r.height);
  }
  return part;
}

/** Anchored comment popover — rendered once at document.body via a portal. */
function place(r: DOMRect) {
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

/** The passage a comment is about, echoed so the target stays visible. */
function Quote({ text }: { text: string }) {
  return (
    <p className="mb-1 line-clamp-4 border-l-2 border-amber-400 pl-2 text-[13px] italic leading-snug text-slate-500 dark:border-amber-400/70 dark:text-slate-400">
      {text}
    </p>
  );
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
  const quote = c.active?.quote ?? null;

  // Reset the draft whenever a different part — or a different passage of the
  // same part — is opened. Adjusting state during render beats an effect: the
  // popover never paints one frame with the old target's half-typed comment.
  const draftKey = `${sid} ${quote}`;
  const [draftFor, setDraftFor] = useState(draftKey);
  if (draftKey !== draftFor) {
    setDraftFor(draftKey);
    setText("");
  }

  // Track the anchor's position through scroll/resize.
  useEffect(() => {
    if (!c.active) {
      setPos(null);
      return;
    }
    const compute = () => setPos(place(anchorRect(c.active!)));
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
      if (
        t?.closest?.(".lumen-popover") ||
        t?.closest?.(".lumen-part") ||
        t?.closest?.(".lumen-bubble")
      ) {
        return;
      }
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
    c.add(sid, text.trim(), quote);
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
          {quote && <span className="normal-case"> · selected text</span>}
        </span>
        <button
          type="button"
          onClick={c.close}
          className="rounded px-1 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10"
        >
          ✕
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {quote && <Quote text={quote} />}
        {diff && <DiffCard diff={diff} />}
        {comments.length ? (
          comments.map((cm) => (
            <div
              key={cm.id}
              className={`group/cmt rounded-lg px-3 py-1.5 ${
                cm.resolved
                  ? "bg-emerald-50 dark:bg-emerald-500/10"
                  : "bg-slate-100 dark:bg-slate-800"
              }`}
            >
              {/* A part's popover lists every comment on it, so each one has to
                  say whether it was about the whole part or one passage — except
                  the passage already shown above as the current target. */}
              {cm.quote && cm.quote !== quote && <Quote text={cm.quote} />}
              <p
                className={`whitespace-pre-wrap text-sm ${
                  cm.resolved
                    ? "text-slate-400 line-through dark:text-slate-500"
                    : "text-slate-700 dark:text-slate-200"
                }`}
              >
                {cm.text}
              </p>
              <p className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                <span>{fmtTime(cm.ts)}</span>
                {/* Round two of a review should not re-send the points round
                    one already fixed — the agent then re-does work it has
                    already done, and says so. */}
                <button
                  type="button"
                  onClick={() => c.resolve(cm.id, !cm.resolved)}
                  title={
                    cm.resolved
                      ? "Send this to your agent again"
                      : "Mark addressed — leave it out of the next copy"
                  }
                  className={`font-medium transition-opacity hover:underline ${
                    cm.resolved
                      ? "text-emerald-500"
                      : "text-emerald-500 opacity-0 group-hover/cmt:opacity-100"
                  }`}
                >
                  {cm.resolved ? "✓ Resolved" : "Resolve"}
                </button>
                <button
                  type="button"
                  onClick={() => c.remove(cm.id)}
                  title="Delete this comment"
                  className="font-medium text-rose-400 opacity-0 transition-opacity hover:underline group-hover/cmt:opacity-100"
                >
                  Delete
                </button>
              </p>
            </div>
          ))
        ) : diff ? null : (
          <p className="text-sm text-slate-400">
            No comments yet. They stay here until you copy them for your agent.
          </p>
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
          placeholder="Add a comment…  (Enter to add)"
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

/* --------------------------------------------- selection → passage comment */

/** The commentable part a node sits in, or null if it is outside the canvas. */
function partOf(node: Node | null): HTMLElement | null {
  const el =
    node?.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : (node?.parentElement ?? null);
  return el?.closest<HTMLElement>(".lumen-part") ?? null;
}

/** A pill just above the selection — the mouse-side entry to a quote comment. */
function bubblePos(range: Range) {
  const rects = range.getClientRects();
  const first = rects.length ? rects[0] : range.getBoundingClientRect();
  const last = rects.length ? rects[rects.length - 1] : first;
  const W = 130;
  const M = 8;
  let top = first.top - 34;
  if (top < M) top = last.bottom + 6; // no room above — sit under the passage
  const left = Math.min(Math.max(M, first.left), window.innerWidth - W - M);
  return { top, left };
}

/**
 * Selecting text inside a part offers to comment on just that passage, the way
 * a document editor does. The whole-part popover stays reachable by clicking the
 * part with nothing selected, so the two gestures never compete.
 */
export function SelectionBubble() {
  const c = useAnnotate();
  const [sel, setSel] = useState<Target | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!c.mode) {
      setSel(null);
      return;
    }
    // Read on mouseup/keyup rather than on selectionchange: mid-drag the pill
    // would chase the cursor. Collapsing the selection hides it immediately.
    const read = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) return setSel(null);
      const quote = s.toString().trim();
      const range = s.getRangeAt(0);
      const el = partOf(range.commonAncestorContainer);
      const sid = el?.dataset.sid;
      if (!quote || !el || !sid) return setSel(null);
      setSel({ sid, el, quote, range: range.cloneRange() });
    };
    const onUp = () => setTimeout(read, 0); // the selection settles after the event
    const onChange = () => {
      if (window.getSelection()?.isCollapsed) setSel(null);
    };
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keyup", onUp);
    document.addEventListener("selectionchange", onChange);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keyup", onUp);
      document.removeEventListener("selectionchange", onChange);
    };
  }, [c.mode]);

  // Follow the passage through scroll/resize, like the popover does.
  useEffect(() => {
    if (!sel?.range) {
      setPos(null);
      return;
    }
    const compute = () => setPos(bubblePos(sel.range!));
    compute();
    window.addEventListener("scroll", compute, true);
    window.addEventListener("resize", compute);
    return () => {
      window.removeEventListener("scroll", compute, true);
      window.removeEventListener("resize", compute);
    };
  }, [sel]);

  if (!sel || !pos) return null;

  return createPortal(
    <button
      type="button"
      className="lumen-bubble fixed z-[65] flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-lg shadow-black/20 hover:bg-slate-700 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
      style={{ top: pos.top, left: pos.left }}
      // Keep the browser from dropping the selection before the click lands —
      // and the captured range is what the popover anchors to.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        c.openQuote(sel);
        // The passage stays visibly marked by the active highlight, so holding
        // the raw selection as well would only fight the popover for focus.
        window.getSelection()?.removeAllRanges();
        setSel(null);
      }}
    >
      <span aria-hidden>💬</span> Comment
    </button>,
    document.body,
  );
}

/* ------------------------------------------------------ passage highlights */

type HighlightCtor = new (...ranges: Range[]) => { priority: number };

const NAMES = ["lumen-quote", "lumen-quote-active"] as const;

/** The Custom Highlight API, when the browser has it. */
function highlights(): {
  reg: Map<string, unknown>;
  Highlight: HighlightCtor;
} | null {
  const w = window as unknown as { Highlight?: HighlightCtor };
  const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  return typeof w.Highlight === "function" && reg ? { reg, Highlight: w.Highlight } : null;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Re-find a quoted passage in a part's rendered text. The quote was captured
 * from the DOM as the human saw it, but a re-render replaces the text nodes it
 * spanned — so it is matched by content, with whitespace in the quote matching
 * any (or no) whitespace in the DOM. That also bridges the block boundaries
 * `Selection.toString()` reports as newlines but the DOM has no character for.
 */
export function findRange(root: HTMLElement, quote: string): Range | null {
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (!t.data) continue;
    starts.push(text.length);
    nodes.push(t);
    text += t.data;
  }
  const words = quote.trim().split(/\s+/).filter(Boolean).map(escapeRe);
  if (!words.length) return null;
  const m = new RegExp(words.join("\\s*")).exec(text);
  if (!m) return null;

  const at = (offset: number) => {
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= offset) i++;
    return { node: nodes[i], offset: offset - starts[i] };
  };
  const a = at(m.index);
  const b = at(m.index + m[0].length);
  const range = document.createRange();
  try {
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
  } catch {
    return null; // the text moved between the walk and here
  }
  return range;
}

/**
 * Keeps every commented passage tinted on the canvas, so a comment on text is
 * as visible as the ring around a commented part. Painted with the Custom
 * Highlight API — no wrapper elements, so the rendered view is untouched and
 * browsers without it simply show no tint.
 */
export function QuoteHighlights({
  comments,
  renderKey,
}: {
  comments: Comment[];
  /** Bumps when the canvas re-renders, so the passages are re-found. */
  renderKey: number | string | null;
}) {
  const { mode, active } = useAnnotate();

  useEffect(() => {
    const api = highlights();
    if (!api) return;
    const { reg, Highlight } = api;
    if (!mode) {
      for (const n of NAMES) reg.delete(n);
      return;
    }
    // Set rather than clear-then-set: this runs with the DOM already committed,
    // so replacing the registry entries outright keeps the tint from blinking.
    const ranges: Range[] = [];
    for (const c of comments) {
      if (!c.quote || !c.statementId) continue;
      const part = document.querySelector<HTMLElement>(
        `.lumen-part[data-sid="${CSS.escape(c.statementId)}"]`,
      );
      const r = part && findRange(part, c.quote);
      if (r) ranges.push(r);
    }
    if (ranges.length) reg.set("lumen-quote", new Highlight(...ranges));
    else reg.delete("lumen-quote");

    // The passage being commented on right now outranks the settled ones.
    if (active?.range) {
      const h = new Highlight(active.range);
      h.priority = 1;
      reg.set("lumen-quote-active", h);
    } else {
      reg.delete("lumen-quote-active");
    }
  }, [mode, comments, active, renderKey]);

  // Highlights live on the document, not in the tree — they have to be taken
  // down by hand when this layer goes away.
  useEffect(() => {
    const api = highlights();
    return () => {
      if (api) for (const n of NAMES) api.reg.delete(n);
    };
  }, []);

  return null;
}
