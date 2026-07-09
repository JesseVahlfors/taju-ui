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
 * `</script>` inside the bundle would close the tag we are inlining into. It
 * can only legally occur inside a string, template, regex or comment, in all of
 * which `<\/script>` is an equivalent spelling.
 */
const escapeScript = (js: string): string => js.replaceAll("</script", "<\\/script");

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
  const asset = (rel: string) => readFileSync(`${distDir}/${rel.replace(/^\.?\//, "")}`, "utf8");

  let html = shell.replace(
    /<script[^>]*src="([^"]+)"[^>]*><\/script>/,
    (_m, src: string) =>
      `<script type="module">\n${escapeScript(asset(src))}\n</script>`,
  );
  html = html.replace(
    /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/,
    (_m, href: string) => `<style>\n${asset(href)}\n</style>`,
  );

  const title = doc.title || canvasTitle;
  html = html.replace(
    /<title>[^<]*<\/title>/,
    `<title>${escapeHtml(title)} · lumen</title>`,
  );

  // The app boots into read-only export mode when it finds this.
  return html.replace(
    "<body>",
    `<body>\n<script>window.__LUMEN_DOC__ = ${embedJson({ ui: doc.ui, title })};</script>`,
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
