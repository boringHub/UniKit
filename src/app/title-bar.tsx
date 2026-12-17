import { useEffect, useState } from 'react';
import { isTauri, windowChrome } from '../core/ipc/client';
import { GlassSurface } from '../core/theme/theme';

type ToolTitle = { title: string; mark: string; category?: string | null; pinned: boolean; pending: boolean; togglePin: () => void };

export function TitleBar({ tool }: { tool?: ToolTitle }) {
  const desktop = isTauri();
  const [maximized, setMaximized] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    let latest = 0;
    async function refresh() {
      const sequence = ++latest;
      try {
        const state = await windowChrome.isMaximized();
        if (!disposed && sequence === latest) setMaximized(state);
      } catch {
        // The controls remain usable if the native state cannot be read.
      }
    }

    const listener = windowChrome.onResize(() => { void refresh(); });
    void listener.finally(refresh).catch(() => undefined);
    return () => {
      disposed = true;
      void listener.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, [desktop]);

  async function run(action: () => Promise<void>, failure: string) {
    setError('');
    try { await action(); }
    catch { setError(failure); }
  }

  const maximizeLabel = maximized ? '还原窗口' : '最大化窗口';
  const closeLabel = tool ? '关闭工具并清除草稿' : '关闭窗口（隐藏到托盘）';

  return <>
    <GlassSurface className="title-bar" data-maximized={maximized || undefined}>
      <div className="title-bar-drag" data-tauri-drag-region={desktop ? 'deep' : undefined}>
        {tool ? <span className="toolbox-mark" data-category={tool.category} aria-hidden="true">{tool.mark}</span>
          : <span className="brand-mark" aria-hidden="true" />}
        <span>{tool?.title ?? 'UniKit'}</span>
      </div>
      {desktop && <div className="title-bar-controls" role="group" aria-label="窗口控制">
        {tool && <button type="button" className="window-button window-pin" aria-label="窗口置顶" aria-pressed={tool.pinned}
          title={tool.pinned ? '取消置顶' : '窗口置顶'} disabled={tool.pending} onClick={tool.togglePin}>
          <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
            strokeLinejoin="round" fill={tool.pinned ? 'currentColor' : 'none'} aria-hidden="true">
            <path d="M7 3h10l-2 3v5l3 3v1H6v-1l3-3V6zM12 15v6" />
          </svg>
        </button>}
        <button type="button" className="window-button" aria-label="最小化窗口" title="最小化"
          onClick={() => void run(windowChrome.minimize, '无法最小化窗口。')}>
          <span className="window-glyph minimize" aria-hidden="true" />
        </button>
        <button type="button" className="window-button" aria-label={maximizeLabel} title={maximizeLabel}
          onClick={() => void run(windowChrome.toggleMaximize, '无法切换窗口大小。')}>
          <span className={'window-glyph ' + (maximized ? 'restore' : 'maximize')} aria-hidden="true" />
        </button>
        <button type="button" className="window-button window-close" aria-label={closeLabel} title={closeLabel}
          onClick={() => void run(windowChrome.close, '无法关闭窗口。')}>
          <span className="window-glyph close" aria-hidden="true" />
        </button>
      </div>}
    </GlassSurface>
    {error && <p className="window-error notice" role="alert">{error}</p>}
  </>;
}
