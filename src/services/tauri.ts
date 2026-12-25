// Layer 4 bridge: typed interface over Tauri native commands, events, and window APIs.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize, PhysicalPosition } from '@tauri-apps/api/window';

export const isNative = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type ShortcutBinding = { id: string; shortcut: string };
export type ShortcutIssue = { id: string; message: string };
export type AgentConfig = { provider: string; baseUrl: string; model: string };
export type UpdateStatus = {
  automatic: boolean;
  lastCheck: number;
  ready: boolean;
  version: string;
  message: string;
  current: string;
};
export type FontRecord = { name: string; data: string };
export type FontPluginStatus = { installed: boolean; enabled: boolean };
export type ResizeDirection =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West';

export const tauriService = {
  isNative,

  // Persistence
  loadSettings: <T>() => (isNative ? invoke<T | null>('load_settings') : Promise.resolve(null)),
  saveSettings: (value: unknown) => (isNative ? invoke<void>('save_settings', { value }) : Promise.resolve()),

  // OS Clipboard & Paste
  copyText: (text: string) => invoke<void>('copy_text', { text }),
  pasteText: (text: string) => invoke<boolean>('paste_text', { text }),

  // OS Shortcuts & User Info
  configureShortcuts: (bindings: ShortcutBinding[], enabled: boolean) =>
    invoke<ShortcutIssue[]>('configure_shortcuts', { bindings, enabled }),
  displayName: () => (isNative ? invoke<string>('display_name').catch(() => '') : Promise.resolve('')),
  setTracking: (enabled: boolean) => (isNative ? invoke<void>('set_tracking', { enabled }).catch(() => {}) : Promise.resolve()),

  // Window docking & radial hit-test regions
  dockWindow: (anchor: string, x: number | null, y: number | null) =>
    invoke<void>('dock_window', { anchor, x, y }),
  windowSide: async (): Promise<'left' | 'right'> => {
    if (!isNative) return 'right';
    try {
      const side = await invoke<string>('window_side');
      return side === 'left' ? 'left' : 'right';
    } catch {
      return 'right';
    }
  },
  setRadialRegion: (polygons: number[][][] | null) =>
    invoke<void>('radial_region', { polygons }),

  // Window controls
  async resizeWindow(width: number, height: number, minWidth?: number | null, minHeight?: number | null) {
    if (!isNative) return;
    const win = getCurrentWindow();
    if (minWidth != null && minHeight != null) {
      await win.setMinSize(new LogicalSize(minWidth, minHeight));
    } else {
      await win.setMinSize(null);
    }
    await win.setSize(new LogicalSize(width, height));
  },
  async setResizable(value: boolean) {
    if (!isNative) return;
    await getCurrentWindow().setResizable(value).catch(() => {});
  },
  async setAlwaysOnTop(value: boolean) {
    if (!isNative) return;
    await getCurrentWindow().setAlwaysOnTop(value);
  },
  async toggleMaximize(): Promise<boolean> {
    if (!isNative) return false;
    const win = getCurrentWindow();
    const maximized = await win.isMaximized();
    if (maximized) await win.unmaximize();
    else await win.maximize();
    return !maximized;
  },
  async isMaximized(): Promise<boolean> {
    if (!isNative) return false;
    return getCurrentWindow().isMaximized().catch(() => false);
  },
  async isMinimized(): Promise<boolean> {
    if (!isNative) return false;
    return getCurrentWindow().isMinimized().catch(() => false);
  },
  async showAndFocus() {
    if (!isNative) return;
    const win = getCurrentWindow();
    await win.show();
    await win.unminimize();
    await win.setFocus();
  },
  async showWindow() {
    if (!isNative) return;
    await getCurrentWindow().show();
  },
  async minimizeWindow() {
    if (!isNative) return;
    await getCurrentWindow().minimize();
  },
  async closeWindow() {
    if (!isNative) return;
    await getCurrentWindow().close();
  },
  async startDragging() {
    if (!isNative) return;
    await getCurrentWindow().startDragging();
  },
  async startResizeDragging(direction: ResizeDirection) {
    if (!isNative) return;
    await getCurrentWindow().startResizeDragging(direction).catch(() => {});
  },
  async outerPosition() {
    if (!isNative) return { x: 0, y: 0 };
    return getCurrentWindow().outerPosition();
  },
  async setPhysicalPosition(x: number, y: number) {
    if (!isNative) return;
    await getCurrentWindow().setPosition(new PhysicalPosition(Math.round(x), Math.round(y)));
  },
  onMoved(cb: (pos: { x: number; y: number }) => void) {
    return getCurrentWindow().onMoved(({ payload }) => cb(payload));
  },
  onScaleChanged(cb: () => void) {
    return getCurrentWindow().onScaleChanged(() => cb());
  },

  // Events
  listenShortcut: (cb: (id: string) => void): Promise<UnlistenFn> =>
    listen<string>('janus-shortcut', ({ payload }) => cb(payload)),
  listenCursor: (cb: (pos: [number, number]) => void): Promise<UnlistenFn> =>
    listen<[number, number]>('janus-cursor', ({ payload }) => cb(payload)),
  listenUpdate: (cb: (status: UpdateStatus) => void): Promise<UnlistenFn> =>
    listen<UpdateStatus>('janus-update', ({ payload }) => cb(payload)),

  // AI commands
  aiStatus: (legacyModel: string) => invoke<AgentConfig | null>('ai_status', { legacyModel }),
  aiConnect: (key: string, config: AgentConfig) => invoke<AgentConfig>('ai_connect', { key, config }),
  aiRemove: () => invoke<void>('ai_remove'),
  aiAsk: (question: string, context: string, legacyModel: string, welcome: boolean) =>
    invoke<string>('ai_ask', { question, context, legacyModel, welcome }),

  // Plugin commands
  pluginStatus: <T>() => invoke<T>('plugin_status'),
  pluginInstall: <T>() => invoke<T>('plugin_install'),
  pluginToggle: <T>(enabled: boolean) => invoke<T>('plugin_toggle', { enabled }),
  pluginRemove: <T>() => invoke<T>('plugin_remove'),
  pluginImport: <T>(content: string) => invoke<T>('plugin_import', { content }),
  pluginModulesList: <T>() => invoke<T>('plugin_modules_list'),
  pluginModuleSave: <T>(id: string, enabled: boolean, manifest: unknown) =>
    invoke<T>('plugin_module_save', { id, enabled, manifest }),
  pluginModuleToggle: <T>(id: string, enabled: boolean) =>
    invoke<T>('plugin_module_toggle', { id, enabled }),
  pluginModuleRemove: <T>(id: string) => invoke<T>('plugin_module_remove', { id }),

  // Font plugin commands
  fontPluginStatus: () => invoke<FontPluginStatus>('font_plugin_status'),
  fontPluginInstall: () => invoke<FontPluginStatus>('font_plugin_install'),
  fontPluginToggle: (enabled: boolean) => invoke<FontPluginStatus>('font_plugin_toggle', { enabled }),
  fontPluginRemove: () => invoke<FontPluginStatus>('font_plugin_remove'),
  fontFile: (role: string, action: string, font: FontRecord | null) =>
    invoke<FontRecord | null>('font_file', { role, action, font }),

  // Updater commands
  updateIsProbe: () => (isNative ? invoke<boolean>('update_is_probe') : Promise.resolve(false)),
  updateStatus: () => invoke<UpdateStatus>('update_status'),
  updateAutomatic: (enabled: boolean) => invoke<UpdateStatus>('update_automatic', { enabled }),
  updateCheck: (force: boolean) => invoke<UpdateStatus>('update_check', { force }),
  updateHealthy: () => invoke<void>('update_healthy'),
  updateApply: () => invoke<void>('update_apply')
};
