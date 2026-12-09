import { afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, DEFAULT_PORT } from "../src/server/app";
import { SERVER_NAME } from "../src/cli/setup";
import { resolveStatePath } from "../src/server/persist";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI_PATH = join(ROOT, "src", "cli", "taju.ts");

const dirs: string[] = [];
const makeTempDir = (prefix = "tajuui-identity-") => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const STRIPPED_ENV_KEYS = [
  "TAJU_PORT",
  "TAJU_HOST",
  "TAJU_OPEN",
  "TAJU_STATE",
  "TAJU_EDITOR",
  "TAJU_ALLOWED_HOSTS",
  "LUMEN_PORT",
  "LUMEN_HOST",
  "LUMEN_OPEN",
  "LUMEN_STATE",
  "LUMEN_EDITOR",
  "LUMEN_ALLOWED_HOSTS",
  "TERM_PROGRAM",
  "CURSOR_TRACE_ID",
  "CURSOR_AGENT",
  "WINDSURF_SESSION_ID",
  "TERMINAL_EMULATOR",
] as const;

function cleanEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v;
  }
  for (const k of STRIPPED_ENV_KEYS) {
    delete env[k];
  }
  env.BUN_CONFIG_NO_DOTENV = "1";
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

async function withEnv<T>(
  overrides: Record<string, string | undefined>,
  fn: () => T | Promise<T>,
): Promise<T> {
  const prev = new Map<string, string | undefined>();
  const keys = new Set([...STRIPPED_ENV_KEYS, ...Object.keys(overrides)]);
  for (const key of keys) {
    prev.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, val] of Object.entries(overrides)) {
    if (val !== undefined) process.env[key] = val;
  }
  try {
    return await fn();
  } finally {
    for (const [key, val] of prev.entries()) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
}

describe("TajuUI identity defaults", () => {
  test("DEFAULT_PORT is 4130 and SERVER_NAME is tajuui", () => {
    expect(DEFAULT_PORT).toBe(4130);
    expect(SERVER_NAME).toBe("tajuui");
  });

  test("taju help advertises TajuUI defaults and omits legacy LUMEN_* names", () => {
    const res = Bun.spawnSync([process.execPath, CLI_PATH, "help"], {
      cwd: ROOT,
      env: cleanEnv(),
    });
    expect(res.exitCode).toBe(0);
    const out = res.stdout.toString() + res.stderr.toString();
    expect(out).toContain("TajuUI");
    expect(out).toContain("default 4130");
    expect(out).toContain("~/.tajuui/state.json");
    for (const key of [
      "TAJU_PORT",
      "TAJU_HOST",
      "TAJU_OPEN",
      "TAJU_STATE",
      "TAJU_EDITOR",
      "TAJU_ALLOWED_HOSTS",
    ]) {
      expect(out).toContain(key);
    }
    expect(out).not.toContain("LUMEN_");
    expect(out).not.toContain("4123");
    expect(out).not.toMatch(/\blumen\s+(setup|serve|mcp|render)\b/i);
  });

  test("taju setup writes TajuUI defaults (port 4130, tajuui server) and ignores LUMEN_PORT/LUMEN_HOST", () => {
    const cwd = makeTempDir();
    const res = Bun.spawnSync([process.execPath, CLI_PATH, "setup", "--client", "claude"], {
      cwd,
      env: cleanEnv({
        LUMEN_PORT: "5999",
        LUMEN_HOST: "0.0.0.0",
      }),
    });
    expect(res.exitCode).toBe(0);

    const mcp = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
    expect(Object.keys(mcp.mcpServers)).toEqual(["tajuui"]);
    expect(mcp.mcpServers.tajuui.env.TAJU_PORT).toBe("4130");
    expect(mcp.mcpServers.tajuui.env.TAJU_HOST).toBeUndefined();

    const settings = JSON.parse(
      readFileSync(join(cwd, ".claude", "settings.local.json"), "utf8"),
    );
    expect(settings.enabledMcpjsonServers).toEqual(["tajuui"]);
    expect(existsSync(join(cwd, ".claude", "skills", "tajuui", "SKILL.md"))).toBe(true);
  });

  test("taju setup honors TAJU_PORT and TAJU_HOST overrides over LUMEN_*", () => {
    const cwd = makeTempDir();
    const res = Bun.spawnSync([process.execPath, CLI_PATH, "setup", "--client", "claude"], {
      cwd,
      env: cleanEnv({
        TAJU_PORT: "5888",
        TAJU_HOST: "127.0.0.1",
        LUMEN_PORT: "5999",
        LUMEN_HOST: "0.0.0.0",
      }),
    });
    expect(res.exitCode).toBe(0);

    const mcp = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
    expect(mcp.mcpServers.tajuui.env.TAJU_PORT).toBe("5888");
    expect(mcp.mcpServers.tajuui.env.TAJU_HOST).toBe("127.0.0.1");
  });
});

