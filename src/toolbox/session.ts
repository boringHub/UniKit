import type { ToolRequest, ToolResult } from './tools';
import { startToolJob } from './worker-job';

export type Draft = ToolRequest & {
  running: boolean;
  result?: ToolResult;
  cancelled?: boolean;
};

export function createToolSession(change: (value: Draft) => void) {
  let active: ReturnType<typeof startToolJob> | undefined;

  function stop() {
    active?.cancel();
    active = undefined;
  }

  function edit(value: Draft) {
    stop();
    change(value);
  }

  function run({ input, mode, secondInput, diffOptions, regexFlags }: Draft) {
    if (active) return;
    const request = { input, mode, secondInput, diffOptions, regexFlags };
    change({ ...request, running: true });
    const job = startToolJob(request);
    active = job;
    void job.result.then((result) => {
      if (active !== job) return;
      active = undefined;
      if (result) change({ ...request, running: false, result });
    });
  }

  return { edit, run, stop };
}
