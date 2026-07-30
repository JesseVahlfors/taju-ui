import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, type LumenServer } from "../src/server/app";

let app: LumenServer;
beforeEach(() => {
  app = createServer({ port: 0, statePath: null });
  app.render('root = Page("q", [c])\nc = Choice([o], "Ship?", "approved")', null, null);
});
afterEach(() => app.stop());

const submit = async (body: unknown) => {
  const res = await fetch(`${app.url}/api/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as any;
};

describe("await_input", () => {
  test("resolves with the answer the human submitted", async () => {
    const waiting = app.awaitInput("main", 5000);
    await submit({ canvas: "main", data: { approved: "true" }, summary: 'Chose "Deploy"' });
    const answer = await waiting;
    expect(answer?.data).toEqual({ approved: "true" });
    expect(answer?.summary).toBe('Chose "Deploy"');
    expect(answer?.canvasId).toBe("main");
  });

  // An agent parked forever on a question the human never saw is worse than one
  // that gives up and says so.
  test("gives up after the timeout instead of hanging", async () => {
    expect(await app.awaitInput("main", 30)).toBeNull();
  });

  test("a timed-out wait no longer takes an answer meant for a later one", async () => {
    expect(await app.awaitInput("main", 30)).toBeNull();
    const late = await submit({ canvas: "main", data: { approved: "true" } });
    expect(late.delivered).toBe(false);
  });

  test("reports whether anyone was actually waiting", async () => {
    expect((await submit({ canvas: "main", data: { a: 1 } })).delivered).toBe(false);
    const waiting = app.awaitInput("main", 5000);
    expect((await submit({ canvas: "main", data: { a: 1 } })).delivered).toBe(true);
    await waiting;
  });

  test("a wait on one canvas is not satisfied by an answer on another", async () => {
    app.render('root = Page("other")', null, "side");
    const waiting = app.awaitInput("side", 5000);
    expect((await submit({ canvas: "main", data: { a: 1 } })).delivered).toBe(false);
    await submit({ canvas: "side", data: { a: 2 } });
    expect((await waiting)?.data).toEqual({ a: 2 });
  });

  // The browser only posts submissions while a wait is live, and it learns that
  // from this list.
  test("publishes which canvases are being waited on", async () => {
    expect(app.awaiting()).toEqual([]);
    const waiting = app.awaitInput("main", 5000);
    expect(app.awaiting()).toEqual(["main"]);
    await submit({ canvas: "main", data: {} });
    await waiting;
    expect(app.awaiting()).toEqual([]);
  });

  test("two waits on one canvas are answered oldest first", async () => {
    const first = app.awaitInput("main", 5000);
    const second = app.awaitInput("main", 5000);
    await submit({ canvas: "main", data: { n: 1 } });
    await submit({ canvas: "main", data: { n: 2 } });
    expect((await first)?.data).toEqual({ n: 1 });
    expect((await second)?.data).toEqual({ n: 2 });
  });

  // stop() must not leave a timer holding the process open.
  test("stopping the server releases anyone still waiting", async () => {
    const waiting = app.awaitInput("main", 60_000);
    app.stop();
    expect(await waiting).toBeNull();
  });
});
