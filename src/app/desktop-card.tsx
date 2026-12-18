import { useState } from 'react';
import { host } from '../core/ipc/client';
import { useCardDrag, useLauncher } from '../core/launcher';
import { useRegistry } from '../core/registry/registry';
import { EntryMark } from './launcher';

export function DesktopCard() {
  const { state, error: storageError } = useLauncher();
  const registry = useRegistry();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { move, dragProps } = useCardDrag(setError);
  const message = error || storageError || registry.error?.message;

  async function act(operation: () => Promise<void>) {
    setError(''); setBusy(true);
    try { await operation(); }
    catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  function toggle() {
    if (busy) return;
    void act(async () => {
      await host.cardAction(expanded ? 'collapse' : 'expand');
      setExpanded(!expanded);
    });
  }

  return <main className="desktop-card floating-surface" aria-label="启动器常驻卡片"
    onKeyDown={(event) => { if (expanded && event.key === 'Escape') toggle(); }}>
    <div className="card-strip">
      <button className="card-handle" title="拖动卡片或用方向键微调" aria-label="移动卡片，使用方向键微调"
        onKeyDown={(event) => {
          if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          move(event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0,
            event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0);
        }} {...dragProps}>⠿</button>
      <button className="card-open" disabled={busy} onClick={() => void act(() => host.cardAction('open'))}>
        <span className="brand-mark" aria-hidden="true" />{message && !expanded ? <span role="alert" title={message}>{message}</span> : '搜索工具、页面和命令'}
      </button>
      <button className="card-expand" aria-label={expanded ? '收起收藏' : '展开收藏'} aria-expanded={expanded} disabled={busy} onClick={toggle}>
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round"><path d="m5 9 7 7 7-7" /></svg>
      </button>
    </div>
    {expanded && <section>
      <h2>我的收藏</h2>
      {message && <p role="alert">{message}</p>}
      {!state?.favorites.length && <p>在工具箱或启动器中点亮星标，常用工具就会出现在这里。</p>}
      {state?.favorites.map((id) => {
        const item = registry.data?.entries.find((entry) => entry.id === id && entry.available);
        return <button key={id} disabled={!item || busy} onClick={() => void act(async () => {
          if (item?.command) await host.cardAction({ command: { id } });
          else await host.activatePage(id);
          await host.cardAction('collapse');
          setExpanded(false);
        })}>
          <EntryMark item={item} />{item?.title ?? '暂不可用'}
        </button>;
      })}
    </section>}
  </main>;
}
