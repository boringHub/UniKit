import { describe, expect, it } from 'vitest';
import { convertTool } from './convert';
import { currentTimeInput } from './time';
import { maxInputBytes } from './tools';
import type { ToolMode } from './tools';

const convert = (mode: ToolMode, input: string) => convertTool({ mode, input });

describe('offline conversions', () => {
  it('counts mixed languages, code points, whitespace, CRLF lines and UTF-8 bytes', () => {
    const input = "你好 👋\r\nIt's me";
    expect(convert('count', input)).toEqual({ ok: true, output: [
      '汉字：2', '英文单词：2', '字符（不含空白）：9', '字符（含空白）：12', '行数：2', 'UTF-8 字节：20',
    ].join('\n') });
    expect(convert('count', '')).toMatchObject({ ok: true, output: expect.stringContaining('行数：0') });
  });

  it('counts calendar days across leap days and DST changes, including reversed dates', () => {
    const between = (input: string, secondInput: string) => convertTool({ mode: 'interval', input, secondInput });
    expect(between('2024-02-28', '2024-03-01')).toMatchObject({ ok: true, output: expect.stringContaining('相隔 2 天\n含首尾共 3 天') });
    expect(between('2025-03-10', '2025-03-08')).toMatchObject({ ok: true, output: expect.stringContaining('相隔 2 天（结束日期更早）') });
    expect(between('2025-10-01', '2025-10-01')).toMatchObject({ ok: true, output: expect.stringContaining('相隔 0 天\n含首尾共 1 天') });
    for (const invalid of ['2026-02-29', '', '0000-01-01', '2025-01-01T00:00:00Z']) {
      expect(between('2025-01-01', invalid)).toMatchObject({ ok: false });
    }
  });

  it('shifts dates by signed whole days, rejecting invalid and out-of-range results', () => {
    const shift = (input: string, secondInput: string) => convertTool({ mode: 'shift', input, secondInput });
    expect(shift('2026-12-31', '+1')).toMatchObject({ ok: true, output: expect.stringContaining('2027-01-01 星期五') });
    expect(shift('2024-03-01', '-1')).toMatchObject({ ok: true, output: expect.stringContaining('2024-02-29 星期四') });
    expect(shift('0001-01-01', '0')).toMatchObject({ ok: true, output: expect.stringContaining('当天：0001-01-01') });
    for (const invalid of ['1.1', '1e3', '', '1', '999999999999999999999']) {
      expect(shift('9999-12-31', invalid)).toMatchObject({ ok: false });
    }
  });

  it('tidies Windows line breaks, or deduplicates exact lines in first-seen order', () => {
    expect(convert('tidy', ' 待办 \r\n\r\n  你好\r finish\n')).toEqual({ ok: true, output: '待办\n你好\nfinish' });
    expect(convert('deduplicate', 'b\r\n a\na\rb\nB')).toEqual({ ok: true, output: 'b\n a\na\nB' });
    expect(convert('tidy', '')).toEqual({ ok: true, output: '' });
  });

  it('formats JSON without parsing numbers, reordering keys, or rewriting escapes', () => {
    const text = String.raw`{ "2" : {}, "1":[[],9007199254740993,1e400,-0,"\u4f60\t\""], "1":null }`;
    const expected = String.raw`{"2":{},"1":[[],9007199254740993,1e400,-0,"\u4f60\t\""],"1":null}`;
    expect(convert('compact', text)).toEqual({ ok: true, output: expected });
    expect(convert('pretty', '{"a":[true,{"b":false}]}')).toEqual({ ok: true,
      output: '{\n  "a": [\n    true,\n    {\n      "b": false\n    }\n  ]\n}' });
    expect(convert('compact', ' "[文本]" ')).toEqual({ ok: true, output: '"[文本]"' });
  });

  it('reports JSON error locations and rejects nonstandard syntax', () => {
    const invalid = '{\r\n  "value": [1,]\r\n}';
    expect(convert('pretty', invalid)).toEqual({ ok: false, message: expect.stringContaining('第 2 行，第 15 列'), offset: invalid.indexOf(']') });
    for (const text of ['', '{"a" 1}', '[,1]', '01', '1e+', 'false false', '{a: 1}', '// comment', '"\n"', String.raw`"\x00"`]) {
      expect(convert('compact', text), text).toMatchObject({ ok: false });
    }
    const nested = '['.repeat(5000) + ']'.repeat(5000);
    expect(convert('pretty', nested)).toMatchObject({ ok: false, message: expect.stringContaining('过大') });
    expect(convert('compact', nested)).toEqual({ ok: true, output: nested });
  });

  it('converts strict standard Base64 and losslessly round-trips UTF-8 including BOM', () => {
    expect(convert('encode', 'f')).toEqual({ ok: true, output: 'Zg==' });
    expect(convert('decode', '5L2g5aW9\r\n77yMVW5pS2l077yB')).toEqual({ ok: true, output: '你好，UniKit！' });
    const encoded = convert('encode', '\ufeff😀\r\n');
    expect(encoded.ok && convert('decode', encoded.output)).toEqual({ ok: true, output: '\ufeff😀\r\n' });
    expect(convert('encode', '\ud800')).toMatchObject({ ok: false });
    expect(convert('decode', '')).toEqual({ ok: true, output: '' });
    expect(convert('decode', 'wIA=')).toMatchObject({ ok: false, message: expect.stringContaining('UTF-8') });
    for (const invalid of ['____', 'abc', 'Zg=', 'Zg===', 'Zh==', 'Zm9=', '====']) {
      expect(convert('decode', invalid), invalid).toMatchObject({ ok: false, message: expect.stringContaining('Base64') });
    }
  });

  it('requires an explicit epoch unit and handles signed milliseconds without rounding', () => {
    expect(convert('unix-seconds', '1')).toMatchObject({ ok: true, output: expect.stringContaining('1970-01-01T00:00:01.000Z') });
    expect(convert('unix-milliseconds', '1')).toMatchObject({ ok: true, output: expect.stringContaining('1970-01-01T00:00:00.001Z') });
    expect(convert('unix-seconds', '-0.001')).toMatchObject({ ok: true, output: expect.stringContaining('Unix 毫秒：-1\n') });
    expect(convert('unix-milliseconds', '-1')).toMatchObject({ ok: true, output: expect.stringContaining('Unix 秒：-0.001\n') });
    expect(convert('unix-milliseconds', '1.0')).toMatchObject({ ok: false });
    expect(convert('unix-milliseconds', '8640000000000001')).toMatchObject({ ok: false });
    expect(convert('unix-seconds', '9007199254740993')).toMatchObject({ ok: false });
  });

  it('validates explicit offsets, calendar dates and a local wall time', () => {
    const date = new Date('2025-01-01T00:00:00.123Z');
    expect(convert('iso', '2025-01-01T08:00:00.123+08:00')).toMatchObject({ ok: true, output: expect.stringContaining(date.toISOString()) });
    expect(convert('iso', '2025-01-01T00:00:00')).toMatchObject({ ok: false });
    expect(convert('iso', '2023-02-29T00:00:00Z')).toMatchObject({ ok: false });
    expect(convert('iso', '2024-02-29T00:00:00Z')).toMatchObject({ ok: true });
    expect(convert('iso', '2024-02-29T00:00:00+08:60')).toMatchObject({ ok: false });
    expect(convert('local', currentTimeInput('local', date))).toMatchObject({ ok: true, output: expect.stringContaining(date.toISOString()) });
    expect(convert('local', date.toISOString())).toMatchObject({ ok: false });
  });

  it.runIf(Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York')('rejects local times in DST gaps and folds', () => {
    expect(convert('local', '2025-03-09 02:30:00')).toMatchObject({ ok: false, message: expect.stringContaining('不存在') });
    expect(convert('local', '2025-11-02 01:30:00')).toMatchObject({ ok: false, message: expect.stringContaining('重复') });
    expect(convert('iso', '2025-11-02T01:30:00-05:00')).toMatchObject({ ok: true, output: expect.stringContaining('06:30:00.000Z') });
  });

  it('applies the input limit in UTF-8 bytes, not character count', () => {
    expect(convert('tidy', ' '.repeat(maxInputBytes))).toEqual({ ok: true, output: '' });
    expect(convert('tidy', ' '.repeat(maxInputBytes + 1))).toMatchObject({ ok: false, message: expect.stringContaining('5 MiB') });
    expect(convert('tidy', '界'.repeat(Math.floor(maxInputBytes / 3) + 1))).toMatchObject({ ok: false, message: expect.stringContaining('5 MiB') });
  });
});
