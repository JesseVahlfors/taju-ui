import type React from "react";
import { safeHref } from "./href";
import { MAX_LEVEL, SUBLABEL_CLASS, TITLE_CLASS, useLevel } from "./hierarchy";

// A small, dependency-free Markdown renderer. It produces React nodes
// directly (never raw HTML) so there is no injection surface. Supports the
// block + inline subset an agent realistically needs: headings, lists,
// ordered lists, blockquotes, fenced code, horizontal rules, paragraphs,
// and inline **bold** / *italic* / `code` / [links](url).

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Order matters: code first so we don't format inside it.
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let i = 0;
  for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-black/10 px-1 py-0.5 font-mono text-[0.85em] text-rose-600 dark:bg-white/10 dark:text-rose-300"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {tok.slice(2, -2)}
        </strong>,
      );
    } else if (tok.startsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {tok.slice(1, -1)}
        </em>,
      );
    } else {
      const mm = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok);
      const url = mm ? safeHref(mm[2] ?? "") : null;
      if (mm && url) {
        nodes.push(
          <a
            key={key}
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className="font-medium text-indigo-600 underline decoration-indigo-400/50 underline-offset-2 hover:decoration-indigo-500 dark:text-indigo-400"
          >
            {mm[1]}
          </a>,
        );
      } else if (mm) {
        // An unnavigable scheme: keep the words, drop the link.
        nodes.push(mm[1]);
      } else {
        nodes.push(tok);
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * The shallowest heading a block uses, so its own hierarchy can be measured
 * from there — a note that starts at `##` reads the same as one that starts at
 * `#`, and the difference between `##` and `###` survives either way.
 */
function topHeading(lines: string[]): number {
  let top = 6;
  let fenced = false;
  for (const line of lines) {
    if (line.trim().startsWith("```")) fenced = !fenced;
    else if (!fenced) {
      const m = /^(#{1,6})\s+/.exec(line);
      if (m && m[1].length < top) top = m[1].length;
    }
  }
  return top;
}

export function Markdown({ text }: { text: string }) {
  // Prose headings ride the same scale as component titles, measured down from
  // wherever the prose sits: an `#` inside a Card is a label in that card, not a
  // second page title.
  const base = useLevel();
  const lines = (text ?? "").replace(/\r\n/g, "\n").split("\n");
  const top = topHeading(lines);
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        code.push(lines[i]);
        i++;
      }
      i++; // consume closing fence
      blocks.push(
        <pre
          key={k++}
          className="my-3 overflow-x-auto rounded-lg bg-slate-900 p-4 text-sm leading-relaxed text-slate-100 ring-1 ring-white/10"
        >
          <code className="font-mono">{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Blank line
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      blocks.push(<hr key={k++} className="my-4 border-black/10 dark:border-white/10" />);
      i++;
      continue;
    }

    // Heading
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = base + h[1].length - top;
      const cls = level > MAX_LEVEL ? SUBLABEL_CLASS : TITLE_CLASS[level];
      blocks.push(
        <p key={k++} className={`mt-4 mb-1 ${cls}`}>
          {renderInline(h[2], `h${k}`)}
        </p>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={k++}
          className="my-3 border-l-4 border-indigo-400/60 pl-4 italic text-slate-600 dark:text-slate-300"
        >
          {renderInline(quote.join(" "), `q${k}`)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul
          key={k++}
          className="my-2 list-disc space-y-1 pl-6 text-slate-700 dark:text-slate-300"
        >
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ul${k}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol
          key={k++}
          className="my-2 list-decimal space-y-1 pl-6 text-slate-700 dark:text-slate-300"
        >
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ol${k}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (gather consecutive non-empty, non-special lines)
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={k++} className="my-2 leading-relaxed text-slate-700 dark:text-slate-300">
        {renderInline(para.join(" "), `p${k}`)}
      </p>,
    );
  }

  return <div className="lumen-md">{blocks}</div>;
}
