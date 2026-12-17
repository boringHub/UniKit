import type { DateMode } from './tools';

const day = 86_400_000;

function readDate(value: string, label: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000')) {
    throw new Error(`请选择${label}（年份 0001 至 9999）。`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(value)) {
    throw new Error(`${label}无效，请检查月份和天数。`);
  }
  return date;
}

function describeDate(date: Date) {
  return `${date.toISOString().slice(0, 10)} 星期${'日一二三四五六'[date.getUTCDay()]}`;
}

export function calculateDate(mode: DateMode, input: string, second: string) {
  const start = readDate(input, '起始日期');
  if (mode === 'interval') {
    const end = readDate(second, '结束日期');
    const difference = (end.getTime() - start.getTime()) / day;
    const days = Math.abs(difference);
    return [
      `相隔 ${days} 天${difference < 0 ? '（结束日期更早）' : ''}`,
      `含首尾共 ${days + 1} 天`,
      '', `起始：${describeDate(start)}`, `结束：${describeDate(end)}`,
    ].join('\n');
  }
  if (!/^[+-]?\d+$/u.test(second)) throw new Error('请输入整数天数，例如 30 或 -7。');
  const offset = Number(second);
  const target = new Date(start.getTime() + offset * day);
  if (!Number.isFinite(target.getTime()) || target.getUTCFullYear() < 1 || target.getUTCFullYear() > 9999) {
    throw new Error('推算结果超出 0001 至 9999 年的范围。');
  }
  const direction = offset === 0 ? '当天' : `${Math.abs(offset)} 天${offset > 0 ? '后' : '前'}`;
  return `${direction}：${describeDate(target)}\n\n起始：${describeDate(start)}`;
}
