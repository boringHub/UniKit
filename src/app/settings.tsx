import { useQuery } from '@tanstack/react-query';
import { host } from '../core/ipc/client';
import { ContentSurface, useAppearance, useSaveAppearance } from '../core/theme/theme';
import type { Appearance } from '../shared/generated/ipc';
import toolNotices from '../toolbox/third-party-notices.txt?raw';

export function Settings() {
  const appearance = useAppearance();
  const status = useQuery({ queryKey: ['shell'], queryFn: host.status });
  const save = useSaveAppearance();

  function update<K extends keyof Appearance>(key: K, value: Appearance[K]) {
    if (!appearance.data) return;
    save.mutate({ expectedRevision: appearance.data.revision, applyToAll: false, value: { ...appearance.data.value, [key]: value } });
  }

  return <>
    <ContentSurface aria-labelledby="appearance-title">
      <h2 id="appearance-title">辅助功能</h2>
      <p>减少效果适用于所有窗口。主题、圆角和字体可在「个性化外观」中调整。</p>
      {appearance.data ? <fieldset disabled={save.isPending}>
        <legend className="visually-hidden">界面效果</legend>
        <label className="setting-row"><span>减少透明度</span><input type="checkbox" checked={appearance.data.value.reduceTransparency} onChange={(event) => update('reduceTransparency', event.target.checked)} /></label>
        <label className="setting-row"><span>减少动效</span><input type="checkbox" checked={appearance.data.value.reduceMotion} onChange={(event) => update('reduceMotion', event.target.checked)} /></label>
      </fieldset> : <p role={appearance.isError ? 'alert' : 'status'}>{appearance.error?.message ?? '正在读取设置…'}</p>}
      {save.error && <p className="notice" role="alert">{save.error.message}</p>}
    </ContentSurface>
    <ContentSurface aria-labelledby="storage-title">
      <h2 id="storage-title">本地数据</h2>
      <dl className="status-list">
        <div><dt>本地数据库</dt><dd>{status.data
          ? (status.data.schemaVersion ? '已连接 · Schema ' + status.data.schemaVersion : '无法打开')
          : status.isError ? '状态读取失败' : '正在读取…'}</dd></div>
      </dl>
    </ContentSurface>
    <ContentSurface>
      <details className="tool-notices">
        <summary>工具箱 · 第三方许可</summary>
        <pre lang="en">{toolNotices}</pre>
      </details>
    </ContentSurface>
  </>;
}
