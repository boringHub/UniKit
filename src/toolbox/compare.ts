import { diffArrays } from 'diff';
import { defaultDiffOptions } from './tools';
import type { DiffMode, DiffOptions, ToolResult } from './tools';

function tokenize(input: string, mode: DiffMode, options: DiffOptions) {
  const text = options.normalizeEol ? input.replace(/\r\n?/gu, '\n') : input;
  const keys: string[] = [];
  const offsets: number[] = [];
  if (mode === 'diff-lines') {
    for (const line of text.matchAll(/[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$/gu)) {
      keys.push(options.ignoreWhitespace ? line[0].replace(/[^\S\r\n]+/gu, '') : line[0]);
      offsets.push(line.index);
    }
  } else {
    const words = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    for (const { segment, index } of words.segment(text)) {
      if (options.ignoreWhitespace && /^[^\S\r\n]+$/u.test(segment)) continue;
      keys.push(segment);
      offsets.push(index);
    }
  }
  offsets.push(text.length);
  return { text, keys, offsets, index: 0, line: 1, column: offsets[0] + 1 };
}

function visible(text: string, normalizeEol: boolean) {
  return text.replace(/ +|\t|\r\n?|\n/gu, (ending, offset: number) => {
    if (ending[0] === ' ') {
      const next = text[offset + ending.length];
      return !offset || !next || next === '\r' || next === '\n' || ending.length > 1 ? '·'.repeat(ending.length) : ending;
    }
    if (ending === '\t') return '⇥';
    if (normalizeEol) return '↵';
    return ending === '\n' ? '⟨LF⟩' : ending === '\r' ? '⟨CR⟩' : '⟨CRLF⟩';
  });
}

export function compareText(mode: DiffMode, first: string, second: string, options = defaultDiffOptions): ToolResult {
  const identical = { ok: true, output: '按当前选项，两段文本一致。' } as const;
  if (first === second) return identical;
  const before = tokenize(first, mode, options);
  const after = tokenize(second, mode, options);
  const changes = diffArrays(before.keys, after.keys, { timeout: 3000 });
  if (!changes) return { ok: false, message: '差异过多，比较超时。请分段比较或改用按行比较。' };

  const rows: string[] = [];
  let added = 0;
  function consume(side: typeof before, count: number, sign?: string) {
    const end = side.index + count;
    if (mode === 'diff-lines') {
      if (!sign) { side.index = end; return; }
      while (side.index < end) {
        const index = side.index++;
        const line = side.text.slice(side.offsets[index], side.offsets[index + 1]);
        rows.push(`${sign} ${index + 1} │ ${visible(line, options.normalizeEol)}`);
      }
      return;
    }
    const start = side.offsets[side.index];
    const stop = side.offsets[end - 1] + side.keys[end - 1].length;
    if (sign) {
      const text = side.text.slice(start, stop);
      rows.push(`${sign} ${side.line}:${side.column} │ ${visible(text, options.normalizeEol)}`);
    }
    const consumed = side.text.slice(start, side.offsets[end]);
    for (const character of consumed.replace(/\r\n?/gu, '\n')) {
      if (character === '\n') { side.line++; side.column = 1; }
      else side.column++;
    }
    side.index = end;
  }

  for (const change of changes) {
    if (change.added) {
      const previous = rows.length;
      consume(after, change.count, '+');
      added += rows.length - previous;
    } else if (change.removed) consume(before, change.count, '−');
    else {
      consume(before, change.count);
      consume(after, change.count);
    }
  }
  if (!rows.length) return identical;
  const unit = mode === 'diff-lines' ? '行' : '处';
  return { ok: true, output: rows.join('\n'), summary: `新增 ${added} ${unit} · 删除 ${rows.length - added} ${unit}` };
}
