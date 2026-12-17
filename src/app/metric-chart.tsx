import { useId, useState, type PointerEvent } from 'react';
import type { CardId, PerformancePoint } from '../shared/generated/ipc';
import { trendHeight, trendSegments, trendWidth } from './overview-trend';

export const digits = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
export const wallTime = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hourCycle: 'h23' });

export function formatBytes(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const unit = units.findIndex((_, index) => index === units.length - 1 || bytes < 1024 ** (index + 1));
  return `${digits.format(bytes / 1024 ** unit)} ${units[unit]}`;
}

export function formatRate(bytes: number | null | undefined) {
  return bytes == null ? '—' : `${formatBytes(bytes)}/s`;
}

export type Metric = Exclude<CardId, 'device'>;
type Series = { label: string; select: (point: PerformancePoint) => number | null };
export const series: Record<Metric, Series[]> = {
  cpu: [{ label: 'CPU', select: (point) => point.cpuPercent }],
  gpu: [{ label: 'GPU', select: (point) => point.gpuPercent }],
  memory: [{ label: '内存', select: (point) => point.memoryPercent }],
  storage: [
    { label: '读取', select: (point) => point.disk?.readBytesPerSecond ?? null },
    { label: '写入', select: (point) => point.disk?.writeBytesPerSecond ?? null },
  ],
  network: [
    { label: '接收', select: (point) => point.traffic?.receiveBytesPerSecond ?? null },
    { label: '发送', select: (point) => point.traffic?.sendBytesPerSecond ?? null },
  ],
};

export function MetricChart({ metric, history, sampledAt, minutes = 1 }: {
  metric: Metric; history: PerformancePoint[]; sampledAt: number; minutes?: number;
}) {
  const windowMs = minutes * 60_000;
  const period = minutes === 1 ? '最近 60 秒' : `最近 ${minutes} 分钟`;
  const gradient = useId();
  const [cursor, setCursor] = useState<number | null>(null);
  const lines = series[metric];
  const percent = lines.length === 1;
  const values = lines.map(({ select }) => history.map((point) => ({ ageMs: point.ageMs, value: select(point) })));
  const ceiling = percent ? 100 : Math.max(1, ...values.flatMap((points) => points.map(({ value }) => value ?? 0)));
  const hasValues = values.some((points) => points.some(({ value }) => value !== null));
  const index = cursor === null ? history.length - 1 : Math.min(cursor, history.length - 1);
  const point = history[index];
  const selected = cursor !== null && point;
  const horizontal = point && 2 + (1 - point.ageMs / windowMs) * (trendWidth - 4);
  const description = point && lines.map(({ label, select }) => {
    const reading = select(point);
    return `${label} ${reading == null ? '—' : percent ? digits.format(reading) + '%' : formatRate(reading)}`;
  }).join(' · ');
  const timestamp = point && wallTime.format(sampledAt - point.ageMs);

  function selectAtPointer(event: PointerEvent<HTMLDivElement>) {
    if (!hasValues) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const age = (1 - (event.clientX - bounds.left) / bounds.width) * windowMs;
    setCursor(history.reduce((best, item, position) =>
      Math.abs(item.ageMs - age) < Math.abs(history[best].ageMs - age) ? position : best, 0));
  }

  return <figure className="overview-trend">
    <div className="overview-trend-plot" onPointerLeave={() => setCursor(null)}
      onPointerMove={selectAtPointer} onPointerDown={selectAtPointer}>
      <svg viewBox={`0 0 ${trendWidth} ${trendHeight}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".22"/>
          <stop offset="100%" stopColor="currentColor" stopOpacity=".025"/>
        </linearGradient></defs>
        {[2, trendHeight / 2, trendHeight - 2].map((position) => <line key={position}
          className="trend-grid" x1="0" x2={trendWidth} y1={position} y2={position} />)}
        {values.map((points, line) => <g className={line === 0 ? 'trend-primary' : 'trend-secondary'} key={lines[line].label}>
          {trendSegments(points, ceiling, windowMs).map((segment) => {
            const [start, vertical] = segment[0];
            const end = segment[segment.length - 1][0];
            const path = segment.map((pair) => pair.join(',')).join(' ');
            return <g key={start}>
              {line === 0 && segment.length > 1 && <polygon stroke="none" fill={`url(#${gradient})`} points={`${start},44 ${path} ${end},44`}/>}
              {segment.length === 1 ? <path d={`M${start},${vertical}h.1`} /> : <polyline points={path} />}
            </g>;
          })}
        </g>)}
        {selected && <line className="chart-cursor" x1={horizontal} x2={horizontal} y1="0" y2={trendHeight}/>}
      </svg>
      {hasValues ? <input type="range" min={0} max={history.length - 1} value={index}
        aria-label={lines.map(({ label }) => label).join('、') + period + '读数'} aria-valuetext={`${timestamp} ${description}`}
        onFocus={() => setCursor(index)} onBlur={() => setCursor(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.blur();
        }}
        onChange={(event) => setCursor(Number(event.target.value))} /> : <span>暂无趋势数据</span>}
    </div>
    <figcaption>{selected ? <><span>{timestamp}</span><span>{description}</span></> : <>
      <span>{period}</span><span>{hasValues && (percent ? '0–100%' : `上限 ${formatRate(ceiling)}`)}</span>
    </>}</figcaption>
  </figure>;
}
