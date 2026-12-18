import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LauncherProvider } from '../core/launcher';
import { ToolSettings } from '../app/tool-settings';
import { toolAppearanceKey } from '../core/theme/theme';
import { ToolWindow } from '../app/tool-window';
import { expect, it } from 'vitest';
import type { Capability } from '../shared/generated/ipc';
import { Toolbox, ToolEditor } from './toolbox';

const date: Capability = {
  id: 'builtin.toolbox.date', title: '日期计算', route: '/toolbox/date', description: '推算日期',
  kind: 'tool', owner: 'builtin', version: 1, execution: 'navigate', available: true, keywords: 'rqjs',
  navigationGroup: null, toolCategory: 'time', command: null,
};

const sql: Capability = { ...date, id: 'builtin.toolbox.sql', title: 'SQL 格式化', route: '/toolbox/sql', toolCategory: 'data' };
const diff: Capability = { ...date, id: 'builtin.toolbox.diff', title: '文本比较', route: '/toolbox/diff', toolCategory: 'text' };
const csv: Capability = { ...date, id: 'builtin.toolbox.csv', title: 'CSV / JSON 转换', route: '/toolbox/csv', toolCategory: 'data' };
const hash: Capability = { ...date, id: 'builtin.toolbox.hash', title: 'Hash 计算', route: '/toolbox/hash', toolCategory: 'data' };
const regex: Capability = { ...date, id: 'builtin.toolbox.regex', title: '正则测试', route: '/toolbox/regex', toolCategory: 'text' };

function render(route: string) {
  const entries = [date, sql, diff, csv, hash, regex];
  const tool = entries.find((entry) => entry.route === route);
  if (tool) return renderToStaticMarkup(<ToolEditor tool={tool} />);
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><LauncherProvider>
    <Toolbox entries={entries} />
  </LauncherProvider></QueryClientProvider>);
}

it('starts with the searchable directory, without a duplicate heading or an empty tab strip', () => {
  const html = render('/toolbox');
  expect(html).not.toContain('本机工作台');
  expect(html).not.toContain('<h1');
  expect(html).not.toContain('role="tablist"');
  expect(html).toContain('id="toolbox-search"');
  expect(html).toContain('日期计算');
  expect(html).toContain('aria-label="收藏日期计算"');
  expect(html).toContain('在独立窗口打开');
  expect(html).not.toContain('toolbox-input');
});

it('exposes the SQL dialects and the offline-only behavior on direct navigation', () => {
  const html = render(sql.route);
  for (const text of ['SQL 方言', 'ANSI', 'PostgreSQL', 'MySQL', '上限 5 MiB', '不执行语句']) expect(html).toContain(text);
});

it('shows two labeled comparison inputs, limits and independent options', () => {
  const html = render(diff.route);
  expect(html.match(/<textarea/gu)).toHaveLength(2);
  for (const text of ['原文', '新文本', '每侧上限 1 MiB', '按行', '按词', '统一换行', '忽略空白', '比较结果']) expect(html).toContain(text);
  expect(html).not.toContain('上限 5 MiB');
});

function toolClient() {
  const client = new QueryClient();
  client.setQueryData(toolAppearanceKey, {
    revision: 2, value: { followGlobal: false, theme: 'dark', accent: 'jade', material: 'frosted', opacity: 65 },
  });
  return client;
}

it('renders the standalone date window with its own appearance and no launcher data', () => {
  const client = toolClient();
  client.setQueryData(['tools', 'window'], [date, true]);
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><ToolWindow /></QueryClientProvider>);
  expect(client.getQueryState(['launcher'])).toBeUndefined();
  expect(html).toContain('data-scheme="dark"');
  expect(html).toContain('data-accent="jade"');
  expect(html).toContain('data-material="frosted"');
  expect(html).toContain('--card-opacity:0.65');
  expect(html).not.toContain('role="tablist"');
  expect(html).not.toContain('toolbox-search');
  expect(html).toContain('关闭此窗口');
  expect(html).toContain('日期间隔');
  expect(html).toContain('日期加减');
  expect(html.match(/type="date"/gu)).toHaveLength(2);
  expect(html).toContain('id="toolbox-output"');
});

it('previews tool opacity in settings without reading launcher preferences', () => {
  const client = toolClient();
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><ToolSettings /></QueryClientProvider>);
  expect(client.getQueryState(['launcher'])).toBeUndefined();
  expect(html).toContain('id="tool-opacity"');
  expect(html).toContain('aria-label="不透明度预设"');
  expect(html).toContain('背景与卡片不透明度');
  expect(html).toContain('class="preview-panels"');
  expect(html).toContain('aria-valuetext="65%"');
  expect(html).toContain('--card-opacity:0.65');
  expect(html).toContain('JSON 工具');
  expect(html).not.toContain('launcher-opacity');
});

it('opens both table directions and defaults to SHA-256 in the hash window', () => {
  const table = render(csv.route);
  for (const text of ['CSV → JSON', 'JSON → CSV', '上限 5 MiB', '载入示例']) expect(table).toContain(text);
  const digest = render(hash.route);
  expect(digest).toContain('aria-pressed="true">SHA-256');
  expect(digest).toContain('MD5');
  expect(digest).toContain('计算摘要');
});

it('shows the regular expression, flags and tighter limits before execution', () => {
  const html = render(regex.route);
  for (const text of ['表达式', '标志', '测试文本', '匹配结果', '合计 256 KiB', '限时 1 秒', '测试匹配']) expect(html).toContain(text);
  expect(html).not.toContain('上限 5 MiB');
});
