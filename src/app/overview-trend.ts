export const trendWidth = 240;
export const trendHeight = 46;

export function trendSegments(points: readonly { ageMs: number; value: number | null }[], ceiling: number, windowMs = 60_000) {
  const segments: [number, number][][] = [];
  let segment: [number, number][] = [];
  for (const { ageMs, value } of points) {
    if (value === null || value < 0 || !Number.isFinite(value)) {
      segment = [];
      continue;
    }
    if (segment.length === 0) segments.push(segment);
    const horizontal = 2 + (1 - Math.min(ageMs / windowMs, 1)) * (trendWidth - 4);
    const vertical = 2 + (1 - Math.min(value / ceiling, 1)) * (trendHeight - 4);
    segment.push([horizontal, vertical]);
  }
  return segments;
}
