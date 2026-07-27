import { describe, expect, test } from "bun:test";
import { COMPONENTS, COMPONENT_GROUPS } from "../src/lib/components";
import { EXAMPLES, guide } from "../src/lib/library";
import { check, validate } from "../src/lib/validate";

describe("component library", () => {
  test("every component has a unique name", () => {
    const names = COMPONENTS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test("every component carries a description for the agent", () => {
    for (const c of COMPONENTS) {
      expect(c.description?.length ?? 0).toBeGreaterThan(0);
    }
  });

  // The groups drive the guide's table of contents; a component missing from
  // them is invisible to the agent even though it renders.
  test("groups and components cover exactly the same names", () => {
    const grouped = COMPONENT_GROUPS.flatMap((g) => g.components).sort();
    const defined = COMPONENTS.map((c) => c.name).sort();
    expect(grouped).toEqual(defined);
  });

  test("guide names every component", () => {
    const text = guide();
    for (const c of COMPONENTS) expect(text).toContain(c.name);
  });

  test("guide states the root rule", () => {
    expect(guide()).toContain("root");
  });
});

describe("validate", () => {
  test("accepts a well-formed program", () => {
    expect(validate('root = Page("t", [s])\ns = Stat("Revenue", "$1M")')).toEqual([]);
  });

  test("reports an unknown component", () => {
    const [warning] = validate('root = NotAComponent("x")');
    expect(warning).toContain("unknown-component");
    expect(warning).toContain("NotAComponent");
  });

  test("reports a reference that is never defined", () => {
    const [warning] = validate('root = Page("t", [missing])');
    expect(warning).toContain("unresolved-reference");
    expect(warning).toContain("missing");
  });

  test("reports a statement that nothing references", () => {
    const warnings = validate('root = Page("t", [a])\na = Text("hi")\nb = Text("never")');
    expect(warnings.join()).toContain("orphaned-statement");
    expect(warnings.join()).toContain("'b'");
  });

  // The agent copies these; if one drifts out of sync with the components it
  // teaches a program that does not parse.
  test("the guide's own examples validate cleanly", () => {
    expect(EXAMPLES.length).toBeGreaterThan(0);
    for (const ex of EXAMPLES) expect(validate(ex)).toEqual([]);
  });
});

describe("check", () => {
  test("flags a program with no usable root as fatal", () => {
    const { fatal } = check("root = = Page(");
    expect(fatal).toContain("nothing-to-render");
  });

  test("a well-formed program is not fatal", () => {
    expect(check('root = Page("t")').fatal).toBeNull();
  });

  test("advisory problems are warnings, not fatal", () => {
    const result = check('root = Page("t", [ghost])');
    expect(result.fatal).toBeNull();
    expect(result.warnings.join()).toContain("unresolved-reference");
  });
});
