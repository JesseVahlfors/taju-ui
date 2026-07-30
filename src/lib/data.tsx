import { useEffect, useState } from "react";

/**
 * The browser side of data-by-reference: a component names a file, and the rows
 * come from the server rather than from the program.
 *
 * Fetching here rather than expanding the file into the program keeps the data
 * out of the render history and the state snapshot — a 5MB benchmark should not
 * be persisted fifty times because it was rendered fifty times.
 */

export type RemoteData = {
  columns: string[];
  rows: Array<Array<string | number>>;
  truncated: boolean;
};

export type RemoteState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; data: RemoteData };

export function useRemoteData(src?: string): RemoteState {
  const [state, setState] = useState<RemoteState>(
    src ? { status: "loading" } : { status: "idle" },
  );

  useEffect(() => {
    if (!src) return setState({ status: "idle" });
    let live = true;
    setState({ status: "loading" });
    fetch(`/api/data?path=${encodeURIComponent(src)}`)
      .then(async (res) => {
        const body = (await res.json()) as any;
        if (!live) return;
        if (!body?.ok) {
          // Say why, on the canvas: a table that silently renders nothing is
          // indistinguishable from a table whose file happened to be empty.
          return setState({ status: "error", error: body?.error ?? `HTTP ${res.status}` });
        }
        setState({
          status: "ready",
          data: {
            columns: body.columns ?? [],
            rows: body.rows ?? [],
            truncated: !!body.truncated,
          },
        });
      })
      .catch((e) => {
        if (live) setState({ status: "error", error: (e as Error).message });
      });
    return () => {
      live = false;
    };
  }, [src]);

  return state;
}
