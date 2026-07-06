import React, { createContext, useContext } from "react";

export type AnnotateCtx = {
  /** Comment mode on — parts become selectable (true while the Comments panel is open). */
  mode: boolean;
  /** Currently selected statement id. */
  selected: string | null;
  /** Select a part to comment on. */
  select: (statementId: string) => void;
  /** Comment count per statement id. */
  counts: Record<string, number>;
};

const Ctx = createContext<AnnotateCtx>({
  mode: false,
  selected: null,
  select: () => {},
  counts: {},
});

export const AnnotateProvider = Ctx.Provider;
export const useAnnotate = () => useContext(Ctx);

/**
 * Wraps a rendered component so that, while in comment mode, the user can
 * click it to leave a comment. Outside comment mode it is a no-op fragment,
 * so normal viewing is completely unaffected.
 */
export function Annotatable({
  statementId,
  children,
}: {
  statementId?: string;
  children?: React.ReactNode;
}) {
  const { mode, selected, select, counts } = useAnnotate();
  if (!statementId || !mode) return <>{children}</>;

  const count = counts[statementId] ?? 0;
  const isSelected = selected === statementId;

  return (
    <div
      data-sid={statementId}
      onClick={(e) => {
        e.stopPropagation();
        select(statementId);
      }}
      className={`group/annot relative cursor-pointer rounded-lg outline-offset-2 transition-all ${
        isSelected
          ? "outline outline-2 outline-indigo-500"
          : "outline-dashed outline-1 outline-transparent hover:outline-indigo-400/70"
      }`}
    >
      {children}
      <span
        className={`absolute -right-2 -top-2 z-10 flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold shadow-sm transition-opacity ${
          count > 0
            ? "bg-indigo-600 text-white opacity-100"
            : "bg-indigo-500 text-white opacity-0 group-hover/annot:opacity-100"
        }`}
        title={count > 0 ? `${count} comment(s)` : "Comment on this part"}
      >
        {count > 0 ? count : "💬"}
      </span>
    </div>
  );
}
