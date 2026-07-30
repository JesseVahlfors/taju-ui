import { describe, expect, test } from "bun:test";
import { absolutePath, editorUri, resolveEditor } from "../src/lib/editor";

describe("resolveEditor", () => {
  test("an explicit LUMEN_EDITOR wins over anything sniffed", () => {
    expect(resolveEditor({ LUMEN_EDITOR: "zed", TERM_PROGRAM: "vscode" })).toBe("zed");
  });

  // An unknown name must not become a scheme we then hand to the browser.
  test("an unrecognised LUMEN_EDITOR falls back to none, not to a guess", () => {
    expect(resolveEditor({ LUMEN_EDITOR: "emacs" })).toBe("none");
    expect(resolveEditor({ LUMEN_EDITOR: "javascript" })).toBe("none");
  });

  test("LUMEN_EDITOR=none turns links off", () => {
    expect(resolveEditor({ LUMEN_EDITOR: "none", TERM_PROGRAM: "vscode" })).toBe("none");
  });

  // The forks all keep TERM_PROGRAM=vscode, so their own markers decide.
  test("tells the vscode forks apart", () => {
    expect(resolveEditor({ TERM_PROGRAM: "vscode" })).toBe("vscode");
    expect(resolveEditor({ TERM_PROGRAM: "vscode", CURSOR_TRACE_ID: "x" })).toBe("cursor");
    expect(resolveEditor({ TERM_PROGRAM: "vscode", WINDSURF_SESSION_ID: "x" })).toBe(
      "windsurf",
    );
  });

  test("a plain terminal gets no editor at all", () => {
    expect(resolveEditor({})).toBe("none");
    expect(resolveEditor({ TERM_PROGRAM: "iTerm.app" })).toBe("none");
  });
});

describe("absolutePath", () => {
  test("resolves a repo-relative path against the workspace", () => {
    expect(absolutePath("/home/me/proj", "src/app.ts")).toBe("/home/me/proj/src/app.ts");
    expect(absolutePath("/home/me/proj/", "./src/app.ts")).toBe("/home/me/proj/src/app.ts");
  });

  test("leaves an already-absolute path alone", () => {
    expect(absolutePath("/home/me/proj", "/etc/hosts")).toBe("/etc/hosts");
  });
});

describe("editorUri", () => {
  test("builds the scheme each editor actually answers to", () => {
    expect(editorUri("vscode", "/w", "a.ts", 12)).toBe("vscode://file/w/a.ts:12");
    expect(editorUri("cursor", "/w", "a.ts", 12, 3)).toBe("cursor://file/w/a.ts:12:3");
    expect(editorUri("idea", "/w", "a.ts", 12)).toBe(
      "idea://open?file=%2Fw%2Fa.ts&line=12",
    );
  });

  test("omits the line suffix when there is no line", () => {
    expect(editorUri("vscode", "/w", "a.ts")).toBe("vscode://file/w/a.ts");
  });

  test("no editor means no link, so the path renders as text", () => {
    expect(editorUri("none", "/w", "a.ts", 1)).toBeNull();
    expect(editorUri("vscode", "/w", "   ")).toBeNull();
  });

  // The path is the one agent-controlled part of the URI. It must not be able to
  // add a query, a fragment, or anything else that re-shapes the target.
  test("encodes the agent's path so it cannot re-shape the URI", () => {
    const uri = editorUri("vscode", "/w", "a b#frag?q=1.ts", 2)!;
    expect(uri).toStartWith("vscode://file/w/");
    expect(uri).not.toContain("#");
    expect(uri).not.toContain("?");
    expect(uri).toEndWith(":2");
  });

  test("the scheme never comes from the path", () => {
    const uri = editorUri("vscode", "/w", "javascript:alert(1)", 1)!;
    expect(uri).toStartWith("vscode://file/w/");
  });
});
