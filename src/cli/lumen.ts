#!/usr/bin/env bun
import { createServer, openBrowser } from "../server/app";
import { guide } from "../lib/library";
import { runMcp } from "../mcp/mcp";
import { CLIENT_IDS, runSetup, setupReport, type ClientId } from "./setup";

const HELP = `lumen — a live canvas for agent-described rich UI

Usage:
  lumen setup [--user] [--client <c>] [--port <n>] [--host <h>] [--dry-run]
                                         Register lumen with your agent's client so it starts automatically
                                         (--client: claude|cursor|windsurf|vscode|gemini|zed|codex)
  lumen serve [--port <n>] [--host <h>] [--no-open]   Start the web UI server (for CLI-driven rendering)
  lumen mcp   [--port <n>] [--host <h>]               Run as an MCP server over stdio (for coding agents)
  lumen render <file|-> [--title <t>] [--canvas <id>]   Send an OpenUI Lang doc ('-' = stdin)
  lumen patch  <file|-> [--canvas <id>] [--title <t>]   Update only the statements the fragment names
  lumen canvases                         List open canvases (browser tabs)
  lumen fork <from> [--to <id>] [--title <t>]   Branch a canvas into a new one
  lumen export [canvas] [--format html|oui] [--out <file>]   Save a canvas (standalone HTML, or its source)
  lumen clear [--canvas <id>]            Clear a canvas's view (default 'main')
  lumen prompt                           Print the OpenUI Lang guide + component catalog
  lumen help                             Show this help

Env:
  LUMEN_PORT   Port to bind / target (default 4123)
  LUMEN_HOST   Address to bind (default localhost). '0.0.0.0' serves every
               interface so another device can open the canvas — anyone who can
               reach the port can then read and render to it.
  LUMEN_OPEN   '0' to never auto-open a browser, '1' to force it
  LUMEN_STATE  Where to persist canvases (default ~/.lumen/state.json; '0' disables)
`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
function has(args: string[], name: string): boolean {
  return args.includes(name);
}

function port(args: string[]): number {
  return Number(flag(args, "--port") ?? process.env.LUMEN_PORT ?? 4123);
}
function baseUrl(args: string[]): string {
  return flag(args, "--url") ?? `http://localhost:${port(args)}`;
}

