import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, DEFAULT_CANVAS, type LumenServer } from "../src/server/app";

let app: LumenServer;

// Port 0 lets the OS pick a free port, so tests never collide with a running
// lumen; statePath null keeps them off the developer's real ~/.lumen/state.json.
beforeEach(() => {
  app = createServer({ port: 0, statePath: null });
});
afterEach(() => app.stop());

describe("canvases", () => {
  test("render creates the default canvas and becomes its current view", () => {
    const { doc, canvasId } = app.render("root = Page()", "first", null);
    expect(canvasId).toBe(DEFAULT_CANVAS);
    expect(app.current()).toEqual(doc);
    expect(app.listCanvases()).toHaveLength(1);
  });

  test("an unknown canvas name creates a new canvas", () => {
    app.render("root = Page()", null, null);
    app.render("root = Card()", null, "scratch");
    expect(app.listCanvases().map((c) => c.id)).toEqual([DEFAULT_CANVAS, "scratch"]);
    expect(app.current("scratch")?.ui).toBe("root = Card()");
    expect(app.current()?.ui).toBe("root = Page()");
  });

  test("seq is global and monotonic across canvases", () => {
    const a = app.render("root = Page()", null, null).doc;
    const b = app.render("root = Page()", null, "other").doc;
    expect(b.seq).toBe(a.seq + 1);
  });

  test("history keeps past renders newest-first", () => {
    app.render("one", null, null);
    app.render("two", null, null);
    expect(app.listCanvases()[0]!.history.map((d) => d.ui)).toEqual(["two", "one"]);
  });

  test("fork seeds the new canvas with the source's current view", () => {
    app.render("root = Page()", "orig", null);
    const forked = app.fork(DEFAULT_CANVAS, null, null);
    expect(forked.id).toBe("main-2");
    expect(forked.forkedFrom).toBe(DEFAULT_CANVAS);
    expect(forked.current?.ui).toBe("root = Page()");
    // A fork is a copy, not an alias: rendering into it leaves the source alone.
    app.render("root = Card()", null, forked.id);
    expect(app.current()?.ui).toBe("root = Page()");
  });

  test("fork rejects an unknown source and a colliding target", () => {
    expect(() => app.fork("ghost", null, null)).toThrow(/No such canvas/);
    app.render("root = Page()", null, null);
    app.render("root = Page()", null, "taken");
    expect(() => app.fork(DEFAULT_CANVAS, "taken", null)).toThrow(/already exists/);
  });

  test("clear empties the current view but keeps history", () => {
    app.render("root = Page()", null, null);
    app.clear(null);
    expect(app.current()).toBeNull();
    expect(app.listCanvases()[0]!.history).toHaveLength(1);
  });

  test("closeCanvas removes it and reports whether it existed", () => {
    app.render("root = Page()", null, "tmp");
    expect(app.closeCanvas("tmp")).toBe(true);
    expect(app.closeCanvas("tmp")).toBe(false);
    expect(app.listCanvases()).toHaveLength(0);
  });
});

describe("feedback", () => {
  test("user messages are handed to the agent exactly once", async () => {
    app.addFeedback({ kind: "question", text: "why?" });
    const first = await app.waitForFeedback(10);
    expect(first.map((f) => f.text)).toEqual(["why?"]);
    expect(app.pendingFeedback()).toBe(0);
    expect(await app.waitForFeedback(10)).toEqual([]);
  });

  test("agent replies are never fed back to the agent", async () => {
    const q = app.addFeedback({ kind: "question", text: "why?" });
    await app.waitForFeedback(10);
    app.addReply({ kind: "question", text: "because", replyTo: q.id });
    expect(app.pendingFeedback()).toBe(0);
    expect(await app.waitForFeedback(10)).toEqual([]);
  });

  test("a comment carries its part and canvas", () => {
    const item = app.addFeedback({
      kind: "comment",
      text: "make this blue",
      statementId: "kpis",
      label: "kpis · Grid",
      canvasId: "scratch",
    });
    expect(item.statementId).toBe("kpis");
    expect(item.canvasId).toBe("scratch");
    expect(app.getFeedback(item.id)).toEqual(item);
  });

  test("a message defaults to the default canvas", () => {
    expect(app.addFeedback({ kind: "question", text: "hi" }).canvasId).toBe(DEFAULT_CANVAS);
  });

  test("waitForFeedback resolves as soon as a message arrives", async () => {
    const pending = app.waitForFeedback(5_000);
    app.addFeedback({ kind: "question", text: "late" });
    expect((await pending).map((f) => f.text)).toEqual(["late"]);
  });

  test("waitForFeedback resolves empty when it times out", async () => {
    expect(await app.waitForFeedback(20)).toEqual([]);
  });
});

