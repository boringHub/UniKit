import { describe, expect, it } from 'vitest';
import { convertTool } from './convert';
import { maxInputBytes } from './tools';

describe('offline SQL formatter', () => {
  it('formats multiple ANSI statements without changing literal values or removing comments', () => {
    const input = "SELECT id,'a  b' FROM orders WHERE id=2; -- 保留\r\nSELECT 2;";
    expect(convertTool({ mode: 'sql-ansi', input })).toEqual({
      ok: true, output: "SELECT\n  id,\n  'a  b'\nFROM\n  orders\nWHERE\n  id = 2;\n\n-- 保留\nSELECT\n  2;",
    });
  });

  it('keeps PostgreSQL parameters, casts and dollar-quoted strings intact', () => {
    const input = 'SELECT $1::int, $$a   b$$ FROM "Orders" WHERE id=$2';
    expect(convertTool({ mode: 'sql-postgresql', input })).toEqual({
      ok: true, output: 'SELECT\n  $1::int,\n  $$a   b$$\nFROM\n  "Orders"\nWHERE\n  id = $2',
    });
  });

  it('handles MySQL backticks and placeholders', () => {
    const input = 'SELECT `name`,count(*) FROM `users` WHERE id=? GROUP BY `name`;';
    expect(convertTool({ mode: 'sql-mysql', input })).toEqual({
      ok: true, output: 'SELECT\n  `name`,\n  count(*)\nFROM\n  `users`\nWHERE\n  id = ?\nGROUP BY\n  `name`;',
    });
  });

  it('rejects empty, oversized and unparseable queries without echoing parser diagnostics', () => {
    for (const input of [' \r\n', 'SELECT (', "SELECT 'private", '界'.repeat(Math.ceil(maxInputBytes / 3))]) {
      const result = convertTool({ mode: 'sql-ansi', input });
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining('请') });
      expect(JSON.stringify(result)).not.toContain('private');
    }
  });
});
