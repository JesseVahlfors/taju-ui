import { describe, expect, test } from "bun:test";
import { serverInstructions } from "../src/lib/instructions";
import { RECIPES, skillDoc } from "../src/lib/skill";
import { COMPONENTS } from "../src/lib/components";
import { validate } from "../src/lib/validate";

const base = { url: "http://localhost:4123" };

describe("serverInstructions", () => {
  // The whole point of the instructions: bias the agent toward the canvas
  // before it has decided how to answer.
  test("tells the agent to render on its own initiative", () => {
    const text = serverInstructions(base);
    expect(text).toContain("render_ui");
    expect(text).toContain("own initiative");
    expect(text).toContain("get_ui_guide");
  });

  // "Always render" is a worse failure than "never render": it puts a one-line
  // answer behind a browser tab.
  test("names the cases that do not deserve a view", () => {
    expect(serverInstructions(base)).toMatch(/Do not render/);
  });

  test("points at the canvas the human actually has open", () => {
    expect(serverInstructions({ ...base, url: "http://127.0.0.1:9999" })).toContain(
      "http://127.0.0.1:9999",
    );
  });

  // Feedback flows through the human's clipboard, not a tool — the agent has to
  // be told, or it invents a feedback tool to wait on.
  test("explains that feedback arrives pasted by the human", () => {
    const text = serverInstructions(base);
    expect(text).toContain("paste");
    expect(text).toContain("statement id");
  });

  // It costs tokens on every turn of every session; the manual belongs in the
  // skill, which is read on demand.
  test("stays far smaller than the guide it replaces", () => {
    expect(serverInstructions(base).length).toBeLessThan(2000);
  });
});

describe("skillDoc", () => {
  test("carries frontmatter Claude Code can index", () => {
    const [, frontmatter] = skillDoc().split("---\n");
    expect(frontmatter).toContain("name: tajuui");
    expect(frontmatter).toMatch(/^description: .{40,}/m);
  });

  test("embeds the generated guide, so it names every component", () => {
    const doc = skillDoc();
    for (const c of COMPONENTS) expect(doc).toContain(c.name);
  });

  test("explains the clipboard loop: the human copies feedback and pastes it", () => {
    const doc = skillDoc();
    expect(doc).toContain("paste");
    expect(doc).not.toContain("await_feedback");
  });

  // The agent copies these verbatim. One that does not parse teaches it to
  // write programs that do not parse.
  test("every recipe is a valid OpenUI Lang program", () => {
    expect(RECIPES.length).toBeGreaterThan(0);
    for (const r of RECIPES) expect(validate(r.ui)).toEqual([]);
  });

  test("the recipes cover the coding components the instructions promise", () => {
    const uis = RECIPES.map((r) => r.ui).join("\n");
    for (const name of ["Diff", "FileTree", "Steps", "Checklist", "Terminal", "Choice"])
      expect(uis).toContain(name);
  });
});
