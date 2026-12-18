import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type KeyboardEvent } from 'react';
import { host } from '../core/ipc/client';
import { useLauncher } from '../core/launcher';
import { ContentSurface, useAppearance } from '../core/theme/theme';
import { defaultStyle } from '../core/theme/appearance';
import { FloatingSettings } from './floating-settings';
import type { LauncherPreferences, LauncherSection, LauncherSort } from '../shared/generated/ipc';

const shortcuts = ['Ctrl+Space', 'Ctrl+Shift+Space', 'Alt+Shift+Space'];

function previewOpacity(opacity: number | null) {
  void host.previewOpacity(opacity).catch(() => undefined);
}

function ShortcutSettings() {
  const client = useQueryClient();
  const status = useQuery({ queryKey: ['shell'], queryFn: host.status });
  const [selection, setSelection] = useState<string>();
  const [hint, setHint] = useState('');
  const save = useMutation({ mutationFn: host.setShortcut, onSuccess: (next) => {
    client.setQueryData(['shell'], next);
    setSelection(undefined);
  } });
  const selected = selection ?? status.data?.requestedShortcut ?? shortcuts[0];
  const choose = (value?: string) => { setHint(''); setSelection(value); save.reset(); };
  const active = status.data?.activeShortcut;
  const error = hint || save.error?.message || status.error?.message || (!selection && status.data?.shortcutError);

  function record(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.key === 'Escape') { choose(); event.currentTarget.blur(); return; }
    if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    const physical = event.code.replace(/^(Key|Digit)/u, '');
    const key = physical && physical !== 'Unidentified' ? physical : event.key === ' ' ? 'Space' : event.key.toUpperCase();
    const combination = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
    if (event.metaKey || (!event.ctrlKey && !event.altKey) || !/^(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-2]))$/u.test(key) || combination === 'Alt+F4') {
      setHint('请使用 Ctrl 或 Alt 搭配字母、数字、空格或 F1–F12，可加 Shift。Alt+F4 不可用。');
      return;
    }
    choose(combination);
  }

  return <ContentSurface aria-labelledby="shortcut-title">
    <h2 id="shortcut-title">全局唤出快捷键</h2>
    <p role="status">{active ? <>当前使用 <kbd>{active}</kbd>。冲突时会保留原快捷键。</> : '也可以通过系统托盘打开启动器。'}</p>
    <fieldset disabled={!status.data?.schemaVersion || save.isPending}>
      <legend className="visually-hidden">录制或选择组合键</legend>
      <div className="settings-form">
        <label htmlFor="shortcut">按键录制</label>
        <input id="shortcut" readOnly value={selected} onKeyDown={record} aria-describedby="record-tip" />
        <button type="button" className="primary" disabled={!!hint || selected === active} onClick={() => save.mutate(selected)}>
          {save.isPending ? '正在保存…' : '保存快捷键'}
        </button>
        <button type="button" disabled={active === shortcuts[0] && !selection} onClick={() => {
          choose(shortcuts[0]);
          if (active !== shortcuts[0]) save.mutate(shortcuts[0]);
        }}>恢复默认</button>
      </div>
      <p id="record-tip">点击录制框，按下含 Ctrl 或 Alt 的组合键，按 Esc 取消。也可选择预设：</p>
      <div className="launcher-choice">{shortcuts.map((value) => <button type="button" key={value}
        aria-pressed={selected === value} onClick={() => choose(value)}>{value}</button>)}</div>
    </fieldset>
    {error && <p role="alert" className="notice">{error}</p>}
  </ContentSurface>;
}

export function LauncherSettings() {
  const { state, change, pending, error } = useLauncher();
  const { data } = useAppearance();
  const preferences = state?.preferences;
  function update(fields: Partial<LauncherPreferences>, onSettled?: () => void) {
    if (state) change({ action: 'configure', revision: state.revision, value: { ...state.preferences, ...fields } }, { onSettled });
  }

  return <div className="launcher-settings">
    <ShortcutSettings />
    {preferences ? <>
      <ContentSurface aria-labelledby="card-title">
        <h2 id="card-title">桌面常驻卡片</h2>
        <fieldset disabled={pending}>
          <legend className="visually-hidden">浮动搜索条</legend>
          <label className="setting-row">显示桌面卡片<input type="checkbox" checked={preferences.cardVisible}
            onChange={(event) => update({ cardVisible: event.target.checked })} /></label>
          <label className="setting-row">始终置顶<input type="checkbox" checked={preferences.alwaysOnTop}
            onChange={(event) => update({ alwaysOnTop: event.target.checked })} /></label>
        </fieldset>
        <p>拖动左侧手柄可移动卡片，位置自动记住。</p>
      </ContentSurface>
      <ContentSurface aria-labelledby="launcher-theme">
        <h2 id="launcher-theme">启动器外观</h2>
        <p>关闭跟随后可单独调整启动器，不改变主窗口。</p>
        <FloatingSettings preferences={preferences} update={update} pending={pending} previewOpacity={previewOpacity} />
      </ContentSurface>
      <ContentSurface aria-labelledby="card-appearance-title">
        <h2 id="card-appearance-title">桌面卡片外观</h2>
        <label className="setting-row">与启动器一致<input type="checkbox" disabled={pending} checked={!preferences.cardAppearance}
          onChange={(event) => {
            const { theme, accent, opacity, material } = preferences.followGlobal ? data?.value.style ?? defaultStyle : preferences;
            update({ cardAppearance: event.target.checked ? null : {
              followGlobal: false, theme: theme === 'system' ? 'app' : theme, accent, opacity, material,
            } });
          }} /></label>
        {preferences.cardAppearance && <FloatingSettings card preferences={preferences.cardAppearance} pending={pending}
          update={(fields, done) => update({ cardAppearance: { ...preferences.cardAppearance!, ...fields } }, done)} />}
      </ContentSurface>
      <ContentSurface aria-labelledby="search-title">
        <h2 id="search-title">搜索偏好</h2>
        <fieldset disabled={pending}>
          <legend className="visually-hidden">搜索与历史记录</legend>
          <label className="setting-row">默认展示<select value={preferences.section} onChange={(event) => update({ section: event.target.value as LauncherSection })}>
            <option value="all">全部</option><option value="favorites">我的收藏</option><option value="recent">最近使用</option>
          </select></label>
          <label className="setting-row">匹配度相同时优先<select value={preferences.sort} onChange={(event) => update({ sort: event.target.value as LauncherSort })}>
            <option value="smart">智能排序</option><option value="recent">最近使用</option><option value="frequent">使用次数</option>
          </select></label>
          <label className="setting-row">最近使用显示数量<select value={preferences.recentLimit} onChange={(event) => update({ recentLimit: Number(event.target.value) })}>
            {[5, 10, 20, 50].map((limit) => <option key={limit} value={limit}>{limit} 项</option>)}
          </select></label>
        </fieldset>
        <p>智能排序综合收藏、使用次数和最近使用时间。仅在本机记录成功打开的条目和执行成功的命令，不保存搜索词、命令参数或工具内容。</p>
      </ContentSurface>
    </> : !error && <p role="status">正在读取启动器偏好…</p>}
  </div>;
}
