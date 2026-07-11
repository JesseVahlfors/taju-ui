/**
 * Every href on the canvas is written by the agent, and the canvas is served
 * from lumen's own origin. A `javascript:` URL the human clicks would therefore
 * run in that origin — able to read `/api/state` (all canvases, the whole
 * thread) and to POST as the human. An agent that has read hostile input is
 * exactly the case lumen must survive, so links are treated as untrusted.
 *
 * Anything that isn't a plainly navigable scheme becomes an inert anchor.
 */
const SAFE_SCHEMES = new Set(["http:", "https:", "mailto:"]);

/** The href to render, or `null` when the URL is not safe to navigate to. */
export function safeHref(href: string): string | null {
  const raw = href.trim();
  if (!raw) return null;
  // Relative paths and fragments carry no scheme, so they cannot escape.
  if (/^[#/?]/.test(raw)) return raw;
  try {
    // A base is required to resolve the scheme-relative and relative forms.
    return SAFE_SCHEMES.has(new URL(raw, "http://localhost").protocol) ? raw : null;
  } catch {
    return null;
  }
}
