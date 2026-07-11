import type React from "react";

/**
 * A deliberately small, language-agnostic syntax highlighter.
 *
 * lumen renders whatever an agent hands it, in any language, offline and with
 * no build-time grammar. A real tokenizer (shiki, prism) would cost hundreds of
 * kilobytes for a component that mostly shows short snippets, so this instead
 * recognises the four things that carry nearly all the visual signal — comments,
 * strings, numbers and keywords — and leaves the rest as plain text. It will
 * mis-colour pathological input; it will never throw or drop characters.
 */

// The union of the keywords of the languages an agent is likely to show.
// Over-matching (e.g. `match` in a language without one) is a cosmetic cost.
const KEYWORDS = [
  "abstract",
  "and",
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "constructor",
  "continue",
  "def",
  "default",
  "defer",
  "del",
  "elif",
  "else",
  "end",
  "enum",
  "export",
  "extends",
  "false",
  "fi",
  "final",
  "finally",
  "fn",
  "for",
  "from",
  "func",
  "function",
  "go",
  "if",
  "impl",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "is",
  "let",
  "loop",
  "match",
  "mod",
  "module",
  "mut",
  "new",
  "nil",
  "none",
  "not",
  "null",
  "or",
  "package",
  "pass",
  "private",
  "protected",
  "public",
  "pub",
  "raise",
  "readonly",
  "require",
  "return",
  "select",
  "self",
  "static",
  "struct",
  "super",
  "switch",
  "then",
  "this",
  "throw",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "union",
  "unless",
  "until",
  "use",
  "var",
  "void",
  "when",
  "where",
  "while",
  "with",
  "yield",
];

/** Languages where a bare `#` starts a comment (in JS it opens a private field). */
const HASH_COMMENT = new Set([
  "python",
  "py",
  "ruby",
  "rb",
  "sh",
  "bash",
  "zsh",
  "shell",
  "yaml",
  "yml",
  "toml",
  "makefile",
  "make",
  "perl",
  "r",
  "dockerfile",
]);

const TOKEN = (hashComments: boolean) =>
  new RegExp(
    [
      // Comments first: they swallow anything, including quotes.
      `(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*${hashComments ? "|#[^\\n]*" : ""})`,
      // Strings, with escapes, non-greedy to the matching quote.
      "(\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\.|[^`\\\\])*`)",
      // Numbers: 42, 3.14, 0xff, 1_000.
      "(\\b(?:0[xXbBoO][0-9a-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b)",
      // Keywords.
      `\\b(${KEYWORDS.join("|")})\\b`,
    ].join("|"),
    "g",
  );

const CLS = [
  "text-slate-500 italic", // comment
  "text-emerald-300", // string
  "text-amber-300", // number
  "text-indigo-300", // keyword
];

/**
 * Split `code` into coloured spans. Returns a flat array of React nodes so the
 * caller controls the surrounding <pre>/<code> and line layout.
 */
export function highlight(code: string, language?: string): React.ReactNode[] {
  const lang = (language ?? "").toLowerCase().trim();
  if (lang === "text" || lang === "plain" || lang === "txt") return [code];

  const re = TOKEN(HASH_COMMENT.has(lang));
  const out: React.ReactNode[] = [];
  let last = 0;
  let key = 0;

  for (const m of code.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push(code.slice(last, at));
    // Exactly one of the four groups matched; its position picks the colour.
    const group = [1, 2, 3, 4].find((g) => m[g] !== undefined);
    out.push(
      group ? (
        <span key={key++} className={CLS[group - 1]}>
          {m[0]}
        </span>
      ) : (
        m[0]
      ),
    );
    last = at + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}
