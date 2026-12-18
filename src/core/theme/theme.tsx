import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useEffect, useState } from 'react';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { host, isTauri } from '../ipc/client';
import type { AppearanceSnapshot, AppStyle, ToolAppearance } from '../../shared/generated/ipc';
import { useLauncher } from '../launcher';
import { defaultStyle, resolveAppearance } from './appearance';

export const appearanceKey = ['appearance'] as const;
export const toolAppearanceKey = ['tools', 'appearance'] as const;
export const PreviewStyle = createContext<(draft?: AppStyle) => void>(() => undefined);

function acceptAppearance(next: AppearanceSnapshot) {
  return (current?: AppearanceSnapshot) => current && current.revision > next.revision ? current : next;
}

export function useAppearance() {
  return useQuery({ queryKey: appearanceKey, queryFn: host.getAppearance, enabled: isTauri() });
}

export function useSaveAppearance() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: host.saveAppearance,
    onSuccess: (next, patch) => {
      client.setQueryData(appearanceKey, acceptAppearance(next));
      if (patch.applyToAll) void client.invalidateQueries({ queryKey: toolAppearanceKey, refetchType: 'all' });
    },
    onError: () => client.invalidateQueries({ queryKey: appearanceKey }),
  });
}

export function floatingAppearance(preferences: Pick<AppStyle, 'theme' | 'accent' | 'material' | 'opacity'>, preview?: number | null) {
  return {
    'data-scheme': preferences.theme,
    'data-accent': preferences.accent,
    'data-material': preferences.material,
    style: { '--card-opacity': (preview ?? preferences.opacity) / 100 } as CSSProperties,
  };
}

export function LauncherTheme({ children, card }: { children: ReactNode; card: boolean }) {
  const { state } = useLauncher();
  const [preview, setPreview] = useState<number | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    const listener = host.onOpacityPreview(setPreview);
    return () => { void listener.then((unlisten) => unlisten()).catch(() => undefined); };
  }, []);
  const independent = card ? state?.preferences.cardAppearance : null;
  return <ThemeProvider local={independent ?? state?.preferences} opacity={independent ? null : preview}>{children}</ThemeProvider>;
}

type ThemeProps = { children: ReactNode; local?: ToolAppearance; opacity?: number | null };

export function ThemeProvider({ children, local, opacity }: ThemeProps) {
  const { data } = useAppearance();
  const [draft, setDraft] = useState<AppStyle>();
  const client = useQueryClient();
  const globalWindow = !local;
  useEffect(() => {
    if (!isTauri()) return;
    const listener = host.onAppearance((next) => {
      client.setQueryData(appearanceKey, acceptAppearance(next));
      if (globalWindow) void client.invalidateQueries({ queryKey: toolAppearanceKey });
    });
    void listener.then(() => client.invalidateQueries({ queryKey: appearanceKey })).catch(() => undefined);
    return () => { void listener.then((unlisten) => unlisten()).catch(() => undefined); };
  }, [client, globalWindow]);

  const style = draft ?? data?.value.style ?? defaultStyle;
  const linked = !local || local.followGlobal;
  const surface = floatingAppearance(resolveAppearance(style, local), opacity);
  const variables = {
    ...surface.style,
    '--window-radius': linked ? `${style.windowRadius}px` : undefined,
    '--card-radius': linked ? `${style.cardRadius}px` : undefined,
  } as CSSProperties;
  return <PreviewStyle.Provider value={setDraft}>
    <div className="theme" {...surface} style={variables} data-buttons={linked ? style.buttons : undefined}
      data-shadow={linked ? style.shadow : undefined} data-density={style.density} data-size={style.textSize}
      data-motion={style.gentleMotion ? 'gentle' : 'standard'} data-solid={data?.value.reduceTransparency || undefined}
      data-static={data?.value.reduceMotion || undefined}>{children}</div>
  </PreviewStyle.Provider>;
}

export function GlassSurface({ className = '', ...props }: ComponentProps<'div'>) {
  return <div {...props} className={'glass-surface ' + className} />;
}

export function ContentSurface({ className = '', ...props }: ComponentProps<'section'>) {
  return <section {...props} className={'content-surface ' + className} />;
}
