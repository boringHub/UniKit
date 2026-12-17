import { useContext, useEffect, useRef, useState } from 'react';
import { accents, currentPreset, defaultStyle, materials, presets } from '../core/theme/appearance';
import { ContentSurface, PreviewStyle, useAppearance, useSaveAppearance } from '../core/theme/theme';
import type { AppStyle } from '../shared/generated/ipc';

const windowRadii = [0, 8, 14, 22, 24, 28, 32, 40];
const cardRadii = [0, 6, 10, 16, 18, 20, 24, 32];

function RadiusChoices({ title, options, value, select }: {
  title: string; options: number[]; value: number; select: (radius: number) => void;
}) {
  const radii = options.includes(value) ? options : [...options, value].sort((first, second) => first - second);
  return <div className="setting-row radius-row">
    <span>{title}</span>
    <div className="radius-grid" role="group" aria-label={title}>
      {radii.map((radius) => <button key={radius} type="button" className="radius-tile" aria-pressed={value === radius}
        onClick={() => { if (radius !== value) select(radius); }}>
        <svg viewBox="0 0 50 46" aria-hidden="true">
          <path d={`M3 43 V${3 + radius} A${radius} ${radius} 0 0 1 ${3 + radius} 3 H47`}
            stroke="currentColor" strokeWidth="3" strokeLinecap="round" fill="none" />
        </svg>
        <span>{radius} px</span>
        {value === radius && <span className="radius-check" aria-hidden="true">✓</span>}
      </button>)}
    </div>
  </div>;
}

type ChoiceProps<Value extends string> = {
  title: string;
  value: Value;
  options: readonly (readonly [Value, string])[];
  select: (value: Value) => void;
};

function Choices<Value extends string>({ title, value, options, select }: ChoiceProps<Value>) {
  return <div className="setting-row">{title}
    <div className="style-choices" role="group" aria-label={title}>
      {options.map(([key, label]) => <button key={key} type="button" aria-pressed={key === value}
        onClick={() => { if (key !== value) select(key); }}>{label}</button>)}
    </div>
  </div>;
}

function ThemeTile({ preset, selected, apply }: { preset: typeof presets[number]; selected: boolean; apply: () => void }) {
  return <button type="button" className="theme-tile" aria-pressed={selected} onClick={apply}>
    <span className="theme-art" data-preset={preset.name} aria-hidden="true">
      <span className="mini-app"><span className="mini-nav" />
        <span className="mini-chart">
          <svg viewBox="0 0 72 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round">
            <path d="M2 20 12 16 18 17 28 8 37 14 45 11 52 15 61 4 70 7" />
          </svg>
        </span>
      </span>
    </span>
    <span className="tile-name">{preset.name}<span aria-hidden="true">{selected ? '✓' : ''}</span></span>
  </button>;
}