function createMcpProbePreload(dir: string) {
  const serveLogPath = join(dir, "serve-opts.json");
  const spawnLogPath = join(dir, "spawns.json");
  const preloadPath = join(dir, "mcp-preload.ts");
  writeFileSync(
    preloadPath,
    `
import { writeFileSync } from "node:fs";
const servePorts: Array<number | undefined> = [];
const spawns: string[][] = [];
const origServe = Bun.serve.bind(Bun);
(Bun as any).serve = (opts: any) => {
  servePorts.push(opts?.port);
  writeFileSync(${JSON.stringify(serveLogPath)}, JSON.stringify(servePorts));
  return origServe({ ...opts, port: 0 });
};
(Bun as any).spawn = (cmd: string[]) => {
  spawns.push(cmd);
  writeFileSync(${JSON.stringify(spawnLogPath)}, JSON.stringify(spawns));
  return { exited: Promise.resolve(0), kill() {} };
};
writeFileSync(${JSON.stringify(serveLogPath)}, JSON.stringify(servePorts));
writeFileSync(${JSON.stringify(spawnLogPath)}, JSON.stringify(spawns));
`,
  );
  return {
    preloadPath,
    readServePorts: () =>
      JSON.parse(readFileSync(serveLogPath, "utf8")) as Array<number | undefined>,
    readSpawns: () => JSON.parse(readFileSync(spawnLogPath, "utf8")) as string[][],
  };
}

