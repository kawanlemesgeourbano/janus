import publicKey from '../../../src-tauri/updater-public-key.hex?raw';
import bundledRadialSigned from '../../../plugins/menu-circular/menu-circular.janus-plugin.json?raw';
import { PLUGIN_URL, verifyPlugin, parsePlugin } from '../../models/plugin-model.mjs';
import { tauriService } from '../../services/tauri';

export type Layout = {
  schema: number;
  id: string;
  kind: string;
  name: string;
  description: string;
  permissions: string[];
  palette: { paper: string; hub: string; ink: string; accent: string };
  slots: { action: string; label: string; detail: string; icon: string }[];
};

export type PluginStatus = {
  installed: boolean;
  enabled: boolean;
  layout: Layout | null;
  message: string;
  busy: boolean;
};

const packageKey = 'janus.plugins.menu-circular.package';
const enabledKey = 'janus.plugins.menu-circular.enabled';

async function browserStatus(): Promise<Omit<PluginStatus, 'busy'>> {
  const data = localStorage.getItem(packageKey);
  if (!data) {
    return { installed: false, enabled: false, layout: null, message: 'Disponível para baixar' };
  }
  try {
    const stored = JSON.parse(data);
    const layout = stored.local === true ? parsePlugin(stored.layout) : await verifyPlugin(stored, publicKey);
    const enabled = localStorage.getItem(enabledKey) === 'true';
    return { installed: true, enabled, layout, message: enabled ? 'Ativo' : 'Instalado · desativado' };
  } catch {
    return { installed: true, enabled: false, layout: null, message: 'Pacote inválido. Remova e baixe novamente.' };
  }
}

export function createPluginController(
  onStatus: (status: PluginStatus) => void,
  onLayoutChange: (layout: Layout | null) => Promise<void>
) {
  let state: PluginStatus = {
    installed: false,
    enabled: false,
    layout: null,
    message: 'Disponível para baixar',
    busy: false
  };

  const emit = () => onStatus({ ...state });

  async function init() {
    try {
      const next = tauriService.isNative
        ? await tauriService.pluginStatus<Omit<PluginStatus, 'busy'>>()
        : await browserStatus();
      state = { ...next, busy: false };
      await onLayoutChange(state.enabled ? state.layout : null);
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
    }
    emit();
  }

  async function operate(action: 'install' | 'toggle' | 'remove', enabled?: boolean) {
    if (state.busy) return;
    state = { ...state, busy: true };
    emit();
    try {
      let next: Omit<PluginStatus, 'busy'>;
      if (tauriService.isNative) {
        next =
          action === 'install'
            ? await tauriService.pluginInstall<Omit<PluginStatus, 'busy'>>()
            : action === 'toggle'
              ? await tauriService.pluginToggle<Omit<PluginStatus, 'busy'>>(Boolean(enabled))
              : await tauriService.pluginRemove<Omit<PluginStatus, 'busy'>>();
      } else {
        if (action === 'install') {
          let text = '';
          try {
            const response = await fetch(PLUGIN_URL, { cache: 'no-store' });
            if (response.ok) text = await response.text();
          } catch {
            /* Fall back to signed package bundled in repository when offline */
          }
          if (!text) text = bundledRadialSigned;
          if (text.length > 40000) throw Error('Pacote muito grande.');
          await verifyPlugin(JSON.parse(text), publicKey);
          localStorage.setItem(packageKey, text);
          localStorage.setItem(enabledKey, 'false');
        } else if (action === 'toggle') {
          localStorage.setItem(enabledKey, String(enabled));
        } else {
          localStorage.removeItem(packageKey);
          localStorage.removeItem(enabledKey);
        }
        next = await browserStatus();
      }
      state = { ...next, busy: false };
      await onLayoutChange(state.enabled ? state.layout : null);
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
    }
    emit();
  }

  async function importRadialContent(content: string): Promise<boolean> {
    if (state.busy) return false;
    state = { ...state, busy: true };
    emit();
    try {
      if (content.length > 40000) throw Error('O plugin deve ter até 40 KB.');
      let next: Omit<PluginStatus, 'busy'>;
      if (tauriService.isNative) {
        next = await tauriService.pluginImport<Omit<PluginStatus, 'busy'>>(content);
      } else {
        const data = JSON.parse(content);
        const layout: Layout = data.payload ? await verifyPlugin(data, publicKey) : parsePlugin(data);
        localStorage.setItem(packageKey, JSON.stringify({ local: true, layout }));
        localStorage.setItem(enabledKey, 'true');
        next = await browserStatus();
      }
      state = { ...next, busy: false };
      await onLayoutChange(state.layout);
      emit();
      return true;
    } catch (error) {
      state = { ...state, message: String(error), busy: false };
      emit();
      return false;
    }
  }

  return { init, operate, importRadialContent };
}