export function AppearanceSettings() {
  const query = useAppearance();
  const save = useSaveAppearance();
  const preview = useContext(PreviewStyle);
  const [draft, setDraft] = useState<AppStyle>();
  const editing = useRef(false);
  useEffect(() => () => preview(undefined), [preview]);
  const snapshot = query.data;
  if (!snapshot) return <ContentSurface>{query.isError ? <p role="alert">{query.error.message}
    <button onClick={() => void query.refetch()}>重试</button></p> : <p role="status">正在读取外观…</p>}</ContentSurface>;
  const { value, revision } = snapshot;
  const style = draft ?? value.style;
  const selected = currentPreset(style);

  function clear() {
    editing.current = false;
    setDraft(undefined);
    preview(undefined);
  }

  function update(fields: Partial<AppStyle>, reduceMotion = value.reduceMotion) {
    if (save.isPending) return;
    const next = { ...value.style, ...fields };
    setDraft(next);
    preview(next);
    save.mutate({ expectedRevision: revision, value: { ...value, style: next, reduceMotion } }, { onSettled: clear });
  }

  function finishOpacity() {
    if (!editing.current) return;
    editing.current = false;
    if (style.opacity === value.style.opacity) clear();
    else update({ opacity: style.opacity });
  }

  return <div className="appearance-settings">
    {save.isError && <p className="notice" role="alert">{save.error.message}</p>}
    <fieldset disabled={save.isPending}>
      <legend className="visually-hidden">个性化外观</legend>
      <ContentSurface aria-labelledby="presets-title">
        <div className="style-header">
          <h2 id="presets-title">主题预设</h2>
          <span role="status">{save.isPending ? '保存中…' : selected?.name ?? '自定义'}</span>
          <button type="button" onClick={() => update(defaultStyle)}>恢复默认外观</button>
        </div>
        <div className="theme-grid">
          {presets.map((preset) => <ThemeTile key={preset.name} preset={preset} selected={selected === preset}
            apply={() => { if (preset !== selected) update(preset.finish); }} />)}
        </div>
        <p>自动保存。启动器、桌面卡片和工具弹窗可在各自的设置中选择是否跟随。</p>
      </ContentSurface>
      <ContentSurface aria-labelledby="palette-title">
        <h2 id="palette-title">配色与材质</h2>
        <Choices title="明暗模式" value={style.theme} select={(theme) => update({ theme })}
          options={[['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']]} />
        <div className="setting-row">强调色<div className="swatches" role="group" aria-label="强调色">
          {accents.map(([key, label]) => <button type="button" key={key} title={label} aria-label={label} data-accent={key}
            aria-pressed={key === style.accent} onClick={() => update({ accent: key })}>{key === style.accent ? '✓' : ''}</button>)}
        </div></div>
        <Choices title="窗口材质" value={style.material} options={materials} select={(material) => update({ material })} />
        <div className="setting-row style-range">
          <label htmlFor="opacity">背景与卡片不透明度</label>
          <input id="opacity" type="range" min={10} max={100} step={1} value={style.opacity}
            aria-valuetext={`${style.opacity}%`} aria-describedby="opacity-note"
            onPointerDown={() => { editing.current = true; }}
            onKeyDown={(event) => {
              if (/^(Arrow|Page|Home|End)/u.test(event.key)) editing.current = true;
            }}
            onChange={(event) => {
              const opacity = event.currentTarget.valueAsNumber;
              if (!editing.current) { update({ opacity }); return; }
              const next = { ...style, opacity };
              setDraft(next);
              preview(next);
            }}
            onPointerCancel={clear} onPointerUp={finishOpacity} onKeyUp={finishOpacity} onBlur={finishOpacity} />
          <output htmlFor="opacity">{style.opacity}%</output>
        </div>
        <p id="opacity-note">{value.reduceTransparency ? '已启用「减少透明度」，关闭后恢复所选材质与不透明度。'
          : '列表和卡片随背景一起变化，保留少量底色，文字和图标保持清晰。'}</p>
      </ContentSurface>
      <ContentSurface aria-labelledby="shape-title">
        <h2 id="shape-title">圆角与层次</h2>
        <RadiusChoices title="窗口圆角" options={windowRadii} value={style.windowRadius} select={(windowRadius) => update({ windowRadius })} />
        <RadiusChoices title="卡片圆角" options={cardRadii} value={style.cardRadius} select={(cardRadius) => update({ cardRadius })} />
        <Choices title="按钮样式" value={style.buttons} select={(buttons) => update({ buttons })}
          options={[['small', '小圆角'], ['rounded', '大圆角'], ['capsule', '胶囊形']]} />
        <Choices title="阴影强度" value={style.shadow} select={(shadow) => update({ shadow })}
          options={[['none', '无'], ['soft', '轻柔'], ['standard', '标准'], ['deep', '深邃']]} />
      </ContentSurface>
      <ContentSurface aria-labelledby="density-title">
        <h2 id="density-title">布局与动效</h2>
        <Choices title="界面密度" value={style.density} select={(density) => update({ density })}
          options={[['compact', '紧凑'], ['comfortable', '舒适'], ['spacious', '宽松']]} />
        <Choices title="字体大小" value={style.textSize} select={(textSize) => update({ textSize })}
          options={[['small', '小'], ['normal', '标准'], ['large', '大'], ['extraLarge', '超大']]} />
        <Choices title="动效" value={value.reduceMotion ? 'off' : style.gentleMotion ? 'gentle' : 'standard'}
          select={(mode) => update({ gentleMotion: mode === 'off' ? style.gentleMotion : mode === 'gentle' }, mode === 'off')}
          options={[['off', '关闭'], ['gentle', '轻柔'], ['standard', '标准']]} />
        <p>关闭动效与「通用设置」中的减少动效同步。恢复默认外观不会关闭辅助功能。</p>
      </ContentSurface>
    </fieldset>
  </div>;
}
