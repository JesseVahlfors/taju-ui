// A calm, accessible categorical palette used by the chart components.
// Values chosen to read well on both light and dark surfaces.
export const CHART_COLORS = [
  "#6366f1", // indigo
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ef4444", // red
  "#0ea5e9", // sky
  "#a855f7", // violet
  "#ec4899", // pink
  "#14b8a6", // teal
  "#f97316", // orange
  "#84cc16", // lime
];

export function colorAt(i: number): string {
  return CHART_COLORS[i % CHART_COLORS.length];
}
