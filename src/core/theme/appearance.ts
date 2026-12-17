import type { AppStyle, ToolAppearance } from '../../shared/generated/ipc';

export const defaultStyle: AppStyle = {
  theme: 'system', accent: 'blue', material: 'liquid', opacity: 95, windowRadius: 24, cardRadius: 18,
  buttons: 'capsule', shadow: 'soft', density: 'comfortable', textSize: 'normal', gentleMotion: true,
};

export const accents = [['blue', '海蓝'], ['jade', '青绿'], ['violet', '紫罗兰'], ['rose', '樱花粉'], ['amber', '琥珀橙'], ['slate', '石墨']] as const;
export const materials = [['liquid', '液态玻璃'], ['frosted', '磨砂玻璃'], ['plain', '纯色简约']] as const;

type Finish = Omit<AppStyle, 'density' | 'textSize' | 'gentleMotion'>;

function preset(name: string, accent: Finish['accent'], options: Partial<Finish> = {}) {
  const { theme, material, opacity, windowRadius, cardRadius, buttons, shadow } = defaultStyle;
  return { name, finish: { theme, accent, material, opacity, windowRadius, cardRadius, buttons, shadow, ...options } };
}

export const presets = [
  preset('冰川蓝', 'blue'),
  preset('薰衣草', 'violet', { material: 'frosted', windowRadius: 28, cardRadius: 20, shadow: 'standard' }),
  preset('薄荷绿', 'jade', { opacity: 90, buttons: 'rounded', windowRadius: 22, cardRadius: 16 }),
  preset('樱花粉', 'rose', { windowRadius: 32, cardRadius: 24, opacity: 93 }),
  preset('深空黑', 'slate', { theme: 'dark', opacity: 98, shadow: 'deep', buttons: 'rounded' }),
  preset('极简白', 'slate', { theme: 'light', material: 'plain', opacity: 100, windowRadius: 14, cardRadius: 10, buttons: 'small', shadow: 'none' }),
];

export function currentPreset(style: AppStyle) {
  return presets.find(({ finish }) => Object.entries(finish).every(([key, value]) => style[key as keyof Finish] === value));
}

export function resolveAppearance(style: AppStyle, local?: ToolAppearance) {
  if (!local || local.followGlobal) return style;
  const { theme, accent, material, opacity } = local;
  return { theme: theme === 'app' ? style.theme : theme, accent, material, opacity };
}
