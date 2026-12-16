import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { host, isTauri } from '../ipc/client';
import type { AppearanceSnapshot } from '../../shared/generated/ipc';

export const appearanceKey = ['appearance'] as const;

export function useAppearance() {
  return useQuery({ queryKey: appearanceKey, queryFn: host.getAppearance, enabled: isTauri() });
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { data } = useAppearance();
  const client = useQueryClient();
  useEffect(() => {
    if (!isTauri()) return;
    const listener = host.onAppearance((next) => client.setQueryData<AppearanceSnapshot>(appearanceKey,
      (current) => current && current.revision > next.revision ? current : next));
    void listener.then(() => client.invalidateQueries({ queryKey: appearanceKey })).catch(() => undefined);
    return () => { void listener.then((unlisten) => unlisten()).catch(() => undefined); };
  }, [client]);

  return <div className="theme" data-solid={data?.value.reduceTransparency || undefined}
    data-static={data?.value.reduceMotion || undefined}>{children}</div>;
}

export function GlassSurface({ className = '', ...props }: ComponentProps<'div'>) {
  return <div {...props} className={'glass-surface ' + className} />;
}

export function ContentSurface({ className = '', ...props }: ComponentProps<'section'>) {
  return <section {...props} className={'content-surface ' + className} />;
}
