import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { skillDoc } from "../lib/skill";

/**
 * `taju setup` registers TajuUI as an MCP server so the agent's client spawns it
 * for you — no `taju serve` in a spare terminal.
 *
 * MCP is a protocol with several clients, and they disagree only about where the
 * config lives and what the wrapper key is called. `CLIENTS` below holds that
 * difference and nothing else, so `--client` is a table lookup rather than a
 * second implementation.
 *
 * The skill is the exception: it is a Claude Code feature, so only that client
 * gets one. Everything else rides on the MCP `instructions` the server sends on
 * connect, which every client folds into its system prompt.
 */

export type Scope = "project" | "user";
export type ClientId =
  | "claude"
  | "cursor"
  | "windsurf"
  | "vscode"
  | "gemini"
  | "zed"
  | "codex";

export const SERVER_NAME = "tajuui";

/** The absolute path to this CLI, so the entry works from any directory. */
export function tajuPath(): string {
  return fileURLToPath(new URL("./taju.ts", import.meta.url));
}

export type McpEntry = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

/**
 * The client spawns TajuUI from this entry, so anything the server needs to know
 * has to travel in `env` — there is no command line for the human to type. That
 * is why a non-default bind host is recorded here rather than left to a flag.
 */
export function mcpEntry(path: string, port: number, host?: string | null): McpEntry {
  const env: Record<string, string> = { TAJU_PORT: String(port) };
  if (host) env.TAJU_HOST = host;
  return { command: "bun", args: [path, "mcp"], env };
}

/**
 * Merge the TajuUI entry into a config, preserving everything else. `~/.claude.json` holds
 * the user's OAuth session and every other server; rewriting it wholesale would
 * log them out.
 */
export function mergeMcpServers(
  existing: Record<string, any> | null,
  name: string,
  entry: McpEntry,
): Record<string, any> {
  const base = existing ?? {};
  return { ...base, mcpServers: { ...base.mcpServers, [name]: entry } };
}

/** Pre-approve the project server so Claude Code does not prompt on first run. */
export function mergeEnabledServers(
  existing: Record<string, any> | null,
  name: string,
): Record<string, any> {
  const base = existing ?? {};
  const list: string[] = Array.isArray(base.enabledMcpjsonServers)
    ? base.enabledMcpjsonServers
    : [];
  if (list.includes(name)) return base;
  return { ...base, enabledMcpjsonServers: [...list, name] };
}

export function readJson(path: string): Record<string, any> | null {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // Missing is normal. Malformed is not — refuse rather than overwrite it.
    if (existsSync(path))
      throw new Error(`${path} is not valid JSON; fix or move it first`);
    return null;
  }
}

function writeText(path: string, body: string, dryRun: boolean): void {
  if (dryRun) return;
  mkdirSync(dirname(path), { recursive: true });
  // Never destroy a file we did not write. The backup is the undo button.
  if (existsSync(path)) copyFileSync(path, `${path}.bak`);
  writeFileSync(path, body);
}

