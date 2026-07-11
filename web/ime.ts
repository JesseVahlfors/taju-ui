import type { KeyboardEvent } from "react";

/**
 * True while an IME is composing — e.g. the Enter that commits a Japanese
 * conversion, which the browser reports as a plain Enter keydown.
 *
 * Without this guard, confirming a conversion sends the message instead of
 * accepting the candidate, so nobody using an IME can type a full sentence.
 * `keyCode === 229` is the pre-`isComposing` spelling some browsers still use.
 */
export function isComposing(e: KeyboardEvent): boolean {
  return (
    (e.nativeEvent as unknown as { isComposing?: boolean }).isComposing === true ||
    e.keyCode === 229
  );
}
