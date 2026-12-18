import { useEffect, useRef, useState } from 'react';
import { host, IpcFailure } from '../core/ipc/client';
import { copyResult } from './copy-result';
import { findCapabilities, toolCategoryTitles } from '../core/registry/registry';
import { GlassSurface } from '../core/theme/theme';
import { FavoriteButton, useLauncher } from '../core/launcher';
import type { Capability, ToolCategory } from '../shared/generated/ipc';
import { createToolSession, type Draft } from './session';
import { CompareReport, RawTextField } from './text-fields';
import { currentTimeInput } from './time';
import { defaultDiffOptions, defaultRegexFlags, isDiffMode, isTimeMode, toolDefinitions } from './tools';
import type { TablePreview } from './tools';
import './toolbox.css';

type Category = 'all' | ToolCategory;

export function Toolbox({ entries, hidden }: { entries: readonly Capability[]; hidden?: boolean }) {
  const tools = findCapabilities(entries, '', 'tool').filter((tool) => toolDefinitions[tool.id]);
  const [error, setError] = useState('');
  const opening = useRef(new Set<string>());
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category>('all');
  const categories = (Object.keys(toolCategoryTitles) as ToolCategory[]).filter((item) =>
    tools.some((tool) => tool.toolCategory === item));
  const { state } = useLauncher();
  const results = findCapabilities(tools, query, 'tool', query.trim() ? state : undefined).filter((tool) => category === 'all' || tool.toolCategory === category);

  async function open(id: string) {
    if (opening.current.has(id)) return;
    opening.current.add(id);
    setError('');
    try { await host.activatePage(id); }
    catch (problem) { setError((problem as Error).message); }
    finally { opening.current.delete(id); }
  }

  return <div className="toolbox toolbox-directory" hidden={hidden}>
    <GlassSurface className="toolbox-filters">
      <label className="visually-hidden" htmlFor="toolbox-search">搜索工具</label>
      <div className="toolbox-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="7" /><path d="m16 16 5 5" strokeLinecap="round" />
        </svg>
        <input id="toolbox-search" type="search" autoComplete="off" placeholder="搜索工具，例如：去重、字数、日期"
          aria-describedby="toolbox-search-help" value={query} onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') setQuery('');
            if (event.key === 'Enter' && !event.repeat && results.length) void open(results[0].id);
          }} />
        <span id="toolbox-search-help" className="visually-hidden">回车在独立窗口打开首个匹配工具，Esc 清空搜索。</span>
      </div>
      <div className="toolbox-categories" role="group" aria-label="工具分类">
        {(['all', ...categories] as Category[]).map((item) => <button key={item} type="button" aria-pressed={category === item}
          onClick={() => setCategory(item)}>{item === 'all' ? '全部' : toolCategoryTitles[item]}</button>)}
        <span role="status">{results.length} 个工具</span>
      </div>
    </GlassSurface>
    {error && <p role="alert" className="notice">{error}</p>}
    {results.length ? <ul className="toolbox-cards" aria-label="匹配的工具">
      {results.map((tool) => <li key={tool.id}>
        <button type="button" className="toolbox-card" title="在独立窗口打开" onClick={() => void open(tool.id)}>
          <span className="toolbox-mark" data-category={tool.toolCategory} aria-hidden="true">{toolDefinitions[tool.id]?.mark}</span>
          <span className="toolbox-card-title">{tool.title}</span>
          <span className="toolbox-card-description">{tool.description}</span>
        </button>
        <FavoriteButton id={tool.id} title={tool.title} />
      </li>)}
    </ul> : <div className="content-surface toolbox-empty"><p>没有找到匹配的工具。试试其他关键词，或查看全部工具。</p>
      <button type="button" onClick={() => { setCategory('all'); setQuery(''); }}>显示全部工具</button>
    </div>}
  </div>;
}

