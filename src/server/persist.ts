import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Canvas, FeedbackItem } from "./app";

/**
 * lumen's state lives in memory, which meant a restart — of the editor, the
 * MCP client, the machine — silently threw away every canvas, its history and
 * the whole human⇄agent thread. This snapshots that state to a JSON file and
 * restores it on startup.
 *
 * Writes are debounced and atomic (tmp + rename), so a crash mid-write leaves
 * the previous snapshot intact rather than a truncated one.
 */

export type Snapshot = {
  version: 1;
  seq: number;
  /** How far the agent has read into `feedback`. */
  consumed: number;
  fbCounter: number;
  canvases: Canvas[];
  feedback: FeedbackItem[];
};

const VERSION = 1;
const DEBOUNCE_MS = 200;

/**
 * Where to persist, or null to run purely in memory.
 * `LUMEN_STATE` takes a path, or "0"/"off"/"none" to disable.
 */
export function resolveStatePath(explicit?: string | null): string | null {
  if (explicit !== undefined) return explicit;
  const env = process.env.LUMEN_STATE;
  if (env === undefined || env === "") return join(homedir(), ".lumen", "state.json");
  if (env === "0" || env === "off" || env === "none") return null;
  return env;
}

export function load(path: string | null): Snapshot | null {
  if (!path) return null;
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null; // No snapshot yet — a fresh start, not an error.
  }
  try {
    const snap = JSON.parse(raw) as Snapshot;
    // A snapshot from a future/older shape is not worth guessing at; starting
    // clean loses a canvas, while mis-restoring one corrupts the agent's cursor.
    if (snap?.version !== VERSION || !Array.isArray(snap.canvases)) return null;
    return {
      version: VERSION,
      seq: Number(snap.seq) || 0,
      consumed: Number(snap.consumed) || 0,
      fbCounter: Number(snap.fbCounter) || 0,
      canvases: snap.canvases,
      feedback: Array.isArray(snap.feedback) ? snap.feedback : [],
    };
  } catch {
    return null;
  }
}

export type Saver = {
  /** Queue a write; repeated calls within the debounce window collapse into one. */
  schedule: () => void;
  /** Write immediately (on shutdown). */
  flush: () => void;
};

export function createSaver(
  path: string | null,
  snapshot: () => Omit<Snapshot, "version">,
): Saver {
  if (!path) return { schedule: () => {}, flush: () => {} };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const write = () => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: VERSION, ...snapshot() }));
      renameSync(tmp, path);
    } catch (e) {
      // Persistence is a convenience; a read-only HOME must not take down the
      // server, so report once per failed write and carry on in memory.
      console.error("[lumen] could not save state:", (e as Error).message);
    }
  };

  return {
    schedule() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        write();
      }, DEBOUNCE_MS);
      // Never hold the process open just to flush a snapshot.
      timer.unref?.();
    },
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      write();
    },
  };
}
