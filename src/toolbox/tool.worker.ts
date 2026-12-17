import { convertTool } from './convert';
import type { ToolRequest } from './tools';

self.addEventListener('message', (event: MessageEvent<ToolRequest>) => {
  self.postMessage(convertTool(event.data));
});
