import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  createServer,
  openBrowser,
  logInfo,
  DIST_DIR,
  type LumenServer,
} from "../server/app";
import { buildStandaloneHtml } from "../server/export";
import { guide } from "../lib/library";
import { validate } from "../lib/validate";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", ""]);

/**
 * Whether to push the human's messages straight into the agent's session as
 * MCP channel events.
 *
 * A channel injects text into Claude's context without the agent asking for it,
 * so whoever can reach the Ask bar can put words in front of the agent. That is
 * fine when the browser is on this machine; it is a prompt-injection vector the
 * moment lumen is bound to a public interface with `--host`. Default on for a
 * localhost bind, off otherwise, and `LUMEN_CHANNEL` overrides either way.
 */
export function channelEnabled(
  host: string | undefined,
  env: string | undefined,
): boolean {
  if (env === "0" || env === "off") return false;
  if (env === "1" || env === "on") return true;
  return LOCAL_HOSTS.has(host ?? "");
}

export async function runMcp(opts: { host?: string } = {}) {
  const port = Number(process.env.LUMEN_PORT ?? 4123);
  const host = opts.host ?? process.env.LUMEN_HOST;
  const app: LumenServer = createServer({ port, host });
  logInfo(`web UI at ${app.url} — open it to watch renders live`);
  if (process.env.LUMEN_OPEN === "1") openBrowser(app.url);

  let opened = false;
  const useChannel = channelEnabled(host, process.env.LUMEN_CHANNEL);

  const server = new Server(
    { name: "lumen", version: "0.1.0" },
    {
      capabilities: {
        tools: {},
        // Declaring this makes Claude Code register a notification listener, so
        // lumen can deliver a message instead of waiting to be asked for one.
        // Harmless on clients that do not implement channels.
        ...(useChannel ? { experimental: { "claude/channel": {} } } : {}),
      },
      instructions: useChannel
        ? 'Messages the human types in the lumen browser arrive as <channel source="lumen" ...> ' +
          "events, with the canvas and, for a comment, the part id they target. " +
          "Answer with reply_feedback, passing the message_id from the tag as reply_to, " +
          "and/or update the view with render_ui. Call await_feedback if you want to block " +
          "and wait for the next message rather than acting on this one."
        : undefined,
    },
  );

  // Push each of the human's messages into the session. They stay in the
  // pending queue as well, so await_feedback remains the way to read them with
  // their ids — the channel event is the doorbell, not the delivery.
  if (useChannel) {
    logInfo("channel push enabled — the agent hears feedback without polling");
    app.onUserFeedback((item) => {
      const where =
        item.kind === "comment" && item.statementId
          ? `comment on part "${item.statementId}"`
          : item.kind === "submit"
            ? "form submission"
            : "question";
      void server
        .notification({
          method: "notifications/claude/channel",
          params: {
            content:
              `The human sent you a ${where} in the lumen canvas:\n\n${item.text}` +
              (item.data ? `\n\ndata: ${JSON.stringify(item.data)}` : ""),
            // Keys must be identifiers — hyphens are silently dropped.
            meta: {
              canvas: item.canvasId,
              kind: item.kind,
              message_id: item.id,
              ...(item.statementId ? { part: item.statementId } : {}),
            },
          },
        })
        .catch((e: Error) => logInfo("channel notify failed:", e.message));
    });
  }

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
          "branching from a comment. After rendering, the user can ask a question or comment " +
          "on a part of the view — call await_feedback to receive those replies. " +
          "To ask the human for a decision or some input, render a `Choice` or a `Form` of " +
          "fields rather than asking in prose: their answers come back through await_feedback " +
          "as structured data.",
        inputSchema: {
          type: "object",
          properties: {
            ui: {
              type: "string",
              description:
                "A complete OpenUI Lang program, e.g.\nroot = Page(\"Report\", [s])\ns = Stat(\"Revenue\", \"$1.2M\", \"+12%\", \"up\")",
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
                "Optional id/name for the new canvas. If omitted, one is derived (e.g. \"main-2\").",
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
              description: "Where to write the file, e.g. \"./report.html\".",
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
      {
        name: "await_feedback",
        description:
          "Wait for the human to reply from the browser and return their messages. " +
          "They can ask an overall question about the view, leave a comment on a " +
          "specific part (identified by its statement id), or submit a Form/Choice you " +
          "rendered — a submission arrives with a `data` object holding the exact field " +
          "values, keyed by each field's `name`. Call this after render_ui " +
          "when you want to act on the user's response — it blocks until they reply " +
          "or the timeout elapses. Returns immediately if messages are already pending. " +
          "Each message includes a `message_id`; pass it to reply_feedback to answer " +
          "the human in the same thread (the comment popover / Ask log in the browser).",
        inputSchema: {
          type: "object",
          properties: {
            timeout_seconds: {
              type: "number",
              description:
                "How long to wait for a reply before returning empty (default 300, max 3600).",
            },
          },
        },
      },
      {
        name: "reply_feedback",
        description:
          "Reply to the human in the browser, in words, without re-rendering. Use this " +
          "to answer an overall question or respond to a comment — your reply appears as " +
          "an agent turn (🤖) in the same thread: the comment's popover for a comment, or " +
          "the Ask conversation log for an overall question. Pass the `message_id` you got " +
          "from await_feedback as `reply_to` so it threads under the right message. When " +
          "you ALSO change the view via render_ui, the browser automatically shows the " +
          "before→after diff of each changed part — so reply with the reasoning, not the raw diff.",
        inputSchema: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "Your reply to the human, in natural language.",
            },
            reply_to: {
              type: "string",
              description:
                "The `message_id` from await_feedback this answers. Threads the reply under " +
                "that message; for a comment it also inherits the part it targets.",
            },
            statement_id: {
              type: "string",
              description:
                "Optional: thread the reply under a specific part by its statement id " +
                "(alternative to reply_to when answering a comment on a part).",
            },
          },
          required: ["text"],
        },
      },
    ],
  }));

  /**
   * lumen has no way to push a message to the agent: the human's questions sit
   * in a queue until the agent happens to call await_feedback. If the agent's
   * turn has ended, that never happens and the question is silently lost. So
   * every other tool result carries the unread count — whatever the agent does
   * next, it finds out someone is waiting.
   */
  function withUnread(toolName: string, result: any) {
    const n = app.pendingFeedback();
    if (!n || toolName === "await_feedback") return result;
    const plural = n === 1 ? "message" : "messages";
    result.content = [
      ...(result.content ?? []),
      {
        type: "text",
        text:
          `\n⚠️ ${n} unread ${plural} from the human ${n === 1 ? "is" : "are"} waiting. ` +
          "Call await_feedback now to read and answer — lumen cannot deliver them to you on its own.",
      },
    ];
    return result;
  }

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
        content: [
          { type: "text", text: `Cleared the ${canvas ?? "main"} canvas.` },
        ],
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
                  : "It is the OpenUI Lang source; `lumen render` will replay it."),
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

    if (name === "await_feedback") {
      const raw = Number((args as any)?.timeout_seconds ?? 300);
      const secs = Math.max(1, Math.min(3600, Number.isFinite(raw) ? raw : 300));
      const items = await app.waitForFeedback(secs * 1000);
      if (!items.length) {
        return {
          content: [
            {
              type: "text",
              text: `No feedback within ${secs}s. Call await_feedback again to keep waiting, or continue.`,
            },
          ],
        };
      }
      const lines = items.map((f) => {
        const part =
          f.kind === "submit"
            ? `form/choice submission${f.statementId ? ` from part "${f.statementId}"` : ""}`
            : f.kind === "comment" && f.label
              ? `comment on part "${f.statementId}" — ${f.label}`
              : f.kind === "comment" && f.statementId
                ? `comment on part "${f.statementId}"`
                : "overall question";
        const where = ` (${part}, canvas "${f.canvasId}")`;
        // A submit's payload is the point of the message — hand the agent the
        // exact field values rather than the prose summary.
        const data = f.data ? `\n    data: ${JSON.stringify(f.data)}` : "";
        // Surface explicit threading: if this follows up on one of the agent's
        // own replies, quote what it is answering so the agent keeps context.
        const parent = f.replyTo ? app.getFeedback(f.replyTo) : undefined;
        const follow =
          parent && parent.author === "agent"
            ? `\n    ↪ following up on your reply: "${parent.text}"`
            : "";
        return `- [${f.id}] ${f.text}${where}${data}${follow}`;
      });
      return {
        content: [
          {
            type: "text",
            text:
              `The user sent ${items.length} message(s):\n${lines.join("\n")}\n\n` +
              "Reply in words with reply_feedback (pass the [message_id] as reply_to), " +
              "and/or update the view with render_ui — changed parts show a before→after diff automatically.",
          },
        ],
      };
    }

    if (name === "reply_feedback") {
      const text = String((args as any)?.text ?? "").trim();
      if (!text) {
        return {
          isError: true,
          content: [{ type: "text", text: "Error: `text` is empty." }],
        };
      }
      const replyTo = (args as any)?.reply_to
        ? String((args as any).reply_to)
        : null;
      const target = replyTo ? app.getFeedback(replyTo) : undefined;
      const explicitSid = (args as any)?.statement_id
        ? String((args as any).statement_id)
        : null;
      // Only a comment anchors a reply to a part; a submit is page-level.
      const statementId =
        explicitSid ?? (target?.kind === "comment" ? target.statementId : null);
      const item = app.addReply({
        kind: statementId ? "comment" : "question",
        text,
        canvasId: target?.canvasId ?? null,
        statementId,
        label: target?.label ?? null,
        seq: target?.seq ?? app.current(target?.canvasId)?.seq ?? null,
        replyTo,
      });
      const where = statementId
        ? `the thread on part "${statementId}"`
        : "the Ask conversation log";
      return {
        content: [
          {
            type: "text",
            text: `Replied (${item.id}) — your message appears in ${where} in the browser.`,
          },
        ],
      };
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
      const { doc, canvasId } = app.render(ui, title, canvasArg);
      if (!opened) {
        opened = true;
        if (process.env.LUMEN_OPEN !== "0") openBrowser(app.url);
      }
      const warnings = validate(ui);
      let text = `Rendered (seq ${doc.seq}) on canvas "${canvasId}" at ${app.url} — the browser view updated live.`;
      // A form or a choice is a question. Ending the turn here would leave the
      // human clicking a button nobody is listening for.
      if (/\b(Form|Choice)\s*\(/.test(ui)) {
        text +=
          "\n\nThis view asks the human for input. Call await_feedback now — their answers " +
          "only reach you while you are waiting on it.";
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

  server.setRequestHandler(CallToolRequestSchema, async (req) =>
    withUnread(req.params.name, await handleTool(req)),
  );

  await server.connect(new StdioServerTransport());
  logInfo("MCP server ready on stdio");
}