/** createServer, but a taken port dies with one line instead of a stack trace. */
function tryCreateServer(opts: Parameters<typeof createServer>[0]) {
  try {
    return createServer(opts);
  } catch (e) {
    if ((e as { code?: string }).code === "EADDRINUSE") {
      console.error(
        `[lumen] port ${opts?.port ?? 4123} is already in use — probably another lumen. ` +
          `Pick a different one with --port or LUMEN_PORT.`,
      );
      process.exit(1);
    }
    throw e;
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  switch (cmd) {
    case "setup": {
      const scope = has(args, "--user") ? "user" : "project";
      const dryRun = has(args, "--dry-run");
      try {
        const client = (flag(args, "--client") ?? "claude") as ClientId;
        if (!CLIENT_IDS.includes(client)) {
          console.error(
            `[lumen] unknown --client "${client}" — try one of ${CLIENT_IDS.join(", ")}`,
          );
          process.exit(1);
        }
        const result = runSetup({
          scope,
          client,
          port: port(args),
          host: flag(args, "--host") ?? process.env.LUMEN_HOST,
          dryRun,
        });
        console.error(setupReport(result, dryRun));
      } catch (e) {
        console.error(`[lumen] ${(e as Error).message}`);
        process.exit(1);
      }
      break;
    }

    case "serve": {
      const app = tryCreateServer({ port: port(args), host: flag(args, "--host") });
      console.error(`[lumen] serving at ${app.url}`);
      for (const u of app.lan) console.error(`[lumen] also reachable at ${u}`);
      if (app.lan.length) {
        console.error(
          `[lumen] bound to every interface — anyone who can reach this port can read ` +
            `your canvases and render to them. Keep it to trusted networks.`,
        );
      }
      console.error(`[lumen] point 'lumen render' or your agent's MCP client here.`);
      if (!has(args, "--no-open") && process.env.LUMEN_OPEN !== "0") {
        openBrowser(app.url);
      }
      // Bun.serve keeps the process alive.
      break;
    }

    case "mcp": {
      await runMcp({ host: flag(args, "--host") });
      break;
    }

    case "render": {
      const src = args[0];
      if (!src) {
        console.error("Usage: lumen render <file|->");
        process.exit(1);
      }
      const ui = src === "-" ? await Bun.stdin.text() : await Bun.file(src).text();
      const title = flag(args, "--title") ?? null;
      const canvas = flag(args, "--canvas") ?? null;
      const url = `${baseUrl(args)}/api/render`;
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ui, title, canvas }),
        });
        const data: any = await res.json();
        if (data.ok) {
          console.error(
            `[lumen] rendered (seq ${data.seq}) on canvas "${data.canvas}" at ${data.url}`,
          );
          for (const w of data.warnings ?? []) console.error(`[lumen] warning: ${w}`);
        } else {
          console.error(`[lumen] error: ${data.error}`);
          for (const w of data.warnings ?? []) console.error(`[lumen] warning: ${w}`);
          process.exit(1);
        }
      } catch {
        console.error(
          `[lumen] could not reach ${url}. Start it first with 'lumen serve' (or run the MCP server).`,
        );
        process.exit(1);
      }
      break;
    }

    case "patch": {
      const src = args[0];
      if (!src) {
        console.error("Usage: lumen patch <file|->");
        process.exit(1);
      }
      const ui = src === "-" ? await Bun.stdin.text() : await Bun.file(src).text();
      const url = `${baseUrl(args)}/api/patch`;
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ui,
            canvas: flag(args, "--canvas") ?? null,
            title: flag(args, "--title") ?? null,
          }),
        });
        const data: any = await res.json();
        if (data.ok) {
          const changed = [
            data.replaced?.length ? `replaced ${data.replaced.join(", ")}` : null,
            data.added?.length ? `added ${data.added.join(", ")}` : null,
          ]
            .filter(Boolean)
            .join("; ");
          console.error(
            `[lumen] patched canvas "${data.canvas}" (seq ${data.seq}) — ${changed || "nothing matched"}`,
          );
          for (const w of data.warnings ?? []) console.error(`[lumen] warning: ${w}`);
        } else {
          console.error(`[lumen] error: ${data.error}`);
          process.exit(1);
        }
      } catch {
        console.error(`[lumen] could not reach ${url}.`);
        process.exit(1);
      }
      break;
    }

    case "export": {
      const canvas = flag(args, "--canvas") ?? args[0] ?? "main";
      const format = flag(args, "--format") === "oui" ? "oui" : "html";
      const out = flag(args, "--out") ?? `${canvas}.${format}`;
      try {
        const res = await fetch(
          `${baseUrl(args)}/api/export?canvas=${encodeURIComponent(canvas)}&format=${format}`,
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          console.error(`[lumen] ${body.error ?? `export failed (${res.status})`}`);
          process.exit(1);
        }
        await Bun.write(out, await res.text());
        console.error(`[lumen] wrote ${out}`);
      } catch {
        console.error("[lumen] could not reach the server.");
        process.exit(1);
      }
      break;
    }

    case "clear": {
      try {
        await fetch(`${baseUrl(args)}/api/clear`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ canvas: flag(args, "--canvas") ?? null }),
        });
        console.error("[lumen] cleared");
      } catch {
        console.error("[lumen] could not reach the server.");
        process.exit(1);
      }
      break;
    }

    case "canvases": {
      try {
        const res = await fetch(`${baseUrl(args)}/api/state`);
        const data: any = await res.json();
        const list = data.canvases ?? [];
        if (!list.length) console.error("[lumen] no canvases yet");
        for (const c of list) {
          const from = c.forkedFrom ? ` ⑂${c.forkedFrom}` : "";
          const cur = c.current ? `seq ${c.current.seq}` : "empty";
          console.log(`${c.id}\t${c.title}${from}\t${cur}`);
        }
      } catch {
        console.error("[lumen] could not reach the server.");
        process.exit(1);
      }
      break;
    }

    case "fork": {
      const from = args.find((a) => !a.startsWith("--"));
      if (!from) {
        console.error("Usage: lumen fork <from> [--to <id>] [--title <t>]");
        process.exit(1);
      }
      try {
        const res = await fetch(`${baseUrl(args)}/api/fork`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            from,
            to: flag(args, "--to") ?? null,
            title: flag(args, "--title") ?? null,
          }),
        });
        const data: any = await res.json();
        if (data.ok) console.error(`[lumen] forked "${from}" → "${data.canvas}"`);
        else {
          console.error(`[lumen] error: ${data.error}`);
          process.exit(1);
        }
      } catch {
        console.error("[lumen] could not reach the server.");
        process.exit(1);
      }
      break;
    }

    case "prompt": {
      console.log(guide());
      break;
    }

    case "help":
    case "--help":
    case "-h":
    case undefined:
      console.log(HELP);
      break;

    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main();
