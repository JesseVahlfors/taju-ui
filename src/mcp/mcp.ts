import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  createServer,
  DEFAULT_PORT,
  openBrowser,
  logInfo,
  DIST_DIR,
  type LumenServer,
} from "../server/app";
import { buildStandaloneHtml } from "../server/export";
import { serverInstructions } from "../lib/instructions";
import { guide } from "../lib/library";
import { check } from "../lib/validate";
import { mergeProgram } from "../lib/patch";

export async function runMcp(opts: { host?: string } = {}) {
  const port = Number(process.env.TAJU_PORT ?? DEFAULT_PORT);
  // No --host on the command line when a client spawns us; createServer falls
  // back to TAJU_HOST, which is what `taju setup --host` writes into the entry.
  const host = opts.host;
  let app: LumenServer;
  try {
    app = createServer({ port, host });
  } catch (e) {
    if ((e as { code?: string }).code === "EADDRINUSE") {
      logInfo(
        `port ${port} is already in use — probably another TajuUI instance (or an old one still running). ` +
          `Stop it or set TAJU_PORT to a free port.`,
      );
      process.exit(1);
    }
    throw e;
  }
  logInfo(`web UI at ${app.url} — open it to watch renders live`);
  for (const u of app.lan) logInfo(`also reachable at ${u}`);
  if (process.env.TAJU_OPEN === "1") openBrowser(app.url);

  let opened = false;

  const server = new Server(
    { name: "tajuui", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      // This is where TajuUI tells the agent to reach for the canvas instead of
      // narrating into the terminal.
      instructions: serverInstructions({ url: app.url }),
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "render_ui",
        description:
          "Render a rich UI in the user's browser by describing it in OpenUI Lang. " +
          "Call get_ui_guide FIRST if you don't know the syntax and component list. " +
          "The whole `ui` argument must be a valid OpenUI Lang program that defines `root`. " +
          "Each render replaces the current view of its canvas live at " +
          `${app.url}. ` +
          'Renders go to the "main" canvas unless you pass a `canvas` name — use ' +
          "multiple canvases (browser tabs) to keep alternatives side by side, e.g. when " +
          "branching from a comment. In the browser the user can comment on any part of " +
          "the view — or on a passage of text inside one, quoted back to you — and fill " +
          "in any Form/Choice you rendered; TajuUI collects it all and the user pastes it " +
          "to you as a single feedback message that names each part by its statement id.",
        inputSchema: {
          type: "object",
          properties: {
            ui: {
              type: "string",
              description:
                'A complete OpenUI Lang program, e.g.\nroot = Page("Report", [s])\ns = Stat("Revenue", "$1.2M", "+12%", "up")',
            },
            title: {
              type: "string",
              description: "Optional short label for this render (shown in history).",
            },
            canvas: {
              type: "string",
              description:
                'Which canvas (browser tab) to render to. Defaults to "main". ' +
                "An unknown name creates a new canvas. Use fork_canvas to branch an " +
                "existing view into a new canvas instead of starting blank.",
            },
          },
          required: ["ui"],
        },
      },
      {
        name: "patch_ui",
        description:
          "Update named statements of a canvas's current view without re-sending the whole " +
          "program. `ui` is an OpenUI Lang fragment holding only the statements that " +
          "changed — same syntax, same ids. Statements you name are replaced; ones you " +
          "introduce are appended; everything else is left alone. Use it to keep a long " +
          "job's view live (Spinner, Steps, Progress, a Terminal filling up) instead of " +
          "rendering once and going quiet. A patch updates the current render in place " +
          "rather than adding a history entry, so ticking a progress bar does not bury " +
          "the renders before it. Requires an existing render on that canvas.",
        inputSchema: {
          type: "object",
          properties: {
            ui: {
              type: "string",
              description:
                'The statements to change, one per line, e.g.\nbar = Progress(70, "7/10 tests")\nnote = Text("2 failing")',
            },
            canvas: {
              type: "string",
              description: 'Which canvas to patch. Defaults to "main".',
            },
            title: {
              type: "string",
              description:
                "Optional new label for the render (keeps the old one if omitted).",
            },
          },
          required: ["ui"],
        },
      },
      {
        name: "await_input",
        description:
          "Block until the human submits a Form, Choice or Review on a canvas, and return " +
          "their answer as data. Use it when you genuinely cannot continue without the " +
          "answer — an approval gate before a destructive step, a decision that changes " +
          "what you do next. Render the question first with render_ui, then call this. " +
          "While you wait, the browser tells the human you are waiting and sends their " +
          "answer straight back, so they do not have to copy anything. The wait is always " +
          "bounded: on timeout it returns nothing and you should carry on (or ask again in " +
          "the chat) rather than retrying blindly. Everything else — comments, and answers " +
          "given when you are not waiting — still reaches you only via the feedback the " +
          "human pastes.",
        inputSchema: {
          type: "object",
          properties: {
            canvas: {
              type: "string",
              description: 'Which canvas to wait on. Defaults to "main".',
            },
            timeout_seconds: {
              type: "number",
              description:
                "How long to wait before giving up. Default 300, maximum 1800. Keep it " +
                "shorter than your client's own tool timeout.",
            },
          },
        },
      },
      {
        name: "fork_canvas",
        description:
          "Branch a canvas into a new one, seeded with the source canvas's current view. " +
          "Use this to explore an alternative without losing the original — e.g. a user " +
          "comments on a part and you want to try a variant. Both canvases then live as " +
          "tabs in the browser. Follow up with render_ui (canvas = the new id) to change it.",
        inputSchema: {
          type: "object",
          properties: {
            from: {
              type: "string",
              description: 'The canvas to branch from. Defaults to "main".',
            },
            to: {
              type: "string",
              description:
                'Optional id/name for the new canvas. If omitted, one is derived (e.g. "main-2").',
            },
            title: {
              type: "string",
              description: "Optional display label for the new canvas tab.",
            },
          },
        },
      },
      {
        name: "list_canvases",
        description:
          "List the open canvases (browser tabs) with their ids, titles, latest render, " +
          "and where each was forked from. Use it to see what's on screen before rendering.",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "close_canvas",
        description: "Close a canvas (browser tab) and discard its view.",
        inputSchema: {
          type: "object",
          properties: {
            canvas: { type: "string", description: "The canvas id to close." },
          },
          required: ["canvas"],
        },
      },
      {
        name: "export_canvas",
        description:
          "Save a canvas's current view to a file the human can keep or share. " +
          '"html" writes a self-contained page (styles and script inlined) that opens ' +
          'from disk with no server and is read-only; "oui" writes the OpenUI Lang ' +
          "source. Use it when the user asks to save, download, share or keep a view.",
        inputSchema: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: 'Where to write the file, e.g. "./report.html".',
            },
            canvas: {
              type: "string",
              description: 'Which canvas to export. Defaults to "main".',
            },
            format: {
              type: "string",
              enum: ["html", "oui"],
              description: 'Default "html".',
            },
          },
          required: ["path"],
        },
      },
      {
        name: "get_ui_guide",
        description:
          "Return the OpenUI Lang syntax rules and the full catalog of available components with their signatures. Read this before calling render_ui the first time.",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "clear_ui",
        description: "Clear the current view in the browser.",
        inputSchema: {
          type: "object",
          properties: {
            canvas: {
              type: "string",
              description: 'Which canvas to clear. Defaults to "main".',
            },
          },
        },
      },
    ],
  }));

  const handleTool = async (req: {
    params: { name: string; arguments?: unknown };
  }): Promise<any> => {
    const { name, arguments: args } = req.params;

    if (name === "get_ui_guide") {
      return { content: [{ type: "text", text: guide() }] };
    }

    if (name === "clear_ui") {
      const canvas = (args as any)?.canvas ? String((args as any).canvas) : null;
      app.clear(canvas);
      return {
        content: [{ type: "text", text: `Cleared the ${canvas ?? "main"} canvas.` }],
      };
    }

    if (name === "list_canvases") {
      const list = app.listCanvases();
      if (!list.length) {
        return {
          content: [
            { type: "text", text: "No canvases yet. Call render_ui to create one." },
          ],
        };
      }
      const lines = list.map((c) => {
        const from = c.forkedFrom ? `, forked from "${c.forkedFrom}"` : "";
        const cur = c.current
          ? `seq ${c.current.seq}${c.current.title ? ` — ${c.current.title}` : ""}`
          : "empty";
        return `- "${c.id}" (${c.title})${from} — ${cur}`;
      });
      return {
        content: [
          { type: "text", text: `${list.length} canvas(es):\n${lines.join("\n")}` },
        ],
      };
    }

    if (name === "fork_canvas") {
      const from = (args as any)?.from ? String((args as any).from) : "main";
      const to = (args as any)?.to ? String((args as any).to) : null;
      const title = (args as any)?.title ? String((args as any).title) : null;
      try {
        const canvas = app.fork(from, to, title);
        return {
          content: [
            {
              type: "text",
              text:
                `Forked "${from}" → new canvas "${canvas.id}" (a new tab at ${app.url}). ` +
                `Render to it with render_ui using canvas: "${canvas.id}".`,
            },
          ],
        };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: `Error: ${(e as Error).message}` }],
        };
      }
    }

    if (name === "close_canvas") {
      const canvas = String((args as any)?.canvas ?? "");
      if (!canvas) {
        return {
          isError: true,
          content: [{ type: "text", text: "Error: `canvas` is required." }],
        };
      }
      const ok = app.closeCanvas(canvas);
      return {
        content: [
          {
            type: "text",
            text: ok ? `Closed canvas "${canvas}".` : `No such canvas: "${canvas}".`,
          },
        ],
      };
    }

    if (name === "export_canvas") {
      const path = String((args as any)?.path ?? "").trim();
      if (!path) {
        return {
          isError: true,
          content: [{ type: "text", text: "Error: `path` is required." }],
        };
      }
      const canvasId = (args as any)?.canvas ? String((args as any).canvas) : "main";
      const format = (args as any)?.format === "oui" ? "oui" : "html";
      const canvas = app.listCanvases().find((c) => c.id === canvasId);
      if (!canvas?.current) {
        return {
          isError: true,
          content: [
            { type: "text", text: `Error: canvas "${canvasId}" has nothing to export.` },
          ],
        };
      }
      try {
        const body =
          format === "oui"
            ? canvas.current.ui
            : buildStandaloneHtml(DIST_DIR, canvas.current, canvas.title);
        await Bun.write(path, body);
        return {
          content: [
            {
              type: "text",
              text:
                `Exported canvas "${canvasId}" to ${path} (${format}). ` +
                (format === "html"
                  ? "It is a self-contained page — it opens from disk with no server."
                  : "It is the OpenUI Lang source; `taju render` will replay it."),
            },
          ],
        };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: `Error: ${(e as Error).message}` }],
        };
      }
    }

    if (name === "await_input") {
      const canvasArg = (args as any)?.canvas ? String((args as any).canvas) : null;
      const canvasId = canvasArg?.trim() || "main";
      const asked = Number((args as any)?.timeout_seconds ?? 300);
      const seconds = Math.min(1800, Math.max(5, Number.isFinite(asked) ? asked : 300));
      if (!app.current(canvasId)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Error: canvas "${canvasId}" has nothing on it. Render the question with render_ui first, then wait for the answer.`,
            },
          ],
        };
      }
      const sub = await app.awaitInput(canvasId, seconds * 1000);
      if (!sub) {
        return {
          content: [
            {
              type: "text",
              text:
                `No answer after ${seconds}s on canvas "${canvasId}". The view is still up — ` +
                "ask the human in the chat instead of waiting again, in case they never saw it.",
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text:
              `The human answered on canvas "${canvasId}"` +
              (sub.statementId ? ` (part \`${sub.statementId}\`)` : "") +
              `: ${sub.summary}\n\ndata: ${JSON.stringify(sub.data)}`,
          },
        ],
      };
    }

    if (name === "patch_ui") {
      const ui = String((args as any)?.ui ?? "");
      if (!ui.trim()) {
        return {
          isError: true,
          content: [{ type: "text", text: "Error: `ui` is empty." }],
        };
      }
      const canvasArg = (args as any)?.canvas ? String((args as any).canvas) : null;
      const canvasId = canvasArg?.trim() || "main";
      const current = app.current(canvasId);
      if (!current) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Error: canvas "${canvasId}" has nothing to patch. Call render_ui first.`,
            },
          ],
        };
      }
      // A fragment only means something merged into the view it lands in, so
      // validate the merged program — never the patch on its own.
      const merged = mergeProgram(current.ui, ui);
      const { fatal, warnings } = check(merged.ui);
      if (fatal) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Error: ${fatal}\n\nNothing changed — the canvas kept its current view.`,
            },
          ],
        };
      }
      const result = app.patch(ui, canvasId, (args as any)?.title ?? null)!;
      const changed = [
        result.replaced.length ? `replaced ${result.replaced.join(", ")}` : null,
        result.added.length ? `added ${result.added.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join("; ");
      let text = `Patched canvas "${result.canvasId}" (seq ${result.doc.seq}) — ${changed || "nothing matched"}.`;
      if (!result.replaced.length && !result.added.length) {
        text +=
          "\n\nThe fragment defined no statements — each line must read `id = Component(...)`.";
      }
      if (warnings.length) {
        text += `\n\nValidation warnings:\n- ${warnings.join("\n- ")}`;
      }
      return { content: [{ type: "text", text }] };
    }

    if (name === "render_ui") {
      const ui = String((args as any)?.ui ?? "");
      const title = (args as any)?.title ?? null;
      if (!ui.trim()) {
        return {
          isError: true,
          content: [{ type: "text", text: "Error: `ui` is empty." }],
        };
      }
      const canvasArg = (args as any)?.canvas ? String((args as any).canvas) : null;
      // Refuse programs with no usable root before touching the canvas — they
      // would blank the view and pollute the history with junk renders.
      const { fatal, warnings } = check(ui);
      if (fatal) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                `Error: ${fatal}\n\nNothing was rendered — the canvas kept its previous view.` +
                (warnings.length ? `\n\nAlso:\n- ${warnings.join("\n- ")}` : ""),
            },
          ],
        };
      }
      const { doc, canvasId } = app.render(ui, title, canvasArg);
      if (!opened) {
        opened = true;
        if (process.env.TAJU_OPEN !== "0") openBrowser(app.url);
      }
      let text = `Rendered (seq ${doc.seq}) on canvas "${canvasId}" at ${app.url} — the browser view updated live.`;
      // A form or a choice is a question: end the turn and say where the answer
      // comes from, or the human fills a form nobody asked to see back.
      if (/\b(Form|Choice)\s*\(/.test(ui)) {
        text +=
          "\n\nThis view asks the human for input. End your turn and tell them to answer " +
          "in the browser and paste the copied feedback back to you (they can also just " +
          "answer in the chat).";
      }
      if (warnings.length) {
        text +=
          "\n\nValidation warnings (the view still rendered what it could — fix these for a clean result):\n- " +
          warnings.join("\n- ");
      }
      return { content: [{ type: "text", text }] };
    }

    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
    };
  };

  server.setRequestHandler(CallToolRequestSchema, handleTool);

  await server.connect(new StdioServerTransport());
  logInfo("MCP server ready on stdio");
}
