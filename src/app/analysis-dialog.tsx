import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { host } from '../core/ipc/client';
import type { ComputerOverview, PerformanceSample } from '../shared/generated/ipc';
import { digits, formatBytes, formatRate, MetricChart, series, wallTime, type Metric } from './metric-chart';
import { cardMeta } from './overview-layout';
import { resourceRanking, summarize } from './overview-analysis';

const rankingTitles = {
  cpu: '逻辑处理器负载', storage: '本地卷空间占用率', network: '各接口收发总速率', gpu: '显卡负载',
};

function Ranking({ metric, sample, computer }: { metric: Metric; sample: PerformanceSample; computer?: ComputerOverview }) {
  if (metric === 'memory') {
    const memory = sample.memory;
    return memory && <div className="analysis-memory">
      <h3>物理内存分配</h3>
      <meter min={0} max={memory.totalBytes} value={memory.totalBytes - memory.availableBytes} aria-label="已用内存" />
      <p>已用 {formatBytes(memory.totalBytes - memory.availableBytes)} · 可用 {formatBytes(memory.availableBytes)} · 总计 {formatBytes(memory.totalBytes)}</p>
    </div>;
  }
  const ranking = resourceRanking(metric, sample, computer?.drives ?? []);
  const maximum = metric === 'network' ? Math.max(1, ranking[0]?.value ?? 0) : 100;
  return <div className="analysis-ranking">
    <h3>{rankingTitles[metric]}排行 <span>{metric === 'storage' && computer ? wallTime.format(computer.sampledAt) : '采样时'} · 前 5 项</span></h3>
    {ranking.length ? <ol>{ranking.map(({ name, value }, index) => <li key={index}>
      <span>{index + 1}</span><strong title={name}>{name}</strong>
      <progress aria-label={name} max={maximum} value={value} />
      <span>{metric === 'network' ? formatRate(value) : `${digits.format(value)}%`}</span>
    </li>)}</ol> : <p>暂无可用于排行的读数。</p>}
  </div>;
}

export function AnalysisDialog({ metrics, computer, close }: {
  metrics: Metric[]; computer?: ComputerOverview; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const [metric, setMetric] = useState(metrics[0]);
  const [minutes, setMinutes] = useState(1);
  const query = useQuery({
    queryKey: ['performance-analysis'], queryFn: host.performanceAnalysis, gcTime: 0, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const sample = query.data;
  const history = sample?.history.filter((point) => point.ageMs <= minutes * 60_000) ?? [];
  const format = (value: number | null) => value === null ? '—' : series[metric].length === 1 ? `${digits.format(value)}%` : formatRate(value);
  return <dialog ref={dialog} onClose={close} className="overview-dialog glass-surface analysis-dialog" aria-labelledby="analysis-heading">
    <header className="analysis-header">
      <div><h2 id="analysis-heading">监测分析</h2>
        <p>{sample ? `快照截至 ${wallTime.format(sample.sampledAt)} · 本次连续监测` : '读取本次监测数据'}</p>
      </div>
      <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>更新快照</button>
    </header>
    {query.isError && <p role="alert">{query.error.message}</p>}
    {sample ? <>
      <div className="analysis-controls">
        <select aria-label="分析指标" value={metric} onChange={(event) => setMetric(event.target.value as Metric)}>
          {metrics.map((id) => <option key={id} value={id}>{cardMeta[id].title}</option>)}
        </select>
        <div role="group" aria-label="回看范围">{[1, 5, 15].map((duration) =>
          <button type="button" key={duration} aria-pressed={minutes === duration} onClick={() => setMinutes(duration)}>{duration} 分钟</button>)}</div>
      </div>
      <section className="analysis-content" data-metric={metric}>
        <table aria-label="所选时段统计">
          <thead><tr><th>指标</th><th>最新</th><th>样本均值</th><th>峰值</th><th>有效点</th></tr></thead>
          <tbody>{series[metric].map(({ label, select }, index) => {
            const values = history.map(select);
            const stats = summarize(values);
            return <tr key={label}>
              <th scope="row"><span className={index ? 'rate-secondary' : 'rate-primary'} />{label}</th>
              <td>{format(values.at(-1) ?? null)}</td><td>{format(stats?.average ?? null)}</td>
              <td>{format(stats?.peak ?? null)}</td><td>{stats?.count ?? 0}</td>
            </tr>;
          })}</tbody>
        </table>
        <MetricChart key={`${metric}-${minutes}`} metric={metric} history={history} minutes={minutes} sampledAt={sample.sampledAt}/>
        <Ranking metric={metric} sample={sample} computer={computer}/>
      </section>
    </> : !query.isError && <p role="status">{query.isFetching ? '正在读取快照…' : '暂无数据，请先开启实时监测。'}</p>}
    <footer className="overview-dialog-actions">
      <p>仅保留最近 15 分钟，缺失读数不计入统计。</p>
      <button type="button" onClick={() => dialog.current?.close()}>关闭</button>
    </footer>
  </dialog>;
}
