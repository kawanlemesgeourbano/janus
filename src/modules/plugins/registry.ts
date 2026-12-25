// Layer 2: Modular Plugin Registry & Host for Janus extensions (themes, workspace panels, layouts).
import { writable, derived, get } from 'svelte/store';
import { parseModulePlugin } from '../../models/plugin-model.mjs';
import { tauriService } from '../../services/tauri';
import type { SectorId } from '../../app/config';
import { prefs } from '../../app/state';

export type ThemeModuleManifest = {
  schema: 1;
  id: string;
  kind: 'interface.theme';
  version?: string;
  name: string;
  description: string;
  permissions: ['interface.theme'];
  sectors?: Exclude<SectorId, ''>[];
  tokens: Partial<{
    accent: string;
    accentHover: string;
    accentSoft: string;
    surfaceCard: string;
    surfaceHeader: string;
    inkPrimary: string;
    inkSecondary: string;
  }>;
};

export type PanelModuleItem = {
  title: string;
  text: string;
  action?: 'copy' | 'note';
};

export type PanelModuleManifest = {
  schema: 1;
  id: string;
  kind: 'workspace.panel';
  version?: string;
  name: string;
  description: string;
  permissions: ['workspace.panel'];
  sectors?: Exclude<SectorId, ''>[];
  tabLabel: string;
  items: PanelModuleItem[];
};

export type ModuleManifest = ThemeModuleManifest | PanelModuleManifest;

export type StoredModulePlugin = {
  id: string;
  enabled: boolean;
  manifest: ModuleManifest;
};

const STORAGE_KEY = 'janus.plugins.modules';

const TOKEN_CSS_MAP: Record<string, string> = {
  accent: '--accent',
  accentHover: '--accent-hover',
  accentSoft: '--accent-soft',
  surfaceCard: '--surface-card',
  surfaceHeader: '--surface-header',
  inkPrimary: '--ink-primary',
  inkSecondary: '--ink-secondary'
};

export const installedModules = writable<StoredModulePlugin[]>([]);
export const modulesMessage = writable('');
export const modulesBusy = writable(false);

function matchesSector(manifest: ModuleManifest, sector: SectorId): boolean {
  if (!manifest.sectors || manifest.sectors.length === 0) return true;
  if (!sector) return true;
  return manifest.sectors.includes(sector);
}

export const activePluginPanels = derived([installedModules, prefs], ([$modules, $prefs]) => {
  return $modules
    .filter(
      (m): m is StoredModulePlugin & { manifest: PanelModuleManifest } =>
        m.enabled && m.manifest.kind === 'workspace.panel' && matchesSector(m.manifest, $prefs.sector)
    )
    .map((m) => m.manifest);
});

export function applyActiveThemeModules(modules: StoredModulePlugin[], sector: SectorId) {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  for (const cssVar of Object.values(TOKEN_CSS_MAP)) {
    style.removeProperty(cssVar);
  }
  const activeThemes = modules.filter(
    (m): m is StoredModulePlugin & { manifest: ThemeModuleManifest } =>
      m.enabled && m.manifest.kind === 'interface.theme' && matchesSector(m.manifest, sector)
  );
  for (const theme of activeThemes) {
    for (const [key, value] of Object.entries(theme.manifest.tokens)) {
      const cssVar = TOKEN_CSS_MAP[key];
      if (cssVar && value) style.setProperty(cssVar, value);
    }
  }
}

function readBrowserModules(): StoredModulePlugin[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: StoredModulePlugin[] = [];
    for (const entry of parsed) {
      try {
        const manifest = parseModulePlugin(entry.manifest) as ModuleManifest;
        valid.push({ id: manifest.id, enabled: Boolean(entry.enabled), manifest });
      } catch {
        /* Skip malformed persisted records cleanly */
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function writeBrowserModules(list: StoredModulePlugin[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

export function createModuleRegistry() {
  const syncTheme = () => applyActiveThemeModules(get(installedModules), get(prefs).sector);

  async function init() {
    try {
      let list: StoredModulePlugin[] = [];
      if (tauriService.isNative) {
        const raw = await tauriService.pluginModulesList<{ id: string; enabled: boolean; manifest: unknown }[]>();
        for (const item of raw) {
          try {
            const manifest = parseModulePlugin(item.manifest) as ModuleManifest;
            list.push({ id: manifest.id, enabled: Boolean(item.enabled), manifest });
          } catch {
            /* Ignore invalid disk entry */
          }
        }
      } else {
        list = readBrowserModules();
      }
      installedModules.set(list);
      syncTheme();
    } catch (error) {
      modulesMessage.set(String(error));
    }
  }

  async function importManifest(rawObject: unknown): Promise<ModuleManifest> {
    modulesBusy.set(true);
    modulesMessage.set('');
    try {
      const manifest = parseModulePlugin(rawObject) as ModuleManifest;
      let next: StoredModulePlugin[];
      if (tauriService.isNative) {
        const raw = await tauriService.pluginModuleSave<{ id: string; enabled: boolean; manifest: unknown }[]>(
          manifest.id,
          true,
          manifest
        );
        next = raw.map((r) => ({
          id: r.id,
          enabled: Boolean(r.enabled),
          manifest: parseModulePlugin(r.manifest) as ModuleManifest
        }));
      } else {
        const current = get(installedModules).filter((m) => m.id !== manifest.id);
        next = [...current, { id: manifest.id, enabled: true, manifest }].sort((a, b) => a.id.localeCompare(b.id));
        writeBrowserModules(next);
      }
      installedModules.set(next);
      syncTheme();
      modulesMessage.set(`Módulo "${manifest.name}" instalado e ativado.`);
      return manifest;
    } finally {
      modulesBusy.set(false);
    }
  }

  async function toggleModule(id: string, enabled: boolean) {
    if (get(modulesBusy)) return;
    modulesBusy.set(true);
    try {
      let next: StoredModulePlugin[];
      if (tauriService.isNative) {
        const raw = await tauriService.pluginModuleToggle<{ id: string; enabled: boolean; manifest: unknown }[]>(
          id,
          enabled
        );
        next = raw.map((r) => ({
          id: r.id,
          enabled: Boolean(r.enabled),
          manifest: parseModulePlugin(r.manifest) as ModuleManifest
        }));
      } else {
        next = get(installedModules).map((m) => (m.id === id ? { ...m, enabled } : m));
        writeBrowserModules(next);
      }
      installedModules.set(next);
      syncTheme();
      modulesMessage.set(enabled ? 'Módulo ativado.' : 'Módulo desativado.');
    } catch (error) {
      modulesMessage.set(String(error));
    } finally {
      modulesBusy.set(false);
    }
  }

  async function removeModule(id: string) {
    if (get(modulesBusy)) return;
    modulesBusy.set(true);
    try {
      let next: StoredModulePlugin[];
      if (tauriService.isNative) {
        const raw = await tauriService.pluginModuleRemove<{ id: string; enabled: boolean; manifest: unknown }[]>(id);
        next = raw.map((r) => ({
          id: r.id,
          enabled: Boolean(r.enabled),
          manifest: parseModulePlugin(r.manifest) as ModuleManifest
        }));
      } else {
        next = get(installedModules).filter((m) => m.id !== id);
        writeBrowserModules(next);
      }
      installedModules.set(next);
      syncTheme();
      modulesMessage.set('Módulo removido.');
    } catch (error) {
      modulesMessage.set(String(error));
    } finally {
      modulesBusy.set(false);
    }
  }

  return { init, importManifest, toggleModule, removeModule, syncTheme };
}
