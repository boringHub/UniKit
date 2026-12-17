export type TimeMode = 'unix-seconds' | 'unix-milliseconds' | 'iso' | 'local';

const timestamp = /^(?<year>[0-9]{4}|[+-][0-9]{6})-(?<month>[0-9]{2})-(?<day>[0-9]{2})[T ](?<hour>[0-9]{2}):(?<minute>[0-9]{2})(?::(?<second>[0-9]{2})(?<fraction>\.[0-9]{1,3})?)?(?<offset>Z|[+-][0-9]{2}:[0-9]{2})?$/u;
const maxMilliseconds = 8_640_000_000_000_000n;
const dayMilliseconds = 86_400_000;
const pad = (value: number, size = 2) => String(value).padStart(size, '0');

function parseUnix(input: string, mode: 'unix-seconds' | 'unix-milliseconds') {
  const match = (mode === 'unix-seconds' ? /^([+-]?)([0-9]+)(?:\.([0-9]{1,3}))?$/u : /^([+-]?)([0-9]+)$/u).exec(input);
  if (!match) throw new Error(mode === 'unix-seconds' ? '请输入 Unix 秒，最多 3 位小数。' : '请输入整数形式的 Unix 毫秒。');
  const digits = match[2].replace(/^0+(?=[0-9])/u, '');
  if (digits.length > 16) throw new Error('超出可转换的日期范围。');
  const value = BigInt(digits);
  const milliseconds = (match[1] === '-' ? -1n : 1n) * (mode === 'unix-seconds'
    ? value * 1000n + BigInt((match[3] ?? '').padEnd(3, '0')) : value);
  if (milliseconds > maxMilliseconds || milliseconds < -maxMilliseconds) throw new Error('超出可转换的日期范围。');
  return new Date(Number(milliseconds));
}

function localWallTime(date: Date) {
  const year = date.getFullYear();
  const yearText = year >= 0 && year <= 9999 ? pad(year, 4) : `${year < 0 ? '-' : '+'}${pad(Math.abs(year), 6)}`;
  return `${yearText}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

function parseCalendar(input: string, mode: 'iso' | 'local') {
  const parts = timestamp.exec(input)?.groups;
  if (!parts || (mode === 'iso' ? !parts.offset || !input.includes('T') : !!parts.offset)) {
    throw new Error(mode === 'iso' ? '请输入带 Z 或 ±HH:MM 时区偏移的 ISO 8601 时间。' : '请输入不带时区的本地日期和时间。');
  }
  const { year, month, day, hour, minute, second = '00', fraction = '', offset = '' } = parts;
  const yearNumber = Number(year);
  const leap = yearNumber % 4 === 0 && (yearNumber % 100 !== 0 || yearNumber % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year === '-000000' || !days[Number(month) - 1] || Number(day) < 1 || Number(day) > days[Number(month) - 1] ||
    Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
    (offset.length > 1 && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4)) > 59))) {
    throw new Error('日期、时间或时区偏移无效。');
  }
  const wall = `${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.slice(1).padEnd(3, '0')}`;
  const date = new Date(wall + offset);
  if (!Number.isFinite(date.getTime())) throw new Error('超出可转换的日期范围。');
  if (mode === 'local') {
    const comparison = year.startsWith('+00') ? wall.slice(3) : wall;
    if (localWallTime(date) !== comparison) throw new Error('这个本地时间不存在，可能处于夏令时跳转区间。');
    const candidate = [date.getTime() - dayMilliseconds, date.getTime() + dayMilliseconds].some((instant) => {
      const change = new Date(instant).getTimezoneOffset() - date.getTimezoneOffset();
      return Number.isFinite(change) && change !== 0 && localWallTime(new Date(date.getTime() + change * 60_000)) === comparison;
    });
    if (candidate) throw new Error('这个本地时间重复出现。请改用 ISO 8601，并明确提供时区偏移。');
  }
  return date;
}

function unixSeconds(milliseconds: number) {
  const magnitude = Math.abs(milliseconds);
  const whole = Math.floor(magnitude / 1000);
  const fraction = pad(magnitude % 1000, 3).replace(/0+$/u, '');
  return `${milliseconds < 0 ? '-' : ''}${whole}${fraction ? '.' + fraction : ''}`;
}

export function currentTimeInput(mode: TimeMode, date = new Date()) {
  switch (mode) {
    case 'unix-seconds': return unixSeconds(date.getTime());
    case 'unix-milliseconds': return String(date.getTime());
    case 'iso': return date.toISOString();
    case 'local': return localWallTime(date);
  }
}

export function convertTime(input: string, mode: TimeMode) {
  const value = input.trim();
  const date = mode === 'unix-seconds' || mode === 'unix-milliseconds' ? parseUnix(value, mode) : parseCalendar(value, mode);
  const offset = -date.getTimezoneOffset();
  const utcOffset = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [
    `Unix 秒：${unixSeconds(date.getTime())}`,
    `Unix 毫秒：${date.getTime()}`,
    `ISO 8601 (UTC)：${date.toISOString()}`,
    `本地时间：${localWallTime(date)}${utcOffset}`,
    `本地时区：${zone ?? '系统默认'} (UTC${utcOffset})`,
  ].join('\n');
}
