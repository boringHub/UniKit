import type { CardId, DriveInfo, PerformancePoint, PerformanceSample } from '../shared/generated/ipc';
import { cardMeta } from './overview-layout';

type Threshold = { id: CardId; limit: number; read: (point: PerformancePoint) => number | null };
const thresholds: Threshold[] = [
  { id: 'cpu', limit: 90, read: (point) => point.cpuPercent },
  { id: 'memory', limit: 90, read: (point) => point.memoryPercent },
  { id: 'gpu', limit: 90, read: (point) => point.gpuPercent },
  { id: 'storage', limit: 95, read: (point) => point.disk?.busyPercent ?? null },
];

export function warnings(visible: CardId[], history: PerformancePoint[], interval: number, drives: DriveInfo[]) {
  const results: string[] = [];
  for (const { id, limit, read } of thresholds) {
    if (!visible.includes(id)) continue;
    let previousAge = 0;
    for (let index = history.length - 1; index >= 0; index--) {
      const point = history[index];
      const value = read(point);
      if (value == null || value < limit || point.ageMs - previousAge > interval * 1500 + 500) break;
      if (point.ageMs >= 30_000) {
        const resource = id === 'storage' ? '磁盘活动时间' : cardMeta[id].title + '使用率';
        results.push(`${resource}连续 30 秒达到或超过 ${limit}%`);
        break;
      }
      previousAge = point.ageMs;
    }
  }
  if (visible.includes('storage')) {
    for (const { mountPoint, capacity } of drives) {
      if (capacity.totalBytes > 0 && capacity.availableBytes / capacity.totalBytes <= 0.1) {
        results.push(`${mountPoint} 可用空间仅剩 ${Number((capacity.availableBytes / capacity.totalBytes * 100).toFixed(1))}%`);
      }
    }
  }
  return results;
}

export function summarize(values: (number | null)[]) {
  const valid = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (!valid.length) return null;
  return { average: valid.reduce((sum, value) => sum + value, 0) / valid.length, peak: Math.max(...valid), count: valid.length };
}

type Entry = { name: string; value: number | null };

export function topResources(entries: Entry[]) {
  return entries.filter((entry): entry is { name: string; value: number } => entry.value !== null && Number.isFinite(entry.value))
    .sort((left, right) => right.value - left.value).slice(0, 5);
}

export function resourceRanking(metric: CardId, sample: PerformanceSample, drives: DriveInfo[]) {
  switch (metric) {
    case 'cpu': return topResources(sample.logicalProcessorUsage.map((value, index) => ({ name: `CPU ${index}`, value })));
    case 'storage': return topResources(drives.map(({ mountPoint, capacity }) => ({
      name: mountPoint, value: 100 * (1 - capacity.availableBytes / capacity.totalBytes),
    })));
    case 'network': return topResources((sample.adapters ?? []).map(({ name, rate }) => ({
      name, value: rate ? rate.receiveBytesPerSecond + rate.sendBytesPerSecond : null,
    })));
    case 'gpu': return topResources(sample.gpus.map(({ name, load }) => ({ name, value: load })));
    default: return [];
  }
}
