import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startToolJob } from './worker-job';
import type { ToolResult } from './tools';

class FakeWorker {
  static instances: FakeWorker[] = [];
  postMessage = vi.fn();
  terminate = vi.fn();
  onmessage?: (event: { data: ToolResult }) => void;
  onerror?: (event: { preventDefault: () => void }) => void;
  constructor() { FakeWorker.instances.push(this); }
}

beforeEach(() => { FakeWorker.instances = []; vi.stubGlobal('Worker', FakeWorker); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('terminates on cancellation and never applies a late result', async () => {
  const request = { mode: 'encode', input: 'f' } as const;
  const job = startToolJob(request);
  const worker = FakeWorker.instances[0];
  expect(worker.postMessage).toHaveBeenCalledWith(request);
  job.cancel();
  worker.onmessage?.({ data: { ok: true, output: 'Zg==' } });
  expect(await job.result).toBeNull();
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('restarts with a fresh worker after a failure and terminates both workers', async () => {
  const request = { mode: 'tidy', input: ' hi' } as const;
  const failed = startToolJob(request);
  FakeWorker.instances[0].onerror?.({ preventDefault: vi.fn() });
  expect(await failed.result).toMatchObject({ ok: false });
  const retried = startToolJob(request);
  FakeWorker.instances[1].onmessage?.({ data: { ok: true, output: 'hi' } });
  expect(await retried.result).toEqual({ ok: true, output: 'hi' });
  expect(FakeWorker.instances.every((worker) => worker.terminate.mock.calls.length === 1)).toBe(true);
});

it('terminates a timed-out worker', async () => {
  vi.useFakeTimers();
  const job = startToolJob({ mode: 'compact', input: 'null' });
  vi.advanceTimersByTime(10_000);
  expect(await job.result).toMatchObject({ ok: false, message: expect.stringContaining('超时') });
  expect(FakeWorker.instances[0].terminate).toHaveBeenCalledTimes(1);
});

it('stops only the regex at one second and allows the next job to finish', async () => {
  vi.useFakeTimers();
  const stalled = startToolJob({ mode: 'regex', secondInput: '(a+)+$', input: 'a'.repeat(40) + '!' });
  const concurrent = startToolJob({ mode: 'sha256', input: 'abc' });
  vi.advanceTimersByTime(999);
  expect(FakeWorker.instances[0].terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(await stalled.result).toMatchObject({ ok: false, message: expect.stringContaining('1 秒') });
  expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
  expect(FakeWorker.instances[1].terminate).not.toHaveBeenCalled();
  concurrent.cancel();
  const next = startToolJob({ mode: 'regex', secondInput: 'a', input: 'abc' });
  FakeWorker.instances[2].onmessage?.({ data: { ok: true, output: 'a' } });
  expect(await next.result).toEqual({ ok: true, output: 'a' });
});
