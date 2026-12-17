import { expect, it } from 'vitest';
import type { PerformancePoint } from '../shared/generated/ipc';
import { summarize, topResources, warnings } from './overview-analysis';

function reading(age: number, cpuPercent: number | null = 90): PerformancePoint {
  return { ageMs: age * 1000, cpuPercent, gpuPercent: null, memoryPercent: 60, disk: null, traffic: null };
}

it('requires 30 seconds of uninterrupted high readings on a visible card', () => {
  const high = [30, 20, 10, 0].map((age) => reading(age));
  expect(warnings(['cpu'], high, 10, [])).toHaveLength(1);
  expect(warnings(['memory'], high, 10, [])).toHaveLength(0);
  expect(warnings(['cpu'], high.slice(1), 10, [])).toHaveLength(0);
  expect(warnings(['cpu'], [reading(30), reading(0)], 10, [])).toHaveLength(0);
  expect(warnings(['cpu'], [reading(30), reading(0)], 30, [])).toHaveLength(1);
  for (const value of [null, 89]) {
    expect(warnings(['cpu'], [reading(30), reading(20, value), reading(10), reading(0)], 10, [])).toHaveLength(0);
  }
});

it('warns only for visible volumes with at most ten percent available', () => {
  const drives = [10, 11].map((availableBytes) => ({ mountPoint: 'C:', kind: null, capacity: { availableBytes, totalBytes: 100 } }));
  expect(warnings(['storage'], [], 5, drives)).toEqual(['C: 可用空间仅剩 10%']);
  expect(warnings(['network'], [], 5, drives)).toEqual([]);
});

it('counts measured zero, skips missing values and ranks five valid readings', () => {
  expect(summarize([null, 0, 8, 4])).toEqual({ average: 4, peak: 8, count: 3 });
  expect(summarize([null])).toBeNull();
  const readings = [1, 0, 7, null, 3, 5, 4].map((value, index) => ({ value, name: String(index) }));
  expect(topResources(readings).map(({ value }) => value)).toEqual([7, 5, 4, 3, 1]);
});
