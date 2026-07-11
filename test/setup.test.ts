import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mcpEntry,
  mergeEnabledServers,
  mergeMcpServers,
  readJson,
  runSetup,
  SERVER_NAME,
  skillPath,
} from "../src/cli/setup";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "lumen-setup-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const entry = mcpEntry("/abs/lumen.ts", 4123);

describe("mergeMcpServers", () => {
  test("adds lumen to an empty config", () => {
    expect(mergeMcpServers(null, SERVER_NAME, entry)).toEqual({
      mcpServers: { lumen: entry },
    });
  });

  // ~/.claude.json holds the OAuth session and every other server. Rewriting it
  // wholesale would log the user out and delete their other MCP servers.
  test("preserves unrelated keys and other servers", () => {
    const existing = {
      oauthAccount: { id: "keep-me" },
      mcpServers: { github: { command: "gh-mcp", args: [], env: {} } },
    };
    const merged = mergeMcpServers(existing, SERVER_NAME, entry);
    expect(merged.oauthAccount).toEqual({ id: "keep-me" });
    expect(Object.keys(merged.mcpServers).sort()).toEqual(["github", "lumen"]);
    expect(existing.mcpServers.github).toBeDefined(); // not mutated in place
  });

  test("re-running replaces lumen's own entry rather than duplicating it", () => {
    const once = mergeMcpServers(null, SERVER_NAME, mcpEntry("/old.ts", 1));
    const twice = mergeMcpServers(once, SERVER_NAME, entry);
    expect(twice.mcpServers.lumen).toEqual(entry);
    expect(Object.keys(twice.mcpServers)).toEqual(["lumen"]);
  });

  test("the entry uses an absolute path so it works from any directory", () => {
    expect(entry.args[0]).toBe("/abs/lumen.ts");
    expect(entry.env.LUMEN_PORT).toBe("4123");
  });
});

describe("mergeEnabledServers", () => {
  test("appends to an existing approval list", () => {
    expect(mergeEnabledServers({ enabledMcpjsonServers: ["github"] }, SERVER_NAME)).toEqual(
      { enabledMcpjsonServers: ["github", "lumen"] },
    );
  });

  test("is idempotent", () => {
    const once = mergeEnabledServers(null, SERVER_NAME);
    expect(mergeEnabledServers(once, SERVER_NAME)).toEqual(once);
  });

  test("keeps other settings and tolerates a non-array value", () => {
    const merged = mergeEnabledServers(
      { theme: "dark", enabledMcpjsonServers: "junk" as any },
      SERVER_NAME,
    );
    expect(merged.theme).toBe("dark");
    expect(merged.enabledMcpjsonServers).toEqual(["lumen"]);
  });
});

describe("readJson", () => {
  test("a missing file reads as nothing", () => {
    expect(readJson(join(tmp(), "nope.json"))).toBeNull();
  });

  // Overwriting a config we failed to understand would silently destroy it.
  test("a malformed file throws rather than being overwritten", () => {
    const path = join(tmp(), "bad.json");
    writeFileSync(path, "{ oops");
    expect(() => readJson(path)).toThrow(/not valid JSON/);
  });
});

describe("runSetup", () => {
  test("project scope writes .mcp.json and pre-approves the server", () => {
    const cwd = tmp();
    const result = runSetup({ scope: "project", port: 4123, cwd });

    const mcp = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
    expect(mcp.mcpServers.lumen.command).toBe("bun");
    expect(mcp.mcpServers.lumen.args[0]).toMatch(/lumen\.ts$/);

    const settings = JSON.parse(
      readFileSync(join(cwd, ".claude", "settings.local.json"), "utf8"),
    );
    expect(settings.enabledMcpjsonServers).toEqual(["lumen"]);

    // The flag cannot be set from config, so setup has to tell the user.
    expect(result.command).toContain("--dangerously-load-development-channels");
    expect(result.command).toContain("server:lumen");
  });

  test("user scope writes ~/.claude.json and leaves the project alone", () => {
    const cwd = tmp();
    const home = tmp();
    runSetup({ scope: "user", port: 9999, cwd, home });
    const conf = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
    expect(conf.mcpServers.lumen.env.LUMEN_PORT).toBe("9999");
    expect(existsSync(join(cwd, ".mcp.json"))).toBe(false);
  });

  test("an existing config is backed up before it is replaced", () => {
    const cwd = tmp();
    writeFileSync(join(cwd, ".mcp.json"), JSON.stringify({ mcpServers: { old: {} } }));
    runSetup({ scope: "project", port: 4123, cwd });

    const backup = JSON.parse(readFileSync(join(cwd, ".mcp.json.bak"), "utf8"));
    expect(backup.mcpServers.old).toBeDefined();
    const now = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
    expect(Object.keys(now.mcpServers).sort()).toEqual(["lumen", "old"]);
  });

  test("dry run reports the paths but writes nothing", () => {
    const cwd = tmp();
    const result = runSetup({ scope: "project", port: 4123, cwd, dryRun: true });
    expect(result.written).toHaveLength(3);
    expect(existsSync(join(cwd, ".mcp.json"))).toBe(false);
    expect(existsSync(join(cwd, ".claude"))).toBe(false);
  });

  // The skill is how the agent learns OpenUI Lang without burning system-prompt
  // tokens on it, so setup is the only thing that installs it.
  test("project scope installs the skill where Claude Code looks for it", () => {
    const cwd = tmp();
    runSetup({ scope: "project", port: 4123, cwd });
    const path = join(cwd, ".claude", "skills", "lumen", "SKILL.md");
    const body = readFileSync(path, "utf8");
    expect(body.startsWith("---\nname: lumen\n")).toBe(true);
    expect(body).toContain("render_ui");
  });

  test("user scope installs the skill under the home directory", () => {
    const cwd = tmp();
    const home = tmp();
    const result = runSetup({ scope: "user", port: 4123, cwd, home });
    expect(result.written).toContain(skillPath("user", cwd, home));
    expect(existsSync(join(home, ".claude", "skills", "lumen", "SKILL.md"))).toBe(true);
    expect(existsSync(join(cwd, ".claude"))).toBe(false);
  });

  // A user who edited SKILL.md gets it back from the .bak, same as a config.
  test("re-running backs up a skill it is about to replace", () => {
    const cwd = tmp();
    runSetup({ scope: "project", port: 4123, cwd });
    const path = join(cwd, ".claude", "skills", "lumen", "SKILL.md");
    writeFileSync(path, "hand-edited");
    runSetup({ scope: "project", port: 4123, cwd });
    expect(readFileSync(`${path}.bak`, "utf8")).toBe("hand-edited");
  });

  test("a malformed config aborts before the skill is written", () => {
    const cwd = tmp();
    writeFileSync(join(cwd, ".mcp.json"), "{ broken");
    expect(() => runSetup({ scope: "project", port: 4123, cwd })).toThrow();
    expect(existsSync(join(cwd, ".claude", "skills"))).toBe(false);
  });

  test("a malformed existing config aborts before anything is written", () => {
    const cwd = tmp();
    mkdirSync(join(cwd, ".claude"), { recursive: true });
    writeFileSync(join(cwd, ".mcp.json"), "{ broken");
    expect(() => runSetup({ scope: "project", port: 4123, cwd })).toThrow(/not valid JSON/);
    expect(existsSync(join(cwd, ".claude", "settings.local.json"))).toBe(false);
  });
});
