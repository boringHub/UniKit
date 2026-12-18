import { useEffect, useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { host } from '../core/ipc/client';
import { ContentSurface } from '../core/theme/theme';
import type { Capacity, CardLayout, ComputerOverview as ComputerInfo, MetricState, OverviewCards, PerformanceSample } from '../shared/generated/ipc';
import { CardIcon, OverviewCardDialog } from './overview-card-settings';
import { CardDetails } from './card-details';
import { AnalysisDialog } from './analysis-dialog';
import { warnings } from './overview-analysis';
import { cardMeta, fallbackLayout } from './overview-layout';
import { digits, formatBytes, formatRate, MetricChart, wallTime } from './metric-chart';
import './overview.css';

const cardSettingsKey = ['overview-cards'];
const performanceKey = ['computer-performance'];

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

function isDocumentVisible() { return document.visibilityState === 'visible'; }

function mib(value: number) { return formatBytes(value * 1024 ** 2); }

function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor(seconds / 3_600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return [days > 0 && `${days} 天`, hours > 0 && `${hours} 小时`, `${minutes} 分钟`].filter(Boolean).join(' ');
}

function Timestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{wallTime.format(value)}</time>;
}

function CapacityReading({ capacity, label }: { capacity: Capacity; label: string }) {
  const used = Math.max(capacity.totalBytes - capacity.availableBytes, 0);
  return <div className="capacity-reading">
    <meter aria-label={label + '使用量'} min={0} max={capacity.totalBytes} value={used} />
    <p>{formatBytes(used)} 已用 · {formatBytes(capacity.availableBytes)} 可用 / {formatBytes(capacity.totalBytes)} 总容量</p>
  </div>;
}

function percent(value: number) { return `${digits.format(value)}%`; }

function RatePair({ primary, secondary }: {
  primary: [string, number | null | undefined]; secondary: [string, number | null | undefined];
}) {
  return <dl className="overview-rates">
    {[primary, secondary].map(([label, rate], index) => <div key={label}>
      <dt><span className={index === 0 ? 'rate-primary' : 'rate-secondary'} aria-hidden="true" />{label}</dt>
      <dd>{formatRate(rate)}</dd>
    </div>)}
  </dl>;
}

function missingMetric(state: MetricState | undefined, paused: boolean) {
  if (paused) return '采样已暂停';
  if (state === 'warming') return '正在建立采样基线…';
  if (state === 'unavailable') return '当前无法读取';
  return '等待采样…';
}

