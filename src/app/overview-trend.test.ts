import { describe, expect, it } from 'vitest';
import { layoutTrend, trendHeight, trendSegments, trendWidth } from './overview-trend';

describe('overview trend', () => {
  it('fills the card from the first to the last reading while preserving elapsed time', () => {
    const points = layoutTrend([
      { ageMs: 60_000, values: [null] },
      { ageMs: 55_000, values: [50] },
      { ageMs: 45_000, values: [70] },
      { ageMs: 15_000, values: [0] },
      { ageMs: 0, values: [null] },
    ]);
    expect(points.map(({ x }) => x)).toEqual([0, trendWidth / 4, trendWidth]);
  });

  it('shares the card axis between series, leaving gaps but drawing measured zeroes', () => {
    const points = layoutTrend([
      { ageMs: 10_000, values: [100, null] },
      { ageMs: 5_000, values: [null, 50] },
      { ageMs: 0, values: [0, 100] },
    ]);
    expect(trendSegments(points, 0, 100)).toEqual([[[0, 2]], [[trendWidth, trendHeight - 2]]]);
    expect(trendSegments(points, 1, 100)).toEqual([[[trendWidth / 2, trendHeight / 2], [trendWidth, 2]]]);
  });

  it('keeps a single reading visible without inventing a line during warm-up', () => {
    const missing = { ageMs: 5_000, values: [null] };
    expect(layoutTrend([])).toEqual([]);
    expect(layoutTrend([missing])).toEqual([]);
    const points = layoutTrend([missing, { ageMs: 0, values: [50] }]);
    expect(trendSegments(points, 0, 100)).toEqual([[[trendWidth - 2, trendHeight / 2]]]);
  });

  it('stretches two readings only on cards, not in the one-minute analysis', () => {
    const samples = [{ ageMs: 5_000, values: [50] }, { ageMs: 0, values: [75] }];
    expect(layoutTrend(samples).map(({ x }) => x)).toEqual([0, trendWidth]);
    const analysis = layoutTrend(samples, 60_000);
    expect(analysis[0].x).toBeCloseTo(218.33);
    expect(analysis[1].x).toBe(trendWidth - 2);
    expect(layoutTrend([{ ageMs: 450_000, values: [50] }], 900_000)[0].x).toBe(trendWidth / 2);
  });
});
