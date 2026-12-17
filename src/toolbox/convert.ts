import { md5 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { calculateDate } from './calendar';
import { compareText } from './compare';
import { convertTable } from './csv';
import { formatJson, JsonSyntaxError } from './json';
import { testPattern } from './regex';
import { formatSql } from './sql';
import { convertTime } from './time';
import { isDiffMode, maxDiffBytes, maxInputBytes } from './tools';
import type { ToolRequest, ToolResult } from './tools';

const encoder = new TextEncoder();
const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeBase64(input: string, bytes: Uint8Array) {
  if (/[\uD800-\uDFFF]/u.test(input)) throw new Error('输入包含无效的 Unicode 字符，无法转换为 UTF-8。');
  const chunkSize = 8192;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64(input: string) {
  const value = input.replace(/[ \r\n\t]/gu, '');
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const data = value.slice(0, value.length - padding);
  if (value.length % 4 || /[^A-Za-z0-9+/]/u.test(data) ||
    (padding && base64Alphabet.indexOf(data.at(-1) ?? '') % (padding === 2 ? 16 : 4))) {
    throw new Error('不是有效的标准 Base64。请检查字符、长度和末尾的 = 填充。');
  }
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('解码成功，但结果不是有效的 UTF-8 文本。');
  }
}

function countText(input: string, byteLength: number) {
  let characters = 0;
  let nonSpace = 0;
  let han = 0;
  let lines = input ? 1 : 0;
  for (const character of input.replace(/\r\n?/gu, '\n')) {
    characters++;
    if (character === '\n') lines++;
    if (!/\s/u.test(character)) nonSpace++;
    if (/\p{Script=Han}/u.test(character)) han++;
  }
  const words = input.match(/[a-zA-Z]+(?:['’][a-zA-Z]+)*/gu)?.length ?? 0;
  return [
    `汉字：${han}`, `英文单词：${words}`, `字符（不含空白）：${nonSpace}`,
    `字符（含空白）：${characters}`, `行数：${lines}`, `UTF-8 字节：${byteLength}`,
  ].join('\n');
}

export function convertTool({ mode, input, secondInput = '', diffOptions, regexFlags }: ToolRequest): ToolResult {
  if (isDiffMode(mode)) {
    if ([input, secondInput].some((text) => text.length > maxDiffBytes || encoder.encode(text).length > maxDiffBytes)) {
      return { ok: false, message: '文本比较每侧上限 1 MiB（按 UTF-8 计），请缩小内容后重试。' };
    }
    return compareText(mode, input, secondInput, diffOptions);
  }
  try {
    if (mode === 'regex') return testPattern(input, secondInput, regexFlags);
    if (input.length + secondInput.length > maxInputBytes) return { ok: false, message: '输入超过 5 MiB，请缩小内容后重试。' };
    const bytes = encoder.encode(input);
    if (bytes.length + (secondInput ? encoder.encode(secondInput).length : 0) > maxInputBytes) {
      return { ok: false, message: '输入超过 5 MiB（按 UTF-8 计），请缩小内容后重试。' };
    }
    let output: string;
    switch (mode) {
      case 'csv-to-json':
      case 'json-to-csv': return convertTable(mode, input);
      case 'md5':
      case 'sha256': {
        if (/[\uD800-\uDFFF]/u.test(input)) throw new Error('输入包含无效的 Unicode 字符，不能计算 UTF-8 摘要。');
        const hash = mode === 'md5' ? md5 : sha256;
        return { ok: true, output: bytesToHex(hash(bytes)), summary: `UTF-8 · ${bytes.length} 字节` };
      }
      case 'count': output = countText(input, bytes.length); break;
      case 'interval':
      case 'shift': output = calculateDate(mode, input, secondInput); break;
      case 'tidy': output = input.split(/\r\n|[\r\n]/u).map((line) => line.trim()).filter(Boolean).join('\n'); break;
      case 'deduplicate': output = [...new Set(input.split(/\r\n|[\r\n]/u))].join('\n'); break;
      case 'pretty': output = formatJson(input, 2); break;
      case 'compact': output = formatJson(input, 0); break;
      case 'sql-ansi':
      case 'sql-postgresql':
      case 'sql-mysql': return formatSql(input, mode);
      case 'encode': output = encodeBase64(input, bytes); break;
      case 'decode': output = decodeBase64(input); break;
      default: output = convertTime(input, mode);
    }
    return { ok: true, output };
  } catch (error) {
    if (error instanceof JsonSyntaxError) return { ok: false, message: error.message, offset: error.offset };
    return { ok: false, message: error instanceof Error ? error.message : '转换失败，请检查输入。' };
  }
}
