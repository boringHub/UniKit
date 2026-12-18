import { useRef } from 'react';

const presets = [10, 25, 50, 75, 100];

type OpacityProps = {
  id: string;
  value: number;
  pending: boolean;
  description?: string;
  preview: (value: number) => void;
  commit: (value: number) => void;
  reset: () => void;
};

export function OpacityControl({ id, value, pending, description, preview, commit, reset }: OpacityProps) {
  const editing = useRef(false);

  function finish() {
    if (!editing.current) return;
    editing.current = false;
    commit(value);
  }

  return <div className="opacity-control">
    <div className="opacity-label">
      <label htmlFor={id}>背景与卡片不透明度</label>
      <output htmlFor={id}>{value}%</output>
    </div>
    <div className="opacity-track">
      <input type="range" id={id} min={10} max={100} step={1} value={value} aria-valuetext={`${value}%`}
        aria-describedby={description} aria-disabled={pending} onPointerDown={() => { editing.current = true; }}
        onKeyDown={(event) => {
          if (/^(Arrow|Page|Home|End)/u.test(event.key)) editing.current = true;
        }}
        onChange={(event) => {
          if (pending) return;
          const next = event.currentTarget.valueAsNumber;
          if (editing.current) preview(next);
          else commit(next);
        }}
        onPointerCancel={() => { editing.current = false; reset(); }}
        onPointerUp={finish} onKeyUp={finish} onBlur={finish} />
      <div className="opacity-presets" role="group" aria-label="不透明度预设">
        {presets.map((preset) => <button key={preset} type="button" disabled={pending} aria-pressed={preset === value}
          style={{ left: `${(preset - 10) / 90 * 100}%` }} onClick={() => commit(preset)}>{preset}%</button>)}
      </div>
    </div>
  </div>;
}
