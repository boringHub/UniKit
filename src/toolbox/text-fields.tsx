import type { ClipboardEvent, Ref } from 'react';

function rawIndex(text: string, offset: number) {
  let index = 0;
  while (index < text.length && offset > 0) {
    index += text[index] === '\r' && text[index + 1] === '\n' ? 2 : 1;
    offset--;
  }
  return index;
}

export function updateText(raw: string, next: string) {
  if (!raw.includes('\r')) return next;
  const previous = raw.replace(/\r\n?/gu, '\n');
  let start = 0;
  let suffix = 0;
  while (start < previous.length && previous[start] === next[start]) start++;
  while (suffix < Math.min(previous.length, next.length) - start && previous.at(-1 - suffix) === next.at(-1 - suffix)) suffix++;
  return raw.slice(0, rawIndex(raw, start)) + next.slice(start, next.length - suffix)
    + raw.slice(rawIndex(raw, previous.length - suffix));
}

type RawTextFieldProps = {
  id: string;
  value: string;
  invalid?: boolean;
  placeholder: string;
  onEdit: (value: string) => void;
  ref?: Ref<HTMLTextAreaElement>;
};

export function RawTextField({ id, value, invalid, placeholder, onEdit, ref }: RawTextFieldProps) {
  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const text = event.clipboardData.getData('text/plain');
    if (!text || (!text.includes('\r') && !value.includes('\r'))) return;
    event.preventDefault();
    const field = event.currentTarget;
    const { selectionStart, selectionEnd } = field;
    onEdit(value.slice(0, rawIndex(value, selectionStart)) + text + value.slice(rawIndex(value, selectionEnd)));
    field.setRangeText(text, selectionStart, selectionEnd, 'end');
  }

  return <textarea id={id} ref={ref} value={value.replace(/\r\n?/gu, '\n')} placeholder={placeholder} autoComplete="off" spellCheck={false}
    aria-invalid={invalid || undefined} aria-describedby="toolbox-limit toolbox-hint" onPaste={paste}
    onChange={(event) => onEdit(updateText(value, event.currentTarget.value))} />;
}

export function CompareReport({ output }: { output: string }) {
  const rows = output.split('\n', 501);
  return <pre id="toolbox-output" className="toolbox-diff-report" tabIndex={0} aria-labelledby="toolbox-report-title">
    {rows.length > 500 ? output : rows.map((row, index) => <span key={index}
      className={row.startsWith('+') ? 'diff-added' : row.startsWith('−') ? 'diff-removed' : undefined}>
      {row}{index < rows.length - 1 ? '\n' : ''}</span>)}
  </pre>;
}
