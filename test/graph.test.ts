import { describe, expect, test } from "bun:test";
import { layerize, layoutGraph } from "../src/lib/graph";

const nodes = (...ids: string[]) => ids.map((id) => ({ id }));

describe("layerize", () => {
  test("a root sits above what it points at", () => {
    const l = layerize(nodes("a", "b", "c"), [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ]);
    expect([l.get("a"), l.get("b"), l.get("c")]).toEqual([0, 1, 2]);
  });

  // A node reachable by both a short and a long path belongs below the long
  // one, or its edge would point upward.
  test("a node lands past its deepest parent, not its first", () => {
    const l = layerize(nodes("a", "b", "c"), [
      { from: "a", to: "c" },
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ]);
    expect(l.get("c")).toBe(2);
  });

  test("unconnected nodes are all roots", () => {
    const l = layerize(nodes("a", "b"), []);
    expect([l.get("a"), l.get("b")]).toEqual([0, 0]);
  });

  // Mutual imports and retry loops are real; the layout must still terminate
  // and must still place every node.
  test("a cycle terminates and every node is placed", () => {
    const l = layerize(nodes("a", "b", "c"), [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "c", to: "b" },
    ]);
    expect(l.size).toBe(3);
    for (const id of ["a", "b", "c"]) expect(l.get(id)).toBeGreaterThanOrEqual(0);
  });

  test("a graph that is nothing but a cycle still places everything", () => {
    const l = layerize(nodes("a", "b"), [
      { from: "a", to: "b" },
      { from: "b", to: "a" },
    ]);
    expect(l.size).toBe(2);
  });

  test("a self-edge is ignored rather than making a node its own parent", () => {
    const l = layerize(nodes("a"), [{ from: "a", to: "a" }]);
    expect(l.get("a")).toBe(0);
  });
});

describe("layoutGraph", () => {
  test("places every node inside the reported canvas", () => {
    const g = layoutGraph(nodes("a", "b", "c"), [
      { from: "a", to: "b" },
      { from: "a", to: "c" },
    ]);
    expect(g.nodes).toHaveLength(3);
    for (const n of g.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x + n.w).toBeLessThanOrEqual(g.width);
      expect(n.y + n.h).toBeLessThanOrEqual(g.height);
    }
  });

  test("flows downward by default and rightward on request", () => {
    const edges = [{ from: "a", to: "b" }];
    const down = layoutGraph(nodes("a", "b"), edges);
    const right = layoutGraph(nodes("a", "b"), edges, "right");
    const at = (g: ReturnType<typeof layoutGraph>, id: string) =>
      g.nodes.find((n) => n.id === id)!;
    expect(at(down, "b").y).toBeGreaterThan(at(down, "a").y);
    expect(at(right, "b").x).toBeGreaterThan(at(right, "a").x);
  });

  test("routes one path per edge between two real nodes", () => {
    const g = layoutGraph(nodes("a", "b"), [{ from: "a", to: "b", label: "calls" }]);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]!.path).toStartWith("M ");
    expect(g.edges[0]!.label).toBe("calls");
  });

  // Silently dropping an edge would make the diagram lie about the system.
  test("an edge naming an unknown node is reported, not swallowed", () => {
    const g = layoutGraph(nodes("a"), [{ from: "a", to: "ghost" }]);
    expect(g.edges).toHaveLength(0);
    expect(g.dangling).toEqual(["ghost"]);
  });

  test("an empty graph has no size and no NaN", () => {
    const g = layoutGraph([], []);
    expect(g.nodes).toEqual([]);
    expect(g.width).toBe(0);
    expect(g.height).toBe(0);
  });

  test("a long label is bounded so one node cannot own the canvas", () => {
    const g = layoutGraph([{ id: "x", label: "a".repeat(200) }], []);
    expect(g.nodes[0]!.w).toBeLessThanOrEqual(240);
  });
});
