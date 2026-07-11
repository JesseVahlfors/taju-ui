import { colorAt } from "./palette";

export type Datum = { label?: string; value?: number; color?: string };
export type Series = { name?: string; color?: string; data?: Datum[] };

function num(v: unknown, fallback = 0): number {
  const n = typeof v === "string" ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? (n as number) : fallback;
}

/**
 * Charts take either a single `data` array or a `series` array of them. Both
 * collapse to the same shape here, so every renderer below only ever sees
 * series — a one-series chart is just the degenerate case.
 */
export function toSeries(data?: Datum[], series?: Series[]): Series[] {
  if (Array.isArray(series) && series.length) {
    return series.map((s) => ({ ...s, data: Array.isArray(s.data) ? s.data : [] }));
  }
  return [{ data: Array.isArray(data) ? data : [] }];
}

/** The x labels, taken from whichever series has the most points. */
function labelsOf(series: Series[]): string[] {
  const longest = series.reduce(
    (a, b) => ((b.data?.length ?? 0) > (a.data?.length ?? 0) ? b : a),
    series[0] ?? { data: [] },
  );
  return (longest.data ?? []).map((d) => d.label ?? "");
}

const seriesColor = (s: Series, i: number) => s.color || colorAt(i);

/** A chart is multi-series when it has more than one, or its one is named. */
const isMulti = (series: Series[]) => series.length > 1 || !!series[0]?.name;