function writeJson(path: string, value: unknown, dryRun: boolean): void {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`, dryRun);
}

/** Zed nests the process under `command`, and calls the whole thing a context server. */
function mergeContextServers(
  existing: Record<string, any> | null,
  name: string,
  entry: McpEntry,
): Record<string, any> {
  const base = existing ?? {};
  return {
    ...base,
    context_servers: {
      ...base.context_servers,
      [name]: {
        source: "custom",
        command: entry.command,
        args: entry.args,
        env: entry.env,
      },
    },
  };
}

/** VS Code's own MCP support spells the map `servers`. */
function mergeServers(
  existing: Record<string, any> | null,
  name: string,
  entry: McpEntry,
): Record<string, any> {
  const base = existing ?? {};
  return {
    ...base,
    servers: { ...base.servers, [name]: { type: "stdio", ...entry } },
  };
}

const tomlString = (s: string) => JSON.stringify(s);

/**
 * Codex keeps its config in TOML, and there is no TOML parser here to round-trip
 * one through. So the block is edited as text: replace the existing
 * `[mcp_servers.<name>]` table if there is one, otherwise append. Everything
 * outside those lines is left byte-for-byte alone, which is the property that
 * matters — the file holds the human's own settings.
 */
export function mergeTomlServer(
  existing: string | null,
  name: string,
  entry: McpEntry,
): string {
  const env = Object.entries(entry.env)
    .map(([k, v]) => `${k} = ${tomlString(v)}`)
    .join(", ");
  const block = [
    `[mcp_servers.${name}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(", ")}]`,
    ...(env ? [`env = { ${env} }`] : []),
  ].join("\n");

  const text = existing ?? "";
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === `[mcp_servers.${name}]`);
  if (start < 0) {
    const body = text.trimEnd();
    return `${body ? `${body}\n\n` : ""}${block}\n`;
  }
  // The table runs until the next table header at any depth.
  let end = start + 1;
  while (end < lines.length && !/^\s*\[/.test(lines[end]!)) end++;
  return [...lines.slice(0, start), ...block.split("\n"), ...lines.slice(end)]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

type ClientSpec = {
  label: string;
  /** Config file for a scope, or null when that client has no such scope. */
  file: (scope: Scope, cwd: string, home: string) => string | null;
  format: "mcpServers" | "servers" | "context_servers" | "toml";
  /** Claude Code alone reads a skill file, and alone needs the pre-approval. */
  claudeExtras?: boolean;
};

export const CLIENTS: Record<ClientId, ClientSpec> = {
  claude: {
    label: "Claude Code",
    file: (scope, cwd, home) =>
      scope === "user" ? join(home, ".claude.json") : resolve(cwd, ".mcp.json"),
    format: "mcpServers",
    claudeExtras: true,
  },
  cursor: {
    label: "Cursor",
    file: (scope, cwd, home) =>
      scope === "user"
        ? join(home, ".cursor", "mcp.json")
        : resolve(cwd, ".cursor", "mcp.json"),
    format: "mcpServers",
  },
  windsurf: {
    label: "Windsurf",
    file: (scope, _cwd, home) =>
      scope === "user" ? join(home, ".codeium", "windsurf", "mcp_config.json") : null,
    format: "mcpServers",
  },
  vscode: {
    label: "VS Code",
    file: (scope, cwd) =>
      scope === "project" ? resolve(cwd, ".vscode", "mcp.json") : null,
    format: "servers",
  },
  gemini: {
    label: "Gemini CLI",
    file: (scope, cwd, home) =>
      scope === "user"
        ? join(home, ".gemini", "settings.json")
        : resolve(cwd, ".gemini", "settings.json"),
    format: "mcpServers",
  },
  zed: {
    label: "Zed",
    file: (scope, cwd, home) =>
      scope === "user"
        ? join(home, ".config", "zed", "settings.json")
        : resolve(cwd, ".zed", "settings.json"),
    format: "context_servers",
  },
  codex: {
    label: "Codex CLI",
    file: (scope, _cwd, home) =>
      scope === "user" ? join(home, ".codex", "config.toml") : null,
    format: "toml",
  },
};

export const CLIENT_IDS = Object.keys(CLIENTS) as ClientId[];

/**
 * Where Claude Code looks for skills: `.claude/skills/<name>/SKILL.md`, under
 * the project or the home directory depending on scope.
 */
export function skillPath(scope: Scope, cwd: string, home: string): string {
  const base = scope === "user" ? home : cwd;
  return join(base, ".claude", "skills", SERVER_NAME, "SKILL.md");
}

export type SetupResult = { written: string[]; client: ClientId };

export function runSetup(opts: {
  scope: Scope;
  port: number;
  host?: string | null;
  client?: ClientId;
  cwd?: string;
  home?: string;
  dryRun?: boolean;
}): SetupResult {
  const cwd = opts.cwd ?? process.cwd();
  const home = opts.home ?? homedir();
  const clientId = opts.client ?? "claude";
  const client = CLIENTS[clientId];
  if (!client) {
    throw new Error(`unknown client "${clientId}" — try one of ${CLIENT_IDS.join(", ")}`);
  }
  const entry = mcpEntry(tajuPath(), opts.port, opts.host);
  const written: string[] = [];

  const path = client.file(opts.scope, cwd, home);
  if (!path) {
    // Better to say which scope the client actually has than to quietly write
    // the config somewhere it will never be read.
    const other = opts.scope === "user" ? "project" : "user";
    throw new Error(
      `${client.label} has no ${opts.scope}-scoped MCP config; re-run with --${other === "user" ? "user" : "project"}`,
    );
  }

  if (client.format === "toml") {
    const before = existsSync(path) ? readFileSync(path, "utf8") : null;
    writeText(path, mergeTomlServer(before, SERVER_NAME, entry), !!opts.dryRun);
  } else {
    const before = readJson(path);
    const merged =
      client.format === "servers"
        ? mergeServers(before, SERVER_NAME, entry)
        : client.format === "context_servers"
          ? mergeContextServers(before, SERVER_NAME, entry)
          : mergeMcpServers(before, SERVER_NAME, entry);
    writeJson(path, merged, !!opts.dryRun);
  }
  written.push(path);

  if (client.claudeExtras) {
    if (opts.scope === "project") {
      const settings = resolve(cwd, ".claude", "settings.local.json");
      writeJson(
        settings,
        mergeEnabledServers(readJson(settings), SERVER_NAME),
        !!opts.dryRun,
      );
      written.push(settings);
    }
    // Last, so a malformed config aborts before we drop a skill next to it.
    const skill = skillPath(opts.scope, cwd, home);
    writeText(skill, skillDoc(), !!opts.dryRun);
    written.push(skill);
  }

  return { written, client: clientId };
}

export function setupReport(result: SetupResult, dryRun: boolean): string {
  const verb = dryRun ? "Would write" : "Wrote";
  const label = CLIENTS[result.client]?.label ?? result.client;
  return [
    `${verb}:`,
    ...result.written.map((p) => `  ${p}`),
    "",
    `${label} now spawns TajuUI for you — no \`taju serve\` needed.`,
    result.client === "claude"
      ? "The skill teaches it OpenUI Lang and when a diff, a plan or a chart beats prose."
      : "It learns when to render from the instructions the server sends on connect; " +
        "`taju prompt` prints the full language guide if you want it in context.",
    "",
    "Comment on any part of a rendered view in the browser, then hit “Copy",
    "feedback” and paste it into your agent's chat.",
  ].join("\n");
}
