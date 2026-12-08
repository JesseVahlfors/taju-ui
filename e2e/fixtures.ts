import { expect, test as base, type BrowserContext } from "@playwright/test";
import { execFile, spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { promisify, stripVTControlCharacters } from "node:util";

const cli = fileURLToPath(new URL("../src/cli/taju.ts", import.meta.url));
const run = promisify(execFile);

type App = {
  url: string;
  workspace: string;
  command: (...args: string[]) => Promise<void>;
  stop: () => Promise<void>;
};

export const test = base.extend<{ app: App }>({
  // oxlint-disable-next-line eslint/no-empty-pattern -- Playwright requires a destructured fixture argument.
  app: async ({}, use, info) => {
    const workspace = info.outputPath("workspace");
    await mkdir(workspace, { recursive: true });
    const child = spawn(
      "bun",
      [cli, "serve", "--port", "0", "--host", "127.0.0.1", "--no-open"],
      {
        cwd: workspace,
        env: {
          ...process.env,
          TAJU_STATE: "0",
          TAJU_EDITOR: "none",
          TAJU_ALLOWED_HOSTS: "",
        },
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
      },
    );
    const closed = once(child, "close");
    const stop = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    };

    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const serverUrl = () =>
      /\[taju\] serving at (http:\/\/127\.0\.0\.1:\d+)[\r\n]/.exec(
        stripVTControlCharacters(stderr),
      )?.[1];
    const ready = expect
      .poll(serverUrl, {
        message: "TajuUI server should start on a loopback port",
        timeout: 10_000,
      })
      .toBeDefined();
    try {
      const url = await Promise.race([
        ready.then(() => serverUrl()!),
        closed.then(() => {
          throw new Error("TajuUI exited before serving");
        }),
      ]);
      await use({
        url,
        workspace,
        stop,
        command: async (...args) => {
          await run("bun", [cli, ...args, "--url", url], {
            cwd: workspace,
            timeout: 10_000,
            windowsHide: true,
          });
        },
      });
    } finally {
      await stop();
      if (stderr)
        await info.attach("TajuUI server", { body: stderr, contentType: "text/plain" });
    }
  },
});

/** Register the guards before creating a page. Omit origin to block all HTTP and WS. */
export async function watchTraffic(context: BrowserContext, origin?: string) {
  const allowedSocket = origin && origin.replace(/^http/, "ws") + "/ws";
  const unexpectedHttp = (url: URL) =>
    /^https?:$/.test(url.protocol) && url.origin !== origin;
  const attempts = new Set<string>();
  const errors: string[] = [];
  const sockets: string[] = [];
  const documents: string[] = [];
  await context.route(unexpectedHttp, async (route) => {
    attempts.add(route.request().url());
    await route.abort("blockedbyclient");
  });
  await context.routeWebSocket(
    (url) => url.href !== allowedSocket,
    async (socket) => {
      attempts.add(socket.url());
      await socket.close();
    },
  );
  context.on("request", (request) => {
    if (unexpectedHttp(new URL(request.url()))) attempts.add(request.url());
    if (request.isNavigationRequest()) documents.push(request.url());
  });
  context.on("requestfailed", (request) => {
    errors.push(request.url() + " " + request.failure()?.errorText);
  });
  context.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.status() + " " + response.url());
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("websocket", (socket) => {
    sockets.push(socket.url());
    socket.on("socketerror", (error) => errors.push(socket.url() + " " + error));
  });
  return {
    page,
    sockets,
    documents,
    expectQuiet() {
      expect([...attempts], "unexpected HTTP(S) or WebSocket attempts").toEqual([]);
      expect(errors, "browser, request and WebSocket errors").toEqual([]);
    },
  };
}
