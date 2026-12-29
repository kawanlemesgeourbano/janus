// Layer 2: JanusAI plugin lifecycle controller, sidecar state, execution logs, and tool catalog bridge.
import { writable } from 'svelte/store';
import {
  DEFAULT_JANUS_AI_CONFIG,
  sanitizeJanusAiConfig
} from '../../models/janus-ai-model.mjs';
import {
  tauriService,
  type JanusAiConfig,
  type JanusAiNativeStatus,
  type JanusAiRunResult,
  type JanusAiToolDescriptor,
  type PythonEnvironmentInfo,
  type PythonRuntimeDiagnostics,
  type QgisStatusInfo,
  type SidecarStatusInfo
} from '../../services/tauri';

export type JanusAiState = JanusAiNativeStatus & {
  busy: boolean;
};

export type JanusAiLogEntry = {
  id: number;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
};

const WEB_INSTALLED_KEY = 'janus.plugins.janus-ai.installed';
const WEB_ENABLED_KEY = 'janus.plugins.janus-ai.enabled';
const WEB_CONFIG_KEY = 'janus.plugins.janus-ai.config';

export const EMPTY_ENVIRONMENT: PythonEnvironmentInfo = {
  pythonDetected: false,
  pythonPath: '',
  pythonVersion: '',
  pythonCompatible: false,
  pythonWarning: '',
  python312Detected: false,
  python312Path: '',
  uvAvailable: false,
  venvReady: false,
  venvPath: ''
};

export const EMPTY_SIDECAR: SidecarStatusInfo = {
  running: false,
  pid: null,
  port: null,
  pythonVersion: '',
  geoagentAvailable: false,
  serviceVersion: '',
  statusMessage: 'Serviço Python parado.',
  lastError: ''
};

export const INITIAL_JANUS_AI_STATE: JanusAiState = {
  installed: false,
  enabled: false,
  descriptor: null,
  config: { ...DEFAULT_JANUS_AI_CONFIG } as JanusAiConfig,
  environment: { ...EMPTY_ENVIRONMENT },
  sidecar: { ...EMPTY_SIDECAR },
  message: 'Disponível para instalar',
  busy: false
};

export const janusAiTools = writable<JanusAiToolDescriptor[]>([]);
export const janusAiLogs = writable<JanusAiLogEntry[]>([]);
export const janusAiLastRun = writable<JanusAiRunResult | null>(null);
export const janusAiRunHistory = writable<JanusAiRunResult[]>([]);
export const janusAiQgisStatus = writable<QgisStatusInfo | null>(null);
export const janusAiLastToolResult = writable<Record<string, unknown> | null>(null);
export const janusAiDiagnostics = writable<PythonRuntimeDiagnostics | null>(null);

export function recordJanusAiRun(run: JanusAiRunResult) {
  janusAiLastRun.set(run);
  janusAiRunHistory.update((list) => [run, ...list].slice(0, 20));
}

let nextLogId = 1;
export function appendJanusAiLog(level: JanusAiLogEntry['level'], message: string) {
  const now = new Date();
  const timestamp = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  janusAiLogs.update((list) => [...list.slice(-79), { id: nextLogId++, timestamp, level, message }]);
}

export function clearJanusAiLogs() {
  janusAiLogs.set([]);
}

function browserStatus(): JanusAiNativeStatus {
  const installed = localStorage.getItem(WEB_INSTALLED_KEY) === 'true';
  const enabled = installed && localStorage.getItem(WEB_ENABLED_KEY) === 'true';
  let config = { ...DEFAULT_JANUS_AI_CONFIG } as JanusAiConfig;
  try {
    const raw = localStorage.getItem(WEB_CONFIG_KEY);
    if (raw) config = sanitizeJanusAiConfig(JSON.parse(raw)) as JanusAiConfig;
  } catch {
    /* keep defaults */
  }
  return {
    installed,
    enabled,
    descriptor: installed
      ? {
          schema: 1,
          id: 'janus-ai',
          kind: 'agent.geospatial',
          name: 'JanusAI',
          description:
            'Central de agentes geoespaciais baseada no GeoAgent (OpenGeo) com suporte a LLMs, QGIS e análise vetorial controlada.',
          permissions: ['agent.geospatial', 'service.local']
        }
      : null,
    config,
    environment: { ...EMPTY_ENVIRONMENT },
    sidecar: {
      ...EMPTY_SIDECAR,
      statusMessage: 'Prévia web · o serviço Python local executa no aplicativo nativo.'
    },
    message: !installed
      ? 'Disponível para instalar'
      : enabled
        ? 'Ativo (prévia web · serviço Python disponível no app nativo)'
        : 'Instalado · desativado (chat clássico em uso)'
  };
}

