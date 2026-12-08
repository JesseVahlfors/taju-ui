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
  mergeTomlServer,
  mergeEnabledServers,
  mergeMcpServers,
  readJson,
  runSetup,
  SERVER_NAME,
  skillPath,
} from "../src/cli/setup";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "tajuui-setup-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const entry = mcpEntry("/abs/taju.ts", 4130);

describe("mergeMcpServers", () => {
  test("adds tajuui to an empty config", () => {
    expect(mergeMcpServers(null, SERVER_NAME, entry)).toEqual({
      mcpServers: { tajuui: entry },
    });
  });

  // ~/.claude.json holds the OAuth session and every other server. Rewriting it
  // wholesale would log the user out and delete their other MCP servers.
  test("preserves unrelated keys and other servers", () => {
    const existing = {
      oauthAccount: { id: "keep-me" },
      mcpServers: {
        github: { command: "gh-mcp", args: [], env: {} },
        lumen: { command: "bun", args: ["legacy.ts", "mcp"], env: { LUMEN_PORT: "4123" } },
      },
    };
    const merged = mergeMcpServers(existing, SERVER_NAME, entry);
    expect(merged.oauthAccount).toEqual({ id: "keep-me" });
    expect(Object.keys(merged.mcpServers).sort()).toEqual(["github", "lumen", "tajuui"]);
    expect(merged.mcpServers.lumen).toEqual(existing.mcpServers.lumen);
    expect(existing.mcpServers.github).toBeDefined(); // not mutated in place
  });

  test("re-running replaces tajuui's own entry rather than duplicating it", () => {
    const once = mergeMcpServers(null, SERVER_NAME, mcpEntry("/old.ts", 1));
    const twice = mergeMcpServers(once, SERVER_NAME, entry);
    expect(twice.mcpServers.tajuui).toEqual(entry);
    expect(Object.keys(twice.mcpServers)).toEqual(["tajuui"]);
  });

  test("the entry uses an absolute path so it works from any directory", () => {
    expect(entry.args[0]).toBe("/abs/taju.ts");
    expect(entry.env.TAJU_PORT).toBe("4130");
  });

  // A client-spawned server has no command line, so a non-default bind host can
  // only reach it through the entry's env.
  test("a bind host travels in the entry; the default entry stays loopback", () => {
    expect(mcpEntry("/abs/taju.ts", 4130, "0.0.0.0").env.TAJU_HOST).toBe("0.0.0.0");
    expect(entry.env.TAJU_HOST).toBeUndefined();
    expect(mcpEntry("/abs/taju.ts", 4130, "").env.TAJU_HOST).toBeUndefined();
  });
});

describe("mergeEnabledServers", () => {
  test("appends to an existing approval list", () => {
    expect(
      mergeEnabledServers({ enabledMcpjsonServers: ["github", "lumen"] }, SERVER_NAME),
    ).toEqual({ enabledMcpjsonServers: ["github", "lumen", "tajuui"] });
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
    expect(merged.enabledMcpjsonServers).toEqual(["tajuui"]);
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
    runSetup({ scope: "project", port: 4130, cwd });

    const mcp = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
    expect(mcp.mcpServers.tajuui.command).toBe("bun");
    expect(mcp.mcpServers.tajuui.args[0]).toMatch(/taju\.ts$/);

    const settings = JSON.parse(
      readFileSync(join(cwd, ".claude", "settings.local.json"), "utf8"),
    );
    expect(settings.enabledMcpjsonServers).toEqual(["tajuui"]);
  });

  test("user scope writes ~/.claude.json and leaves the project alone", () => {
    const cwd = tmp();
    const home = tmp();
    runSetup({ scope: "user", port: 9999, cwd, home });
    const conf = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
    expect(conf.mcpServers.tajuui.env.TAJU_PORT).toBe("9999");
    expect(existsSync(join(cwd, ".mcp.json"))).toBe(false);
  });

  test("an existing config is backed up before it is replaced", () => {
    const cwd = tmp();
    writeFileSync(join(cwd, ".mcp.json"), JSON.stringify({ mcpServers: { old: {} } }));
    runSetup({ scope: "project", port: 4130, cwd });

    const backup = JSON.parse(readFileSync(join(cwd, ".mcp.json.bak"), "utf8"));
    expect(backup.mcpServers.old).toBeDefined();
    const now = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
    expect(Object.keys(now.mcpServers).sort()).toEqual(["old", "tajuui"]);
  });

  test("dry run reports the paths but writes nothing", () => {
    const cwd = tmp();
    const result = runSetup({ scope: "project", port: 4130, cwd, dryRun: true });
    expect(result.written).toHaveLength(3);
    expect(existsSync(join(cwd, ".mcp.json"))).toBe(false);
    expect(existsSync(join(cwd, ".claude"))).toBe(false);
  });

  // The skill is how the agent learns OpenUI Lang without burning system-prompt
  // tokens on it, so setup is the only thing that installs it.
  test("project scope installs the skill where Claude Code looks for it", () => {
    const cwd = tmp();
    runSetup({ scope: "project", port: 4130, cwd });
    const path = join(cwd, ".claude", "skills", "tajuui", "SKILL.md");
    const body = readFileSync(path, "utf8");
    expect(body.startsWith("---\nname: tajuui\n")).toBe(true);
    expect(body).toContain("render_ui");
  });

  test("user scope installs the skill under the home directory", () => {
    const cwd = tmp();
    const home = tmp();
    const result = runSetup({ scope: "user", port: 4130, cwd, home });
    expect(result.written).toContain(skillPath("user", cwd, home));
    expect(existsSync(join(home, ".claude", "skills", "tajuui", "SKILL.md"))).toBe(true);
    expect(existsSync(join(cwd, ".claude"))).toBe(false);
  });

  // A user who edited SKILL.md gets it back from the .bak, same as a config.
  test("re-running backs up a skill it is about to replace", () => {
    const cwd = tmp();
    runSetup({ scope: "project", port: 4130, cwd });
    const path = join(cwd, ".claude", "skills", "tajuui", "SKILL.md");
    writeFileSync(path, "hand-edited");
    runSetup({ scope: "project", port: 4130, cwd });
    expect(readFileSync(`${path}.bak`, "utf8")).toBe("hand-edited");
  });

  test("a malformed config aborts before the skill is written", () => {
    const cwd = tmp();
    writeFileSync(join(cwd, ".mcp.json"), "{ broken");
    expect(() => runSetup({ scope: "project", port: 4130, cwd })).toThrow();
    expect(existsSync(join(cwd, ".claude", "skills"))).toBe(false);
  });

  test("a malformed existing config aborts before anything is written", () => {
    const cwd = tmp();
    mkdirSync(join(cwd, ".claude"), { recursive: true });
    writeFileSync(join(cwd, ".mcp.json"), "{ broken");
    expect(() => runSetup({ scope: "project", port: 4130, cwd })).toThrow(/not valid JSON/);
    expect(existsSync(join(cwd, ".claude", "settings.local.json"))).toBe(false);
  });
});

