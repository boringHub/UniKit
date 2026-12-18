import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type {
  AppearancePatch, AppearanceSnapshot, ComputerOverview, ErrorCode, OverviewCardPatch, OverviewCardSettings,
  Capability, CardAction, CommandRequest, LauncherChange, LauncherSnapshot, ToolAppearanceSnapshot, ToolCopy,
  PageActivation, PerformanceAction, PerformanceSample, PerformanceSnapshot, RegistrySnapshot, Reply, Request, ShellStatus,
} from '../../shared/generated/ipc';

export { isTauri };

export const windowChrome = {
  isMaximized: () => getCurrentWindow().isMaximized(),
  onResize: (refresh: () => void) => getCurrentWindow().onResized(refresh),
  minimize: () => getCurrentWindow().minimize(),
  toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  close: () => getCurrentWindow().close(),
};

export class IpcFailure extends Error {
  constructor(message: string, readonly code?: ErrorCode, readonly traceId?: string) {
    super(message);
  }
}

async function invokeHost<T, Payload = Record<string, never>>(command: string, payload: Payload): Promise<T> {
  if (!isTauri()) throw new IpcFailure('请在 UniKit 桌面应用中使用此功能。', 'UNAVAILABLE');
  const request: Request<Payload> = { apiVersion: 1, requestId: crypto.randomUUID(), payload };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      invoke<Reply<T>>(command, request),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new IpcFailure('宿主响应超时，请重试。', 'TIMEOUT')), 10_000);
      }),
    ]);
    if (reply.requestId !== request.requestId) throw new IpcFailure('宿主返回了不匹配的请求标识。');
    if (!reply.ok) throw new IpcFailure(reply.error.message, reply.error.code, reply.error.traceId);
    return reply.data;
  } catch (error) {
    if (error instanceof IpcFailure) throw error;
    throw new IpcFailure('无法连接 UniKit 宿主，请重试。', 'UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

export const host = {
  registry: () => invokeHost<RegistrySnapshot>('registry_snapshot', {}),
  computerOverview: () => invokeHost<ComputerOverview>('computer_overview', {}),
  performanceSample: () => invokeHost<PerformanceSnapshot>('performance_sample', {}),
  performanceControl: (action: PerformanceAction) => invokeHost<void, PerformanceAction>('performance_control', action),
  onPerformance: (refresh: () => void) => getCurrentWebviewWindow().listen('performance:updated', refresh),
  performanceAnalysis: () => invokeHost<PerformanceSample | null>('performance_analysis', {}),
  overviewCards: () => invokeHost<OverviewCardSettings>('overview_cards_get', {}),
  onOverviewChanged: (refresh: () => void) => getCurrentWebviewWindow().listen('overview:changed', refresh),
  saveOverviewCards: (payload: OverviewCardPatch) => invokeHost<OverviewCardSettings, OverviewCardPatch>('overview_cards_save', payload),
  getAppearance: () => invokeHost<AppearanceSnapshot>('settings_get', {}),
  saveAppearance: (payload: AppearancePatch) => invokeHost<AppearanceSnapshot, AppearancePatch>('settings_patch', payload),
  toolInfo: () => invokeHost<[Capability, boolean]>('tool_window_info', {}),
  copyResult: (payload: ToolCopy) => invokeHost<void, ToolCopy>('tool_copy_result', payload),
  pinTool: (pinned: boolean) => invokeHost<void, boolean>('tool_window_pin', pinned),
  toolAppearance: () => invokeHost<ToolAppearanceSnapshot>('tool_appearance_get', {}),
  saveToolAppearance: (payload: ToolAppearanceSnapshot) => invokeHost<ToolAppearanceSnapshot, ToolAppearanceSnapshot>('tool_appearance_save', payload),
  onToolAppearance: (receive: (value: ToolAppearanceSnapshot) => void) =>
    getCurrentWebviewWindow().listen<ToolAppearanceSnapshot>('tools:appearance', (event) => receive(event.payload)),
  status: () => invokeHost<ShellStatus>('shell_status', {}),
  setShortcut: (shortcut: string) => invokeHost<ShellStatus, { shortcut: string }>('shortcut_set', { shortcut }),
  hideLauncher: () => invokeHost<void>('launcher_hide', {}),
  launcher: () => invokeHost<LauncherSnapshot>('launcher_get', {}),
  changeLauncher: (change: LauncherChange) => invokeHost<void, LauncherChange>('launcher_change', change),
  previewOpacity: (value: number | null) => invokeHost<void, number | null>('launcher_preview_opacity', value),
  onOpacityPreview: (receive: (value: number | null) => void) =>
    getCurrentWebviewWindow().listen<number | null>('launcher:preview-opacity', (event) => receive(event.payload)),
  cardAction: (action: CardAction) => invokeHost<void, CardAction>('card_action', action),
  onLauncher: (refresh: () => void) => getCurrentWebviewWindow().listen('launcher:changed', refresh),
  onCommand: (select: (id: string) => void) =>
    getCurrentWebviewWindow().listen<string>('launcher:command', (event) => select(event.payload)),
  executeCommand: (request: CommandRequest) => invokeHost<void, CommandRequest>('command_execute', request),
  activatePage: (capabilityId: string) => invokeHost<void, { capabilityId: string }>('page_activate', { capabilityId }),
  onAppearance: (receive: (value: AppearanceSnapshot) => void) =>
    getCurrentWebviewWindow().listen<AppearanceSnapshot>('appearance:changed', (event) => receive(event.payload)),
  onPage: (receive: (value: PageActivation) => void) =>
    getCurrentWebviewWindow().listen<PageActivation>('page:activate', (event) => receive(event.payload)),
};
