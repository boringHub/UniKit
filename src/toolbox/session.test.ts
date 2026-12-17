import { afterEach, expect, it, vi } from 'vitest';
import { createToolSession, type Draft } from './session';
import { startToolJob } from './worker-job';

vi.mock('./worker-job', () => ({ startToolJob: vi.fn() }));
afterEach(() => { vi.resetAllMocks(); });

const first: Draft = { input: '2026-12-17', secondInput: '2027-01-01', mode: 'interval', running: false };
const second: Draft = { input: 'abc', secondInput: '(a)', regexFlags: 'gi', mode: 'regex', running: false };

function pendingJob() {
  type Success = { ok: true; output: string };
  let resolve!: (result: Success) => void;
  const promise = new Promise<Success>((finish) => { resolve = finish; });
  const cancel = vi.fn();
  vi.mocked(startToolJob).mockReturnValueOnce({ result: promise, cancel });
  return { resolve, cancel };
}

it('runs independent windows and releases only the closing window’s job', async () => {
  const left = vi.fn();
  const right = vi.fn();
  const calendar = createToolSession(left);
  const regex = createToolSession(right);
  const dateJob = pendingJob();
  const regexJob = pendingJob();
  calendar.run(first);
  regex.run(second);
  calendar.stop();
  expect(dateJob.cancel).toHaveBeenCalledOnce();
  expect(regexJob.cancel).not.toHaveBeenCalled();
  dateJob.resolve({ ok: true, output: 'late' });
  regexJob.resolve({ ok: true, output: 'match' });
  await Promise.resolve();
  expect(left).toHaveBeenCalledOnce();
  expect(right).toHaveBeenLastCalledWith(expect.objectContaining({ ...second, result: { ok: true, output: 'match' } }));
});

it('preserves edited inputs when a cancelled worker replies late', async () => {
  const change = vi.fn();
  const session = createToolSession(change);
  const old = pendingJob();
  session.run(first);
  const edited = { ...first, secondInput: '2027-02-01' };
  session.edit(edited);
  old.resolve({ ok: true, output: 'late' });
  await Promise.resolve();
  expect(old.cancel).toHaveBeenCalledOnce();
  expect(change).toHaveBeenLastCalledWith(edited);
});

it('ignores repeated runs and never posts a previous result to the worker', () => {
  const session = createToolSession(vi.fn());
  pendingJob();
  session.run({ ...second, result: { ok: true, output: 'previous' } });
  session.run(second);
  expect(startToolJob).toHaveBeenCalledOnce();
  expect(vi.mocked(startToolJob).mock.calls[0][0]).not.toHaveProperty('result');
  session.stop();
});
