import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Renderer } from "@openuidev/react-lang";
import { library } from "../src/lib/library";
import { TITLE_CLASS } from "../src/lib/hierarchy";

/** The rendered HTML of a program, as the browser would build it. */
const render = (ui: string): string =>
  renderToStaticMarkup(<Renderer response={ui} library={library} />);

/** Which step of the scale a piece of text was rendered at, or null. */
function levelOf(html: string, text: string): number | null {
  const m = new RegExp(`<h[1-4] class="([^"]*)">${text}</h[1-4]>`).exec(html);
  if (!m) return null;
  const found = Object.entries(TITLE_CLASS).find(([, cls]) => m[1].includes(cls));
  return found ? Number(found[0]) : null;
}

describe("title hierarchy", () => {
  test("a page, its sections and their cards each land on their own step", () => {
    const html = render(
      'root = Page("Doc", [s])\ns = Section("Group", [c])\nc = Card([t], "Box")\nt = Text("body")',
    );
    expect(levelOf(html, "Doc")).toBe(0);
    expect(levelOf(html, "Group")).toBe(1);
    expect(levelOf(html, "Box")).toBe(2);
  });

  test("a heading cannot outshout the container it sits in", () => {
    // Level 1 is the loudest a program may ask for — and it still only reaches
    // as high as its container allows.
    const top = render('root = Page("Doc", [h])\nh = Heading("Loud", 1)');
    expect(levelOf(top, "Loud")).toBe(1);

    const deep = render(
      'root = Page("Doc", [c])\nc = Card([h], "Box")\nh = Heading("Loud", 1)',
    );
    expect(levelOf(deep, "Loud")).toBe(3);
  });

  test("nesting demotes: a section inside a card is not a section any more", () => {
    const html = render(
      'root = Page("Doc", [c])\nc = Card([s], "Box")\ns = Section("Inner", [t])\nt = Text("body")',
    );
    expect(levelOf(html, "Box")).toBe(2);
    expect(levelOf(html, "Inner")).toBe(3);
  });

  test("the scale bottoms out instead of running off the end", () => {
    const html = render(
      'root = Page("Doc", [a])\na = Card([b], "One")\nb = Card([c], "Two")\nc = Card([d], "Three")\nd = Card([t], "Four")\nt = Text("body")',
    );
    expect(levelOf(html, "Three")).toBe(3);
    expect(levelOf(html, "Four")).toBe(3);
  });
});