function OverviewCard({ item, computer, live, paused, snapshotError }: {
  item: CardLayout; computer?: ComputerInfo; live?: PerformanceSample | null; paused: boolean; snapshotError: boolean;
}) {
  const { id, size } = item;
  const history = live?.history ?? [];
  const current = history.at(-1);
  const cpu = computer?.processor;
  const memory = live?.memory;
  const details = live?.memoryDetails;
  const adapters = live?.adapters;
  const selected = adapters?.filter((adapter) => adapter.included) ?? [];
  const drives = computer?.drives ?? [];
  const gpu = live?.gpus ?? [];
  const mainGpu = gpu.reduce<typeof gpu[number] | undefined>((best, device) =>
    !best || (device.load ?? -1) > (best.load ?? -1) ? device : best, undefined);
  const load = id === 'cpu' ? current?.cpuPercent : id === 'memory' ? current?.memoryPercent : current?.gpuPercent;
  const tag = {
    cpu: live?.frequencyMhz ? `${digits.format(live.frequencyMhz)} MHz` : 'CPU',
    memory: memory ? `${formatBytes(memory.totalBytes)} 总计` : 'RAM',
    storage: current?.disk?.busyPercent != null ? `活动 ${percent(current.disk.busyPercent)}` : 'I/O',
    network: selected.length === 1 && selected[0].linkMbps ? `${digits.format(selected[0].linkMbps)} Mbps` : '实时速率',
    gpu: gpu.length > 1 ? `${gpu.length} 块显卡` : 'GPU',
    device: computer ? <Timestamp value={computer.sampledAt} /> : '',
  }[id];
  const info = {
    cpu: cpu?.physicalCores ? `${cpu.physicalCores} 核心 · ${cpu.logicalProcessors} 个逻辑处理器` : cpu ? `${cpu.logicalProcessors} 个逻辑处理器` : '处理器总利用率',
    memory: memory ? `${formatBytes(memory.totalBytes - memory.availableBytes)} 已用 · ${formatBytes(memory.availableBytes)} 可用` : '物理内存占用',
    gpu: mainGpu?.name ?? (live ? '未检测到可监测的硬件显卡' : '正在检测显卡…'),
    network: selected.length === 1 ? selected[0].name : selected.length > 1 ? `${selected.length} 个硬件接口合计` : '没有活动的网络接口',
    storage: drives.length ? `${drives.length} 个本地卷 · ${formatBytes(drives.reduce((total, drive) => total + drive.capacity.availableBytes, 0))} 可用` : '物理磁盘总吞吐',
    device: '',
  }[id];
  const missing = (state?: MetricState) => missingMetric(state ?? (live ? 'unavailable' : undefined), paused);
  const expanded = size === 'large';
  return <ContentSurface className="metric-card" data-metric={id} data-size={size} aria-labelledby={'overview-' + id}>
    <header className="overview-card-heading">
      <h2 id={'overview-' + id}><CardIcon id={id}/>{cardMeta[id].title}</h2><span>{tag}</span>
    </header>
    {id === 'device' ? computer ? <dl className="overview-device-info">
      <div><dt>设备名称</dt><dd>{computer.deviceName ?? '未能读取'}</dd></div>
      <div><dt>操作系统</dt><dd>{computer.osVersion ?? '未能读取'}</dd></div>
      <div><dt>已运行</dt><dd>{formatUptime(computer.uptimeSeconds)}</dd></div>
      {size !== 'small' && <div><dt>处理器</dt><dd>{cpu?.model ?? '未能读取'}</dd></div>}
      {expanded && <div><dt>上次启动</dt><dd>{new Date(computer.sampledAt - computer.uptimeSeconds * 1000).toLocaleString('zh-CN')}</dd></div>}
    </dl> : <p>{snapshotError ? '无法读取设备信息。' : '正在读取设备信息…'}</p> : <>
      {id === 'storage' ? <RatePair primary={['读取', current?.disk?.readBytesPerSecond]} secondary={['写入', current?.disk?.writeBytesPerSecond]} />
        : id === 'network' ? <RatePair primary={['接收', current?.traffic?.receiveBytesPerSecond]} secondary={['发送', current?.traffic?.sendBytesPerSecond]} />
        : <p className="overview-value" data-missing={load == null || undefined}>
          {load != null ? percent(load) : id === 'gpu' && live?.gpuState === 'unavailable' ? 'GPU 负载不可用'
            : missing(id === 'cpu' ? live?.cpuState : id === 'gpu' ? live?.gpuState : undefined)}
        </p>}
      <p className="overview-card-detail">{id === 'storage' && !current?.disk ? missing(live?.diskState)
        : id === 'network' && !current?.traffic && adapters?.length !== 0 ? missing(adapters ? 'warming' : undefined) : info}</p>
      {id === 'gpu' && live?.gpuState === 'unavailable' && !history.some((point) => point.gpuPercent != null)
        ? <p className="gpu-unavailable">{mainGpu ? '无法读取 Windows GPU 引擎计数器。' : '仅支持 Windows 可识别的硬件显卡。'}可在卡片设置中隐藏此卡片。</p>
        : <MetricChart metric={id} history={history} sampledAt={live?.sampledAt ?? 0}/>}
      {id === 'cpu' && <CardDetails title="处理器与核心负载">
        <p>{cpu?.model ?? '未能读取处理器型号'}</p>
        <dl className="overview-core-list">{live?.logicalProcessorUsage.map((usage, index) => <div key={index}>
          <dt>CPU {index}</dt><dd>{usage === null ? '未能读取' : <>
            <meter min={0} max={100} value={usage} aria-label={`CPU ${index} 使用率`} /><span>{percent(usage)}</span>
          </>}</dd></div>)}
        </dl>
      </CardDetails>}
      {id === 'memory' && <CardDetails title="内存分配">
        {memory && <CapacityReading capacity={memory} label="内存"/>}
        {details ? <p>系统缓存 {mib(details.cachedMib)} · 已提交 {mib(details.committedMib)} / {mib(details.commitLimitMib)}</p> : <p>分配明细不可用</p>}
      </CardDetails>}
      {id === 'storage' && <CardDetails title="磁盘空间">
        {drives.length ? <dl className="drive-list">{drives.map((drive) => <div key={drive.mountPoint}>
          <dt>{drive.mountPoint} {drive.kind}</dt><dd><CapacityReading capacity={drive.capacity} label={drive.mountPoint}/></dd>
        </div>)}</dl> : <p>{computer ? '没有可显示的本地磁盘。' : snapshotError ? '磁盘容量不可用。' : '正在读取容量…'}</p>}
      </CardDetails>}
      {id === 'network' && !!adapters?.length && <CardDetails title={`网络接口明细（${adapters.length}）`}>
        <dl className="overview-adapters">{adapters.map((adapter) => <div key={adapter.id}>
          <dt>{adapter.name}{adapter.included ? ' · 已计入' : ''}{adapter.linkMbps ? ` · ${digits.format(adapter.linkMbps)} Mbps` : ''}</dt>
          <dd>{adapter.rate ? <>接收 {formatRate(adapter.rate.receiveBytesPerSecond)} · 发送 {formatRate(adapter.rate.sendBytesPerSecond)}</> : '正在建立采样基线…'}</dd>
        </div>)}</dl>
      </CardDetails>}
      {id === 'gpu' && mainGpu && <CardDetails title="显存与各显卡负载">
        {gpu.map((device, index) => <div key={index}>
          <strong>{device.name} · {device.load == null ? '未能读取' : percent(device.load)}</strong>
          <p>专用显存 {device.usedMib == null ? '—' : mib(device.usedMib)} / {mib(device.dedicatedMib)} · 共享用量 {device.sharedMib == null ? '—' : mib(device.sharedMib)}</p>
        </div>)}
        <p>总览取所有显卡中最繁忙引擎的利用率。</p>
      </CardDetails>}
    </>}
  </ContentSurface>;
}

