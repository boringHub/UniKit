import { describe, expect, it } from 'vitest';
import { updateText } from './text-fields';
import { convertTool } from './convert';
import { defaultDiffOptions, maxDiffBytes } from './tools';
import type { DiffOptions } from './tools';

function compare(input: string, secondInput: string, options: Partial<DiffOptions> = {}, words = false) {
  return convertTool({ mode: words ? 'diff-words' : 'diff-lines', input, secondInput, diffOptions: { ...defaultDiffOptions, ...options } });
}

describe('text comparison', () => {
  it('keeps old and new line numbers separate and reports only changes', () => {
    expect(compare('待办\n买菜\n做饭\n回家', '待办\n做饭\n读书\n回家')).toEqual({
      ok: true, output: '− 2 │ 买菜↵\n+ 3 │ 读书↵', summary: '新增 1 行 · 删除 1 行',
    });
  });

  it('shows word changes with code point positions in Chinese and English text', () => {
    expect(compare('👋 red hat\n你好，世界', '👋 blue hat\n你好，朋友', {}, true)).toEqual({
      ok: true, output: '− 1:3 │ red\n+ 1:3 │ blue\n− 2:4 │ 世界\n+ 2:4 │ 朋友', summary: '新增 2 处 · 删除 2 处',
    });
  });

  it('distinguishes line endings independently of horizontal whitespace', () => {
    for (const words of [false, true]) {
      const same = { ok: true, output: expect.stringContaining('一致') };
      expect(compare('甲\r\n乙\r', '甲\n乙\n', {}, words)).toEqual(same);
      expect(compare('甲  乙\t', '甲 乙', {}, words)).not.toEqual(same);
      expect(compare('甲  乙\t', '甲 乙', { ignoreWhitespace: true }, words)).toEqual(same);
      const different = compare('甲\r\n乙', '甲\n乙', { normalizeEol: false, ignoreWhitespace: true }, words);
      expect(different).toMatchObject({ ok: true, output: expect.stringMatching(/⟨CRLF⟩[\s\S]*⟨LF⟩/u) });
      expect(compare('甲', '甲\n', {}, words)).toMatchObject({ ok: true, output: expect.stringContaining('↵') });
    }
  });

  it('tracks original word positions when leading and interspersed spaces are ignored', () => {
    const result = compare('  tea\n   blue', '    milk\nred', { ignoreWhitespace: true }, true);
    expect(result).toMatchObject({ ok: true, output: '− 1:3 │ tea\n+ 1:5 │ milk\n− 2:4 │ blue\n+ 2:1 │ red' });
  });

  it('makes leading spaces, repeated spaces, tabs and trailing spaces visible', () => {
    expect(compare('', ' a  b \n\tc ')).toMatchObject({ ok: true, output: '+ 1 │ ·a··b·↵\n+ 2 │ ⇥c·' });
    expect(compare('A B', 'A  B', {}, true)).toMatchObject({ ok: true, output: '− 1:2 │ ·\n+ 1:2 │ ··' });
  });

  it('accepts empty sides and checks UTF-8 limits individually before comparing', () => {
    expect(compare('', '')).toMatchObject({ ok: true, output: expect.stringContaining('一致') });
    expect(compare('', '一行')).toMatchObject({ ok: true, output: '+ 1 │ 一行' });
    expect(compare('一行', '')).toMatchObject({ ok: true, output: '− 1 │ 一行' });
    const full = '😀'.repeat(maxDiffBytes / 4);
    expect(compare(full, full)).toMatchObject({ ok: true });
    for (const result of [compare(full + 'a', ''), compare('', full + 'b')]) {
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining('1 MiB') });
    }
  });

  it('preserves pasted line endings outside a textarea edit', () => {
    expect(updateText('一\r\n二\r三\n', '一\n新内容\n三\n')).toBe('一\r\n新内容\r三\n');
    expect(updateText('a\r\nb', 'ab')).toBe('ab');
    expect(updateText('a\r\nb', 'a\nb!')).toBe('a\r\nb!');
  });
});
