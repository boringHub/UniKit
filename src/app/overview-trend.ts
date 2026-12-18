export const trendWidth = 240;
export const trendHeight = 46;

type TrendSample = { ageMs: number; values: readonly (number | null)[] };

function isReading(value: number | null): value is number {
  return value !== null && value >= 0 && Number.isFinite(value);
}

export function layoutTrend(samples: readonly TrendSample[], windowMs?: number) {
  const first = samples.findIndex(({ values }) => values.some(isReading));
  if (first === -1) return [];

  // Analysis keeps its selected time window, even when monitoring has just started.
  if (windowMs !== undefined) {
    return samples.map((sample) => ({
      ...sample, x: 2 + (1 - Math.min(sample.ageMs / windowMs, 1)) * (trendWidth - 4),
    }));
  }

  // All lines on a live card share the same extent, including any gaps inside it.
  let last = samples.length - 1;
  while (!samples[last].values.some(isReading)) last--;
  const oldest = samples[first].ageMs;
  const span = oldest - samples[last].ageMs;
  return samples.slice(first, last + 1).map((sample) => ({
    ...sample, x: span > 0 ? (oldest - sample.ageMs) / span * trendWidth : trendWidth - 2,
  }));
}

export function trendSegments(points: readonly (TrendSample & { x: number })[], line: number, ceiling: number) {
  const segments: [number, number][][] = [];
  let segment: [number, number][] = [];
  for (const { x, values } of points) {
    const value = values[line];
    if (!isReading(value)) {
      segment = [];
      continue;
    }
    if (segment.length === 0) segments.push(segment);
    const vertical = 2 + (1 - Math.min(value / ceiling, 1)) * (trendHeight - 4);
    segment.push([x, vertical]);
  }
  return segments;
}