describe("other MCP clients", () => {
  test("cursor gets the same entry, in its own file", () => {
    const dir = tmp();
    const { written, client } = runSetup({
      scope: "project",
      client: "cursor",
      port: 4130,
      cwd: dir,
      home: dir,
    });
    expect(client).toBe("cursor");
    expect(written).toEqual([join(dir, ".cursor", "mcp.json")]);
    const cfg = readJson(written[0]!)!;
    expect(cfg.mcpServers.tajuui.args[1]).toBe("mcp");
  });

  // The skill and the pre-approval are Claude Code features; writing them for
  // another client would litter the project with files nothing reads.
  test("only Claude Code gets a skill and a pre-approved server", () => {
    const dir = tmp();
    const claude = runSetup({ scope: "project", port: 4130, cwd: dir, home: dir });
    expect(claude.written.some((p) => p.endsWith("SKILL.md"))).toBe(true);
    expect(claude.written.some((p) => p.endsWith("settings.local.json"))).toBe(true);

    const zed = runSetup({
      scope: "project",
      client: "zed",
      port: 4130,
      cwd: tmp(),
      home: dir,
    });
    expect(zed.written).toHaveLength(1);
  });

  test("zed and vscode get the shapes they actually read", () => {
    const dir = tmp();
    const zed = runSetup({
      scope: "project",
      client: "zed",
      port: 4130,
      cwd: dir,
      home: dir,
    });
    expect(readJson(zed.written[0]!)!.context_servers.tajuui.command).toBe("bun");

    const code = runSetup({
      scope: "project",
      client: "vscode",
      port: 4130,
      cwd: dir,
      home: dir,
    });
    expect(readJson(code.written[0]!)!.servers.tajuui.type).toBe("stdio");
  });

  // Writing a config into a scope the client never reads looks like success and
  // does nothing.
  test("a scope the client does not have is an error, not a silent write", () => {
    const dir = tmp();
    expect(() =>
      runSetup({ scope: "project", client: "codex", port: 4130, cwd: dir, home: dir }),
    ).toThrow(/no project-scoped/);
    expect(() =>
      runSetup({ scope: "user", client: "vscode", port: 4130, cwd: dir, home: dir }),
    ).toThrow(/no user-scoped/);
  });

  test("an unknown client is refused", () => {
    expect(() =>
      runSetup({
        scope: "user",
        client: "emacs" as any,
        port: 4130,
        cwd: tmp(),
        home: tmp(),
      }),
    ).toThrow(/unknown client/);
  });
});

describe("mergeTomlServer", () => {
  const entry = mcpEntry("/abs/taju.ts", 4130, "0.0.0.0");

  test("writes a table a fresh file can hold", () => {
    const out = mergeTomlServer(null, "tajuui", entry);
    expect(out).toContain("[mcp_servers.tajuui]");
    expect(out).toContain('command = "bun"');
    expect(out).toContain('args = ["/abs/taju.ts", "mcp"]');
    expect(out).toContain('TAJU_HOST = "0.0.0.0"');
  });

  // The file holds the human's own settings; only tajuui's own table may move.
  test("leaves everything outside tajuui's table alone", () => {
    const before = [
      'model = "o3"',
      "",
      "[mcp_servers.lumen]",
      'command = "legacy"',
      "",
    ].join("\n");
    const out = mergeTomlServer(before, "tajuui", entry);
    expect(out).toContain('model = "o3"');
    expect(out).toContain('[mcp_servers.lumen]\ncommand = "legacy"');
    expect(out).toContain("[mcp_servers.tajuui]");
  });

  test("replaces an existing tajuui table instead of adding a second", () => {
    const before = ["[mcp_servers.tajuui]", 'command = "old"', "", "[other]", "k = 1"].join(
      "\n",
    );
    const out = mergeTomlServer(before, "tajuui", entry);
    expect(out.match(/\[mcp_servers\.tajuui\]/g)).toHaveLength(1);
    expect(out).not.toContain('command = "old"');
    expect(out).toContain("[other]");
    expect(out).toContain("k = 1");
  });
});
