import { useEffect, useRef, useState } from 'react';
import { host, isTauri } from '../core/ipc/client';
import { findPages, useRegistry } from '../core/registry/registry';
import { GlassSurface } from '../core/theme/theme';

export function Launcher() {
  const registry = useRegistry();
  const [term, setTerm] = useState('');
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const results = findPages(registry.data?.entries ?? [], term);
  const active = results[Math.min(index, results.length - 1)];

  useEffect(() => {
    const focusSearch = () => { search.current?.focus(); };
    focusSearch();
    window.addEventListener('focus', focusSearch);
    return () => window.removeEventListener('focus', focusSearch);
  }, []);

  useEffect(() => {
    if (active) document.getElementById(active.id)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  async function activate(id: string) {
    if (opening) return;
    setError('');
    setOpening(true);
    try { await host.activatePage(id); setTerm(''); setIndex(0); }
    catch (problem) { setError((problem as Error).message); }
    finally { setOpening(false); }
  }

  return <main className="launcher-wrap"><GlassSurface className="launcher">
    <h1>启动器</h1>
    <form onSubmit={(event) => { event.preventDefault(); if (active) void activate(active.id); }}>
      <label className="visually-hidden" htmlFor="page-search">查找页面</label>
      <input ref={search} id="page-search" placeholder="查找页面" value={term} autoComplete="off" role="combobox"
        aria-autocomplete="list" aria-controls="page-results" aria-expanded="true" aria-activedescendant={active?.id}
        onChange={(event) => { setTerm(event.target.value); setIndex(0); setError(''); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            void host.hideLauncher().catch((problem: Error) => setError(problem.message));
          } else if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            const current = Math.min(index, results.length - 1);
            setIndex((current + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length);
          }
        }} />
    </form>
    <ul id="page-results" role="listbox" aria-label="页面搜索结果">
      {results.map((page) => <li key={page.id} id={page.id} role="option" aria-selected={active?.id === page.id}
        onMouseDown={(event) => event.preventDefault()} onClick={() => void activate(page.id)}>
        <strong>{page.title}</strong><span>{page.description}</span>
      </li>)}
    </ul>
    {error || registry.isError ? <p role="alert" className="notice">{error || registry.error?.message}</p>
      : !isTauri() ? <p>请在桌面应用中使用启动器。</p>
      : registry.isPending ? <p role="status">正在加载页面…</p>
      : results.length === 0 ? <p role="status">没有匹配的页面。</p> : null}
    <footer><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></footer>
  </GlassSurface></main>;
}
