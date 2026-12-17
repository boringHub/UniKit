import { describe, expect, it } from 'vitest';
import { convertTool } from './convert';
import { maxRegexBytes } from './tools';

const test = (input: string, secondInput: string, regexFlags?: string) => convertTool({ mode: 'regex', input, secondInput, regexFlags });

describe('JavaScript regular expressions', () => {
  it('reports UTF-16 ranges, numbered, named and optional groups with d and g', () => {
    const result = test('😀A3 a', '(?<key>a)(\\d)?', 'gdi');
    expect(result).toMatchObject({ ok: true, summary: '匹配 2 项', output: [
      '#1  [2, 4)  "A3"', '  组 1 [2, 3)："A"', '  组 2 [3, 4)："3"', '  key："A"', '',
      '#2  [5, 6)  "a"', '  组 1 [5, 6)："a"', '  组 2：未匹配', '  key："a"',
    ].join('\n') });
  });

  it('supports zero-width Unicode matches, single match, sticky, multiline and no match', () => {
    expect(test('😀', '(?:)', 'gu')).toMatchObject({ ok: true, output: '#1  [0, 0)  ""\n\n#2  [2, 2)  ""' });
    expect(test('aa', 'a', '')).toMatchObject({ ok: true, summary: '匹配 1 项' });
    expect(test('aa', 'a')).toMatchObject({ ok: true, summary: '匹配 2 项' });
    expect(test('ba', 'a', 'y')).toMatchObject({ ok: true, output: '未找到匹配。' });
    expect(test('a\r\na', '^a', 'gm')).toMatchObject({ ok: true, summary: '匹配 2 项' });
    expect(test('', '^$')).toMatchObject({ ok: true, summary: '匹配 1 项' });
  });

  it('rejects invalid patterns and flags without echoing the pattern', () => {
    for (const [pattern, flags] of [['', 'g'], ['(private', 'g'], ['a', 'gg'], ['a', 'uv'], ['a', 'z']]) {
      const result = test('private', pattern, flags);
      expect(result).toMatchObject({ ok: false });
      expect(JSON.stringify(result)).not.toContain('private');
    }
  });

  it('checks the combined byte limit and rejects runaway reports rather than returning a partial result', () => {
    const input = '界'.repeat((maxRegexBytes - 4) / 3);
    expect(test(input, 'abc', 'g')).toMatchObject({ ok: true });
    expect(test(input, 'abcd', 'g')).toMatchObject({ ok: false, message: expect.stringContaining('256 KiB') });
    expect(test('a'.repeat(5001), 'a')).toMatchObject({ ok: false, message: expect.stringContaining('5000') });
    expect(test('a'.repeat(5000), '(?=(a+))')).toMatchObject({ ok: false, message: expect.stringContaining('结果过大') });
  });
});
