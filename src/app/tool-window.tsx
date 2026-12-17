import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { host } from '../core/ipc/client';
import { ThemeProvider } from '../core/theme/theme';
import type { Capability, ToolAppearanceSnapshot } from '../shared/generated/ipc';
import { ToolEditor } from '../toolbox/toolbox';
import { toolDefinitions } from '../toolbox/tools';
import { TitleBar } from './title-bar';
import { toolAppearanceKey } from './tool-settings';

const infoKey = ['tools', 'window'] as const;

export function ToolWindow() {
  const client = useQueryClient();
  const info = useQuery({ queryKey: infoKey, queryFn: host.toolInfo, staleTime: Infinity });
  const appearance = useQuery({ queryKey: toolAppearanceKey, queryFn: host.toolAppearance });
  const tool = info.data?.[0];
  const pinned = info.data?.[1] ?? false;
  const definition = tool && toolDefinitions[tool.id];
  const pin = useMutation({
    mutationFn: host.pinTool,
    onSuccess: (_, next) => {
      if (tool) client.setQueryData<[Capability, boolean]>(infoKey, [tool, next]);
    },
    onError: () => client.invalidateQueries({ queryKey: infoKey }),
  });

  useEffect(() => {
    const listener = host.onToolAppearance((next) => {
      client.setQueryData<ToolAppearanceSnapshot>(toolAppearanceKey,
        (current) => current && current.revision > next.revision ? current : next);
    });
    void listener.then(() => client.invalidateQueries({ queryKey: toolAppearanceKey })).catch(() => undefined);
    return () => { void listener.then((stop) => stop()).catch(() => undefined); };
  }, [client]);

  return <ThemeProvider local={appearance.data?.value}>
    <div className="desktop-window floating-surface tool-window">
      <TitleBar tool={{ title: tool?.title ?? '工具', mark: definition?.mark ?? '…', category: tool?.toolCategory,
        pinned, pending: pin.isPending || !tool, togglePin: () => pin.mutate(!pinned) }} />
      {pin.isError && <p className="window-error notice" role="alert">{pin.error.message}</p>}
      {appearance.isError && <p className="window-error notice" role="alert">无法读取弹窗外观，暂用默认样式。</p>}
      {info.isPending ? <p role="status">正在打开工具…</p>
        : tool && definition ? <ToolEditor key={tool.id} tool={tool} />
        : <p className="window-error notice" role="alert">{info.error?.message ?? '此工具暂不可用。'}
          <button onClick={() => void info.refetch()}>重试</button></p>}
    </div>
  </ThemeProvider>;
}
