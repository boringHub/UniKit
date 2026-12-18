import { useEffect, useState } from 'react';
import { floatingAppearance, useAppearance } from '../core/theme/theme';
import { accents, defaultStyle, materials, resolveAppearance } from '../core/theme/appearance';
import type { ToolAppearance } from '../shared/generated/ipc';
import { OpacityControl } from './opacity-control';

const themes = [['app', '跟随应用'], ['light', '浅色'], ['dark', '深色']] as const;

type AppearanceProps = {
  preferences: ToolAppearance;
  pending: boolean;
  update: (fields: Partial<ToolAppearance>, done?: () => void) => void;
  previewOpacity?: (value: number | null) => void;
  tool?: boolean;
  card?: boolean;
};

export function FloatingSettings({ preferences, pending, update, previewOpacity, tool, card }: AppearanceProps) {
  const materialLabel = tool ? '窗口材质' : '卡片材质';
  const sliderId = tool ? 'tool-opacity' : card ? 'card-opacity' : 'launcher-opacity';
  const { data } = useAppearance();
  const [draft, setDraft] = useState<number>();
  const opacity = draft ?? preferences.opacity;
  const resolved = resolveAppearance(data?.value.style ?? defaultStyle, preferences);

  useEffect(() => () => previewOpacity?.(null), [previewOpacity]);

  function reset() {
    setDraft(undefined);
    previewOpacity?.(null);
  }

  function commit(value: number) {
    if (pending) return;
    if (value === preferences.opacity) { reset(); return; }
    setDraft(value);
    update({ opacity: value }, reset);
  }

  return <>
    <label className="setting-row">跟随全局外观<input type="checkbox" checked={preferences.followGlobal} disabled={pending}
      onChange={(event) => update({ followGlobal: event.target.checked })} /></label>
    {!preferences.followGlobal && <>
      <fieldset disabled={pending}>
        <legend className="visually-hidden">配色与材质</legend>
        <div className="setting-row">明暗<div className="launcher-choice" role="group" aria-label="主题模式">
          {themes.map(([theme, label]) => <button key={theme} aria-pressed={theme === preferences.theme} onClick={() => update({ theme })}>{label}</button>)}
        </div></div>
        <div className="setting-row">强调色<div className="launcher-choice" role="group" aria-label="强调色">
          {accents.map(([accent, label]) => <button key={accent} data-accent={accent} aria-pressed={accent === preferences.accent}
            onClick={() => update({ accent })}><span className="color-dot" />{label}</button>)}
        </div></div>
        <div className="setting-row">{materialLabel}<div className="launcher-choice" role="group" aria-label={materialLabel}>
          {materials.map(([material, label]) => <button key={material} type="button" aria-pressed={material === preferences.material}
            onClick={() => update({ material })}>{label}</button>)}
        </div></div>
      </fieldset>
      <OpacityControl id={sliderId} value={opacity} pending={pending} commit={commit} reset={reset}
        preview={(value) => { setDraft(value); previewOpacity?.(value); }} />
    </>}
    <div className="launcher-preview" aria-hidden="true" data-independent={!preferences.followGlobal || undefined}
      {...floatingAppearance(resolved, preferences.followGlobal ? null : draft)}>
      <div className={`floating-surface ${tool ? 'tool-preview' : card ? 'card-preview' : ''}`}>
        {tool ? <><span className="toolbox-mark">{'{}'}</span>JSON 工具<span className="tool-preview-action">格式化</span></>
          : <><span className="brand-mark" />搜索工具、页面和命令<kbd>{card ? '⌄' : '↵'}</kbd></>}
        <div className="preview-panels"><span />{tool && <span />}</div>
      </div>
    </div>
    {data?.value.reduceTransparency && <p role="status">已开启「减少透明度」，暂时使用不透明背景。关闭后会恢复所选外观。</p>}
  </>;
}
