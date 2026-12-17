import type { TimeMode } from './time';

export type DateMode = 'interval' | 'shift';
export type SqlMode = 'sql-ansi' | 'sql-postgresql' | 'sql-mysql';
export type DiffMode = 'diff-lines' | 'diff-words';
export type DiffOptions = { normalizeEol: boolean; ignoreWhitespace: boolean };
export type CsvMode = 'csv-to-json' | 'json-to-csv';
export type ToolMode = TimeMode | DateMode | SqlMode | DiffMode | CsvMode | 'sha256' | 'md5' | 'regex'
  | 'count' | 'tidy' | 'deduplicate' | 'pretty' | 'compact' | 'encode' | 'decode';
export type ToolRequest = { mode: ToolMode; input: string; secondInput?: string; diffOptions?: DiffOptions; regexFlags?: string };
export type TablePreview = { headers: string[]; rows: string[][]; rowCount: number; columnCount: number };
export type ToolResult = { ok: true; output: string; summary?: string; preview?: TablePreview } | { ok: false; message: string; offset?: number };

type Mode = { id: ToolMode; label: string; sample: string; secondSample?: string; hint: string };
type ToolDefinition = { mark: string; action?: string; modes: readonly [Mode, ...Mode[]] };

export const toolboxRoute = '/toolbox';
export const maxInputBytes = 5 * 1024 * 1024;
export const maxDiffBytes = 1024 * 1024;
export const maxRegexBytes = 256 * 1024;
export const defaultRegexFlags = 'g';
export const defaultDiffOptions: DiffOptions = { normalizeEol: true, ignoreWhitespace: false };
const comparison = { sample: '周五上午开会\n地点：会议室 A\n带上笔记本', secondSample: '周五下午开会\n地点：会议室 B\n带上笔记本' };
const sqlHint = '只调整 SQL 排版，不连接数据库、不执行语句，也不做完整语法检查。';

