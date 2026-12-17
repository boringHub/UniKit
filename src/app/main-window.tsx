import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { host, isTauri } from '../core/ipc/client';
import { useRegistry } from '../core/registry/registry';
import { useLauncher } from '../core/launcher';
import { ContentSurface, GlassSurface } from '../core/theme/theme';
import { Toolbox } from '../toolbox/toolbox';
import { toolboxRoute } from '../toolbox/tools';
import { Settings } from './settings';
import { AppearanceSettings } from './appearance-settings';
import { LauncherSettings } from './launcher-settings';
import { ToolSettings } from './tool-settings';
import { SideNavigation } from './side-navigation';
import { TitleBar } from './title-bar';
import { ComputerOverview } from './computer-overview';

export function MainWindow() {
  const registry = useRegistry();
  const navigate = useNavigate();
  const location = useLocation();
  const [actionError, setActionError] = useState('');
  const snapshot = registry.data;
  const pages = snapshot?.entries ?? [];
  const active = pages.find((page) => page.available && page.route === location.pathname);
  const toolboxActive = active?.route === toolboxRoute || active?.kind === 'tool';
  const { change, error } = useLauncher();
  const recorded = useRef(location.key);

  useEffect(() => {
    if (!active || recorded.current === location.key) return;
    recorded.current = location.key;
    if (active.kind === 'tool') {
      void navigate(toolboxRoute, { replace: true });
      void host.activatePage(active.id).catch((problem: Error) => setActionError(problem.message));
      return;
    }
    change({ action: 'record', id: active.id });
  }, [active, location.key, change, navigate]);

  useEffect(() => {
    if (!isTauri()) return;
    const listener = host.onPage(({ route }) => { void navigate(route); });
    void listener.catch(() => setActionError('无法监听启动器导航。'));
    return () => { void listener.then((stop) => stop()).catch(() => undefined); };
  }, [navigate]);

  return <div className="desktop-window floating-surface main-window">
    <TitleBar />
    <div className="workspace" data-navigation={snapshot ? '' : undefined}>
      {snapshot && <aside className="workspace-sidebar">
        <GlassSurface className="sidebar"><SideNavigation snapshot={snapshot} /></GlassSurface>
      </aside>}
      <main className="workspace-main" aria-label={active?.title}>
        {actionError && <p role="alert" className="notice">{actionError}</p>}
        {error && (toolboxActive || active?.route === '/settings/launcher') && <p role="alert" className="notice">{error}</p>}
        {!isTauri() ? <ContentSurface><h1>UniKit</h1><p>请在桌面应用中打开工作台。使用 <code>pnpm tauri dev</code> 启动。</p></ContentSurface>
          : registry.isError ? <ContentSurface><h1>无法加载导航</h1><p role="alert">{registry.error.message}</p><button onClick={() => void registry.refetch()}>重试</button></ContentSurface>
          : !snapshot ? <p role="status">正在加载工作台…</p>
          : !active ? <ContentSurface><h1>找不到此页面</h1><NavLink to="/">返回概览</NavLink></ContentSurface>
          : toolboxActive ? null
          : active.route === '/' ? <ComputerOverview />
          : active.route === '/settings' ? <Settings />
          : active.route === '/settings/appearance' ? <AppearanceSettings />
          : active.route === '/settings/launcher' ? <LauncherSettings />
          : active.route === '/settings/tools' ? <ToolSettings />
          : <ContentSurface><h2>尚未实现</h2><p>此页面已加入导航，功能将在后续阶段接入。</p></ContentSurface>}
        {snapshot && <Toolbox entries={pages} hidden={!toolboxActive} />}
      </main>
    </div>
  </div>;
}
