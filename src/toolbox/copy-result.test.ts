import { afterEach, describe, expect, it, vi } from 'vitest';
import { host, IpcFailure } from '../core/ipc/client';
import { copyChunkUnits, maxCopyUnits } from '../shared/generated/ipc';
import { copyResult } from './copy-result';

afterEach(() => vi.restoreAllMocks());

describe('tool result copy', () => {
  it('preserves whitespace, escaping and line endings in one call', async () => {
    const send = vi.spyOn(host, 'copyResult').mockResolvedValue(undefined);
    const text = ' \t"\\\r\n第二行\n🦀 ';
    await copyResult(text, new AbortController().signal);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      action: 'chunk', id: expect.any(String), offset: 0, total: text.length, text,
    });
  });

  it('uses one transfer ID and UTF-16 offsets without splitting surrogate pairs', async () => {
    const send = vi.spyOn(host, 'copyResult').mockResolvedValue(undefined);
    const first = '字'.repeat(copyChunkUnits - 1);
    const second = '😀'.repeat(copyChunkUnits / 2);
    const text = first + second + '末';
    await copyResult(text, new AbortController().signal);
    const shared = { action: 'chunk', id: send.mock.calls[0][0].id, total: text.length };
    expect(send.mock.calls).toEqual([
      [{ ...shared, offset: 0, text: first }],
      [{ ...shared, offset: first.length, text: second }],
      [{ ...shared, offset: first.length + second.length, text: '末' }],
    ]);
  });

  it('never sends empty, oversized, NUL-containing or malformed UTF-16 results', async () => {
    const send = vi.spyOn(host, 'copyResult').mockResolvedValue(undefined);
    for (const text of ['', 'a\0b', '\ud800', 'x\udfffy', 'a'.repeat(maxCopyUnits + 1)]) {
      await expect(copyResult(text, new AbortController().signal)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('stops before the next chunk on edit and cancels only a started transfer', async () => {
    const controller = new AbortController();
    const send = vi.spyOn(host, 'copyResult').mockResolvedValue(undefined).mockImplementationOnce(async () => {
      controller.abort();
    });
    const text = 'a'.repeat(copyChunkUnits + 1);
    await expect(copyResult(text, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(copyResult(text, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ action: 'cancel', id: send.mock.calls[0][0].id });
  });

  it('keeps the original error if cleanup fails and retries with a fresh ID', async () => {
    const busy = new IpcFailure('剪贴板正忙，请重试。', 'UNAVAILABLE');
    const send = vi.spyOn(host, 'copyResult').mockResolvedValue(undefined)
      .mockResolvedValueOnce(undefined).mockRejectedValueOnce(busy).mockRejectedValueOnce(new Error());
    const text = 'x'.repeat(copyChunkUnits + 1);
    const { signal } = new AbortController();
    await expect(copyResult(text, signal)).rejects.toBe(busy);
    const firstId = send.mock.calls[0][0].id;
    expect(send).toHaveBeenLastCalledWith({ action: 'cancel', id: firstId });
    await copyResult(text, signal);
    expect(send.mock.calls[3][0]).toMatchObject({ action: 'chunk', offset: 0 });
    expect(send.mock.calls[3][0].id).not.toBe(firstId);
    expect(send).toHaveBeenCalledTimes(5);
  });
});
