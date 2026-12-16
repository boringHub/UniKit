import { describe, expect, it } from 'vitest';
import type { Capability } from '../../shared/generated/ipc';
import { findPages } from './registry';

const options: Capability[] = [
  { id: 'builtin.settings.page', route: '/settings', title: '设置', description: '外观与全局快捷键', kind: 'page', execution: 'navigate', available: true, owner: 'builtin', version: 1 },
  { id: 'builtin.plugins.page', route: '/plugins', title: '插件', description: '设置扩展', kind: 'page', execution: 'navigate', available: false, owner: 'builtin', version: 1 },
];

describe('Launcher page search', () => {
  it('matches title, description and IDs case-insensitively', () => {
    expect(findPages(options, '  SETTINGS 快捷键 ')).toEqual([options[0]]);
  });
  it('excludes unavailable entries from empty and matching results', () => {
    expect(findPages(options, '')).toEqual([options[0]]);
    expect(findPages(options, '插件')).toEqual([]);
  });
});
