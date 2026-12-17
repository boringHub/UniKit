import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { host } from '../core/ipc/client';
import { ContentSurface } from '../core/theme/theme';
import { FloatingSettings } from './floating-settings';

export const toolAppearanceKey = ['tools', 'appearance'] as const;

export function ToolSettings() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: toolAppearanceKey, queryFn: host.toolAppearance });
  const save = useMutation({
    mutationFn: host.saveToolAppearance,
    onSuccess: (snapshot) => client.setQueryData(toolAppearanceKey, snapshot),
    onError: () => client.invalidateQueries({ queryKey: toolAppearanceKey }),
  });
  const snapshot = query.data;
  return <div className="launcher-settings">
    <ContentSurface aria-labelledby="tool-theme">
      <h2 id="tool-theme">工具弹窗外观</h2>
      <p>所有工具窗口共用这套外观。关闭跟随后可独立调整，切回跟随也会保留自定义配色。</p>
      {query.isPending && <p role="status">正在读取弹窗外观…</p>}
      {query.isError && <p role="alert" className="notice">{query.error.message} <button onClick={() => void query.refetch()}>重试</button></p>}
      {save.isError && <p role="alert" className="notice">{save.error.message}</p>}
      {snapshot && <FloatingSettings tool preferences={snapshot.value} pending={save.isPending}
        update={(fields, done) => save.mutate({ revision: snapshot.revision, value: { ...snapshot.value, ...fields } }, { onSettled: done })} />}
    </ContentSurface>
    <ContentSurface aria-labelledby="tool-behavior">
      <h2 id="tool-behavior">窗口与草稿</h2>
      <p>不同工具可以并排使用。再次打开同一工具会回到原窗口。拖动窗口边缘可调整大小，点击标题栏的图钉可置顶。每个工具分别记住大小和置顶状态。</p>
      <p>最小化保留草稿，关闭工具窗口会清除该工具的输入和结果。</p>
    </ContentSurface>
  </div>;
}
