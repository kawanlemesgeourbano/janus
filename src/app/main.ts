// Layer 1: Application entrypoint — mounts Svelte UI, wires services, shortcuts, free-drag, and mascot lifecycle.
import '../styles/tokens.css';
import '../styles/global.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../modules/radial/radial.css';

import { mount } from 'svelte';
import { get } from 'svelte/store';
import App from './App.svelte';
import baseCatalog from '../models/catalog.json';
import { dragSurface, welcomeKey } from '../models/interaction-model.mjs';
import { tauriService } from '../services/tauri';
import { supabaseService } from '../services/supabase';
import { createUpdaterController } from '../services/updater';
import { createPluginController } from '../modules/plugins/plugin-manager';
import { createModuleRegistry, modulesMessage } from '../modules/plugins/registry';
import { createFontController } from '../modules/fonts/fonts';
import { createJanusAiController } from '../modules/janus-ai/janus-ai';
import { checkAiConnection, requestHourlyWelcome } from '../modules/ai/ai';
import { Sound } from '../modules/avatar/sound';
import { sanitizePrefs, STORAGE_PREFS_KEY, type City } from './config';
import {
  activeModal,
  aiBusy,
  aiStatusMessage,
  authUser,
  botEngine,
  catalog,
  chatOpen,
  compact,
  configureAppShortcuts,
  connectedAgent,
  fontStatus,
  greetingTick,
  groups,
  janusAiStatus,
  notify,
  onboardingStage,
  pluginStatus,
  prefs,
  radialRoute,
  radialShown,
  reactMascot,
  savePrefs,
  searchOpen,
  setMascotActivity,
  settingsSection,
  systemName,
  updatePrefs,
  updaterStatus
} from './state';
import {
  changeRadialPlugin,
  closeChat,
  closeSearch,
  dockWindow,
  handleRadialKeys,
  isMovingProgrammatically,
  openChat,
  openSearch,
  refreshRadialScale,
  refreshRadialSide,
  requestCategory,
  setCompact,
  showRadial,
  syncRadialAgentName,
  togglePanel
} from './navigation';

function dragFreeWindow(start: PointerEvent, target: HTMLElement) {
  const x = start.screenX;
  const y = start.screenY;
  const scale = window.devicePixelRatio || 1;
  let lastX = x;
  let lastY = y;
  let origin: { x: number; y: number } | null = null;
  let queued = false;

  const place = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!origin || Math.hypot(lastX - x, lastY - y) < 3) return;
      void tauriService
        .setPhysicalPosition(origin.x + (lastX - x) * scale, origin.y + (lastY - y) * scale)
        .catch(() => {});
    });
  };

  const ready = tauriService
    .outerPosition()
    .then((p) => {
      origin = p;
      place();
    })
    .catch(() => {});

  const move = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    lastX = e.screenX;
    lastY = e.screenY;
    place();
  };

  const finish = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    lastX = e.screenX;
    lastY = e.screenY;
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', finish);
    target.removeEventListener('pointercancel', finish);
    if (target.hasPointerCapture(start.pointerId)) target.releasePointerCapture(start.pointerId);
    void ready.then(place);
  };

  target.setPointerCapture(start.pointerId);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', finish);
  target.addEventListener('pointercancel', finish);
}