export const toolDefinitions: Readonly<Record<string, ToolDefinition | undefined>> = {
  'builtin.toolbox.text': {
    mark: 'Aa',
    modes: [
      { id: 'tidy', label: '清理空白', sample: '  待办事项  \n\n  整理笔记  \n', hint: '清除每行首尾空白并去掉空行；输出统一使用 LF 换行。' },
      { id: 'deduplicate', label: '按行去重', sample: '苹果\n香蕉\n苹果\n葡萄', hint: '保留第一次出现的行，区分大小写和空格；输出统一使用 LF 换行。' },
    ],
  },
  'builtin.toolbox.count': {
    mark: '字',
    action: '统计字数',
    modes: [
      { id: 'count', label: '统计字数', sample: '今天的阅读笔记\nHello, UniKit! 👋', hint: '字符按 Unicode 码点统计，换行计作一个字符。汉字和英文单词分别统计。' },
    ],
  },
  'builtin.toolbox.date': {
    mark: '日',
    action: '计算',
    modes: [
      { id: 'interval', label: '日期间隔', sample: '2026-12-17', secondSample: '2027-01-01', hint: '按自然日计算，同时显示相隔天数和包含首尾的天数。' },
      { id: 'shift', label: '日期加减', sample: '2026-12-17', secondSample: '30', hint: '输入正数往后推，负数往前推。按自然日计算，包含周末和节假日。' },
    ],
  },
  'builtin.toolbox.diff': {
    mark: '±',
    action: '比较文本',
    modes: [
      { id: 'diff-lines', label: '按行', ...comparison, hint: '列出整行变化，− 对应原文行号，+ 对应新文本行号。' },
      { id: 'diff-words', label: '按词', ...comparison, hint: '只列出变化的词、标点和空白，位置为行号:列号。' },
    ],
  },
  'builtin.toolbox.json': {
    mark: '{ }',
    modes: [
      { id: 'pretty', label: '格式化 · 2 空格', sample: '{"tool":"UniKit","offline":true,"items":[1,2]}', hint: '只调整空白，保留字段顺序、重复键、长数字和原有转义。' },
      { id: 'compact', label: '压缩', sample: '{\n  "tool": "UniKit",\n  "offline": true\n}', hint: '移除字符串以外的空白，并检查标准 JSON 语法。' },
    ],
  },
  'builtin.toolbox.base64': {
    mark: '64',
    modes: [
      { id: 'encode', label: '文本 → Base64', sample: '你好，UniKit！', hint: '按 UTF-8 编码为标准 Base64（不是加密）。' },
      { id: 'decode', label: 'Base64 → 文本', sample: '5L2g5aW977yMVW5pS2l077yB', hint: '接受分行的标准 Base64；解码结果必须是有效的 UTF-8。' },
    ],
  },
  'builtin.toolbox.sql': {
    mark: 'SQL',
    action: '格式化',
    modes: [
      { id: 'sql-ansi', label: 'ANSI', sample: 'SELECT name, price FROM products WHERE price > 50 ORDER BY price DESC;', hint: sqlHint },
      { id: 'sql-postgresql', label: 'PostgreSQL', sample: 'SELECT id, created_at::date FROM orders WHERE user_id = $1 ORDER BY created_at DESC;', hint: sqlHint },
      { id: 'sql-mysql', label: 'MySQL', sample: 'SELECT `name`, COUNT(*) FROM `orders` GROUP BY `name` LIMIT 10;', hint: sqlHint },
    ],
  },
  'builtin.toolbox.csv': {
    mark: 'CSV',
    action: '转换',
    modes: [
      { id: 'csv-to-json', label: 'CSV → JSON', sample: '编号,名称,备注\n001,笔记本,"蓝色, A5"\n002,签字笔,"黑色""细尖"""', hint: '首行是表头，逗号分隔。所有值按字符串保留，包括前导零。' },
      { id: 'json-to-csv', label: 'JSON → CSV', sample: '[{"编号":"001","名称":"笔记本","数量":3},{"编号":"002","名称":"签字笔","数量":10}]', hint: '输入字段相同的对象数组。数值、布尔值和 null 按原文本输出，不展开嵌套字段。' },
    ],
  },
  'builtin.toolbox.hash': {
    mark: '#',
    action: '计算摘要',
    modes: [
      { id: 'sha256', label: 'SHA-256', sample: 'abc', hint: '按 UTF-8 计算，空格和换行也参与计算。输出 64 位十六进制摘要。' },
      { id: 'md5', label: 'MD5', sample: 'abc', hint: '按 UTF-8 计算。MD5 仅供兼容性校验，不适用于密码存储或安全验证。' },
    ],
  },
  'builtin.toolbox.regex': {
    mark: '.*',
    action: '测试匹配',
    modes: [
      { id: 'regex', label: '正则测试', sample: '订单 A-1024 已发货\n订单 B-2056 待发货', secondSample: '([A-Z])-(\\d+)', hint: 'JavaScript 语法。位置从 0 开始，以 UTF-16 计，结束位置不包含在匹配内。' },
    ],
  },
  'builtin.toolbox.time': {
    mark: 'UTC',
    modes: [
      { id: 'unix-seconds', label: 'Unix 秒', sample: '1735689600', hint: '单位为秒，可输入负数或最多 3 位小数。' },
      { id: 'unix-milliseconds', label: 'Unix 毫秒', sample: '1735689600000', hint: '单位为毫秒，只接受整数。' },
      { id: 'iso', label: 'ISO 8601（带时区）', sample: '2025-01-01T08:00:00+08:00', hint: '使用 T 分隔日期和时间，并明确提供 Z 或 ±HH:MM。' },
      { id: 'local', label: '本地时间', sample: '2025-01-01 08:00:00', hint: '使用这台电脑的时区；遇到重复的夏令时时间请改用 ISO 8601。' },
    ],
  },
};

export function isTimeMode(mode: ToolMode): mode is TimeMode {
  return mode === 'unix-seconds' || mode === 'unix-milliseconds' || mode === 'iso' || mode === 'local';
}

export function isDiffMode(mode: ToolMode): mode is DiffMode {
  return mode === 'diff-lines' || mode === 'diff-words';
}
