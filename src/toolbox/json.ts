type Phase = 'first' | 'next' | 'colon' | 'value' | 'after';
type Container = { kind: '{' | '['; phase: Phase };

const maxOutputLength = 16 * 1024 * 1024;

export class JsonSyntaxError extends Error {
  constructor(input: string, public readonly offset: number, detail: string) {
    const lines = input.slice(0, offset).split(/\r\n|[\r\n]/u);
    super(`第 ${lines.length} 行，第 ${lines.at(-1)!.length + 1} 列：${detail}`);
  }
}

export function formatJson(input: string, indent: number) {
  let output = '';
  function append(text: string) {
    if (output.length + text.length > maxOutputLength) {
      throw new Error('JSON 结果过大。请改用压缩或缩小输入后重试。');
    }
    output += text;
  }
  walkJson(input, (token) => append(indent && token === ':' ? ': ' : token), (depth) => {
    if (indent) append('\n' + ' '.repeat(depth * indent));
  });
  return output;
}

export function walkJson(input: string, visit: (token: string, depth: number) => void, newline?: (depth: number) => void) {
  const spaces = /[ \t\r\n]*/y;
  const escape = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;
  const literal = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null/y;
  const containers: Container[] = [];
  let offset = 0;
  let rootRead = false;

  function fail(detail: string): never {
    throw new JsonSyntaxError(input, offset, detail);
  }

  function append(token: string) {
    visit(token, containers.length);
  }

  function match(pattern: RegExp) {
    pattern.lastIndex = offset;
    if (!pattern.test(input)) return false;
    offset = pattern.lastIndex;
    return true;
  }

  function readString() {
    const start = offset++;
    while (offset < input.length && input[offset] !== '"') {
      const code = input.charCodeAt(offset);
      if (code === 92) {
        if (!match(escape)) fail('字符串包含非法转义。');
      } else {
        if (code < 32) fail('字符串包含未转义的控制字符。');
        offset++;
      }
    }
    if (offset === input.length) fail('字符串缺少结束引号。');
    append(input.slice(start, ++offset));
  }

  function readValue() {
    const start = offset;
    const character = input[offset];
    if (character === '{' || character === '[') {
      append(character);
      containers.push({ kind: character, phase: 'first' });
      offset++;
    } else if (character === '"') {
      readString();
    } else if (match(literal)) {
      append(input.slice(start, offset));
    } else {
      fail('需要一个 JSON 值。');
    }
  }

  for (;;) {
    match(spaces);
    const current = containers.at(-1);
    if (!current) {
      if (!rootRead) {
        rootRead = true;
        readValue();
      } else if (offset === input.length) {
        return;
      } else {
        fail('JSON 值之后有多余内容。');
      }
      continue;
    }

    const character = input[offset];
    const end = current.kind === '{' ? '}' : ']';
    if (character === end && (current.phase === 'first' || current.phase === 'after')) {
      containers.pop();
      if (current.phase === 'after') newline?.(containers.length);
      append(end);
      offset++;
    } else if (current.phase === 'after') {
      if (character !== ',') fail(`需要逗号或 ${end}。`);
      append(',');
      current.phase = 'next';
      offset++;
    } else if (current.phase === 'colon') {
      if (character !== ':') fail('属性名称之后需要冒号。');
      append(':');
      current.phase = 'value';
      offset++;
    } else if (current.kind === '{' && current.phase !== 'value') {
      if (character !== '"') fail('需要双引号包围的属性名称。');
      newline?.(containers.length);
      readString();
      current.phase = 'colon';
    } else {
      if (current.phase !== 'value') newline?.(containers.length);
      current.phase = 'after';
      readValue();
    }
  }
}
