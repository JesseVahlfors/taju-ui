#!/usr/bin/env bun
import { createServer, openBrowser } from "../server/app";
import { guide } from "../lib/library";
import { runMcp } from "../mcp/mcp";
import { runSetup, setupReport } from "./setup";

const HELP = `lumen — a live canvas for agent-described rich UI

Usage:
  lumen setup [--user] [--port <n>] [--dry-run]       Register lumen with Claude Code so it starts automatically
  lumen serve [--port <n>] [--host <h>] [--no-open]   Start the web UI server (for CLI-driven rendering)
  lumen mcp   [--port <n>] [--host <h>]               Run as an MCP server over stdio (for coding agents)
  lumen render <file|-> [--title <t>] [--canvas <id>]   Send an OpenUI Lang doc ('-' = stdin)
  lumen canvases                         List open canvases (browser tabs)
  lumen fork <from> [--to <id>] [--title <t>]   Branch a canvas into a new one
  lumen export [canvas] [--format html|oui] [--out <file>]   Save a canvas (standalone HTML, or its source)
  lumen clear [--canvas <id>]            Clear a canvas's view (default 'main')
  lumen feedback [--wait <secs>]         Drain pending user questions/comments ('--wait' long-polls)
  lumen reply <text> [--to <id>] [--on <part>]   Reply to the human (threads under a comment/question)
  lumen prompt                           Print the OpenUI Lang guide + component catalog
  lumen help                             Show this help

Env:
  LUMEN_PORT   Port to bind / target (default 4123)
  LUMEN_OPEN   '0' to never auto-open a browser, '1' to force it
  LUMEN_STATE  Where to persist canvases + threads (default ~/.lumen/state.json; '0' disables)
  LUMEN_CHANNEL  Push feedback into the agent's session ('1' on, '0' off; default: on for localhost)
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

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  switch (cmd) {
    case "setup": {
      const scope = has(args, "--user") ? "user" : "project";
      const dryRun = has(args, "--dry-run");
      try {
        const result = runSetup({ scope, port: port(args), dryRun });
        console.error(setupReport(result, dryRun));
      } catch (e) {
        console.error(`[lumen] ${(e as Error).message}`);
        process.exit(1);
      }
      break;
    }

    case "serve": {
      const app = createServer({ port: port(args), host: flag(args, "--host") });
      console.error(`[lumen] serving at ${app.url}`);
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
      const ui =
        src === "-"
          ? await Bun.stdin.text()
          : await Bun.file(src).text();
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
        } else {
          console.error(`[lumen] error: ${data.error}`);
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

    case "feedback": {
      const wait = flag(args, "--wait");
      const q = wait ? `?wait=${Number(wait)}` : "";
      try {
        const res = await fetch(`${baseUrl(args)}/api/feedback/pending${q}`);
        const data: any = await res.json();
        const items = data.items ?? [];
        if (!items.length) {
          console.error("[lumen] no pending feedback");
        } else {
          for (const f of items) {
            const where =
              f.kind === "comment" ? ` [on ${f.statementId ?? "?"}]` : " [question]";
            console.log(`${f.id}${where} ${f.text}`);
          }
        }
      } catch {
        console.error("[lumen] could not reach the server.");
        process.exit(1);
      }
      break;
    }

    case "reply": {
      const text = args.find((a) => !a.startsWith("--"));
      if (!text) {
        console.error("Usage: lumen reply <text> [--to <message-id>] [--on <part-id>]");
        process.exit(1);
      }
      try {
        const res = await fetch(`${baseUrl(args)}/api/reply`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text,
            replyTo: flag(args, "--to") ?? null,
            statementId: flag(args, "--on") ?? null,
          }),
        });
        const data: any = await res.json();
        if (data.ok) console.error(`[lumen] replied (${data.id})`);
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
