import { useEffect, useRef, useState } from 'react';
import { host, IpcFailure, isTauri } from '../core/ipc/client';
import { FavoriteButton, useCardDrag, useLauncher } from '../core/launcher';
import { findCapabilities, initialChoice, useRegistry } from '../core/registry/registry';
import type { Capability, CommandChoice, LauncherSection } from '../shared/generated/ipc';
import { toolDefinitions } from '../toolbox/tools';

const sections = [['all', '全部'], ['commands', '命令'], ['favorites', '我的收藏'], ['recent', '最近使用']] as const;
type Section = LauncherSection | 'commands';

export function Launcher() {
  const registry = useRegistry();
  const { state, change, pending, error: storageError } = useLauncher();
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState<Section>();
  const [commandId, selectCommand] = useState<string>();
  const [success, setSuccess] = useState('');
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const { dragProps } = useCardDrag(setError);
  const [opening, setOpening] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [drag, setDrag] = useState<{ from: string; to: string }>();
  const search = useRef<HTMLInputElement>(null);
  const entries = registry.data?.entries ?? [];
  const section = term.trim() ? 'all' : selected ?? state?.preferences.section ?? 'all';
  const recent = state?.recent ?? [];
  const available = new Map(entries.filter((entry) => entry.available).map((entry) => [entry.id, entry]));
  const command = commandId ? available.get(commandId) : undefined;
  const ids = section === 'favorites' ? state?.favorites ?? [] : section === 'recent'
    ? recent.slice(0, state?.preferences.recentLimit).map(({ id }) => id)
    : findCapabilities(entries, term, section === 'commands' ? 'command' : undefined, state).map(({ id }) => id);
  const current = Math.min(index, ids.length - 1);
  const active = ids[current];
  const message = error || registry.error?.message || storageError;

  useEffect(() => {
    const focusSearch = () => { search.current?.focus(); };
    focusSearch();
    window.addEventListener('focus', focusSearch);
    return () => window.removeEventListener('focus', focusSearch);
  }, [command]);

  useEffect(() => {
    if (!isTauri()) return;
    const listener = host.onCommand((id) => {
      setError(''); setSuccess(''); setConfirmClear(false);
      setSelected('commands'); setTerm(''); setIndex(0); selectCommand(id);
    });
    return () => { void listener.then((stop) => stop()).catch(() => undefined); };
  }, []);

  useEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: 'nearest' });
  }, [active, current, command]);

  function reset(next?: Section) {
    setTerm(''); setSelected(next); setIndex(0); setError(''); setConfirmClear(false);
    setSuccess(''); selectCommand(undefined);
    search.current?.focus();
  }

  function back() {
    if (opening) return;
    setError(''); selectCommand(undefined);
  }

  async function execute(item: Capability, choice?: CommandChoice) {
    if (opening || !registry.data) return;
    const { hostEpoch, revision } = registry.data;
    setOpening(true); setError(''); setSuccess('');
    try {
      await host.executeCommand({ capabilityId: item.id, hostEpoch, revision, args: choice ? { value: choice.value } : null });
      reset(selected);
      setSuccess(`已执行：${item.title}${choice ? ` · ${choice.label}` : ''}`);
    } catch (problem) {
      if (problem instanceof IpcFailure && ['CONFLICT', 'NOT_FOUND'].includes(problem.code ?? '')) {
        selectCommand(undefined);
        void registry.refetch();
      }
      setError((problem as Error).message);
    } finally { setOpening(false); }
  }

  async function open(id?: string) {
    if (opening || !isTauri()) return;
    if (id && !available.has(id)) { setError('该条目暂不可用。'); return; }
    const item = id && available.get(id);
    if (item && item.command) {
      setError(''); setConfirmClear(false); setSuccess('');
      if (item.command.choices.length) selectCommand(item.id);
      else await execute(item);
      return;
    }
    setOpening(true);
    try {
      if (id) await host.activatePage(id);
      else await host.hideLauncher();
      reset();
    } catch (problem) { setError((problem as Error).message); }
    finally { setOpening(false); }
  }

  function move(id: string, target?: string) {
    if (!target || target === id || pending) return;
    change({ action: 'move', id, target }, { onSuccess: () => setIndex(ids.indexOf(target)) });
  }

  return <main className="launcher floating-surface" aria-label="启动器" onKeyDown={(event) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (command) back();
    else if (confirmClear) setConfirmClear(false);
    else void open();
  }}>
    {command?.command ? <>
      <div className="launcher-search command-heading" {...dragProps}>
        <button type="button" aria-label="返回搜索结果" disabled={opening} onClick={back}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m14 5-7 7 7 7"/></svg>
        </button>
        <strong id="command-title">{command.title}</strong>
        <button type="button" aria-label="关闭启动器" disabled={opening} onClick={() => void open()}><span className="window-glyph close" aria-hidden="true" /></button>
      </div>
      <CommandOptions key={command.id} command={command} term={term} busy={opening} run={(choice) => void execute(command, choice)} />
    </> : <>
      <div className="launcher-search" {...dragProps}>
        <span title="拖动启动器"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg></span>
        <input ref={search} aria-label="查找工具、页面和命令" id="page-search" placeholder="搜索工具、页面和命令" value={term} autoComplete="off" role="combobox" readOnly={opening}
          aria-autocomplete="list" aria-controls="page-results" aria-haspopup="grid" aria-expanded="true" aria-activedescendant={active}
          onChange={(event) => { setTerm(event.target.value); setIndex(0); setError(''); setSuccess(''); setConfirmClear(false); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !active || opening || (event.repeat && event.key === 'Enter')) return;
            if (event.key === 'Enter') { event.preventDefault(); void open(active); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((current + (event.key === 'ArrowDown' ? 1 : -1) + ids.length) % ids.length);
            }
          }} />
        {term && <button className="launcher-reset" aria-label="清空搜索" onClick={() => reset(selected)}>清空</button>}
        <button type="button" aria-label="启动器设置" title="启动器设置" onClick={() => void open('builtin.launcher.settings')}>
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
            <path d="M10 2h4l.7 2.8 2 .9 2.5-1.1L22 8l-1.9 2.1v3.8L22 16l-2.8 3.4-2.5-1.1-2 .9L14 22h-4l-.7-2.8-2-.9-2.5 1.1L2 16l1.9-2.1v-3.8L2 8l2.8-3.4 2.5 1.1 2-.9Z" /><circle cx="12" cy="12" r="3.5" />
          </svg>
        </button>
        <button type="button" aria-label="关闭启动器" title="关闭启动器 (Esc)" onClick={() => void open()}>
          <span className="window-glyph close" aria-hidden="true" />
        </button>
      </div>
      <div className="launcher-tabs" {...dragProps}>
        {term.trim() ? <span role="status">找到 {ids.length} 个结果</span> : <div role="group" aria-label="浏览范围" className="launcher-choice">
          {sections.map(([key, label]) => <button key={key} type="button" aria-pressed={key === section} onClick={() => reset(key)}>{label}</button>)}
        </div>}
        {section === 'recent' && !!recent.length && (confirmClear ? <div className="clear-history">
          <button onClick={() => { change({ action: 'clear' }); setConfirmClear(false); }} disabled={pending}>确认清空</button>
          <button onClick={() => setConfirmClear(false)}>取消</button>
        </div> : <button onClick={() => setConfirmClear(true)}>清空记录</button>)}
      </div>
      <div id="page-results" role="grid" aria-label="工具、页面和命令搜索结果">
        {ids.map((id, position) => {
          const item = available.get(id);
          const title = item?.title ?? id;
          const used = section === 'recent' ? recent[position] : undefined;
          return <div key={id} id={id} role="row" className="launcher-row" aria-selected={active === id}
            data-over={drag?.to === id && drag.from !== id || undefined} onFocus={(event) => {
              if (event.target.matches(':focus-visible')) setIndex(position);
            }}>
            {section === 'favorites' && <div role="gridcell"><button type="button" className="launcher-grip" disabled={pending}
              title="拖动排序，或按 ↑ ↓" aria-label={`移动${title}，第 ${position + 1} 位，使用上下键排序`}
              onKeyDown={(event) => {
                if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                event.preventDefault();
                move(id, ids[position + (event.key === 'ArrowUp' ? -1 : 1)]);
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                setDrag({ from: id, to: id });
              }}
              onPointerMove={(event) => {
                if (drag?.from !== id) return;
                const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('.launcher-row');
                if (row && row.id !== drag.to) setDrag({ from: id, to: row.id });
              }}
              onPointerUp={() => { if (drag) move(drag.from, drag.to); setDrag(undefined); }}
              onLostPointerCapture={() => setDrag(undefined)}>⠿</button></div>}
            <div role="gridcell" className="launcher-entry">
              <button type="button" disabled={!item || opening} onClick={() => void open(id)}>
                <EntryMark item={item} />
                <span><strong>{title}{item?.command && <span className="command-tag">命令</span>}</strong><small>{!item ? '暂不可用' : used
                  ? `${new Date(used.lastUsedAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })} · 已${item.command ? '执行' : '打开'} ${used.count} 次`
                  : item.description}</small></span>
              </button>
            </div>
            <div role="gridcell"><FavoriteButton id={id} title={title} unavailable={!item} /></div>
            {section === 'recent' && <div role="gridcell"><button className="forget-button" title="移除记录" aria-label={`移除${title}的记录`}
              disabled={pending} onClick={() => change({ action: 'forget', id })}>×</button></div>}
          </div>;
        })}
      </div>
      {!ids.length && !message && <p className="launcher-empty" role="status">{!isTauri() ? '请在桌面应用中使用启动器。' : registry.isPending ? '正在加载…'
        : section === 'favorites' ? '点击结果右侧的星标，即可收藏到这里。' : section === 'recent' ? '还没有使用记录。' : '没有匹配的工具、页面或命令。'}</p>}
    </>}
    {message && <p role="alert" className="notice">{message}</p>}
    {success && <p role="status" className="command-success">{success}</p>}
    <footer {...dragProps} title="拖动启动器"><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span>
      <span><kbd>Enter</kbd> {command ? '执行' : enterHint(available.get(active))}</span>
      {!command && section === 'favorites' && ids.length > 1 && <span>拖动手柄排序</span>}<span><kbd>Esc</kbd> {command ? '返回' : '关闭'}</span></footer>
  </main>;
}

