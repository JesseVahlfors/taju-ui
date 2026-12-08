import React, { createContext, useContext } from "react";

/**
 * Opening the file the canvas is talking about.
 *
 * `safeHref` refuses `vscode://` and every other custom scheme, and it is right
 * to: an href is written by the agent, the canvas is served from TajuUI's own
 * origin, and a scheme TajuUI does not understand is a scheme TajuUI cannot vouch
 * for. So the editor link is not an href the agent writes — it is built here,
 * from a fixed table of schemes, a workspace root the *server* supplies, and a
 * path. The agent chooses which file, never which protocol.
 */

/** How each editor spells "open this file at this line". */
const EDITORS: Record<string, (abs: string, line?: number, column?: number) => string> = {
  vscode: (abs, line, col) => `vscode://file${abs}${suffix(line, col)}`,
  "vscode-insiders": (abs, line, col) => `vscode-insiders://file${abs}${suffix(line, col)}`,
  cursor: (abs, line, col) => `cursor://file${abs}${suffix(line, col)}`,
  windsurf: (abs, line, col) => `windsurf://file${abs}${suffix(line, col)}`,
  zed: (abs, line, col) => `zed://file${abs}${suffix(line, col)}`,
  // JetBrains takes query parameters rather than a path suffix.
  idea: (abs, line) => `idea://open?file=${encodeURIComponent(abs)}&line=${line ?? 1}`,
};

export type EditorId = keyof typeof EDITORS | "none";
export const EDITOR_IDS = [...Object.keys(EDITORS), "none"];

const suffix = (line?: number, column?: number) =>
  line ? `:${line}${column ? `:${column}` : ""}` : "";

/**
 * Which editor to hand files to. `TAJU_EDITOR` wins; otherwise we believe the
 * terminal we were launched from, because an agent's server is nearly always a
 * child of the editor the human is reading the code in. `none` renders paths as
 * plain text — the right answer when neither is true, since a link that opens
 * nothing is worse than no link.
 */
export function resolveEditor(env: Record<string, string | undefined>): EditorId {
  const explicit = (env.TAJU_EDITOR ?? "").trim().toLowerCase();
  if (explicit) return (EDITOR_IDS.includes(explicit) ? explicit : "none") as EditorId;
  const term = (env.TERM_PROGRAM ?? "").toLowerCase();
  if (term === "vscode") {
    // VS Code, Cursor and Windsurf are all forks that keep TERM_PROGRAM=vscode.
    if (env.CURSOR_TRACE_ID || env.CURSOR_AGENT) return "cursor";
    if (env.WINDSURF_SESSION_ID) return "windsurf";
    return "vscode";
  }
  if (term === "zed") return "zed";
  if (env.TERMINAL_EMULATOR?.includes("JetBrains")) return "idea";
  return "none";
}

/** The absolute path an editor needs, from the repo-relative one an agent writes. */
export function absolutePath(cwd: string, path: string): string {
  const p = path.trim();
  if (!p) return "";
  if (p.startsWith("/")) return p;
  const base = (cwd || "").replace(/\/$/, "");
  return `${base}/${p.replace(/^\.\//, "")}`;
}

/** The URI to open, or null when there is no editor to open it in. */
export function editorUri(
  editor: EditorId,
  cwd: string,
  path: string,
  line?: number,
  column?: number,
): string | null {
  const build = EDITORS[editor];
  const abs = absolutePath(cwd, path);
  if (!build || !abs) return null;
  // The path is the only agent-controlled part, and it lands in a path segment.
  // Encoding it keeps a `?`, `#` or newline from re-shaping the URI.
  return build(encodeURI(abs).replace(/[?#]/g, encodeURIComponent), line, column);
}

export type EditorConfig = { editor: EditorId; cwd: string };

const EditorCtx = createContext<EditorConfig>({ editor: "none", cwd: "" });
export const EditorProvider = EditorCtx.Provider;
export const useEditor = () => useContext(EditorCtx);

/**
 * A path on the canvas, clickable when there is an editor to open it in and
 * inert text when there is not.
 */
export function EditorLink({
  path,
  line,
  column,
  className,
  children,
}: {
  path: string;
  line?: number;
  column?: number;
  className?: string;
  children?: React.ReactNode;
}) {
  const { editor, cwd } = useEditor();
  const href = editorUri(editor, cwd, path, line, column);
  const body = children ?? path;
  if (!href) return <span className={className}>{body}</span>;
  return (
    <a
      href={href}
      data-lumen-input
      title={`Open ${path}${line ? `:${line}` : ""} in ${editor}`}
      className={`${className ?? ""} underline decoration-dotted underline-offset-2 hover:decoration-solid`}
    >
      {body}
    </a>
  );
}
