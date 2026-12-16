import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { host, isTauri } from '../core/ipc/client';
import { useRegistry } from '../core/registry/registry';
import { ContentSurface, GlassSurface } from '../core/theme/theme';
import { Settings } from './settings';

export function MainWindow() {
  const registry = useRegistry();
  const status = useQuery({ queryKey: ['shell'], queryFn: host.status, enabled: isTauri() });
  const navigate = useNavigate();
  const location = useLocation();
  const [actionError, setActionError] = useState('');
  const snapshot = registry.data;
  const pages = snapshot?.entries ?? [];
  const active = pages.find((page) => page.route === location.pathname);

  useEffect(() => {
    if (!isTauri()) return;
    const listener = host.onPage(({ route }) => { void navigate(route); });
    void listener.catch(() => setActionError('无法监听启动器导航。'));
    return () => { void listener.then((stop) => stop()).catch(() => undefined); };
  }, [navigate]);

  async function openLauncher() {
    setActionError('');
    try { await host.showLauncher(); }
    catch (error) { setActionError((error as Error).message); }
  }

  return <div className="workspace">
    <aside aria-label="UniKit 工作台">
      <GlassSurface className="sidebar">
        <div className="brand"><span className="brand-mark" aria-hidden="true" />UniKit</div>
        {snapshot && <nav aria-label="工作台导航">
          {pages.filter((page) => page.available).map((page) =>
            <NavLink key={page.id} end to={page.route}>{page.title}</NavLink>)}
        </nav>}
      </GlassSurface>
    </aside>
    <main className="workspace-main">
      <GlassSurface className="toolbar">
        <span>本地工作台</span>
        {isTauri() && <button className="outline" onClick={() => void openLauncher()}>
          打开启动器 {status.data?.activeShortcut && <kbd>{status.data.activeShortcut}</kbd>}
        </button>}
      </GlassSurface>
      {actionError && <p role="alert" className="notice">{actionError}</p>}
      {!isTauri() ? <ContentSurface><h1>UniKit</h1><p>请在桌面应用中打开工作台。使用 <code>pnpm tauri dev</code> 启动。</p></ContentSurface>
        : registry.isError ? <ContentSurface><h1>无法加载导航</h1><p role="alert">{registry.error.message}</p><button onClick={() => void registry.refetch()}>重试</button></ContentSurface>
        : !snapshot ? <p role="status">正在加载工作台…</p>
        : !active ? <ContentSurface><h1>找不到此页面</h1><NavLink to="/">返回概览</NavLink></ContentSurface>
        : <>
          <header className="page-heading"><h1>{active.title}</h1><p>{active.description}</p></header>
          {active.route === '/' ? <>
            <ContentSurface aria-labelledby="status-title">
              <h2 id="status-title">运行状态</h2>
              <dl className="status-list">
                <div><dt>桌面宿主</dt><dd>已连接</dd></div>
                <div><dt>本地数据库</dt><dd>{status.data ? (status.data.schemaVersion ? '已连接 · Schema ' + status.data.schemaVersion : '无法打开') : status.isError ? '状态读取失败' : '正在读取…'}</dd></div>
                <div><dt>页面 Registry</dt><dd>修订 {snapshot.revision} · {pages.length} 个页面</dd></div>
              </dl>
              {status.data?.shortcutError && <p className="notice" role="status">{status.data.shortcutError}</p>}
            </ContentSurface>
            <ContentSurface><h2>系统指标</h2><p>CPU、内存、磁盘和网络采集尚未实现。</p></ContentSurface>
          </> : active.route === '/settings' ? <Settings />
            : <ContentSurface><h2>尚未实现</h2><p>此页面已加入导航，功能将在后续阶段接入。</p></ContentSurface>}
        </>}
    </main>
  </div>;
}
