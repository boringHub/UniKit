import { defaultRegexFlags, maxRegexBytes } from './tools';
import type { ToolResult } from './tools';

const maxMatches = 5000;
const maxReportLength = 1024 * 1024;

export function testPattern(text: string, pattern: string, flags = defaultRegexFlags): ToolResult {
  const encoder = new TextEncoder();
  if (text.length + pattern.length + flags.length > maxRegexBytes ||
    encoder.encode(text).length + encoder.encode(pattern).length + encoder.encode(flags).length > maxRegexBytes) {
    return { ok: false, message: '表达式、标志和测试文本合计不能超过 256 KiB（按 UTF-8 计）。' };
  }
  if (!pattern) return { ok: false, message: '请输入正则表达式，无需在两端添加 /。' };
  if (/[^dgimsuvy]/u.test(flags) || new Set(flags).size !== flags.length || (flags.includes('u') && flags.includes('v'))) {
    return { ok: false, message: '标志只支持 d g i m s u v y，不能重复，u 和 v 不能同时使用。' };
  }
  let expression: RegExp;
  try {
    expression = new RegExp(pattern, flags);
  } catch {
    return { ok: false, message: '正则表达式无效。请检查括号、转义、量词及所选标志。' };
  }
  const matches = expression.global ? text.matchAll(expression) : [expression.exec(text)];
  let count = 0;
  let output = '';
  function append(value: string) {
    if (output.length + value.length > maxReportLength) throw new Error('匹配结果过大，请缩小输入或减少捕获组。');
    output += value;
  }
  for (const match of matches) {
    if (!match) break;
    if (++count > maxMatches) return { ok: false, message: '匹配超过 5000 项，请缩小输入或取消全局标志 g。' };
    const start = match.index!;
    append(`${count > 1 ? '\n\n' : ''}#${count}  [${start}, ${start + match[0].length})  ${JSON.stringify(match[0])}`);
    for (let index = 1; index < match.length; index++) {
      const range = match.indices?.[index];
      const position = range ? ` [${range[0]}, ${range[1]})` : '';
      append(`\n  组 ${index}${position}：${JSON.stringify(match[index]) ?? '未匹配'}`);
    }
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      append(`\n  ${name}：${JSON.stringify(value) ?? '未匹配'}`);
    }
  }
  return { ok: true, output: output || '未找到匹配。', summary: `匹配 ${count} 项` };
}
