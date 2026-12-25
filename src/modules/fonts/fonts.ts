import publicKey from '../../../src-tauri/updater-public-key.hex?raw';
import { FONT_PLUGIN_URL, FONT_ROLES, verifyFontPlugin, validateFontFile, encodeFont, decodeFont } from '../../models/font-model.mjs';
import { tauriService, type FontRecord } from '../../services/tauri';

export type FontRole = 'title' | 'subtitle' | 'body';

export const FONT_ROLE_LABELS: Record<FontRole, string> = {
  title: 'Fonte título',
  subtitle: 'Fonte subtítulo',
  body: 'Fonte para texto corrido'
};

export const FONT_ROLE_SAMPLES: Record<FontRole, string> = {
  title: 'Um novo olhar com Janus',
  subtitle: 'Seu trabalho, do seu jeito',
  body: 'A informação certa para cada etapa do seu dia. 0123456789'
};

export type FontState = {
  installed: boolean;
  enabled: boolean;
  busy: boolean;
  message: string;
  selectedNames: Partial<Record<FontRole, string>>;
};

const defaultFamily = "'JetBrains Mono','Segoe UI',system-ui,monospace";
let dbPromise: Promise<IDBDatabase> | undefined;

function database() {
  return (dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('janus-fontes', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('fonts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('Não foi possível abrir o armazenamento de fontes.'));
  }));
}

async function browserFile(role: FontRole, action: string, font?: FontRecord): Promise<FontRecord | null> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('fonts', action === 'load' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('fonts');
    let result: FontRecord | null = null;
    const request = action === 'load' ? store.get(role) : action === 'reset' ? store.delete(role) : store.put(font, role);
    request.onsuccess = () => {
      result = action === 'load' ? (request.result ?? null) : action === 'save' ? font! : null;
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () => reject(Error('Não foi possível guardar a fonte.'));
  });
}

export function createFontController(onStatus: (state: FontState) => void) {
  let installed = false;
  let enabled = false;
  let busy = false;
  let message = 'Disponível para baixar';
  const selected = new Map<FontRole, FontRecord>();
  const faces = new Map<FontRole, FontFace>();

  const emit = () => {
    const selectedNames: Partial<Record<FontRole, string>> = {};
    for (const role of FONT_ROLES as FontRole[]) {
      const rec = selected.get(role);
      if (rec) selectedNames[role] = rec.name;
    }
    onStatus({ installed, enabled, busy, message, selectedNames });
  };

  const fileOp = (role: FontRole, action: string, font?: FontRecord) =>
    tauriService.isNative ? tauriService.fontFile(role, action, font ?? null) : browserFile(role, action, font);

  const resetStyle = (role: FontRole) => {
    const previous = faces.get(role);
    if (previous) document.fonts.delete(previous);
    faces.delete(role);
    document.documentElement.style.setProperty(`--font-${role}`, defaultFamily);
  };

  async function loadFace(role: FontRole, font: FontRecord) {
    const bytes = decodeFont(font.data);
    validateFontFile(font.name, bytes);
    const face = new FontFace(`JanusCustom${role}`, bytes.buffer);
    await face.load();
    return face;
  }

  function applyFace(role: FontRole, face: FontFace) {
    resetStyle(role);
    document.fonts.add(face);
    faces.set(role, face);
    document.documentElement.style.setProperty(`--font-${role}`, `"${face.family}",${defaultFamily}`);
  }

  async function sync() {
    for (const role of FONT_ROLES as FontRole[]) {
      resetStyle(role);
      selected.delete(role);
      if (installed) {
        try {
          const stored = await fileOp(role, 'load');
          if (stored) {
            selected.set(role, stored);
            if (enabled) applyFace(role, await loadFace(role, stored));
          }
        } catch {
          message = `Não foi possível carregar ${FONT_ROLE_LABELS[role].toLowerCase()}. Selecione outro arquivo.`;
        }
      }
    }
    emit();
  }

  async function init() {
    try {
      if (tauriService.isNative) {
        const res = await tauriService.fontPluginStatus();
        installed = res.installed;
        enabled = res.enabled;
      } else {
        const stored = localStorage.getItem('janus.plugins.fontes.package');
        if (stored) {
          await verifyFontPlugin(JSON.parse(stored), publicKey);
          installed = true;
          enabled = localStorage.getItem('janus.plugins.fontes.enabled') === 'true';
        }
      }
      message = enabled ? 'Ativo · configure na aba Fontes' : installed ? 'Instalado · desativado' : 'Disponível para baixar';
      await sync();
    } catch (error) {
      message = String(error);
      enabled = false;
      emit();
    }
  }

  async function operate(action: 'install' | 'toggle' | 'remove') {
    if (busy) return;
    busy = true;
    emit();
    try {
      if (tauriService.isNative) {
        const res =
          action === 'install'
            ? await tauriService.fontPluginInstall()
            : action === 'toggle'
              ? await tauriService.fontPluginToggle(!enabled)
              : await tauriService.fontPluginRemove();
        installed = res.installed;
        enabled = res.enabled;
      } else if (action === 'install') {
        const response = await fetch(FONT_PLUGIN_URL, { cache: 'no-store' });
        if (!response.ok) throw Error('Não foi possível baixar o plugin.');
        const text = await response.text();
        if (text.length > 40000) throw Error('Pacote muito grande.');
        await verifyFontPlugin(JSON.parse(text), publicKey);
        localStorage.setItem('janus.plugins.fontes.package', text);
        localStorage.setItem('janus.plugins.fontes.enabled', 'true');
        installed = true;
        enabled = true;
      } else if (action === 'toggle') {
        enabled = !enabled;
        localStorage.setItem('janus.plugins.fontes.enabled', String(enabled));
      } else {
        for (const role of FONT_ROLES as FontRole[]) await fileOp(role, 'reset');
        localStorage.removeItem('janus.plugins.fontes.package');
        localStorage.removeItem('janus.plugins.fontes.enabled');
        installed = false;
        enabled = false;
      }
      message = enabled ? 'Ativo · configure na aba Fontes' : installed ? 'Instalado · desativado' : 'Disponível para baixar';
      await sync();
    } catch (error) {
      message = String(error);
    } finally {
      busy = false;
      emit();
    }
  }

  async function selectFont(role: FontRole, picked: File) {
    if (busy) return;
    busy = true;
    emit();
    try {
      if (picked.size > 10 * 1024 * 1024) throw Error('Escolha uma fonte de até 10 MB.');
      const bytes = new Uint8Array(await picked.arrayBuffer());
      validateFontFile(picked.name, bytes);
      const font: FontRecord = { name: picked.name, data: encodeFont(bytes) };
      const pending = await loadFace(role, font);
      await fileOp(role, 'save', font);
      selected.set(role, font);
      applyFace(role, pending);
      message = 'Fonte aplicada e salva.';
    } catch (error) {
      message = String(error);
    } finally {
      busy = false;
      emit();
    }
  }

  async function restoreFont(role: FontRole) {
    if (busy) return;
    busy = true;
    emit();
    try {
      await fileOp(role, 'reset');
      selected.delete(role);
      resetStyle(role);
      message = 'Fonte padrão restaurada.';
    } catch (error) {
      message = String(error);
    } finally {
      busy = false;
      emit();
    }
  }

  return { init, operate, selectFont, restoreFont };
}
