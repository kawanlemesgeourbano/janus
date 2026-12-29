// Layer 4 bridge: typed interface over Tauri native commands, events, and window APIs.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow, LogicalSize, PhysicalPosition } from '@tauri-apps/api/window';

export const isNative = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type ShortcutBinding = { id: string; shortcut: string };
export type ShortcutIssue = { id: string; message: string };
export type AgentConfig = {
  provider: string;
  baseUrl: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
};
export type JanusAiConfig = {
  permissionProfile: 'read_only' | 'export_safe' | 'write_guarded';
  pythonPath: string;
  qgisPath: string;
  timeoutSeconds: number;
  autoStartSidecar: boolean;
};
export type PythonEnvironmentInfo = {
  pythonDetected: boolean;
  pythonPath: string;
  pythonVersion: string;
  pythonCompatible: boolean;
  pythonWarning: string;
  python312Detected: boolean;
  python312Path: string;
  uvAvailable: boolean;
  venvReady: boolean;
  venvPath: string;
};
export type SidecarStatusInfo = {
  running: boolean;
  pid: number | null;
  port: number | null;
  pythonVersion: string;
  geoagentAvailable: boolean;
  serviceVersion: string;
  statusMessage: string;
  lastError: string;
};
export type JanusAiToolDescriptor = {
  name: string;
  title: string;
  category: string;
  description: string;
  permission_level: string;
  requires_confirmation: boolean;
  implemented: boolean;
  engines: string[];
};
export type JanusAiNativeStatus = {
  installed: boolean;
  enabled: boolean;
  descriptor: {
    schema: number;
    id: string;
    kind: string;
    name: string;
    description: string;
    permissions: string[];
  } | null;
  config: JanusAiConfig;
  environment: PythonEnvironmentInfo;
  sidecar: SidecarStatusInfo;
  message: string;
};
export type PythonLibraryDiag = {
  key: string;
  module: string;
  installed: boolean;
  healthy: boolean;
  version: string | null;
  geos_version?: string;
  gdal_version?: string;
  detail: string;
};
export type PythonRuntimeDiagnostics = {
  python: {
    version: string;
    executable: string;
    compatible: boolean;
    recommended: string;
    status: string;
  };
  libraries: Record<string, PythonLibraryDiag>;
  geospatial_healthy: boolean;
  warnings: string[];
};
export type SidecarHealthResponse = {
  ok: boolean;
  service: string;
  version: string;
  pythonVersion: string;
  geoagentAvailable: boolean;
  mode: string;
  tools: JanusAiToolDescriptor[];
  diagnostics?: PythonRuntimeDiagnostics | null;
};
export type JanusAiExecutionStep = {
  id: string;
  title: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'blocked';
  detail?: string;
};
export type JanusAiPendingConfirmation = {
  confirmationId: string;
  runId: string;
  toolName: string;
  description: string;
  args: Record<string, unknown>;
  destructive: boolean;
};
export type JanusAiRunResult = {
  ok: boolean;
  runId: string;
  status: 'running' | 'done' | 'error';
  engine: string;
  provider: string;
  model: string;
  permissionProfile: string;
  interpretation: string;
  steps: JanusAiExecutionStep[];
  plannedTools: string[];
  toolCalls: Record<string, unknown>[];
  cancelledTools: string[];
  pendingConfirmations: JanusAiPendingConfirmation[];
  answer: string;
  warnings: string[];
  errors: string[];
  elapsedMs: number;
};
export type QgisInstallation = {
  label: string;
  installPath: string;
  binPath: string;
  pythonPath: string;
  version: string;
};
export type QgisProfileInfo = {
  name: string;
  profileDir: string;
  pluginsDir: string;
  isActive: boolean;
  pluginInstalled: boolean;
  pluginEnabled: boolean | null;
  metadataValid: boolean;
  metadataError: string;
};
export type QgisBridgeDiscovery = {
  code: string;
  ok: boolean;
  installedPath: string;
  requiredFilesOk: boolean;
  metadataOk: boolean;
  structureOk: boolean;
  enabledInQgis: boolean | null;
  restartRequired: boolean;
  alreadyUpToDate: boolean;
  message: string;
};
export type QgisStatusInfo = {
  installed: boolean;
  qgisRunning: boolean;
  version: string;
  qgisPath: string;
  pythonPath: string;
  installations: QgisInstallation[];
  activeProfile: string;
  profiles: QgisProfileInfo[];
  pluginsDir: string;
  bridgeInstalled: boolean;
  bridgeEnabled: boolean | null;
  bridgeConnected: boolean;
  bridgeState:
    | 'qgis_not_installed'
    | 'qgis_closed'
    | 'bridge_disabled'
    | 'bridge_unavailable'
    | 'connected'
    | 'standalone';
  mode: string;
  projectTitle: string;
  projectPath: string;
  layerCount: number;
  discovery: QgisBridgeDiscovery;
  message: string;
};
export type GeoPreviewFeature = {
  id: string;
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown } | null;
};
export type GeoPreviewPayload = {
  ok: boolean;
  layer: string;
  source: string;
  crs: string;
  engine: string;
  total_features: number;
  returned_features: number;
  bbox: [number, number, number, number] | null;
  features: GeoPreviewFeature[];
};
export type AuditHistoryEntry = {
  timestamp: string;
  kind: string;
  name: string;
  ok: boolean;
  permission_profile: string;
  summary: string;
  details: Record<string, unknown>;
};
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
  aiTestConnection: (config: AgentConfig, key: string | null, legacyModel: string) =>
    invoke<string>('ai_test_connection', { config, key, legacyModel }),
  aiRemove: () => invoke<void>('ai_remove'),
  aiAsk: (question: string, context: string, legacyModel: string, welcome: boolean) =>
    invoke<string>('ai_ask', { question, context, legacyModel, welcome }),

  // JanusAI plugin & Python sidecar commands
  janusAiStatus: () => invoke<JanusAiNativeStatus>('janus_ai_status'),
  janusAiInstall: () => invoke<JanusAiNativeStatus>('janus_ai_install'),
  janusAiToggle: (enabled: boolean) => invoke<JanusAiNativeStatus>('janus_ai_toggle', { enabled }),
  janusAiRemove: () => invoke<JanusAiNativeStatus>('janus_ai_remove'),
  janusAiSaveConfig: (config: JanusAiConfig) => invoke<JanusAiNativeStatus>('janus_ai_save_config', { config }),
  janusAiSetupVenv: () => invoke<JanusAiNativeStatus>('janus_ai_setup_venv'),
  janusAiInstallDeps: () => invoke<JanusAiNativeStatus>('janus_ai_install_deps'),
  janusAiStartService: () => invoke<JanusAiNativeStatus>('janus_ai_start_service'),
  janusAiStopService: () => invoke<JanusAiNativeStatus>('janus_ai_stop_service'),
  janusAiPingService: () => invoke<SidecarHealthResponse>('janus_ai_ping_service'),
  janusAiChat: (
    question: string,
    history: { role: string; text: string }[],
    projectContext: unknown,
    legacyModel: string
  ) =>
    invoke<JanusAiRunResult>('janus_ai_chat', {
      question,
      history,
      projectContext: projectContext ?? null,
      legacyModel
    }),
  janusAiConfirmAction: (confirmationId: string, approved: boolean) =>
    invoke<boolean>('janus_ai_confirm_action', { confirmationId, approved }),
  janusAiQgisStatus: (profileName?: string | null) =>
    invoke<QgisStatusInfo>('janus_ai_qgis_status', { profileName: profileName ?? null }),
  janusAiInstallQgisBridge: (profileName?: string | null) =>
    invoke<QgisStatusInfo>('janus_ai_install_qgis_bridge', { profileName: profileName ?? null }),
  janusAiExecuteTool: (toolName: string, args: Record<string, unknown>, confirmed = false) =>
    invoke<Record<string, unknown>>('janus_ai_execute_tool', { toolName, args, confirmed }),
  janusAiPreviewLayer: (sourcePath: string | null, layerName: string | null) =>
    invoke<GeoPreviewPayload>('janus_ai_preview_layer', { sourcePath, layerName }),
  janusAiAuditHistory: () =>
    invoke<{ ok: boolean; entries: AuditHistoryEntry[] }>('janus_ai_audit_history'),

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
