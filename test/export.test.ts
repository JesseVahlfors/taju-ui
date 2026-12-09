import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStandaloneHtml, exportFilename } from "../src/server/export";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A miniature `dist/` with the shape Vite emits. */
function fakeDist(js: string, css = ".x{color:red}"): string {
  const dir = mkdtempSync(join(tmpdir(), "lumen-dist-"));
  dirs.push(dir);
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets", "app.js"), js);
  writeFileSync(join(dir, "assets", "app.css"), css);
  writeFileSync(
    join(dir, "index.html"),
    `<!doctype html><html><head><title>TajuUI</title>` +
      `<script type="module" crossorigin src="./assets/app.js"></script>` +
      `<link rel="stylesheet" crossorigin href="./assets/app.css">` +
      `</head><body><div id="root"></div></body></html>`,
  );
  return dir;
}

const doc = (ui: string, title: string | null = "Report") => ({
  seq: 1,
  ui,
  title,
  ts: 0,
});

describe("buildStandaloneHtml", () => {
  test("inlines the script and stylesheet so nothing is fetched", () => {
    const html = buildStandaloneHtml(
      fakeDist("console.log(1)"),
      doc("root = Page()"),
      "main",
    );
    expect(html).toContain("console.log(1)");
    expect(html).toContain(".x{color:red}");
    expect(html).not.toContain("./assets/app.js");
    expect(html).not.toContain('rel="stylesheet"');
  });

  test("embeds the program for the app to boot into export mode", () => {
    const html = buildStandaloneHtml(fakeDist("0"), doc('root = Page("Hi")'), "main");
    const match = /window\.__TAJU_DOC__ = (\{.*?\});/.exec(html);
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match![1]!.replaceAll("\\u003c", "<"));
    expect(parsed).toEqual({ ui: 'root = Page("Hi")', title: "Report" });
  });

  // A bundle that contains the literal `</script>` would otherwise close the
  // tag we inline it into, truncating the page into a blank screen.
  test("a `</script>` inside the bundle cannot close the inlined tag", () => {
    const js = 'const s = "</script>"; const after = 42;';
    const html = buildStandaloneHtml(fakeDist(js), doc("root = Page()"), "main");
    const start = html.indexOf('<script type="module">');
    // The first closing tag must come after the whole bundle, not mid-string.
    const body = html.slice(start, html.indexOf("</script>", start));
    expect(body).toContain('"<\\/script>"');
    expect(body).toContain("const after = 42;");
  });

  test("`<!--` followed by `<script` cannot enter double-escaped state and preserves JS values", () => {
    const js =
      'const s = "<!-- <script>alert(1)</script> <SCRIPT>x</SCRIPT>"; const re = /<!--/u; const after = 99;';
    const html = buildStandaloneHtml(fakeDist(js), doc("root = Page()"), "main");
    const start = html.indexOf('<script type="module">');
    const body = html.slice(start, html.indexOf("</script>", start));
    expect(body).not.toContain("<!--");
    expect(body).toContain("\\x3c!--");
    expect(body).toContain("<\\/script>");
    expect(body).toContain("<\\/SCRIPT>");
    expect(body).toContain("/\\x3c!--/u");
    expect(body).toContain("const after = 99;");
  });

  test("a `<` in the program cannot start a tag from inside the JSON", () => {
    const html = buildStandaloneHtml(
      fakeDist("0"),
      doc('root = Code("</script><img onerror=x>")'),
      "main",
    );
    expect(html).not.toContain("</script><img");
    expect(html).toContain("\\u003c");
  });

  test("the title falls back to the canvas name and is HTML-escaped", () => {
    const named = buildStandaloneHtml(
      fakeDist("0"),
      doc("root = Page()", null),
      "My <canvas>",
    );
    expect(named).toContain("<title>My &lt;canvas&gt; · TajuUI</title>");
  });

  test("a dist without built assets fails loudly rather than emitting a broken page", () => {
    expect(() =>
      buildStandaloneHtml("/no/such/dist", doc("root = Page()"), "main"),
    ).toThrow();
  });
});

describe("exportFilename", () => {
  test("names the file after the canvas and format", () => {
    expect(exportFilename("main", "html")).toBe("main.html");
    expect(exportFilename("main", "oui")).toBe("main.oui");
  });

  test("keeps the ordinary ids lumen derives for forks", () => {
    expect(exportFilename("main-2", "html")).toBe("main-2.html");
  });

  test("a canvas id cannot escape into a path or out of the header quotes", () => {
    expect(exportFilename("../../etc/passwd", "html")).toBe("etc-passwd.html");
    expect(exportFilename('evil"; drop', "html")).toBe("evil-drop.html");
    expect(exportFilename("", "html")).toBe("canvas.html");
    for (const id of ["../x", 'a"b', "a/b", "a\\b"]) {
      const stem = exportFilename(id, "html").replace(/\.html$/, "");
      expect(stem).not.toMatch(/[/\\".]/);
    }
  });
});
