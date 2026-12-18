import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { currentPreset, defaultStyle, presets, resolveAppearance } from '../core/theme/appearance';
import { appearanceKey, ThemeProvider } from '../core/theme/theme';
import type { AppStyle, ToolAppearance } from '../shared/generated/ipc';
import { AppearanceSettings } from './appearance-settings';

const globalStyle: AppStyle = { ...defaultStyle, theme: 'dark', accent: 'rose', windowRadius: 39, cardRadius: 21 };
const local: ToolAppearance = { followGlobal: false, theme: 'app', accent: 'jade', material: 'frosted', opacity: 65 };

it('recognizes themes from their actual values without overwriting text size or spacing', () => {
  expect(currentPreset(defaultStyle)?.name).toBe('冰川蓝');
  expect(currentPreset(globalStyle)).toBeUndefined();
  for (const preset of presets) {
    const style = { ...defaultStyle, textSize: 'extraLarge', density: 'compact', ...preset.finish } as const;
    expect(currentPreset(style)).toBe(preset);
    expect(style.textSize).toBe('extraLarge');
    expect(style.density).toBe('compact');
  }
});

it('applies global appearance only when linked, and resolves app mode without changing custom colors', () => {
  expect(resolveAppearance(globalStyle, { ...local, followGlobal: true })).toEqual(globalStyle);
  expect(resolveAppearance(globalStyle, local)).toEqual({ theme: 'dark', accent: 'jade', material: 'frosted', opacity: 65 });
  expect(resolveAppearance(globalStyle, { ...local, theme: 'light' }).theme).toBe('light');
});

function render(localStyle?: ToolAppearance, style = globalStyle) {
  const client = new QueryClient();
  client.setQueryData(appearanceKey, { revision: 8, value: { style, reduceTransparency: true, reduceMotion: true } });
  return renderToStaticMarkup(<QueryClientProvider client={client}>
    <ThemeProvider local={localStyle}><AppearanceSettings /></ThemeProvider>
  </QueryClientProvider>);
}

it('keeps old non-preset radii selected and preserves accessibility preferences', () => {
  const html = render();
  for (const preset of presets) expect(html).toContain(preset.name);
  for (const text of ['--window-radius:39px', '--card-radius:21px', 'data-solid="true"', 'data-static="true"',
    '39 px</span><span class="radius-check"', '21 px</span><span class="radius-check"', 'aria-valuetext="95%"',
    '自定义', '恢复默认外观']) expect(html).toContain(text);
  expect(html.match(/class="radius-tile"/gu)).toHaveLength(18);
});

it('offers illustrated radius buttons for every theme and keeps just the linked opacity slider', () => {
  for (const { finish } of presets) {
    const html = render(undefined, { ...defaultStyle, ...finish });
    expect(html.match(/class="radius-tile"/gu)).toHaveLength(16);
    expect(html.match(/class="radius-tile" aria-pressed="true"/gu)).toHaveLength(2);
    expect(html.match(/type="range"/gu)).toHaveLength(1);
    expect(html).toContain('背景与卡片不透明度');
    for (const [title, radius] of [['窗口圆角', finish.windowRadius], ['卡片圆角', finish.cardRadius]] as const) {
      const group = html.split(`role="group" aria-label="${title}">`)[1].split('</div>')[0];
      expect(group).toContain(`${radius} px</span><span class="radius-check"`);
      expect(group.match(/<svg/gu)).toHaveLength(8);
      expect(group).toContain('0 px</span>');
    }
  }
});

it('marks only an exact opacity preset and leaves arbitrary slider values intact', () => {
  const stops = [10, 25, 50, 75, 100];
  for (const opacity of [...stops, 63]) {
    const html = render(undefined, { ...defaultStyle, opacity });
    expect(html).toContain(`aria-valuetext="${opacity}%"`);
    expect(html).toContain('aria-describedby="opacity-note"');
    const group = html.split('role="group" aria-label="不透明度预设">')[1].split('</div>')[0];
    expect(group.match(/<button/gu)).toHaveLength(stops.length);
    for (const stop of stops) {
      expect(group).toMatch(new RegExp(`aria-pressed="${opacity === stop}"[^>]*>${stop}%</button>`, 'u'));
    }
  }
});

it('keeps independent windows separate while respecting global accessibility preferences', () => {
  const html = render(local);
  expect(html).toContain('data-scheme="dark" data-accent="jade"');
  expect(html).toContain('data-static="true"');
  expect(html).toContain('data-solid="true"');
  expect(html).not.toContain('--window-radius:39px');
});
