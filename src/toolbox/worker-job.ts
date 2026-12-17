import type { ToolRequest, ToolResult } from './tools';

export function startToolJob(request: ToolRequest) {
  let cancel = () => {};
  const result = new Promise<ToolResult | null>((resolve) => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    function finish(value: ToolResult | null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker?.terminate();
      resolve(value);
    }
    cancel = () => finish(null);
    const failed = () => finish({ ok: false, message: '离线执行器未能完成转换。请重试。' });
    try {
      worker = new Worker(new URL('./tool.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<ToolResult>) => finish(event.data);
      worker.onmessageerror = failed;
      worker.onerror = (event) => { event.preventDefault(); failed(); };
      const regex = request.mode === 'regex';
      timer = setTimeout(() => finish({ ok: false, message: regex
        ? '正则测试超时（1 秒），已终止处理。请简化表达式或缩小测试文本。'
        : '转换超时。请缩小输入后重试。' }), regex ? 1000 : 10_000);
      worker.postMessage(request);
    } catch {
      failed();
    }
  });
  return { result, cancel };
}