function enterHint(item?: Capability) {
  if (!item?.command) return '打开';
  return item.command.choices.length ? '选择参数' : '执行';
}

export function CommandOptions({ command, term, busy, run }: {
  command: Capability; term: string; busy: boolean; run: (choice?: CommandChoice) => void;
}) {
  const options = command.command?.choices ?? [];
  const buttons = useRef<HTMLDivElement>(null);
  const initial = initialChoice(options, term);
  useEffect(() => { buttons.current?.querySelectorAll('button')[initial]?.focus(); }, [initial]);
  return <>
    <p className="command-description" id="command-description">{command.description}</p>
    <div ref={buttons} className="command-options" role="group" aria-labelledby="command-title" aria-describedby="command-description"
      aria-busy={busy} onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key === 'Enter' && event.repeat)) { event.preventDefault(); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const rows = Array.from(event.currentTarget.querySelectorAll('button'));
        const index = rows.indexOf(event.target as HTMLButtonElement);
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
        rows[target]?.focus();
      }}>
      {(options.length ? options : [undefined]).map((choice) => <button key={choice?.value ?? 'run'} type="button"
        aria-disabled={busy} onClick={() => { if (!busy) run(choice); }}>
        {choice?.label ?? `执行${command.title}`}<span aria-hidden="true">↵</span>
      </button>)}
    </div>
  </>;
}

export function EntryMark({ item }: { item?: Capability }) {
  return <span className="toolbox-mark" data-category={item?.toolCategory} aria-hidden="true">
    {item?.command ? <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 6 6-6 6m9 0h7" /></svg>
      : item ? toolDefinitions[item.id]?.mark ?? item.title[0] : '?'}
  </span>;
}
