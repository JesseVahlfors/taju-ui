import { readFileSync } from "node:fs";
import type { RenderDoc } from "./app";

/**
 * Turn a canvas's current view into a file the human can keep: either the
 * OpenUI Lang source, or a single self-contained HTML page.
 *
 * The HTML inlines the built JS and CSS so the snapshot opens from disk, with
 * no server and no network — the whole point of an export. The page renders
 * read-only: there is no websocket, and with no submit/annotate providers the
 * forms and comment layer are inert by construction.
 */

export type ExportFormat = "html" | "oui";

/**
 * Keep closing tags and HTML comment openers in the built bundle's literal
 * text inside the script. Escaping `</script` and `<!--` prevents the HTML
 * tokenizer from closing the element early or entering the script data
 * double-escaped state (where `<!--` followed by `<script` neutralizes
 * `</script>`), while preserving JavaScript string and regex values.
 */
const escapeScript = (js: string): string =>
  js
    .replace(/<\/script(?=[\t\n\f\r />])/gi, (tag) => "<\\/" + tag.slice(2))
    .replace(/<!--/g, "\\x3c!--");

/** Escape the opening angle bracket using CSS syntax, preserving string values. */
const escapeStyle = (css: string): string =>
  css.replace(/<\/style(?=[\t\n\f\r />])/gi, (tag) => "\\3c " + tag.slice(1));

/** Keep `<` out of the embedded JSON so it can never start a tag either. */
const embedJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );

/**
 * Read `dist/index.html` and replace its asset references with their contents.
 * Vite emits exactly one module script and one stylesheet, both under /assets.
 */
export function buildStandaloneHtml(
  distDir: string,
  doc: RenderDoc,
  canvasTitle: string,
): string {
  const shell = readFileSync(`${distDir}/index.html`, "utf8");
  const asset = (rel: string) =>
    readFileSync(`${distDir}/${rel.replace(/^\.?\//, "")}`, "utf8");

  const title = doc.title || canvasTitle;
  return (
    shell
      .replace(
        /<title>[^<]*<\/title>/,
        () => `<title>${escapeHtml(title)} · TajuUI</title>`,
      )
      // The app boots into read-only export mode when it finds this.
      .replace(
        "<body>",
        () =>
          `<body>\n<script>window.__TAJU_DOC__ = ${embedJson({ ui: doc.ui, title })};</script>`,
      )
      // Replace both asset references in one pass so inlined content is never rescanned.
      .replace(
        /<script[^>]*src="([^"]+)"[^>]*><\/script>|<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g,
        (_match, src: string | undefined, href: string) =>
          src
            ? `<script type="module">\n${escapeScript(asset(src))}\n</script>`
            : `<style>\n${escapeStyle(asset(href))}\n</style>`,
      )
  );
}

/**
 * A canvas id is user-supplied and lands in a Content-Disposition filename, so
 * reduce it to word characters — no dots (traversal), quotes or separators.
 */
export function exportFilename(canvasId: string, format: ExportFormat): string {
  const safe = canvasId.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "canvas";
  return `${safe}.${format === "html" ? "html" : "oui"}`;
}
