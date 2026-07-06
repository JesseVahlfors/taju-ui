import React from "react";
import { colorAt } from "./palette";

type Datum = { label?: string; value?: number; color?: string };

function num(v: unknown, fallback = 0): number {
  const n = typeof v === "string" ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? (n as number) : fallback;
}

export function BarChart({
  data,
  height = 200,
}: {
  data: Datum[];
  height?: number;
}) {
  const rows = Array.isArray(data) ? data : [];
  const max = Math.max(1, ...rows.map((d) => num(d.value)));
  return (
    <div className="w-full">
      <div
        className="flex items-stretch gap-3"
        style={{ height }}
        role="img"
        aria-label="bar chart"
      >
        {rows.map((d, i) => {
          const h = (num(d.value) / max) * 100;
          return (
            <div
              key={i}
              className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
            >
              <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
                {d.value ?? ""}
              </span>
              <div
                className="w-full rounded-t-md transition-all"
                style={{
                  height: `${h}%`,
                  minHeight: 2,
                  backgroundColor: d.color || colorAt(i),
                }}
              />
              <span className="w-full truncate text-center text-xs text-slate-500 dark:text-slate-400">
                {d.label ?? ""}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LineChart({
  data,
  height = 200,
}: {
  data: Datum[];
  height?: number;
}) {
  const rows = Array.isArray(data) ? data : [];
  const W = 600;
  const H = height;
  const pad = 24;
  const max = Math.max(1, ...rows.map((d) => num(d.value)));
  const min = Math.min(0, ...rows.map((d) => num(d.value)));
  const span = max - min || 1;
  const stepX = rows.length > 1 ? (W - pad * 2) / (rows.length - 1) : 0;
  const pts = rows.map((d, i) => {
    const x = pad + i * stepX;
    const y = H - pad - ((num(d.value) - min) / span) * (H - pad * 2);
    return [x, y] as const;
  });
  const line = pts.map((p) => p.join(",")).join(" ");
  const area =
    pts.length > 0
      ? `${pad},${H - pad} ${line} ${pad + (rows.length - 1) * stepX},${H - pad}`
      : "";
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label="line chart"
      preserveAspectRatio="none"
    >
      <polygon points={area} fill={colorAt(0)} opacity={0.12} />
      <polyline
        points={line}
        fill="none"
        stroke={colorAt(0)}
        strokeWidth={2.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {pts.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r={3.5} fill={colorAt(0)} />
      ))}
    </svg>
  );
}

export function Donut({ data }: { data: Datum[] }) {
  const rows = Array.isArray(data) ? data : [];
  const total = rows.reduce((s, d) => s + num(d.value), 0) || 1;
  const R = 60;
  const C = 80;
  const circ = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 160 160" className="h-40 w-40 -rotate-90">
        {rows.map((d, i) => {
          const frac = num(d.value) / total;
          const len = frac * circ;
          const seg = (
            <circle
              key={i}
              cx={C}
              cy={C}
              r={R}
              fill="none"
              stroke={d.color || colorAt(i)}
              strokeWidth={22}
              strokeDasharray={`${len} ${circ - len}`}
              strokeDashoffset={-offset}
            />
          );
          offset += len;
          return seg;
        })}
      </svg>
      <div className="space-y-1.5">
        {rows.map((d, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            <span
              className="inline-block h-3 w-3 rounded-sm"
              style={{ backgroundColor: d.color || colorAt(i) }}
            />
            <span className="text-slate-600 dark:text-slate-300">
              {d.label ?? ""}
            </span>
            <span className="font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {Math.round((num(d.value) / total) * 100)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
