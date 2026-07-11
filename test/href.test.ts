import { describe, expect, test } from "bun:test";
import { safeHref } from "../src/lib/href";

describe("safeHref", () => {
  test("passes the schemes a link is actually for", () => {
    for (const url of [
      "https://example.com/x?y=1#z",
      "http://localhost:4123/report",
      "mailto:someone@example.com",
    ]) {
      expect(safeHref(url)).toBe(url);
    }
  });

  test("passes relative paths, queries and fragments", () => {
    for (const url of ["/report.html", "#section-2", "?tab=logs"]) {
      expect(safeHref(url)).toBe(url);
    }
  });

  test("refuses scripting schemes, however they are dressed up", () => {
    for (const url of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "  javascript:alert(1)  ",
      "java\tscript:alert(1)",
      "javascript:void(fetch('/api/state').then(r=>r.text()))",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
    ]) {
      expect(safeHref(url)).toBeNull();
    }
  });

  test("refuses the empty href", () => {
    expect(safeHref("")).toBeNull();
    expect(safeHref("   ")).toBeNull();
  });
});
