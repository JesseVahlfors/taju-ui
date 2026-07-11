import { useLayoutEffect, useRef } from "react";
import type { TextareaHTMLAttributes } from "react";

type Props = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  value: string;
  /** Height floor, in rows. The composer never shrinks below this. */
  minRows?: number;
  /** Height ceiling, in rows. Past it the textarea scrolls instead of growing. */
  maxRows?: number;
};

/**
 * A textarea that grows with its content between `minRows` and `maxRows`, then
 * scrolls. A single-line `<input>` forces long messages through a peephole; a
 * fixed-height textarea wastes space on short ones. This tracks the text.
 */
export function AutoTextarea({ value, minRows = 1, maxRows = 6, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Measure after layout, before paint, so the height never visibly jumps.
  // `value` looks unused here because the height is measured off the DOM rather
  // than computed from the text — but it is exactly what the measurement must
  // re-run on, so it stays a dependency.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- value drives the measured height
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const line = Number.parseFloat(cs.lineHeight) || 20;
    const chrome =
      Number.parseFloat(cs.paddingTop) +
      Number.parseFloat(cs.paddingBottom) +
      Number.parseFloat(cs.borderTopWidth) +
      Number.parseFloat(cs.borderBottomWidth);
    const floor = line * minRows + chrome;
    const ceil = line * maxRows + chrome;
    // Reset first, or scrollHeight only ever ratchets upward.
    el.style.height = "auto";
    const next = Math.min(Math.max(el.scrollHeight, floor), ceil);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > ceil ? "auto" : "hidden";
  }, [value, minRows, maxRows]);

  return <textarea ref={ref} value={value} rows={minRows} {...rest} />;
}