export function ComputerOverview() {
  const queryClient = useQueryClient();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const visible = useSyncExternalStore(subscribeToVisibility, isDocumentVisible);
  const settings = useQuery({ queryKey: cardSettingsKey, queryFn: host.overviewCards, staleTime: Infinity, retry: false });
  useEffect(() => {
    // Do not replace an open draft. Its original revision still fences the save;
    // closing the dialog or returning to this page picks up changes made elsewhere.
    if (settingsOpen) return;
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: cardSettingsKey }); };
    const listener = host.onOverviewChanged(refresh);
    void listener.then(refresh).catch(() => undefined);
    return () => { void listener.then((stop) => stop()).catch(() => undefined); };
  }, [settingsOpen, queryClient]);
  const layoutReady = !!settings.data || settings.isError;
  const layout = settings.data?.value ?? fallbackLayout;
  const items = layout.items.filter((item) => item.visible);
  const count = items.length;
  const metrics = items.map(({ id }) => id).filter((id) => id !== 'device');
  const showLive = metrics.length > 0;
  const showSnapshot = items.some(({ id }) => ['cpu', 'storage', 'device'].includes(id));
  const watching = layoutReady && visible && showLive;
  const overview = useQuery({
    queryKey: ['computer-overview'], queryFn: host.computerOverview,
    enabled: layoutReady && visible && showSnapshot, refetchInterval: 60_000, staleTime: 60_000, retry: false,
  });
  const performance = useQuery({
    queryKey: performanceKey, queryFn: host.performanceSample, enabled: watching, gcTime: 0,
    // Updated by the sampler event; retry a missed notification without driving the counters.
    refetchInterval: ({ state }) => state.data?.paused ? false : state.data?.sample ? layout.intervalSeconds * 2000 : 1000,
  });
  const control = useMutation({
    mutationFn: host.performanceControl,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: performanceKey }),
  });
  useEffect(() => {
    if (!watching) return;
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: performanceKey }); };
    const listener = host.onPerformance(refresh);
    void listener.then(refresh).catch(() => undefined);
    void host.performanceControl('foreground').catch(() => undefined);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      void host.performanceControl('background').catch(() => undefined);
      void listener.then((stop) => stop()).catch(() => undefined);
    };
  }, [watching, queryClient]);
  const computer = overview.data;
  const live = performance.data?.sample;
  const paused = performance.data?.paused ?? false;
  const refreshing = (showSnapshot && overview.isFetching) || (showLive && control.isPending);
  const alerts = paused || !live || performance.isError ? [] : warnings(
    metrics, live.history, layout.intervalSeconds, overview.isError ? [] : computer?.drives ?? [],
  );

  async function saveCards(value: OverviewCards, expectedRevision: number) {
    const result = await host.saveOverviewCards({ value, expectedRevision });
    queryClient.setQueryData(cardSettingsKey, result);
  }

  return <>
    <div className="overview-actions">
      <div className="overview-status">
        {layoutReady && showLive && <><span className="overview-indicator" data-live={!paused && !performance.isError && !!live || undefined} aria-hidden="true" />
          <p>{paused ? '采样已暂停' : performance.isError ? '采样失败' : live ? `实时监测 · 每 ${layout.intervalSeconds} 秒更新` : '正在启动实时监测…'}
            {live && <> · <Timestamp value={live.sampledAt} /></>}
          </p></>}
        {(!layoutReady || !showLive) && <p>{computer && showSnapshot ? <>系统信息读取于 <Timestamp value={computer.sampledAt} /></> : '系统概览'}</p>}
      </div>
      <div className="overview-action-buttons">
        {layoutReady && showLive && <button type="button" aria-haspopup="dialog" disabled={!live} onClick={() => setAnalysisOpen(true)}>监测分析</button>}
        {layoutReady && showLive && <button type="button" disabled={control.isPending || !performance.data}
          onClick={() => control.mutate(paused ? 'resume' : 'pause')}>{paused ? '继续监测' : '暂停'}</button>}
        {layoutReady && count > 0 && <button type="button" disabled={refreshing || (showLive && paused)} onClick={() => {
          if (showSnapshot) void overview.refetch();
          if (showLive) control.mutate('refresh');
        }}>刷新</button>}
        <button type="button" className="customize" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M2 6h3m5 0h8M2 14h8m5 0h3"/><circle cx="7.5" cy="6" r="2.5"/><circle cx="12.5" cy="14" r="2.5"/></svg>
          卡片设置 {layoutReady && <span>{count}/{layout.items.length}</span>}
        </button>
      </div>
    </div>
    {settings.isError && <p className="notice" role="alert">无法加载布局，暂用默认卡片。可在卡片设置中重试。</p>}
    {showLive && control.isError && <p className="notice" role="alert">{control.error.message}</p>}
    {alerts.length > 0 && <div role="status" className="overview-alerts"><strong>资源提醒</strong>
      <span>{alerts.join('；')}</span>
    </div>}
    {showSnapshot && overview.isError && <p role="alert" className="notice">
      {computer ? '系统信息刷新失败，显示上次读数。' : overview.error.message}
    </p>}
    {showLive && performance.isError && <p role="status" className="notice">
      {live ? '实时采样失败，以下图表为最后一次成功采样。' : performance.error.message}
    </p>}
    {!layoutReady ? <p role="status">正在载入概览卡片…</p> : count ? <div className="overview-cards">
      {items.map((item) => <OverviewCard key={item.id} item={item} computer={computer} live={live} paused={paused} snapshotError={overview.isError}/>)}
    </div> : <ContentSurface className="overview-empty">
      <h2>概览没有可见卡片</h2><p>可以在卡片设置中重新开启想看的项目。</p>
      <button type="button" className="primary" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>选择卡片</button>
    </ContentSurface>}
    {analysisOpen && showLive && <AnalysisDialog metrics={metrics} computer={computer} close={() => setAnalysisOpen(false)}/>}
    {settingsOpen && <OverviewCardDialog settings={settings.data} onClose={() => setSettingsOpen(false)} onSave={saveCards}
      onReload={async () => (await settings.refetch()).isSuccess}
      fallback={settings.isError ? <><p role="alert">{settings.error.message}</p>
        <button type="button" disabled={settings.isFetching} onClick={() => void settings.refetch()}>重新读取</button></>
        : <p role="status">正在读取卡片设置…</p>} />}
  </>;
}