function DateInputs({ draft, edit }: { draft: Draft; edit: (first: string, second: string) => void }) {
  const interval = draft.mode === 'interval';
  const second = draft.secondInput ?? '';
  const today = () => currentTimeInput('local').slice(0, 10);
  return <div className="toolbox-dates">
    <label htmlFor="toolbox-input">起始日期</label>
    <div className="toolbox-date-row">
      <input id="toolbox-input" type="date" min="0001-01-01" max="9999-12-31" value={draft.input}
        onChange={(event) => edit(event.currentTarget.value, second)} />
      <button type="button" aria-label="起始日期设为今天" onClick={() => edit(today(), second)}>今天</button>
    </div>
    <label htmlFor="toolbox-second">{interval ? '结束日期' : '加减天数'}</label>
    <div className="toolbox-date-row">
      {interval ? <>
        <input id="toolbox-second" type="date" min="0001-01-01" max="9999-12-31" value={second}
          onChange={(event) => edit(draft.input, event.currentTarget.value)} />
        <button type="button" aria-label="结束日期设为今天" onClick={() => edit(draft.input, today())}>今天</button>
      </> : <input id="toolbox-second" type="text" autoComplete="off" placeholder="例如 30 或 -7" value={second}
        onChange={(event) => edit(draft.input, event.currentTarget.value)} />}
    </div>
    {!interval && <div className="toolbox-day-options" role="group" aria-label="常用天数">
      {[-7, 7, 30, 90].map((days) => <button type="button" key={days} aria-pressed={second === String(days)}
        onClick={() => edit(draft.input, String(days))}>{days > 0 && '+'}{days} 天</button>)}
    </div>}
  </div>;
}

