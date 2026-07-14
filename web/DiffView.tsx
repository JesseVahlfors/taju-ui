import { useMemo } from "react";
import { diffLines } from "./diff";

/**
 * A GitHub-style unified diff of the shown render against its predecessor.
 * This replaces the rendered canvas while diff mode is on: reading a view and
 * reviewing what changed in it are different jobs, so they get different UIs.
 */
export function DiffView({
  beforeUi,
  afterUi,
  beforeSeq,
  afterSeq,
}: {
  beforeUi: string;
  afterUi: string;
  beforeSeq: number;
  afterSeq: number;
}) {
  const lines = useMemo(() => diffLines(beforeUi, afterUi), [beforeUi, afterUi]);
  const adds = lines.filter((l) => l.type === "add").length;
  const dels = lines.filter((l) => l.type === "del").length;

  return (
    <div className="overflow-hidden rounded-xl border border-black/10 bg-white dark:border-white/10 dark:bg-slate-900">
      <div className="flex items-center gap-3 border-b border-black/10 bg-slate-50 px-4 py-2 text-xs dark:border-white/10 dark:bg-slate-800/60">
        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
          Render #{beforeSeq} → #{afterSeq}
        </span>
        {adds + dels === 0 ? (
          <span className="text-slate-400">no changes</span>
        ) : (
          <span className="font-mono">
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              +{adds}
            </span>{" "}
            <span className="font-semibold text-rose-600 dark:text-rose-400">−{dels}</span>
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-xs leading-relaxed">
          <tbody>
            {lines.map((l, i) => {
              const row =
                l.type === "add"
                  ? "bg-emerald-500/10 dark:bg-emerald-400/10"
                  : l.type === "del"
                    ? "bg-rose-500/10 dark:bg-rose-400/10"
                    : "";
              const gutter =
                l.type === "add"
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : l.type === "del"
                    ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    : "text-slate-400";
              const marker = l.type === "add" ? "+" : l.type === "del" ? "−" : " ";
              return (
                // Diff rows have no identity beyond their position in the list.
                // oxlint-disable-next-line react/no-array-index-key
                <tr key={i} className={row}>
                  <td className={`w-10 select-none px-2 text-right tabular-nums ${gutter}`}>
                    {l.oldLine ?? ""}
                  </td>
                  <td className={`w-10 select-none px-2 text-right tabular-nums ${gutter}`}>
                    {l.newLine ?? ""}
                  </td>
                  <td className="w-4 select-none pl-2 text-slate-400">{marker}</td>
                  <td className="whitespace-pre pr-4 text-slate-800 dark:text-slate-200">
                    {l.text}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