export function createJanusAiController(onStatus: (status: JanusAiState) => void) {
  let state: JanusAiState = structuredClone(INITIAL_JANUS_AI_STATE);

  const emit = () => onStatus(structuredClone(state));

  async function refreshToolsIfRunning() {
    if (!tauriService.isNative || !state.sidecar.running) {
      if (!state.sidecar.running) {
        janusAiTools.set([]);
        janusAiDiagnostics.set(null);
      }
      return;
    }
    try {
      const health = await tauriService.janusAiPingService();
      janusAiTools.set(health.tools ?? []);
      janusAiDiagnostics.set(health.diagnostics ?? null);
    } catch (error) {
      appendJanusAiLog('warn', `Falha ao atualizar ferramentas do sidecar: ${String(error)}`);
    }
  }

  async function init() {
    try {
      const next = tauriService.isNative ? await tauriService.janusAiStatus() : browserStatus();
      state = { ...next, busy: false };
      emit();
      await refreshToolsIfRunning();
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      emit();
    }
  }

  async function operate(action: 'install' | 'toggle' | 'remove', enabled?: boolean) {
    if (state.busy) return;
    state = { ...state, busy: true };
    emit();
    try {
      let next: JanusAiNativeStatus;
      if (tauriService.isNative) {
        next =
          action === 'install'
            ? await tauriService.janusAiInstall()
            : action === 'toggle'
              ? await tauriService.janusAiToggle(Boolean(enabled))
              : await tauriService.janusAiRemove();
      } else {
        if (action === 'install') {
          localStorage.setItem(WEB_INSTALLED_KEY, 'true');
          localStorage.setItem(WEB_ENABLED_KEY, 'true');
        } else if (action === 'toggle') {
          localStorage.setItem(WEB_ENABLED_KEY, String(Boolean(enabled)));
        } else {
          localStorage.removeItem(WEB_INSTALLED_KEY);
          localStorage.removeItem(WEB_ENABLED_KEY);
          localStorage.removeItem(WEB_CONFIG_KEY);
        }
        next = browserStatus();
      }
      state = { ...next, busy: false };
      appendJanusAiLog(
        'info',
        action === 'install'
          ? 'Plugin JanusAI instalado e ativado.'
          : action === 'toggle'
            ? enabled
              ? 'Plugin JanusAI ativado.'
              : 'Plugin JanusAI desativado; chat clássico restaurado.'
            : 'Plugin JanusAI removido.'
      );
      if (!state.enabled) janusAiTools.set([]);
      emit();
      await refreshToolsIfRunning();
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      appendJanusAiLog('error', String(error));
      emit();
    }
  }

  async function saveConfig(config: JanusAiConfig) {
    if (state.busy) return;
    state = { ...state, busy: true };
    emit();
    try {
      const clean = sanitizeJanusAiConfig(config) as JanusAiConfig;
      let next: JanusAiNativeStatus;
      if (tauriService.isNative) {
        next = await tauriService.janusAiSaveConfig(clean);
      } else {
        localStorage.setItem(WEB_CONFIG_KEY, JSON.stringify(clean));
        next = browserStatus();
      }
      state = { ...next, busy: false };
      appendJanusAiLog('success', `Configurações do JanusAI salvas (perfil: ${clean.permissionProfile}).`);
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      appendJanusAiLog('error', String(error));
    }
    emit();
  }

  async function setupVenv() {
    if (state.busy) return;
    if (!tauriService.isNative) {
      appendJanusAiLog('warn', 'A criação do ambiente virtual Python requer o aplicativo nativo.');
      return;
    }
    state = { ...state, busy: true };
    emit();
    appendJanusAiLog('info', 'Criando ambiente virtual Python isolado em dados/plugins/janus-ai/venv…');
    try {
      const next = await tauriService.janusAiSetupVenv();
      state = { ...next, busy: false };
      appendJanusAiLog('success', `Ambiente virtual pronto (${next.environment.pythonVersion}).`);
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      appendJanusAiLog('error', String(error));
    }
    emit();
  }

  async function serviceAction(action: 'start' | 'stop' | 'ping') {
    if (state.busy) return;
    if (!tauriService.isNative) {
      appendJanusAiLog('warn', 'O serviço Python local executa apenas no aplicativo desktop.');
      return;
    }
    state = { ...state, busy: true };
    emit();
    try {
      if (action === 'start') {
        appendJanusAiLog('info', 'Iniciando serviço Python local do JanusAI…');
        const next = await tauriService.janusAiStartService();
        state = { ...next, busy: false };
        emit();
        appendJanusAiLog(
          'success',
          `Serviço Python ativo na porta 127.0.0.1:${next.sidecar.port} (Python ${next.sidecar.pythonVersion}).`
        );
        await refreshToolsIfRunning();
        return;
      }
      if (action === 'stop') {
        const next = await tauriService.janusAiStopService();
        state = { ...next, busy: false };
        janusAiTools.set([]);
        janusAiDiagnostics.set(null);
        appendJanusAiLog('info', 'Serviço Python encerrado.');
        emit();
        return;
      }
      const health = await tauriService.janusAiPingService();
      janusAiTools.set(health.tools ?? []);
      janusAiDiagnostics.set(health.diagnostics ?? null);
      const next = await tauriService.janusAiStatus();
      state = { ...next, busy: false };
      appendJanusAiLog(
        'success',
        `Healthcheck OK · v${health.version} · Python ${health.pythonVersion} · ${health.tools.length} ferramentas no catálogo.`
      );
      emit();
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      appendJanusAiLog('error', String(error));
      emit();
    }
  }

  async function installDeps() {
    if (state.busy) return;
    if (!tauriService.isNative) {
      appendJanusAiLog('warn', 'A instalação de dependências GeoAgent requer o aplicativo nativo.');
      return;
    }
    state = { ...state, busy: true };
    emit();
    appendJanusAiLog('info', 'Instalando GeoAgent e pilha geoespacial no venv isolado (pode levar alguns minutos)…');
    try {
      const next = await tauriService.janusAiInstallDeps();
      state = { ...next, busy: false };
      appendJanusAiLog('success', 'Dependências do GeoAgent instaladas no venv isolado. Reinicie o serviço Python se ele já estiver ativo.');
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      appendJanusAiLog('error', String(error));
    }
    emit();
  }

  return { init, operate, saveConfig, setupVenv, installDeps, serviceAction };
}
