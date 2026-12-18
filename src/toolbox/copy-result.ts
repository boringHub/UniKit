import { host, IpcFailure } from '../core/ipc/client';
import { copyChunkUnits, maxCopyUnits } from '../shared/generated/ipc';

export async function copyResult(text: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!text || text.length > maxCopyUnits) {
    throw new IpcFailure('结果为空或过大，请分段处理后复制。', 'INVALID_ARGUMENT');
  }
  if (text.includes('\0') || /[\uD800-\uDFFF]/u.test(text)) {
    throw new IpcFailure('结果含空字符或无效的 Unicode，无法完整复制为纯文本。', 'INVALID_ARGUMENT');
  }
  const id = crypto.randomUUID();
  let offset = 0;
  try {
    while (offset < text.length) {
      signal.throwIfAborted();
      let end = Math.min(offset + copyChunkUnits, text.length);
      // Never split a surrogate pair between JSON requests.
      const last = text.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
      await host.copyResult({ action: 'chunk', id, offset, total: text.length, text: text.slice(offset, end) });
      offset = end;
    }
  } finally {
    if (offset !== text.length && text.length > copyChunkUnits) {
      // Closing a window and the host's deadline also discard abandoned chunks.
      void host.copyResult({ action: 'cancel', id }).catch(() => undefined);
    }
  }
}