function Legend({ series }: { series: Series[] }) {
  if (!isMulti(series)) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
      {series.map((s, i) => (
        <div key={i} className="flex items-center gap-1.5 text-xs">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: seriesColor(s, i) }}
          />
          <span className="text-slate-600 dark:text-slate-300">
            {s.name ?? `Series ${i + 1}`}
          </span>
        </div>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------------- bar */

export function BarChart({
  data,
  series: rawSeries,
  stacked,
  height = 200,
}: {
  data?: Datum[];
  series?: Series[];
  stacked?: boolean;
  height?: number;
}) {
  const series = toSeries(data, rawSeries);
  const labels = labelsOf(series);
  const multi = isMulti(series);

  // Stacked bars scale to the tallest column total; grouped, to the tallest bar.
  const max = stacked
    ? Math.max(
        1,
        ...labels.map((_, i) =>
          series.reduce((sum, s) => sum + num(s.data?.[i]?.value), 0),
        ),
      )
    : Math.max(1, ...series.flatMap((s) => (s.data ?? []).map((d) => num(d.value))));

  return (
    <div className="w-full">
      <div
        className="flex items-stretch gap-3"
        style={{ height }}
        role="img"
        aria-label="bar chart"
      >
        {labels.map((label, i) => (
          <div
            key={i}
            className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
          >
            {stacked ? (
              <div className="flex w-full flex-col-reverse justify-start">
                {series.map((s, si) => {
                  const v = num(s.data?.[i]?.value);
                  return (
                    <div
                      key={si}
                      title={`${s.name ?? label}: ${v}`}
                      className="w-full first:rounded-t-md"
                      style={{
                        height: `${(v / max) * (height - 24)}px`,
                        backgroundColor: seriesColor(s, si),
                      }}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="flex h-full w-full items-end justify-center gap-0.5">
                {series.map((s, si) => {
                  const d = s.data?.[i];
                  const v = num(d?.value);
                  return (
                    <div
                      key={si}
                      title={`${s.name ?? label}: ${v}`}
                      className="min-w-0 flex-1 rounded-t-md transition-all"
                      style={{
                        height: `${(v / max) * 100}%`,
                        minHeight: 2,
                        // One series reads as categories, so colour per bar;
                        // several read as comparisons, so colour per series.
                        backgroundColor: multi
                          ? seriesColor(s, si)
                          : d?.color || colorAt(i),
                      }}
                    />
                  );
                })}
              </div>
            )}
            {!multi && (
              <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
                {series[0]?.data?.[i]?.value ?? ""}
              </span>
            )}
            <span className="w-full truncate text-center text-xs text-slate-500 dark:text-slate-400">
              {label}
            </span>
          </div>
        ))}
      </div>
      <Legend series={series} />
    </div>
  );
}

/* ------------------------------------------------------------- line / area */

const W = 600;
const PAD = 24;

function geometry(series: Series[], height: number) {
  const values = series.flatMap((s) => (s.data ?? []).map((d) => num(d.value)));
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const count = Math.max(...series.map((s) => s.data?.length ?? 0), 1);
  const stepX = count > 1 ? (W - PAD * 2) / (count - 1) : 0;
  const points = (s: Series) =>
    (s.data ?? []).map((d, i) => {
      const x = PAD + i * stepX;
      const y = height - PAD - ((num(d.value) - min) / span) * (height - PAD * 2);
      return [x, y] as const;
    });
  return { points, stepX, baseline: height - PAD };
}

function Plot({
  series,
  height,
  area,
}: {
  series: Series[];
  height: number;
  area: boolean;
}) {
  const { points, baseline } = geometry(series, height);
  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      className="h-auto w-full"
      role="img"
      aria-label={area ? "area chart" : "line chart"}
      preserveAspectRatio="none"
    >
      {series.map((s, si) => {
        const pts = points(s);
        if (!pts.length) return null;
        const line = pts.map((p) => p.join(",")).join(" ");
        const color = seriesColor(s, si);
        return (
          <g key={si}>
            {area && (
              <polygon
                points={`${pts[0]![0]},${baseline} ${line} ${pts[pts.length - 1]![0]},${baseline}`}
                fill={color}
                // Overlapping fills must stay readable, so thin them out as
                // series are added rather than stacking to mud.
                opacity={series.length > 1 ? 0.18 : 0.12}
              />
            )}
            <polyline
              points={line}
              fill="none"
              stroke={color}
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {pts.map((p, i) => (
              <circle key={i} cx={p[0]} cy={p[1]} r={3.5} fill={color} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

export function LineChart({
  data,
  series,
  height = 200,
}: {
  data?: Datum[];
  series?: Series[];
  height?: number;
}) {
  const s = toSeries(data, series);
  return (
    <div>
      <Plot series={s} height={height} area={false} />
      <Legend series={s} />
    </div>
  );
}

export function AreaChart({
  data,
  series,
  height = 200,
}: {
  data?: Datum[];
  series?: Series[];
  height?: number;
}) {
  const s = toSeries(data, series);
  return (
    <div>
      <Plot series={s} height={height} area />
      <Legend series={s} />
    </div>
  );
}

/* ------------------------------------------------------------------- donut */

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
        <title>
          {rows.length
            ? `Donut chart: ${rows
                .map(
                  (d) => `${d.label ?? "?"} ${Math.round((num(d.value) / total) * 100)}%`,
                )
                .join(", ")}`
            : "Empty donut chart"}
        </title>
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
            <span className="text-slate-600 dark:text-slate-300">{d.label ?? ""}</span>
            <span className="font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {Math.round((num(d.value) / total) * 100)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- sparkline */

export function Sparkline({ values, color }: { values: number[]; color?: string }) {
  const vs = (Array.isArray(values) ? values : []).map((v) => num(v));
  if (vs.length < 2) return null;
  const h = 32;
  const w = 120;
  const max = Math.max(...vs);
  const min = Math.min(...vs);
  const span = max - min || 1;
  const step = w / (vs.length - 1);
  const pts = vs
    .map((v, i) => `${i * step},${h - ((v - min) / span) * (h - 4) - 2}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-full" role="img" aria-label="sparkline">
      <polyline
        points={pts}
        fill="none"
        stroke={color || colorAt(0)}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/* ------------------------------------------------------------------- gauge */

export function Gauge({
  value,
  max = 100,
  color,
}: {
  value: number;
  max?: number;
  color?: string;
}) {
  const pct = Math.max(0, Math.min(1, num(value) / (num(max) || 1)));
  // A 180° arc of radius 60 — its length is πr, which is what we dash against.
  const R = 60;
  const len = Math.PI * R;
  const stroke = color || colorAt(0);
  return (
    <div className="relative w-full max-w-[220px]">
      <svg viewBox="0 0 160 90" className="w-full">
        <title>{`Gauge: ${num(value)} of ${num(max)}`}</title>
        <path
          d={`M 20 80 A ${R} ${R} 0 0 1 140 80`}
          fill="none"
          strokeWidth={14}
          strokeLinecap="round"
          className="stroke-slate-200 dark:stroke-slate-700"
        />
        <path
          d={`M 20 80 A ${R} ${R} 0 0 1 140 80`}
          fill="none"
          stroke={stroke}
          strokeWidth={14}
          strokeLinecap="round"
          strokeDasharray={`${pct * len} ${len}`}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
        {Math.round(pct * 100)}%
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- heatmap */

export function Heatmap({
  rows,
  columns,
}: {
  rows: Array<{ label?: string; values?: number[] }>;
  columns?: string[];
}) {
  const rs = Array.isArray(rows) ? rows : [];
  const all = rs.flatMap((r) => (r.values ?? []).map((v) => num(v)));
  const max = Math.max(1, ...all);
  const min = Math.min(0, ...all);
  const span = max - min || 1;
  const cols = columns ?? [];
  const width = Math.max(...rs.map((r) => r.values?.length ?? 0), cols.length, 1);

  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-1 text-xs">
        {cols.length > 0 && (
          <thead>
            <tr>
              {/* The corner cell labels nothing — a bare `th` would promise a
                  header that isn't there. */}
              <td />
              {Array.from({ length: width }, (_, i) => (
                <th key={i} className="px-1 font-medium text-slate-500 dark:text-slate-400">
                  {cols[i] ?? ""}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rs.map((r, ri) => (
            <tr key={ri}>
              <th className="pr-2 text-right font-medium text-slate-500 dark:text-slate-400">
                {r.label ?? ""}
              </th>
              {Array.from({ length: width }, (_, ci) => {
                const raw = r.values?.[ci];
                const v = num(raw);
                // Empty cells must not read as "zero", so leave them blank.
                const blank = raw === undefined || raw === null;
                return (
                  <td key={ci}>
                    <div
                      title={blank ? "" : `${r.label ?? ""} ${cols[ci] ?? ci}: ${v}`}
                      className="grid h-8 w-8 place-items-center rounded font-medium tabular-nums"
                      style={
                        blank
                          ? undefined
                          : {
                              backgroundColor: colorAt(0),
                              // Floor the alpha so the lowest bucket is still visible.
                              opacity: 0.12 + ((v - min) / span) * 0.88,
                              color: (v - min) / span > 0.55 ? "#fff" : undefined,
                            }
                      }
                    >
                      {blank ? "" : v}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
