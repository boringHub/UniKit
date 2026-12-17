import { formatDialect, mysql, postgresql, sql } from 'sql-formatter';
import type { SqlMode, ToolResult } from './tools';

const dialects = { 'sql-ansi': sql, 'sql-postgresql': postgresql, 'sql-mysql': mysql };

export function formatSql(input: string, mode: SqlMode): ToolResult {
  if (!input.trim()) return { ok: false, message: '请输入要格式化的 SQL 语句。' };
  try {
    const output = formatDialect(input, { dialect: dialects[mode], tabWidth: 2 });
    return { ok: true, output };
  } catch (error) {
    const position = error instanceof Error && /at line (\d+) column (\d+)/u.exec(error.message);
    const location = position ? `（第 ${position[1]} 行，第 ${position[2]} 列）` : '';
    return { ok: false, message: `无法格式化 SQL${location}。请检查所选方言、引号和括号，或分段处理。` };
  }
}
