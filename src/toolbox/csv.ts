import { walkJson } from './json';
import type { CsvMode, TablePreview, ToolResult } from './tools';

type EmitRow = (values: string[]) => void;

function readCsv(input: string, emit: EmitRow) {
  let offset = input.startsWith('\ufeff') ? 1 : 0;
  let record = 1;
  const delimiter = /[,"\r\n]/gu;
  while (offset < input.length) {
    const fields: string[] = [];
    for (;;) {
      if (input[offset] === '"') {
        const start = ++offset;
        for (;;) {
          const quote = input.indexOf('"', offset);
          if (quote < 0) throw new Error(`CSV 第 ${record} 条记录的引号未闭合。`);
          offset = quote + 1;
          if (input[offset] !== '"') {
            fields.push(input.slice(start, quote).replaceAll('""', '"'));
            break;
          }
          offset++;
        }
      } else {
        delimiter.lastIndex = offset;
        const end = delimiter.exec(input)?.index ?? input.length;
        fields.push(input.slice(offset, end));
        offset = end;
      }
      if (offset === input.length) break;
      const separator = input[offset++];
      if (separator === ',') continue;
      if (separator !== '\r' && separator !== '\n') throw new Error(`CSV 第 ${record} 条记录引号位置错误。字段内的双引号请写成两个双引号。`);
      if (separator === '\r' && input[offset] === '\n') offset++;
      break;
    }
    emit(fields);
    record++;
  }
}

function readJsonRows(input: string, emit: EmitRow) {
  let columns: string[] | undefined;
  let row = new Map<string, string>();
  let key: string | undefined;
  let record = 0;
  walkJson(input, (token, depth) => {
    if (token === ',' || token === ':') return;
    if (depth === 0) {
      if (token !== '[' && token !== ']') throw new Error('请输入 JSON 对象数组，最外层需要方括号。');
    } else if (depth === 1) {
      if (token === '{') {
        record++;
        row = new Map();
      } else if (token === '}') {
        if (!columns) {
          columns = [...row.keys()];
          emit(columns);
        }
        if (row.size !== columns.length || columns.some((name) => !row.has(name))) {
          throw new Error(`JSON 第 ${record} 个对象的字段与首个对象不一致。`);
        }
        emit(columns.map((name) => row.get(name)!));
      } else throw new Error('JSON 数组的每一项必须是对象。');
    } else {
      if (token === '{' || token === '[') throw new Error(`JSON 第 ${record} 个对象包含嵌套字段，请先展开。`);
      const value: string = token.startsWith('"') ? JSON.parse(token) : token;
      if (/[\uD800-\uDFFF]/u.test(value)) throw new Error(`JSON 第 ${record} 个对象包含无效的 Unicode 字符。`);
      if (key === undefined) {
        if (row.has(value)) throw new Error(`JSON 第 ${record} 个对象包含重复字段。`);
        key = value;
      } else {
        row.set(key, value);
        key = undefined;
      }
    }
  });
}

function quoteField(value: string) {
  return !value || /[,"\r\n]|^\ufeff/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function previewCells(values: string[]) {
  return values.slice(0, 8).map((value) => {
    const prefix = value.match(/^.{120}(?=.)/su);
    return prefix ? prefix[0] + '…' : value;
  });
}

export function convertTable(mode: CsvMode, input: string): ToolResult {
  const toJson = mode === 'csv-to-json';
  const preview: TablePreview = { headers: [], rows: [], rowCount: 0, columnCount: 0 };
  let output = '';
  let keys: string[] = [];
  let formula = false;
  const read = toJson ? readCsv : readJsonRows;
  read(input, (row) => {
    if (!toJson && !formula) formula = row.some((cell) => /^\s*[=+@-]/u.test(cell));
    if (!preview.columnCount) {
      if (!row.length || row.some((name) => !name.trim())) throw new Error('表头或字段名不能为空。');
      if (new Set(row).size !== row.length) throw new Error('CSV 表头重复，请为每列指定唯一名称。');
      preview.columnCount = row.length;
      preview.headers = previewCells(row);
      if (toJson) keys = row.map((name) => JSON.stringify(name));
      else output = row.map(quoteField).join(',');
      return;
    }
    if (row.length !== preview.columnCount) {
      throw new Error(`CSV 第 ${preview.rowCount + 2} 条记录有 ${row.length} 列，表头有 ${preview.columnCount} 列。`);
    }
    if (preview.rowCount < 10) preview.rows.push(previewCells(row));
    if (toJson) {
      const cells = row.map((cell, index) => `${keys[index]}: ${JSON.stringify(cell)}`);
      output += (preview.rowCount ? ',\n' : '[\n') + `  {${cells.join(', ')}}`;
    } else output += '\r\n' + row.map(quoteField).join(',');
    if (output.length + (toJson ? 2 : 0) > 16 * 1024 * 1024) throw new Error('转换结果过大，请分批转换。');
    preview.rowCount++;
  });
  if (!preview.rowCount) throw new Error(toJson ? 'CSV 需要表头和至少一条数据。' : 'JSON 数组中至少需要一个对象。');
  const summary = `${preview.rowCount} 行数据 · ${preview.columnCount} 列` + (formula ? '。部分单元格可能被表格软件识别为公式，请按文本导入。' : '');
  return { ok: true, output: toJson ? output + '\n]' : output, preview, summary };
}
