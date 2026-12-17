import { describe, expect, it } from 'vitest';
import { trendHeight, trendSegments, trendWidth } from './overview-trend';

describe('overview trend', () => {
  it('uses the selected duration for analysis', () => {
    const [segment] = trendSegments([{ ageMs: 450_000, value: 50 }], 100, 900_000);
    expect(segment[0][0]).toBe(trendWidth / 2);
  });

  it('leaves gaps for unavailable samples but shows a measured zero', () => {
    expect(trendSegments([
      { ageMs: 60_000, value: 100 },
      { ageMs: 30_000, value: null },
      { ageMs: 0, value: 0 },
    ], 100)).toEqual([[[2, 2]], [[trendWidth - 2, trendHeight - 2]]]);
  });

  it('positions samples by elapsed time rather than filling the whole minute', () => {
    const [segment] = trendSegments([{ ageMs: 5_000, value: 50 }, { ageMs: 0, value: 75 }], 100);
    expect(segment).toHaveLength(2);
    expect(segment[0][0]).toBeCloseTo(218.33);
    expect(segment[1][0]).toBe(trendWidth - 2);
  });
});
