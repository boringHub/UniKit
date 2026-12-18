import type { AppStyle, ToolAppearance } from '../../shared/generated/ipc';
import { themePresets as presets } from '../../shared/generated/ipc';

export { presets };

export const defaultStyle: AppStyle = {
  theme: 'system', accent: 'blue', material: 'liquid', opacity: 95, windowRadius: 24, cardRadius: 18,
  buttons: 'capsule', shadow: 'soft', density: 'comfortable', textSize: 'normal', gentleMotion: true,
};

export const accents = [['blue', '海蓝'], ['jade', '青绿'], ['violet', '紫罗兰'], ['rose', '樱花粉'], ['amber', '琥珀橙'], ['slate', '石墨']] as const;
export const materials = [['liquid', '液态玻璃'], ['frosted', '磨砂玻璃'], ['plain', '纯色简约']] as const;

type Finish = Omit<AppStyle, 'density' | 'textSize' | 'gentleMotion'>;

export function currentPreset(style: AppStyle) {
  return presets.find(({ finish }) => Object.entries(finish).every(([key, value]) => style[key as keyof Finish] === value));
}

export function resolveAppearance(style: AppStyle, local?: ToolAppearance) {
  if (!local || local.followGlobal) return style;
  const { theme, accent, material, opacity } = local;
  return { theme: theme === 'app' ? style.theme : theme, accent, material, opacity };
}
