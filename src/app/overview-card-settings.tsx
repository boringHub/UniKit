import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { IpcFailure } from '../core/ipc/client';
import type { CardId, CardLayout, CardSize, OverviewCards, OverviewCardSettings } from '../shared/generated/ipc';
import { cardMeta, moveCard } from './overview-layout';

export function CardIcon({ id }: { id: CardId }) {
  return <span className="metric-icon" data-metric={id} aria-hidden="true">
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={cardMeta[id].icon} /></svg>
  </span>;
}

function CardVisibilityForm({ settings, save, close, reload }: {
  settings: OverviewCardSettings;
  save: (value: OverviewCards, revision: number) => Promise<void>;
  close: () => void;
  reload: () => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(settings.value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const changed = draft.intervalSeconds !== settings.value.intervalSeconds || draft.items.some(({ id, size, visible }, index) => {
    const saved = settings.value.items[index];
    return id !== saved.id || visible !== saved.visible || size !== saved.size;
  });

  function changeItem(id: CardId, patch: Partial<Pick<CardLayout, 'size' | 'visible'>>) {
    setDraft({ ...draft, items: draft.items.map((item) => item.id === id ? { ...item, ...patch } : item) });
  }

  function reorder(from: number, to: number) {
    const items = moveCard(draft.items, from, to);
    if (items === draft.items) return;
    setDraft({ ...draft, items });
    setAnnouncement(`${cardMeta[items[to].id].title}已移到第 ${to + 1} 位`);
  }

  async function submit() {
    if (!changed || conflict || saving) return;
    setSaving(true);
    setError('');
    try {
      await save(draft, settings.revision);
      close();
    } catch (cause) {
      const stale = cause instanceof IpcFailure && cause.code === 'CONFLICT';
      setConflict(stale);
      setError(stale ? '卡片设置已变更，请载入最新设置后再编辑。' : cause instanceof Error ? cause.message : '无法保存卡片设置，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <fieldset disabled={saving}>
      <legend className="visually-hidden">显示的信息卡片</legend>
      <div className="layout-editor">
        {draft.items.map(({ id, visible, size }, index) => {
          const { title } = cardMeta[id];
          return <div key={id} className="overview-setting-row" data-index={index} data-dragging={drag?.from === index || undefined}
            data-target={drag?.to === index && drag.from !== index ? drag.from < index ? 'after' : 'before' : undefined}>
            <button type="button" className="move-handle" aria-label={`移动${title}，第 ${index + 1} 位，使用上下键排序`} title="拖动排序，或按 ↑ ↓"
              onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                reorder(index, index + (event.key === 'ArrowUp' ? -1 : 1));
                const handle = event.currentTarget;
                requestAnimationFrame(() => { handle.focus(); handle.scrollIntoView({ block: 'nearest' }); });
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                setDrag({ from: index, to: index });
              }}
              onPointerMove={(event) => {
                if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const list = event.currentTarget.closest('.layout-editor')!;
                const bounds = list.getBoundingClientRect();
                if (event.clientY < bounds.top + 22) list.scrollTop -= 12;
                if (event.clientY > bounds.bottom - 22) list.scrollTop += 12;
                const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.overview-setting-row');
                setDrag({ ...drag, to: row ? Number(row.dataset.index) : drag.from });
              }}
              onPointerUp={() => { if (drag) reorder(drag.from, drag.to); setDrag(null); }}
              onLostPointerCapture={() => setDrag(null)}>
              <svg width="16" height="22" viewBox="0 0 16 22" fill="currentColor" aria-hidden="true">
                {[5, 11, 17].map((row) => <g key={row}><circle cx="5" cy={row} r="1.5"/><circle cx="11" cy={row} r="1.5"/></g>)}
              </svg>
            </button>
            <label htmlFor={'visible-' + id}><CardIcon id={id}/>{title}</label>
            <select aria-label={title + '尺寸'} value={size} onChange={(event) => changeItem(id, { size: event.target.value as CardSize })}>
              <option value="small">小</option><option value="medium">中</option><option value="large">大</option>
            </select>
            <input id={'visible-' + id} type="checkbox" role="switch" aria-label={'显示' + title} checked={visible}
              onChange={(event) => changeItem(id, { visible: event.currentTarget.checked })} />
          </div>;
        })}
      </div>
      <span role="status" className="visually-hidden">{announcement}</span>
      <label className="interval-setting">概览采样间隔
        <select aria-describedby="sampling-note" value={draft.intervalSeconds} onChange={(event) => setDraft({ ...draft, intervalSeconds: Number(event.target.value) })}>
          {[1, 2, 5, 10, 30].map((seconds) => <option key={seconds} value={seconds}>{seconds} 秒</option>)}
        </select>
      </label>
      <p id="sampling-note">{draft.items.some((item) => item.visible && item.id !== 'device')
        ? `切换页面或收起窗口后，每 ${Math.max(5, draft.intervalSeconds)} 秒采样一次。暂停时不采样。`
        : '隐藏全部实时卡片后，前台和后台都不采样。'}</p>
    </fieldset>
    {error && <p className="notice" role="alert">{error}</p>}
    <footer className="overview-dialog-actions">
      <button type="button" disabled={saving} onClick={() => { setDraft(settings.defaults); setError(''); }}>恢复默认</button>
      <div>
        <button type="button" disabled={saving} onClick={close}>取消</button>
        {conflict ? <button type="button" className="primary" disabled={saving} onClick={async () => {
          setSaving(true);
          if (!await reload()) setError('无法载入最新设置，请重试。');
          setSaving(false);
        }}>载入最新设置</button> : <button type="submit" className="primary" disabled={saving || !changed}>{saving ? '保存中…' : '保存'}</button>}
      </div>
    </footer>
  </form>;
}

export function OverviewCardDialog({ settings, fallback, onClose, onSave, onReload }: {
  settings: OverviewCardSettings | undefined;
  fallback: ReactNode;
  onClose: () => void;
  onSave: (value: OverviewCards, revision: number) => Promise<void>;
  onReload: () => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const close = () => dialog.current?.close();

  return <dialog className="glass-surface overview-dialog" ref={dialog} aria-labelledby="overview-dialog-title"
    aria-describedby="overview-dialog-description" onClose={onClose}
    onCancel={(event) => { if (event.currentTarget.querySelector('fieldset:disabled')) event.preventDefault(); }}>
    <header>
      <h2 id="overview-dialog-title">卡片设置</h2>
      <p id="overview-dialog-description">拖动左侧手柄或用 ↑ ↓ 排序。卡片尺寸会随窗口宽度自动适配。</p>
    </header>
    {settings ? <CardVisibilityForm key={settings.revision} settings={settings} save={onSave} close={close} reload={onReload} />
      : <div className="overview-dialog-fallback">{fallback}<button type="button" onClick={close}>关闭</button></div>}
  </dialog>;
}