describe("legacy LUMEN_* environment variables are ignored", () => {
  test("LUMEN_PORT is ignored by taju setup and MCP server port while TAJU_PORT is honored", async () => {
    const dir = makeTempDir();
    const probe = createMcpProbePreload(dir);

    const runMcpPortProbe = async (envOverrides: Record<string, string | undefined>) => {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: ["--preload", probe.preloadPath, CLI_PATH, "mcp"],
        cwd: ROOT,
        env: cleanEnv({
          TAJU_STATE: "0",
          TAJU_OPEN: "0",
          ...envOverrides,
        }),
        stderr: "pipe",
      });
      const client = new Client({ name: "taju-port-probe", version: "1.0.0" });
      try {
        await client.connect(transport);
        const ports = probe.readServePorts();
        return ports[ports.length - 1];
      } finally {
        await client.close();
      }
    };

    // TAJU_PORT unset + LUMEN_PORT=5999 -> MCP server must request default port 4130, not 5999.
    expect(await runMcpPortProbe({ LUMEN_PORT: "5999" })).toBe(4130);

    // TAJU_PORT=5888 + LUMEN_PORT=5999 -> MCP server must request 5888.
    expect(await runMcpPortProbe({ TAJU_PORT: "5888", LUMEN_PORT: "5999" })).toBe(5888);
  }, 15_000);

  test("LUMEN_HOST is ignored by createServer while TAJU_HOST is honored", async () => {
    await withEnv({ LUMEN_HOST: "0.0.0.0" }, () => {
      const ignored = createServer({ port: 0, statePath: null });
      try {
        expect(ignored.url).toMatch(/^http:\/\/localhost:\d+$/);
        expect(ignored.lan).toEqual([]);
      } finally {
        ignored.stop();
      }
    });

    await withEnv({ TAJU_HOST: "127.0.0.1", LUMEN_HOST: "0.0.0.0" }, () => {
      const overridden = createServer({ port: 0, statePath: null });
      try {
        expect(overridden.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(overridden.lan).toEqual([]);
      } finally {
        overridden.stop();
      }
    });
  });

  test("LUMEN_OPEN is ignored by serve while TAJU_OPEN is honored", () => {
    const dir = makeTempDir();
    const probe = createMcpProbePreload(dir);

    const runServeProbe = (envOverrides: Record<string, string | undefined>) => {
      const runner = join(dir, "run-serve.ts");
      writeFileSync(
        runner,
        `
process.argv = [process.execPath, ${JSON.stringify(CLI_PATH)}, "serve", "--port", "0"];
await import(${JSON.stringify(CLI_PATH)});
setTimeout(() => process.exit(0), 50);
`,
      );
      const res = Bun.spawnSync(
        [process.execPath, "--preload", probe.preloadPath, runner],
        {
          cwd: ROOT,
          env: cleanEnv({ TAJU_STATE: "0", ...envOverrides }),
        },
      );
      expect(res.exitCode).toBe(0);
      return probe.readSpawns();
    };

    // LUMEN_OPEN=0 must not suppress auto-open on `serve` when TAJU_OPEN is unset.
    expect(runServeProbe({ LUMEN_OPEN: "0" }).length).toBe(1);

    // TAJU_OPEN=0 must suppress auto-open on `serve` even when LUMEN_OPEN=1.
    expect(runServeProbe({ TAJU_OPEN: "0", LUMEN_OPEN: "1" }).length).toBe(0);
  });

  test("LUMEN_OPEN is ignored by MCP startup and first tool call while TAJU_OPEN is honored", async () => {
    const dir = makeTempDir();
    const probe = createMcpProbePreload(dir);

    const runMcpOpenProbe = async (envOverrides: Record<string, string | undefined>) => {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: ["--preload", probe.preloadPath, CLI_PATH, "mcp"],
        cwd: ROOT,
        env: cleanEnv({
          TAJU_STATE: "0",
          ...envOverrides,
        }),
      });
      const client = new Client({ name: "taju-open-probe", version: "1.0.0" });
      try {
        await client.connect(transport);
        const onStartup = probe.readSpawns().length;
        await client.callTool({
          name: "render_ui",
          arguments: { ui: 'root = Page("open-probe")' },
        });
        const afterFirstRender = probe.readSpawns().length;
        return { onStartup, afterFirstRender };
      } finally {
        await client.close();
      }
    };

    // TAJU_OPEN unset + LUMEN_OPEN=1 -> must NOT open on MCP startup, opens once on first render_ui.
    expect(await runMcpOpenProbe({ LUMEN_OPEN: "1" })).toEqual({
      onStartup: 0,
      afterFirstRender: 1,
    });

    // TAJU_OPEN unset + LUMEN_OPEN=0 -> must NOT suppress first render_ui open.
    expect(await runMcpOpenProbe({ LUMEN_OPEN: "0" })).toEqual({
      onStartup: 0,
      afterFirstRender: 1,
    });

    // TAJU_OPEN=1 + LUMEN_OPEN=0 -> opens on MCP startup and once on first render_ui.
    expect(await runMcpOpenProbe({ TAJU_OPEN: "1", LUMEN_OPEN: "0" })).toEqual({
      onStartup: 1,
      afterFirstRender: 2,
    });

    // TAJU_OPEN=0 + LUMEN_OPEN=1 -> suppresses both startup and first render_ui open.
    expect(await runMcpOpenProbe({ TAJU_OPEN: "0", LUMEN_OPEN: "1" })).toEqual({
      onStartup: 0,
      afterFirstRender: 0,
    });
  }, 20_000);

  test("LUMEN_STATE is ignored by persistence while TAJU_STATE and ~/.tajuui/state.json are used", async () => {
    const dir = makeTempDir();
    const fakeHome = join(dir, "home");
    const legacyState = join(dir, "legacy-state.json");
    const customState = join(dir, "custom-state.json");

    // In-process check for resolveStatePath ignoring LUMEN_STATE
    await withEnv({ LUMEN_STATE: legacyState }, () => {
      expect(resolveStatePath()).not.toBe(legacyState);
      expect(resolveStatePath()).toMatch(/\.tajuui[/\\]state\.json$/);
    });
    await withEnv({ LUMEN_STATE: "0" }, () => {
      expect(resolveStatePath()).not.toBeNull();
    });

    // Isolated subprocess check with controlled HOME/USERPROFILE so real ~/.tajuui is never touched
    const probeScript = `
import { createServer } from ${JSON.stringify(join(ROOT, "src", "server", "app.ts"))};
import { resolveStatePath } from ${JSON.stringify(join(ROOT, "src", "server", "persist.ts"))};
const resolved = resolveStatePath();
const srv = createServer({ port: 0 });
srv.render('root = Page("probe")', null, null);
srv.stop();
console.log(JSON.stringify({ resolved }));
`;
    const defaultRun = Bun.spawnSync([process.execPath, "-e", probeScript], {
      cwd: ROOT,
      env: cleanEnv({
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        LUMEN_STATE: legacyState,
      }),
    });
    expect(defaultRun.exitCode).toBe(0);
    const { resolved } = JSON.parse(defaultRun.stdout.toString().trim());
    expect(resolved).toBe(join(fakeHome, ".tajuui", "state.json"));
    expect(existsSync(resolved)).toBe(true);
    expect(existsSync(legacyState)).toBe(false);

    const overrideRun = Bun.spawnSync([process.execPath, "-e", probeScript], {
      cwd: ROOT,
      env: cleanEnv({
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        TAJU_STATE: customState,
        LUMEN_STATE: legacyState,
      }),
    });
    expect(overrideRun.exitCode).toBe(0);
    expect(existsSync(customState)).toBe(true);
    expect(existsSync(legacyState)).toBe(false);
  });

  test("LUMEN_EDITOR is ignored by /api/state workspace while TAJU_EDITOR is honored", async () => {
    await withEnv({ LUMEN_EDITOR: "vscode" }, async () => {
      const ignored = createServer({ port: 0, statePath: null });
      try {
        const state = (await (await fetch(`${ignored.url}/api/state`)).json()) as {
          workspace: { editor: string };
        };
        expect(state.workspace.editor).toBe("none");
      } finally {
        ignored.stop();
      }
    });

    await withEnv({ TAJU_EDITOR: "zed", LUMEN_EDITOR: "vscode" }, async () => {
      const overridden = createServer({ port: 0, statePath: null });
      try {
        const state = (await (await fetch(`${overridden.url}/api/state`)).json()) as {
          workspace: { editor: string };
        };
        expect(state.workspace.editor).toBe("zed");
      } finally {
        overridden.stop();
      }
    });
  });

  test("LUMEN_ALLOWED_HOSTS is ignored by server guard while TAJU_ALLOWED_HOSTS is honored", async () => {
    await withEnv({ LUMEN_ALLOWED_HOSTS: "legacy.internal" }, async () => {
      const ignored = createServer({ port: 0, statePath: null });
      try {
        const res = await fetch(`${ignored.url}/api/state`, {
          headers: { Host: "legacy.internal" },
        });
        expect(res.status).toBe(403);
      } finally {
        ignored.stop();
      }
    });

    await withEnv(
      { TAJU_ALLOWED_HOSTS: "taju.internal", LUMEN_ALLOWED_HOSTS: "legacy.internal" },
      async () => {
        const overridden = createServer({ port: 0, statePath: null });
        try {
          const allowed = await fetch(`${overridden.url}/api/state`, {
            headers: { Host: "taju.internal" },
          });
          expect(allowed.status).toBe(200);

          const denied = await fetch(`${overridden.url}/api/state`, {
            headers: { Host: "legacy.internal" },
          });
          expect(denied.status).toBe(403);
        } finally {
          overridden.stop();
        }
      },
    );
  });
});

