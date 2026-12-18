import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LauncherProvider } from '../core/launcher';
import { findCapabilities, initialChoice, navigationTree } from '../core/registry/registry';
import type { Capability, RegistrySnapshot } from '../shared/generated/ipc';
import { CommandOptions, Launcher } from './launcher';

const preset: Capability = {
  id: 'builtin.appearance.preset', title: '切换主题', description: '统一全局外观', keywords: 'qhzt theme',
  available: true, version: 1, owner: 'builtin', kind: 'command', execution: 'hostCommand',
  route: '', navigationGroup: null, toolCategory: null,
  command: { choices: [{ value: 'mint', label: '薄荷绿' }, { value: 'white', label: '极简白' }] },
};
const pause: Capability = { ...preset, id: 'builtin.monitor.pause', title: '暂停系统监测', keywords: 'ztjc', command: { choices: [] } };
const snapshot: RegistrySnapshot = { hostEpoch: 'test', revision: 11, navigationGroups: [],
  entries: [preset, pause, { ...pause, id: 'disabled', title: '不可执行', available: false }] };

it('discovers commands by option label, initials and scope without adding tools or pages', () => {
  expect(findCapabilities(snapshot.entries, '薄荷绿')).toEqual([preset]);
  expect(findCapabilities(snapshot.entries, 'ＱＨＺＴ')).toEqual([preset]);
  expect(findCapabilities(snapshot.entries, '命令')).toEqual([preset, pause]);
  expect(findCapabilities(snapshot.entries, '', 'command')).toEqual([preset, pause]);
  expect(findCapabilities(snapshot.entries, '', 'tool')).toEqual([]);
  expect(navigationTree(snapshot)).toEqual({ rootPages: [], groups: [] });
});

it('preselects a matching argument without applying it', () => {
  const choices = [{ value: '1', label: '1 秒' }, { value: '10', label: '10 秒' }];
  expect(initialChoice(choices, '采样 １０ 秒')).toBe(1);
  expect(initialChoice(choices, '10秒')).toBe(1);
  expect(initialChoice(choices, '采样')).toBe(0);
  expect(initialChoice([], '暂停')).toBe(0);
});

it('shows commands with a distinct action hint, star and history action count', () => {
  const client = new QueryClient();
  client.setQueryData(['registry'], snapshot);
  client.setQueryData(['launcher'], { favorites: [preset.id], preferences: { section: 'recent', recentLimit: 10 },
    recent: [{ id: preset.id, lastUsedAt: 1, count: 3 }] });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><LauncherProvider><Launcher /></LauncherProvider></QueryClientProvider>);
  for (const text of ['取消收藏切换主题', '选择参数', '已执行 3 次', '命令']) expect(html).toContain(text);
  expect(html).not.toContain('不可执行');
});

it('renders only declared options and requires a separate confirmation for card shortcuts without arguments', () => {
  const render = (command: Capability) => renderToStaticMarkup(<CommandOptions command={command} term="" busy={false} run={() => { throw Error('unexpected invocation'); }} />);
  const html = render(preset);
  expect(html).toContain('薄荷绿');
  expect(html).toContain('极简白');
  expect(html).not.toContain('<input');
  expect(render(pause)).toContain('执行暂停系统监测');
});
