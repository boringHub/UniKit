import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { host, IpcFailure } from '../core/ipc/client';
import { appearanceKey, ContentSurface, useAppearance } from '../core/theme/theme';
import type { Appearance, ShellStatus } from '../shared/generated/ipc';

const shortcutOptions = ['Ctrl+Space', 'Ctrl+Shift+Space', 'Alt+Shift+Space'] as const;

export function Settings() {
  const appearance = useAppearance();
  const status = useQuery({ queryKey: ['shell'], queryFn: host.status });
  const client = useQueryClient();
  const [selection, setSelection] = useState<string>();
  const save = useMutation({
    mutationFn: host.saveAppearance,
    onSuccess: (next) => client.setQueryData(appearanceKey, next),
    onError: (error) => {
      if (error instanceof IpcFailure && error.code === 'CONFLICT') void appearance.refetch();
    },
  });
  const shortcut = useMutation({ mutationFn: host.setShortcut, onSuccess: (next) => {
    client.setQueryData<ShellStatus>(['shell'], next);
    setSelection(undefined);
  } });
  const selected = selection ?? status.data?.requestedShortcut ?? shortcutOptions[0];

  function update<K extends keyof Appearance>(key: K, value: Appearance[K]) {
    if (!appearance.data) return;
    save.mutate({ expectedRevision: appearance.data.revision, value: { ...appearance.data.value, [key]: value } });
  }

  return <>
    <ContentSurface aria-labelledby="appearance-title">
      <h2 id="appearance-title">外观</h2>
      <p>配色跟随系统。你可以减少透明效果或动效。</p>
      {appearance.data ? <fieldset disabled={save.isPending}>
        <legend className="visually-hidden">界面效果</legend>
        <label className="setting-row"><span>减少透明度</span><input type="checkbox" checked={appearance.data.value.reduceTransparency} onChange={(event) => update('reduceTransparency', event.target.checked)} /></label>
        <label className="setting-row"><span>减少动效</span><input type="checkbox" checked={appearance.data.value.reduceMotion} onChange={(event) => update('reduceMotion', event.target.checked)} /></label>
      </fieldset> : <p role={appearance.isError ? 'alert' : 'status'}>{appearance.error?.message ?? '正在读取设置…'}</p>}
      {save.error && <p className="notice" role="alert">{save.error.message}</p>}
    </ContentSurface>
    <ContentSurface aria-labelledby="shortcut-title">
      <h2 id="shortcut-title">启动器快捷键</h2>
      <p>{status.data?.activeShortcut ? '当前快捷键为 ' + status.data.activeShortcut + '。' : '可以从托盘或工作台打开启动器。'}</p>
      <form className="settings-form" onSubmit={(event) => { event.preventDefault(); shortcut.mutate(selected); }}>
        <label htmlFor="shortcut">全局快捷键</label>
        <select id="shortcut" value={selected} onChange={(event) => setSelection(event.target.value)} disabled={!status.data?.schemaVersion || shortcut.isPending}>
          {!shortcutOptions.some((name) => name === selected) && <option disabled value={selected}>{selected}</option>}
          {shortcutOptions.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <button className="primary" disabled={!status.data?.schemaVersion || shortcut.isPending || selected === status.data?.activeShortcut}>
          {shortcut.isPending ? '正在保存…' : '保存快捷键'}
        </button>
      </form>
      {(shortcut.error || status.error || status.data?.shortcutError) && <p className="notice" role="alert">{shortcut.error?.message ?? status.error?.message ?? status.data?.shortcutError}</p>}
    </ContentSurface>
  </>;
}