// lumen cannot push to the agent, so the browser has to be told whether anyone
// is actually on the other end of the Ask bar.
describe("presence", () => {
  test("nobody is listening until the agent calls await_feedback", async () => {
    expect(app.isListening()).toBe(false);
    const pending = app.waitForFeedback(5_000);
    expect(app.isListening()).toBe(true);
    app.addFeedback({ kind: "question", text: "hi" });
    await pending;
    expect(app.isListening()).toBe(false);
  });

  test("listening ends when the wait times out", async () => {
    const pending = app.waitForFeedback(20);
    expect(app.isListening()).toBe(true);
    await pending;
    expect(app.isListening()).toBe(false);
  });

  test("a message sent to nobody is queued, not lost", async () => {
    app.addFeedback({ kind: "question", text: "anyone there?" });
    expect(app.isListening()).toBe(false);
    expect(app.pendingFeedback()).toBe(1);
    // It is still there whenever the agent gets around to asking.
    const items = await app.waitForFeedback(10);
    expect(items.map((f) => f.text)).toEqual(["anyone there?"]);
    expect(app.pendingFeedback()).toBe(0);
  });

  test("/api/state reports presence for a browser that just connected", async () => {
    app.addFeedback({ kind: "question", text: "queued" });
    const state = (await (await fetch(`${app.url}/api/state`)).json()) as {
      listening: boolean;
      pending: number;
    };
    expect(state).toMatchObject({ listening: false, pending: 1 });
  });

  test("an agent reply is not something the agent is waiting to read", () => {
    app.addReply({ kind: "question", text: "from the agent" });
    expect(app.pendingFeedback()).toBe(0);
  });

  test("touchAgent stamps lastActiveTs, surfaced in /api/state", async () => {
    const before = (await (await fetch(`${app.url}/api/state`)).json()) as {
      lastActiveTs: number | null;
    };
    // Fresh session: the agent has done nothing, so it reads as idle.
    expect(before.lastActiveTs).toBeNull();

    app.touchAgent();
    const after = (await (await fetch(`${app.url}/api/state`)).json()) as {
      lastActiveTs: number | null;
    };
    expect(typeof after.lastActiveTs).toBe("number");
  });

  test("/api/state carries read ids so past messages show a receipt", async () => {
    app.addFeedback({ kind: "question", text: "read me" });
    // Not read yet — the agent has not taken delivery.
    const before = (await (await fetch(`${app.url}/api/state`)).json()) as {
      readIds: string[];
    };
    expect(before.readIds).toEqual([]);

    const [item] = await app.waitForFeedback(10);
    const after = (await (await fetch(`${app.url}/api/state`)).json()) as {
      readIds: string[];
    };
    expect(after.readIds).toEqual([item!.id]);
  });

  test("only the human's consumed messages count as read, not agent replies", async () => {
    app.addFeedback({ kind: "question", text: "q" });
    app.addReply({ kind: "question", text: "a" });
    await app.waitForFeedback(10);
    const state = (await (await fetch(`${app.url}/api/state`)).json()) as {
      readIds: string[];
      feedback: Array<{ id: string; author: string }>;
    };
    const userId = state.feedback.find((f) => f.author === "user")!.id;
    expect(state.readIds).toEqual([userId]);
  });
});

describe("submissions", () => {
  const post = (body: unknown) =>
    fetch(`${app.url}/api/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  test("a submit reaches the agent with its structured data intact", async () => {
    const res = await post({
      kind: "submit",
      text: "Submitted — region: eu-west-1",
      statementId: "cfg",
      data: { region: "eu-west-1", replicas: 3, canary: true },
    });
    expect(res.status).toBe(200);

    const [item] = await app.waitForFeedback(10);
    expect(item!.kind).toBe("submit");
    expect(item!.statementId).toBe("cfg");
    expect(item!.data).toEqual({ region: "eu-west-1", replicas: 3, canary: true });
  });

  test("a submit without text is summarized from its data", async () => {
    await post({ kind: "submit", data: { approved: "true" } });
    const [item] = await app.waitForFeedback(10);
    expect(item!.text).toBe('Submitted — approved: "true"');
  });

  test("data is ignored on a question, which cannot stand in for text", async () => {
    const res = await post({ kind: "question", data: { a: 1 } });
    expect(res.status).toBe(400);
  });

  test("a reply to a submit lands in the Ask log, not on the form part", async () => {
    await post({ kind: "submit", statementId: "cfg", data: { ok: true } });
    const [submitted] = await app.waitForFeedback(10);

    const res = await fetch(`${app.url}/api/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Deploying now.", replyTo: submitted!.id }),
    });
    const { id } = (await res.json()) as { id: string };
    const reply = app.getFeedback(id)!;
    expect(reply.author).toBe("agent");
    expect(reply.statementId).toBeNull();
    expect(reply.kind).toBe("question");
  });

  test("a reply to a comment stays anchored to its part", async () => {
    await post({ kind: "comment", text: "too wide", statementId: "kpis" });
    const [comment] = await app.waitForFeedback(10);

    const res = await fetch(`${app.url}/api/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Narrowed it.", replyTo: comment!.id }),
    });
    const { id } = (await res.json()) as { id: string };
    expect(app.getFeedback(id)!.statementId).toBe("kpis");
  });
});
