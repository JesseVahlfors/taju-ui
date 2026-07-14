/** One row of a unified line diff, with its position in each source. */
export type DiffLine = {
  type: "ctx" | "add" | "del";
  text: string;
  /** 1-based line number in the old source, or null for an added line. */
  oldLine: number | null;
  /** 1-based line number in the new source, or null for a deleted line. */
  newLine: number | null;
};

/**
 * A plain LCS line diff of two OpenUI Lang sources — small programs, so the
 * quadratic table is nowhere near mattering. Deletions are emitted before the
 * additions that replace them, GitHub-style.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const m = a.length;
  const n = b.length;

  // lcs[i][j] = length of the LCS of a[i..] and b[j..].
  const lcs: number[][] = Array.from({ length: m + 1 }, () =>
    Array.from({ length: n + 1 }, () => 0),
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      lcs[i][j] =
        a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "ctx", text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ type: "del", text: a[i], oldLine: i + 1, newLine: null });
      i++;
    } else {
      out.push({ type: "add", text: b[j], oldLine: null, newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: "del", text: a[i], oldLine: i + 1, newLine: null });
    i++;
  }
  while (j < n) {
    out.push({ type: "add", text: b[j], oldLine: null, newLine: j + 1 });
    j++;
  }
  return out;
}
