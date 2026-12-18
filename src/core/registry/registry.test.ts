import { describe, expect, it } from 'vitest';
import type { Capability, LauncherSnapshot, RegistrySnapshot } from '../../shared/generated/ipc';
import { findCapabilities, navigationTree } from './registry';

const options: Capability[] = [
  { id: 'builtin.settings.page', route: '/settings', title: '设置', keywords: 'sz shezhi', description: '外观与全局快捷键', kind: 'page', execution: 'navigate', available: true, owner: 'builtin', version: 1, navigationGroup: 'app', toolCategory: null, command: null },
  { id: 'builtin.plugins.page', route: '/plugins', title: '插件中心', keywords: 'cjzx', description: '设置扩展', kind: 'page', execution: 'navigate', available: false, owner: 'builtin', version: 1, navigationGroup: 'extensions', toolCategory: null, command: null },
];
const json: Capability = { ...options[0], id: 'builtin.toolbox.json', route: '/toolbox/json', title: 'JSON 工具', keywords: 'jsongj', description: '格式化与压缩', kind: 'tool', navigationGroup: null, toolCategory: 'data' };

describe('Launcher and Toolbox search', () => {
  it('matches title, description and IDs case-insensitively', () => {
    expect(findCapabilities(options, '  SETTINGS 快捷键 ')).toEqual([options[0]]);
  });
  it('excludes unavailable entries from empty and matching results', () => {
    expect(findCapabilities(options, '')).toEqual([options[0]]);
    expect(findCapabilities(options, '插件')).toEqual([]);
  });
  it('finds tools by name and category while allowing the catalog to exclude pages', () => {
    expect(findCapabilities([...options, json], 'Json 数据')).toEqual([json]);
    expect(findCapabilities([...options, json], '', 'tool')).toEqual([json]);
  });
  it('matches initials, ordered title fragments and mixed-width input locally', () => {
    expect(findCapabilities([...options, json], 'ＳＺ')).toEqual([options[0]]);
    expect(findCapabilities([json], 'jn具')).toEqual([json]);
    expect(findCapabilities([json], '具jn')).toEqual([]);
    expect(findCapabilities([json], 'jsongj 压缩')).toEqual([json]);
  });
  it('keeps exact relevance above usage, then ranks by the selected tie breaker', () => {
    const csv = { ...json, title: 'CSV / JSON 转换', id: 'builtin.toolbox.csv', route: '/toolbox/csv', keywords: 'csvjsonzh' };
    const third = { ...json, title: '数据转换', id: 'data', route: '/data', keywords: 'sjzh' };
    const state: LauncherSnapshot = {
      revision: 1, favorites: [csv.id],
      recent: [{ id: json.id, count: 1, lastUsedAt: 2 }, { id: third.id, count: 15, lastUsedAt: 1 }],
      preferences: { followGlobal: true, cardAppearance: null, theme: 'app', accent: 'blue', material: 'liquid', sort: 'smart', section: 'all', recentLimit: 10, alwaysOnTop: true, cardVisible: false, opacity: 95 },
    };
    const rank = (query: string) => findCapabilities([third, csv, json], query, undefined, state);
    expect(rank('json')).toEqual([json, csv]);
    expect(rank('格式化')[0]).toEqual(csv);
    state.preferences.sort = 'frequent';
    expect(rank('格式化')[0]).toEqual(third);
    state.preferences.sort = 'recent';
    expect(rank('格式化')[0]).toEqual(json);
    expect(rank('')).toEqual([json, third, csv]);
  });
});

it('projects direct pages and ordered branches, excluding unavailable pages', () => {
  const [settings, plugins] = options;
  const overview: Capability = { ...settings, id: 'builtin.dashboard.page', route: '/', title: '概览', navigationGroup: null };
  const ai: Capability = { ...plugins, id: 'builtin.ai.page', route: '/ai', title: 'AI 助手', available: true };
  const snapshot: RegistrySnapshot = {
    hostEpoch: 'test',
    revision: 3,
    navigationGroups: [
      { id: 'tools', title: '工具' },
      { id: 'extensions', title: '扩展' },
      { id: 'app', title: '应用' },
    ],
    entries: [settings, ai, plugins, overview, json],
  };
  expect(navigationTree(snapshot)).toEqual({
    rootPages: [overview],
    groups: [
      { id: 'extensions', title: '扩展', pages: [ai] },
      { id: 'app', title: '应用', pages: [settings] },
    ],
  });
});