function setupFreeDragging() {
  document.addEventListener('pointerdown', (e) => {
    if (!tauriService.isNative || e.button !== 0 || e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    if (target.closest('#dragbar, .resize-handle')) return;
    const tag = target.tagName.toLowerCase();
    const interactive = Boolean(
      target.closest('button,input,select,textarea,a,summary,[role="switch"],[role="tab"],label')
    );
    const heading = Boolean(target.closest('.settings-heading'));
    const surfaces = [
      'shell',
      'workspace',
      'sidebar',
      'intro',
      'tabs',
      'filter-row',
      'content-page',
      'no-active-menu',
      'chat-transcript',
      'settings-body',
      'plugins-page-top',
      'radial-hub'
    ];
    const rect = target.getBoundingClientRect();
    const scrollbar =
      (target.scrollHeight > target.clientHeight && e.clientX >= rect.left + target.clientWidth) ||
      (target.scrollWidth > target.clientWidth && e.clientY >= rect.top + target.clientHeight);
    if (
      !dragSurface({
        interactive,
        heading,
        blank:
          (tag === 'footer' || surfaces.some((c) => target.classList.contains(c))) &&
          ['div', 'section', 'main', 'nav', 'footer', 'aside'].includes(tag),
        scrollbar
      })
    ) {
      return;
    }
    e.preventDefault();
    dragFreeWindow(e, target);
  });
}

let welcomeBusy = false;
let lastWelcomeAttempt = '';

async function maybeRequestHourlyWelcome() {
  const $prefs = get(prefs);
  const agent = get(connectedAgent);
  if (!tauriService.isNative || !agent || !$prefs.autoGreeting || welcomeBusy || get(activeModal) === 'settings') {
    return;
  }
  const display = $prefs.name || get(systemName);
  const key = welcomeKey(agent, display, new Date());
  if ($prefs.welcomeCache?.key === key || lastWelcomeAttempt === key || $prefs.welcomeAttempt === key) return;
  lastWelcomeAttempt = key;
  updatePrefs((p) => {
    p.welcomeAttempt = key;
  });
  welcomeBusy = true;
  try {
    const res = await requestHourlyWelcome(agent, display, $prefs.geminiModel);
    if (res && res.key === key && get(prefs).autoGreeting) {
      updatePrefs((p) => {
        p.welcomeCache = res;
      });
      greetingTick.update((n) => n + 1);
    }
  } catch {
    /* Keep the local greeting and do not retry until the next hour. */
  } finally {
    welcomeBusy = false;
  }
}

async function boot() {
  const updateProbe = await tauriService.updateIsProbe();

  try {
    const saved = tauriService.isNative
      ? await tauriService.loadSettings()
      : JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || 'null');
    const { prefs: hydrated, mergedCatalog } = sanitizePrefs(saved, baseCatalog as City[]);
    if (updateProbe) {
      hydrated.sound = false;
      hydrated.autoGreeting = false;
    }
    catalog.set(mergedCatalog);
    prefs.set(hydrated);
  } catch {
    notify('Preferências não puderam ser lidas. Usando os padrões.', true);
  }

  if (tauriService.isNative && !updateProbe) {
    systemName.set(await tauriService.displayName());
  }

  // Instantiate Layer 2 & 4 controllers
  const pluginController = createPluginController(
    (status) => pluginStatus.set(status),
    async (layout) => {
      await changeRadialPlugin(layout);
    }
  );

  const moduleRegistry = createModuleRegistry();

  const fontController = createFontController((status) => {
    fontStatus.set(status);
  });

  const janusAiController = createJanusAiController((status) => {
    janusAiStatus.set(status);
  });

  const updaterController = createUpdaterController((status) => updaterStatus.set(status));

  async function handleUnifiedPluginImport(file: File) {
    try {
      if (file.size > 40000) throw Error('O plugin deve ter até 40 KB.');
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && (parsed.kind === 'interface.theme' || parsed.kind === 'workspace.panel')) {
        const mod = await moduleRegistry.importManifest(parsed);
        notify(`Módulo "${mod.name}" inserido e ativado.`);
        reactMascot('celebrate', 'plugin');
        return;
      }
      const ok = await pluginController.importRadialContent(text);
      if (ok) {
        notify('Layout circular importado e ativado.');
        reactMascot('celebrate', 'plugin');
      } else {
        reactMascot('glitch', 'glitch');
      }
    } catch (error) {
      modulesMessage.set(String(error));
      notify(String(error), true);
      reactMascot('glitch', 'glitch');
    }
  }

  // Mount Svelte 5 root application
  const target = document.getElementById('app')!;
  mount(App, {
    target,
    props: {
      onPluginOperate: (action, enabled) => void pluginController.operate(action, enabled),
      onPluginImport: (file) => void handleUnifiedPluginImport(file),
      onJanusAiOperate: (action, enabled) => void janusAiController.operate(action, enabled),
      onJanusAiService: (action) => void janusAiController.serviceAction(action),
      onJanusAiSaveConfig: (config) => void janusAiController.saveConfig(config),
      onJanusAiSetupVenv: () => void janusAiController.setupVenv(),
      onJanusAiInstallDeps: () => void janusAiController.installDeps(),
      onSelectFont: (role, file) => void fontController.selectFont(role, file),
      onRestoreFont: (role) => void fontController.restoreFont(role),
      onModuleToggle: (id, enabled) => void moduleRegistry.toggleModule(id, enabled),
      onModuleRemove: (id) => void moduleRegistry.removeModule(id),
      onCheckUpdate: () => void updaterController.check(true),
      onToggleAutoUpdate: (enabled) => void updaterController.setAutomatic(enabled),
      onApplyUpdate: () => void updaterController.apply(() => savePrefs())
    }
  });

  if (updateProbe) {
    await tauriService.updateHealthy();
    return;
  }

  setupFreeDragging();

  // Idle sleep/wake cycle (keeps new sleeping/wake animations active naturally)
  let sleepTimer = 0;
  const resetSleep = () => {
    window.clearTimeout(sleepTimer);
    if (botEngine.getActivity() === 'sleeping') {
      setMascotActivity(get(chatOpen) ? 'listening' : 'idle');
      reactMascot('happy', 'wake');
    }
    sleepTimer = window.setTimeout(() => {
      if (!get(chatOpen) && !get(aiBusy) && botEngine.getActivity() === 'idle' && !document.hidden) {
        setMascotActivity('sleeping', 'sleep');
      }
    }, 45000);
  };
  document.addEventListener('pointerdown', resetSleep, { passive: true });
  document.addEventListener('keydown', resetSleep);
  resetSleep();

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey && ['p', 's'].includes(e.key.toLowerCase())) || e.key === 'F7') {
      e.preventDefault();
      return;
    }
    if (!tauriService.isNative && e.ctrlKey && e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
      const number = Number(e.code.slice(5));
      const group = get(groups)[number === 0 ? 9 : number - 1];
      if (group && !e.repeat) {
        e.preventDefault();
        void requestCategory(group.name);
        return;
      }
    }
    if (!tauriService.isNative && e.ctrlKey && e.shiftKey && e.code === 'KeyD') {
      e.preventDefault();
      void togglePanel();
      return;
    }
    if (get(radialShown) && e.key === 'Escape' && get(activeModal)) {
      e.preventDefault();
      activeModal.set(null);
      if (get(radialRoute) === 'settings' || get(radialRoute) === 'agent') void showRadial(false);
      return;
    }
    if (handleRadialKeys(e)) return;
    if (e.ctrlKey && e.shiftKey && e.code === 'Space') {
      e.preventDefault();
      void openChat();
      return;
    }
    if (e.key === 'Escape' && get(chatOpen)) {
      e.preventDefault();
      void closeChat();
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (e.shiftKey) void openSearch();
      return;
    }
    if (e.key === 'Escape' && get(searchOpen) && !get(activeModal)) {
      e.preventDefault();
      closeSearch();
      return;
    }
    if (e.key === 'Escape' && !get(activeModal)) {
      void setCompact(!get(compact));
    }
  });

  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // Periodic greeting & hourly AI welcome refresh
  window.setInterval(() => {
    greetingTick.update((n) => n + 1);
    void maybeRequestHourlyWelcome();
  }, 60000);

  // Native desktop window hooks
  let moveTimer = 0;
  if (tauriService.isNative) {
    await tauriService.setAlwaysOnTop(get(prefs).pinned);
    await tauriService.setTracking(get(prefs).assistant);
    await tauriService.listenShortcut(async (id) => {
      if (id === '__open') {
        await togglePanel();
        return;
      }
      if (id === '__chat') {
        await openChat();
        return;
      }
      if (id === '__search') {
        await openSearch();
        return;
      }
      const group = get(groups).find((g) => g.id === id);
      if (group) await requestCategory(group.name);
    });
    await dockWindow(false);
    await refreshRadialSide();
    await tauriService.onMoved((p) => {
      if (isMovingProgrammatically()) return;
      window.clearTimeout(moveTimer);
      moveTimer = window.setTimeout(() => {
        updatePrefs((draft) => {
          draft.lastPosition = { x: p.x, y: p.y };
          if (draft.anchor === 'custom') {
            draft.position = { x: p.x, y: p.y };
          }
        });
        void refreshRadialSide();
      }, 200);
    });
    await tauriService.onScaleChanged(() => refreshRadialScale());
  }

  // AI connection status check
  const agent = await checkAiConnection(get(prefs).geminiModel);
  connectedAgent.set(agent);
  aiStatusMessage.set(
    agent
      ? 'Conectado. Clique no rosto do Janus ou use Ctrl + Shift + Espaço para conversar.'
      : 'Nenhum agente conectado.'
  );
  syncRadialAgentName();
  void maybeRequestHourlyWelcome();
  await configureAppShortcuts();
  botEngine.greet();
  Sound.setup();
  Sound.play('wave');
  void savePrefs();

  await pluginController.init();
  await moduleRegistry.init();
  await fontController.init();
  await janusAiController.init();

  // Restore Supabase session (if configured) and decide initial opening screen
  const sessionUser = await supabaseService.getSession();
  authUser.set(sessionUser);
  supabaseService.onAuthChange((user) => {
    authUser.set(user);
  });

  const currentPrefs = get(prefs);
  if (!currentPrefs.onboardingCompleted) {
    onboardingStage.set('welcome');
  } else if (currentPrefs.authMode === 'supabase' && !sessionUser) {
    onboardingStage.set('welcome');
  } else {
    onboardingStage.set('done');
  }

  if (tauriService.isNative) {
    if (!get(pluginStatus).enabled && get(prefs).hover && get(onboardingStage) === 'done') {
      await setCompact(true);
    }
    await tauriService.showWindow();
  }
  void updaterController.init();
}

void boot().catch(async (e) => {
  notify('Não foi possível iniciar todos os recursos. Reinicie o Janus.', true);
  console.error(e);
  if (tauriService.isNative) {
    try {
      if (!(await tauriService.updateIsProbe())) await tauriService.showWindow();
    } catch {
      /* Preserve hidden updater probes. */
    }
  }
});