describe("MCP tool contract regression", () => {
  type ExpectedProp = {
    type: string;
    enum?: string[];
  };
  type ExpectedTool = {
    name: string;
    required?: string[];
    properties: Record<string, ExpectedProp>;
  };

  // Independent expected contract from M0-06 acceptance (do not derive from src/mcp/mcp.ts).
  const EXPECTED_TOOLS: ExpectedTool[] = [
    {
      name: "render_ui",
      required: ["ui"],
      properties: {
        ui: { type: "string" },
        title: { type: "string" },
        canvas: { type: "string" },
      },
    },
    {
      name: "patch_ui",
      required: ["ui"],
      properties: {
        ui: { type: "string" },
        canvas: { type: "string" },
        title: { type: "string" },
      },
    },
    {
      name: "await_input",
      properties: {
        canvas: { type: "string" },
        timeout_seconds: { type: "number" },
      },
    },
    {
      name: "fork_canvas",
      properties: {
        from: { type: "string" },
        to: { type: "string" },
        title: { type: "string" },
      },
    },
    {
      name: "list_canvases",
      properties: {},
    },
    {
      name: "close_canvas",
      required: ["canvas"],
      properties: {
        canvas: { type: "string" },
      },
    },
    {
      name: "export_canvas",
      required: ["path"],
      properties: {
        path: { type: "string" },
        canvas: { type: "string" },
        format: { type: "string", enum: ["html", "oui"] },
      },
    },
    {
      name: "get_ui_guide",
      properties: {},
    },
    {
      name: "clear_ui",
      properties: {
        canvas: { type: "string" },
      },
    },
  ];

  test("live MCP server exposes tajuui identity and all nine expected tool schemas", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_PATH, "mcp"],
      cwd: ROOT,
      env: cleanEnv({
        TAJU_PORT: "0",
        TAJU_STATE: "0",
        TAJU_OPEN: "0",
        LUMEN_OPEN: "1",
      }),
    });
    const client = new Client({ name: "taju-contract-test", version: "1.0.0" });

    try {
      await client.connect(transport);
      expect(client.getServerVersion()).toEqual({ name: "tajuui", version: "0.1.0" });

      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(EXPECTED_TOOLS.map((t) => t.name));

      for (const expected of EXPECTED_TOOLS) {
        const actual = tools.find((t) => t.name === expected.name);
        expect(actual).toBeDefined();
        expect(typeof actual!.description).toBe("string");
        expect(actual!.description!.trim().length).toBeGreaterThan(0);

        const schema = actual!.inputSchema as {
          type: string;
          properties?: Record<
            string,
            { type?: string; enum?: string[]; description?: string }
          >;
          required?: string[];
        };
        expect(schema.type).toBe("object");
        expect(schema.required).toEqual(expected.required);

        const actualProps = schema.properties ?? {};
        expect(Object.keys(actualProps).sort()).toEqual(
          Object.keys(expected.properties).sort(),
        );
        for (const [propName, expectedProp] of Object.entries(expected.properties)) {
          const actualProp = actualProps[propName]!;
          expect(actualProp.type).toBe(expectedProp.type);
          if (expectedProp.enum) {
            expect(actualProp.enum).toEqual(expectedProp.enum);
          } else {
            expect(actualProp.enum).toBeUndefined();
          }
        }
      }
    } finally {
      await client.close();
    }
  });
});
