import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, type FeedbackItem, type LumenServer } from "../src/server/app";
import { channelEnabled } from "../src/mcp/mcp";

describe("channelEnabled", () => {
  // A channel injects text into the agent's context unasked. That is fine from
  // a browser on this machine, and a prompt-injection vector from a public one.
  test("on for a localhost bind", () => {
    for (const host of [undefined, "localhost", "127.0.0.1", "::1"]) {
      expect(channelEnabled(host, undefined)).toBe(true);
    }
  });

  test("off when lumen is bound to a public interface", () => {
    for (const host of ["0.0.0.0", "192.168.1.5", "::"]) {
      expect(channelEnabled(host, undefined)).toBe(false);
    }
  });

  test("LUMEN_CHANNEL overrides the default in both directions", () => {
    expect(channelEnabled("localhost", "0")).toBe(false);
    expect(channelEnabled("localhost", "off")).toBe(false);
    expect(channelEnabled("0.0.0.0", "1")).toBe(true);
    expect(channelEnabled("0.0.0.0", "on")).toBe(true);
  });
});

describe("onUserFeedback", () => {
  let app: LumenServer;
  let seen: FeedbackItem[];

  beforeEach(() => {
    app = createServer({ port: 0, statePath: null });
    seen = [];
    app.onUserFeedback((item) => seen.push(item));
  });
  afterEach(() => app.stop());

  test("fires for every message the human sends", () => {
    app.addFeedback({ kind: "question", text: "why?" });
    app.addFeedback({ kind: "comment", text: "too wide", statementId: "kpis" });
    app.addFeedback({ kind: "submit", text: "sent", data: { ok: true } });
    expect(seen.map((f) => f.kind)).toEqual(["question", "comment", "submit"]);
    expect(seen[2]!.data).toEqual({ ok: true });
  });

  // Pushing the agent's own reply back at it would loop it against itself.
  test("never fires for an agent reply", () => {
    app.addReply({ kind: "question", text: "because" });
    expect(seen).toHaveLength(0);
  });

  test("the message stays pending — the push is a doorbell, not the delivery", async () => {
    app.addFeedback({ kind: "question", text: "still unread" });
    expect(seen).toHaveLength(1);
    expect(app.pendingFeedback()).toBe(1);
    expect((await app.waitForFeedback(10)).map((f) => f.text)).toEqual(["still unread"]);
  });

  test("a throwing subscriber does not swallow the human's message", async () => {
    app.onUserFeedback(() => {
      throw new Error("channel is down");
    });
    expect(() => app.addFeedback({ kind: "question", text: "survives" })).not.toThrow();
    expect((await app.waitForFeedback(10)).map((f) => f.text)).toEqual(["survives"]);
  });
});