function DataPreview({ table }: { table: TablePreview }) {
  const { headers, rows, rowCount, columnCount } = table;
  return <details className="toolbox-preview content-surface" open>
    <summary>表格预览 · {rowCount} 行数据，{columnCount} 列</summary>
    <p>最多预览前 10 行、8 列，每格最多 120 个字符。复制结果包含全部数据。</p>
    <div role="region" aria-label="转换数据预览" tabIndex={0}>
      <table>
        <thead><tr>{headers.map((header, index) => <th scope="col" key={index}>{header}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>
          {row.map((cell, column) => <td key={column}>{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

type EditorProps = {
  tool: Capability;
  draft: Draft;
  change: (draft: Draft) => void;
  run: () => void;
  cancel: () => void;
};

function Editor({ tool, draft, change, run, cancel }: EditorProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const output = useRef<HTMLTextAreaElement>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const copying = useRef<AbortController | null>(null);
  const [copyPending, setCopyPending] = useState(false);
  useEffect(() => () => copying.current?.abort(), []);
  const definition = toolDefinitions[tool.id]!;
  const mode = definition.modes.find((item) => item.id === draft.mode) ?? definition.modes[0];
  const result = draft.result?.ok ? draft.result.output : undefined;
  const problem = draft.result?.ok === false ? draft.result : undefined;
  const offset = problem?.offset;
  const calendar = mode.id === 'interval' || mode.id === 'shift';
  const comparing = isDiffMode(mode.id);
  const options = draft.diffOptions ?? defaultDiffOptions;
  const sql = tool.id === 'builtin.toolbox.sql';
  const regex = mode.id === 'regex';
  const rawText = comparing || regex || mode.id === 'csv-to-json' || mode.id === 'md5' || mode.id === 'sha256';
  const flags = draft.regexFlags ?? defaultRegexFlags;
  const preview = draft.result?.ok ? draft.result.preview : undefined;
  const summary = draft.result?.ok ? draft.result.summary : undefined;
  const status = draft.running ? '正在本机处理…' : draft.cancelled ? '已取消处理。'
    : result === '' ? '已完成，结果为空。' : draft.result?.ok ? '已完成。' : 'Ctrl+Enter 运行';
  const empty = !draft.input && !draft.secondInput;

  function resetCopy() {
    copying.current?.abort();
    copying.current = null;
    setCopyPending(false);
    setCopyMessage('');
  }

  function edit(next: string, nextMode = mode.id, secondInput?: string, diffOptions = draft.diffOptions) {
    resetCopy();
    change({ input: next, mode: nextMode, secondInput, diffOptions, running: false, regexFlags: draft.regexFlags });
  }

  function editRegex(pattern: string, regexFlags: string) {
    resetCopy();
    change({ input: draft.input, mode: mode.id, secondInput: pattern, regexFlags, running: false });
  }

  async function copy() {
    if (!result || copying.current) return;
    const controller = new AbortController();
    copying.current = controller;
    setCopyPending(true);
    setCopyMessage('正在复制…');
    try {
      await copyResult(result, controller.signal);
      if (!controller.signal.aborted) setCopyMessage('已复制。');
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof IpcFailure ? error.message : '无法直接复制，请重试。';
      if (!document.hasFocus() || (error instanceof IpcFailure &&
        (error.code === 'INVALID_ARGUMENT' || error.code === 'PERMISSION_DENIED'))) {
        setCopyMessage(message);
        return;
      }
      output.current?.focus();
      output.current?.select();
      const report = document.getElementById('toolbox-output');
      if (comparing && report) {
        report.focus();
        window.getSelection()?.selectAllChildren(report);
      }
      setCopyMessage(`${message}已选中输出，可按 Ctrl+C 复制。`);
    } finally {
      if (!controller.signal.aborted) {
        copying.current = null;
        setCopyPending(false);
      }
    }
  }

  function execute() {
    resetCopy();
    run();
  }

  return <div className="toolbox-editor" onKeyDown={(event) => {
    if (event.key === 'Enter' && event.ctrlKey && !event.nativeEvent.isComposing && !draft.running) {
      event.preventDefault();
      execute();
    }
  }}>
    <GlassSurface className="toolbox-actions">
      {regex && <div className="toolbox-regex">
        <label>表达式<input type="text" autoComplete="off" spellCheck={false} placeholder="不含两端的 /"
          value={draft.secondInput ?? ''} onChange={(event) => editRegex(event.currentTarget.value, flags)} /></label>
        <label>标志<input type="text" autoComplete="off" spellCheck={false} placeholder="无" aria-describedby="toolbox-regex-help"
          value={flags} onChange={(event) => editRegex(draft.secondInput ?? '', event.currentTarget.value)} /></label>
      </div>}
      {definition.modes.length > 1 && <div className="toolbox-modes" role="group" aria-label={sql ? 'SQL 方言' : '操作'}>
        {definition.modes.map((item) => <button type="button" key={item.id} aria-pressed={mode.id === item.id}
          onClick={() => { if (item.id !== mode.id) edit(draft.input, item.id, comparing ? draft.secondInput : undefined); }}>{item.label}</button>)}
      </div>}
      {comparing && <div className="toolbox-diff-options">
        <label><input type="checkbox" checked={options.normalizeEol} onChange={(event) =>
          edit(draft.input, mode.id, draft.secondInput, { ...options, normalizeEol: event.currentTarget.checked })} />统一换行</label>
        <label><input type="checkbox" checked={options.ignoreWhitespace} onChange={(event) =>
          edit(draft.input, mode.id, draft.secondInput, { ...options, ignoreWhitespace: event.currentTarget.checked })} />忽略空白</label>
      </div>}
      {empty && <button type="button" onClick={() => {
        edit(mode.sample, mode.id, mode.secondSample); input.current?.focus();
      }}>载入示例</button>}
      {isTimeMode(mode.id) && <button type="button" onClick={() => {
        if (isTimeMode(mode.id)) edit(currentTimeInput(mode.id));
        input.current?.focus();
      }}>填入当前时间</button>}
      <div className="toolbox-execute">
        {draft.running ? <button type="button" onClick={cancel}>取消处理</button>
          : <button type="button" className="primary" aria-keyshortcuts="Control+Enter" onClick={execute}>
            {definition.action ?? '运行'}</button>}
      </div>
      {regex && <p id="toolbox-regex-help">g 全局 · i 忽略大小写 · m 多行 · s 点号含换行 · u Unicode · 留空仅匹配首项</p>}
    </GlassSurface>
    {problem && <div className="toolbox-error">
      <p id="toolbox-error" role="alert">{problem.message}</p>
      {offset !== undefined && <button type="button" onClick={() => {
        input.current?.focus(); input.current?.setSelectionRange(offset, offset + 1);
      }}>定位到输入</button>}
    </div>}
    <div className={comparing ? 'toolbox-panes toolbox-comparison' : 'toolbox-panes'}>
      <div className="toolbox-pane">
        <div className="toolbox-pane-heading">{calendar ? <strong>输入</strong> : <label htmlFor="toolbox-input">{comparing ? '原文' : regex ? '测试文本' : '输入'}</label>}
          <span id="toolbox-limit" className="toolbox-limit">{comparing ? '每侧上限 1 MiB' : regex ? '合计 256 KiB · 限时 1 秒' : '上限 5 MiB'}</span>
          <button type="button" disabled={empty && !draft.result && !draft.running} onClick={() => {
            edit(''); document.getElementById('toolbox-input')?.focus();
          }}>{comparing ? '清空两侧' : '清空'}</button>
        </div>
        {calendar ? <DateInputs draft={draft} edit={(first, second) => edit(first, mode.id, second)} />
          : rawText ? <RawTextField id="toolbox-input" ref={input} value={draft.input} invalid={!!problem}
            placeholder={comparing ? '在此粘贴原文' : '在此输入或粘贴内容'}
            onEdit={(value) => edit(value, mode.id, draft.secondInput)} />
          : <textarea id="toolbox-input" ref={input} value={draft.input} placeholder="在此输入或粘贴内容" autoComplete="off"
          spellCheck={false} aria-invalid={!!problem || undefined}
          aria-describedby={offset === undefined ? 'toolbox-limit toolbox-hint' : 'toolbox-limit toolbox-hint toolbox-error'}
          onChange={(event) => edit(event.currentTarget.value, mode.id, draft.secondInput)} />}
        {!comparing && <p id="toolbox-hint">{mode.hint}</p>}
      </div>
      {comparing && <div className="toolbox-pane">
        <div className="toolbox-pane-heading"><label htmlFor="toolbox-second">新文本</label>
          <button type="button" disabled={empty} onClick={() => edit(draft.secondInput ?? '', mode.id, draft.input)}>交换两侧</button>
        </div>
        <RawTextField id="toolbox-second" value={draft.secondInput ?? ''} placeholder="在此粘贴修改后的文本"
          onEdit={(value) => edit(draft.input, mode.id, value)} />
      </div>}
      <div className="toolbox-pane toolbox-result">
        <div className="toolbox-pane-heading">{comparing ? <strong id="toolbox-report-title">比较结果</strong> : <label htmlFor="toolbox-output">{regex ? '匹配结果' : '输出'}</label>}
          {comparing && <p id="toolbox-hint">{mode.hint}</p>}
          <button type="button" disabled={!result || copyPending} aria-describedby="toolbox-status" onClick={() => void copy()}>复制结果</button>
        </div>
        {comparing ? result && <CompareReport output={result} />
          : <textarea id="toolbox-output" ref={output} readOnly spellCheck={false} value={result ?? ''}
            placeholder="结果将在这里显示" aria-describedby="toolbox-status" />}
        <p id="toolbox-status" role="status">{summary ? `${summary} ${copyMessage}` : copyMessage || status}</p>
      </div>
    </div>
    {preview && <DataPreview table={preview} />}
  </div>;
}

export function ToolEditor({ tool }: { tool: Capability }) {
  const [draft, setDraft] = useState<Draft>(() => ({ mode: toolDefinitions[tool.id]!.modes[0].id, input: '', running: false }));
  const [session] = useState(() => createToolSession(setDraft));
  useEffect(() => {
    document.querySelector<HTMLElement>('.toolbox-regex input, #toolbox-input')?.focus({ preventScroll: true });
    return session.stop;
  }, [session]);

  return <main className="toolbox tool-workspace" aria-label={tool.title}>
    <Editor tool={tool} draft={draft} change={session.edit} run={() => session.run(draft)}
      cancel={() => session.edit({ ...draft, running: false, cancelled: true })} />
    <p className="toolbox-privacy">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2 4 5v6c0 5 3.2 8.5 8 11 4.8-2.5 8-6 8-11V5Z" />
        <path d="m8.5 11.5 2.5 2.5 4.5-5" />
      </svg>
      本机离线处理 · 关闭此窗口清除草稿，不清除系统剪贴板
    </p>
  </main>;
}
