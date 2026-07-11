import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { skillDoc } from "../lib/skill";

/**
 * `lumen setup` registers lumen as an MCP server so Claude Code spawns it for
 * you — no `lumen serve` in a spare terminal.
 *
 * It also installs a `lumen` skill. The MCP server's `instructions` tell the
 * agent *when* to render; they have to stay short because they sit in the system
 * prompt every turn. The skill holds the OpenUI Lang guide and the worked
 * recipes, and is read only when the agent is about to render.
 *
 * It cannot do the last step. Channels are opt-in per session and there is no
 * settings key for it: "Being in `.mcp.json` isn't enough to push messages: a
 * server also has to be named in `--channels`." Custom channels are not on the
 * research-preview allowlist either, so the flag is the development one. All
 * setup can do is register the server and print the exact command.
 */

export type Scope = "project" | "user";

export const SERVER_NAME = "lumen";

/** The absolute path to this CLI, so the entry works from any directory. */
export function lumenPath(): string {
  return fileURLToPath(new URL("./lumen.ts", import.meta.url));
}

export type McpEntry = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

export function mcpEntry(path: string, port: number): McpEntry {
  return { command: "bun", args: [path, "mcp"], env: { LUMEN_PORT: String(port) } };
}

/**
 * Merge lumen into a config, preserving everything else. `~/.claude.json` holds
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

/**
 * Where Claude Code looks for skills: `.claude/skills/<name>/SKILL.md`, under
 * the project or the home directory depending on scope.
 */
export function skillPath(scope: Scope, cwd: string, home: string): string {
  const base = scope === "user" ? home : cwd;
  return join(base, ".claude", "skills", SERVER_NAME, "SKILL.md");
}

export type SetupResult = { written: string[]; command: string };

export function runSetup(opts: {
  scope: Scope;
  port: number;
  cwd?: string;
  home?: string;
  dryRun?: boolean;
}): SetupResult {
  const cwd = opts.cwd ?? process.cwd();
  const home = opts.home ?? homedir();
  const entry = mcpEntry(lumenPath(), opts.port);
  const written: string[] = [];

  if (opts.scope === "user") {
    const path = join(home, ".claude.json");
    writeJson(path, mergeMcpServers(readJson(path), SERVER_NAME, entry), !!opts.dryRun);
    written.push(path);
  } else {
    const mcp = resolve(cwd, ".mcp.json");
    writeJson(mcp, mergeMcpServers(readJson(mcp), SERVER_NAME, entry), !!opts.dryRun);
    written.push(mcp);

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

  return {
    written,
    command: `claude --dangerously-load-development-channels server:${SERVER_NAME}`,
  };
}

export function setupReport(result: SetupResult, dryRun: boolean): string {
  const verb = dryRun ? "Would write" : "Wrote";
  return [
    `${verb}:`,
    ...result.written.map((p) => `  ${p}`),
    "",
    "Claude Code now spawns lumen for you — no `lumen serve` needed. The skill",
    "teaches it OpenUI Lang and when a diff, a plan or a chart beats prose.",
    "",
    "To let lumen push the human's messages into your session (channels), start",
    "Claude Code with:",
    "",
    `  ${result.command}`,
    "",
    "The flag is required: channels are opt-in per session and cannot be enabled",
    "from settings.json, and custom channels are not yet on the allowlist.",
    "Without it lumen still works — the agent just has to poll await_feedback.",
  ].join("\n");
}
