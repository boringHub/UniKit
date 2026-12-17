import { describe, expect, it } from 'vitest';
import { convertTool } from './convert';
import { maxInputBytes } from './tools';

const toJson = (input: string) => convertTool({ mode: 'csv-to-json', input });
const toCsv = (input: string) => convertTool({ mode: 'json-to-csv', input });

describe('CSV / JSON conversion', () => {
  it('round trips BOM, escaped quotes, commas, multiline values, Unicode and blank cells as text', () => {
    const csv = '编号,备注,标签\r\n001,"第一行\r\n第二行, ""好""",😀\r\n002,"",false';
    const result = toJson('\ufeff' + csv + '\r\n');
    expect(result).toMatchObject({ ok: true, preview: { rowCount: 2, columnCount: 3, headers: ['编号', '备注', '标签'] } });
    if (!result.ok) throw new Error(result.message);
    expect(JSON.parse(result.output)).toEqual([
      { 编号: '001', 备注: '第一行\r\n第二行, "好"', 标签: '😀' }, { 编号: '002', 备注: '', 标签: 'false' },
    ]);
    expect(toCsv(result.output)).toMatchObject({ ok: true, output: csv });
  });

  it('aligns reordered fields by the original key order and preserves raw numbers and null', () => {
    const json = '[{"2":9007199254740993,"1":1.250e-3,"__proto__":null},{"1":true,"__proto__":"","2":-0}]';
    expect(toCsv(json)).toMatchObject({ ok: true, output: '2,1,__proto__\r\n9007199254740993,1.250e-3,null\r\n-0,true,""' });
    expect(toJson('__proto__,2,1\rx,,abc')).toMatchObject({ ok: true, output: '[\n  {"__proto__": "x", "2": "", "1": "abc"}\n]' });
  });

  it('rejects ambiguous tables and malformed CSV without dropping rows or extra cells', () => {
    for (const input of ['', 'title\n', ',b\na,b', 'a,a\n1,2', 'a,b\n1', 'a,b\n1,2,3', 'a,b\n\n1,2', 'a\n"bad', 'a\n"x"y', 'a\nx"y']) {
      expect(toJson(input), input).toMatchObject({ ok: false });
    }
  });

  it('rejects invalid shapes, duplicate decoded keys, non-uniform fields and malformed JSON', () => {
    for (const input of ['null', '{}', '[]', '[1]', '[{}]', '[{" ":1}]', '[{"a":1,"\\u0061":2}]', '[{"a":1},{"b":2}]',
      '[{"a":1},{"a":2,"b":3}]', '[{"nested":{}}]', '[{"rows":[]}]', '[{"a":"\\ud800"}]']) {
      expect(toCsv(input), input).toMatchObject({ ok: false });
    }
    expect(toCsv('[{"a":}]')).toMatchObject({ ok: false, offset: 6 });
  });

  it('bounds only the preview, not the copyable output, and warns about spreadsheet formulas', () => {
    const prefix = '字'.repeat(119) + '😀';
    const cell = prefix + '其余内容';
    const csv = 'a,b,c,d,e,f,g,h,i\n' + Array.from({ length: 12 }, (_, index) => `${cell},2,3,4,5,6,7,8,${index}`).join('\n');
    const result = toJson(csv);
    if (!result.ok) throw new Error(result.message);
    expect(result.preview?.rows).toHaveLength(10);
    expect(result.preview?.headers).toHaveLength(8);
    expect(result.preview?.rows[0][0]).toBe(prefix + '…');
    expect(JSON.parse(result.output)[11]).toMatchObject({ a: cell, i: '11' });
    expect(toCsv('[{"name":"=1+1"}]')).toMatchObject({ ok: true, output: 'name\r\n=1+1', summary: expect.stringContaining('公式') });
  });

  it('guards the input byte budget and repeated header output expansion', () => {
    expect(toCsv(' '.repeat(maxInputBytes + 1))).toMatchObject({ ok: false, message: expect.stringContaining('5 MiB') });
    expect(toJson('name'.repeat(1024) + '\nx'.repeat(4096))).toMatchObject({ ok: false, message: expect.stringContaining('过大') });
  });
});
