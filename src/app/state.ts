// Layer 1: Centralized reactive Svelte stores, persistence, mascot coordination, and domain selectors.
import { writable, derived, get } from 'svelte/store';
import baseCatalog from '../models/catalog.json';
import { categoryGroups, categoryShortcut } from '../models/categories.mjs';
import { parseGuidance, parameterTitles } from '../models/guidance.mjs';
import { findGuidanceNote } from '../models/project-ui.mjs';
import { directText, filterCatalog } from '../models/model.mjs';
import { greeting } from '../models/import-model.mjs';
import { welcomeKey, shortMessage } from '../models/interaction-model.mjs';
import { BotEngine, type BotActivity } from '../modules/avatar/avatar';
import { Sound } from '../modules/avatar/sound';
import type { ChatMessage } from '../modules/ai/ai';
import type { Layout, PluginStatus } from '../modules/plugins/plugin-manager';
import type { FontState } from '../modules/fonts/fonts';
import { INITIAL_JANUS_AI_STATE, type JanusAiState } from '../modules/janus-ai/janus-ai';
import type { UpdaterViewState } from '../services/updater';
import { tauriService, type AgentConfig } from '../services/tauri';
import { supabaseService, type AuthUser } from '../services/supabase';
import {
  DEFAULT_PREFS,
  EMPTY_PROJECT,
  SECTORS,
  STORAGE_PREFS_KEY,
  type ActiveModal,
  type City,
  type CornerMode,
  type Guidance,
  type Item,
  type PageId,
  type Prefs,
  type SectorId,
  type SettingsSection
} from './config';

// Singleton mascot engine shared by MascotCanvas and app actions
export const botEngine = new BotEngine();

// Core persisted state
export const prefs = writable<Prefs>(structuredClone(DEFAULT_PREFS));
export const catalog = writable<City[]>(structuredClone(baseCatalog as City[]));
export const systemName = writable('');

// Auth & onboarding lifecycle
export type OnboardingStage = 'done' | 'welcome' | 'preferences';
export const onboardingStage = writable<OnboardingStage>('done');
export const authUser = writable<AuthUser | null>(null);

// Layout & navigation state
export const activePage = writable<PageId>('divergences');
export const searchOverride = writable(false);
export const compact = writable(false);
export const maximized = writable(false);
export const chatOpen = writable(false);
export const searchOpen = writable(false);
export const query = writable('');
export const categoryFilter = writable('');
export const activeModal = writable<ActiveModal>(null);
export const settingsSection = writable<SettingsSection>('general');

// Divergence field expand/collapse state (keys of collapsed category groups)
export const collapsedGroups = writable<Record<string, boolean>>({});

// Feedback & status stores
export const toastState = writable<{ message: string; error: boolean; visible: boolean }>({
  message: '',
  error: false,
  visible: false
});
export const keyIssues = writable<Record<string, string>>({});
export const shortcutError = writable('');
export const greetingTick = writable(0);

// AI & Chat stores
export const connectedAgent = writable<AgentConfig | null>(null);
export const aiBusy = writable(false);
export const aiStatusMessage = writable('Nenhum agente conectado.');
export const chatHistories = writable<Record<string, ChatMessage[]>>({});

// Plugins, Fonts & Updater stores
export const pluginStatus = writable<PluginStatus>({
  installed: false,
  enabled: false,
  layout: null,
  message: 'Disponível para baixar',
  busy: false
});
export const fontStatus = writable<FontState>({
  installed: false,
  enabled: false,
  busy: false,
  message: 'Disponível para baixar',
  selectedNames: {}
});
export const janusAiStatus = writable<JanusAiState>(structuredClone(INITIAL_JANUS_AI_STATE));
export const updaterStatus = writable<UpdaterViewState>({
  automatic: true,
  ready: false,
  busy: false,
  message: tauriService.isNative ? 'Preparando o atualizador…' : 'Atualizações disponíveis no aplicativo Windows.',
  supported: tauriService.isNative
});

// Radial plugin live state
export const radialLayout = writable<Layout | null>(null);
export const radialShown = writable(false);
export const radialPicker = writable(false);
export const radialRoute = writable('home');
export const radialAutoSide = writable<'left' | 'right'>('right');

// Modal payloads
export const projectEditorMode = writable<{ edit: boolean }>({ edit: false });
export const shortcutEditorTarget = writable<Item | null>(null);
export const guidanceMenuData = writable<{ title: string; text: string }>({ title: '', text: '' });
export const pickerState = writable<{
  active: boolean;
  name: string;
  title: string;
  items: Item[];
  index: number;
  note: string;
}>({
  active: false,
  name: '',
  title: '',
  items: [],
  index: 0,
  note: ''
});

// Memoized guidance cache
const guidanceCache = new Map<string, Guidance>();
export function clearGuidanceCache(cityId?: string) {
  if (cityId) guidanceCache.delete(cityId);
  else guidanceCache.clear();
}

export function getGuidanceForCity(city: City): Guidance {
  if (city.guidance) return city.guidance;
  if (!city.documentText) {
    return { parameters: parameterTitles.map((title: string) => ({ title, text: '' })), notes: {} };
  }
  if (!guidanceCache.has(city.id)) {
    guidanceCache.set(city.id, parseGuidance([city.documentText]));
  }
  return guidanceCache.get(city.id)!;
}

// Derived selectors (fine-grained Svelte reactivity, zero manual DOM diffing)
export const activeCity = derived([catalog, prefs], ([$catalog, $prefs]) => {
  return $catalog.find((c) => c.id === $prefs.city) ?? EMPTY_PROJECT;
});

export const groups = derived(activeCity, ($city) => {
  return categoryGroups($city.items) as { id: string; number: number; name: string; items: Item[] }[];
});

export const categoriesList = derived(activeCity, ($city) => {
  return [...new Set($city.items.map((x) => x.category))];
});

export const filteredItems = derived([activeCity, query, categoryFilter], ([$city, $query, $category]) => {
  return filterCatalog($city.items, $query, $category, [], false) as Item[];
});

export const groupedVisibleDivergences = derived([groups, filteredItems], ([$groups, $filtered]) => {
  const byCategory = new Map<string, Item[]>();
  for (const item of $filtered) {
    const arr = byCategory.get(item.category);
    if (arr) arr.push(item);
    else byCategory.set(item.category, [item]);
  }
  return $groups
    .map((g) => ({ ...g, visibleItems: byCategory.get(g.name) ?? [] }))
    .filter((g) => g.visibleItems.length > 0);
});

export const activeGuidance = derived(activeCity, ($city) => getGuidanceForCity($city));

export const filledParameters = derived(activeGuidance, ($guidance) =>
  $guidance.parameters.filter((section) => section.text.trim().length > 0)
);

export const showMascot = derived([prefs, chatOpen], ([$prefs, $chatOpen]) => $prefs.assistant || $chatOpen);

export const currentGreeting = derived(
  [prefs, systemName, connectedAgent, greetingTick],
  ([$prefs, $systemName, $agent]) => {
    const now = new Date();
    const display = $prefs.name || $systemName;
    const base = greeting(display, now.getHours());
    const cached =
      $prefs.autoGreeting &&
      $agent &&
      $prefs.welcomeCache?.key === welcomeKey($agent, display, now)
        ? $prefs.welcomeCache.text
        : '';
    return {
      title: base.title,
      message: shortMessage(cached || base.message),
      isAi: Boolean(cached)
    };
  }
);

export function getGroupShortcut(categoryName: string): string {
  const $prefs = get(prefs);
  const $groups = get(groups);
  return (
    $prefs.bindings[$prefs.city]?.['category:' + categoryName] ??
    categoryShortcut(
      $groups.findIndex((g) => g.name === categoryName),
      $prefs.prefix
    )
  );
}

export function getCategoryNote(categoryName: string): string {
  return (
    findGuidanceNote(get(activeGuidance).notes, categoryName) ||
    'Este projeto ainda não tem orientações cadastradas para esta divergência. Consulte os critérios do projeto.'
  );
}

// Mascot + Sound coordinated helper (keeps new animations active throughout the UX)
export function reactMascot(emote: string, soundCue?: string) {
  botEngine.triggerEmote(emote);
  if (soundCue) Sound.play(soundCue);
}

export function setMascotActivity(activity: BotActivity, soundCue?: string) {
  if (botEngine.getActivity() !== activity) {
    botEngine.setActivity(activity);
    if (soundCue) Sound.play(soundCue);
  }
}

// Toast notifications
let toastTimer = 0;
export function notify(message: string, error = false) {
  toastState.set({ message, error, visible: true });
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastState.update((s) => ({ ...s, visible: false }));
  }, 4000);
}

// Serialized persistence chain
let saveChain = Promise.resolve();
export function savePrefs(): Promise<void> {
  const snapshot = structuredClone(get(prefs));
  saveChain = saveChain
    .then(async () => {
      if (tauriService.isNative) await tauriService.saveSettings(snapshot);
      else localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(snapshot));
    })
    .catch(() => notify('Não foi possível salvar as preferências nesta pasta.', true));
  return saveChain;
}

export function updatePrefs(mutator: (draft: Prefs) => void, persist = true) {
  prefs.update((current) => {
    mutator(current);
    return { ...current };
  });
  if (persist) void savePrefs();
}

// Corner mode toggle (rounded <-> square)
export function setCornerMode(mode: CornerMode) {
  if (get(prefs).corners === mode) return;
  updatePrefs((p) => {
    p.corners = mode;
  });
  reactMascot('wink', 'toggle');
}

// Theme toggle (light <-> dark)
export function setTheme(mode: Prefs['theme']) {
  if (get(prefs).theme === mode) return;
  updatePrefs((p) => {
    p.theme = mode;
  });
  reactMascot(mode === 'dark' ? 'focused' : 'happy', 'toggle');
}

// Base font preset toggle (jetbrains <-> classic Segoe UI)
export function setFontPreset(preset: Prefs['fontPreset']) {
  if (get(prefs).fontPreset === preset) return;
  updatePrefs((p) => {
    p.fontPreset = preset;
  });
  reactMascot('happy', 'toggle');
}

// Sector selection (persisted for per-sector customization and contextual AI)
export function setSector(sector: Prefs['sector']) {
  if (get(prefs).sector === sector && get(prefs).sectorChosen) return;
  updatePrefs((p) => {
    p.sector = sector;
    p.sectorChosen = true;
  });
  reactMascot(sector ? 'proud' : 'happy', 'toggle');
}

// Auth & onboarding transitions
export function startLocalAccount() {
  const alreadyOnboarded = get(prefs).onboardingCompleted;
  updatePrefs((p) => {
    p.authMode = 'local';
  });
  onboardingStage.set(alreadyOnboarded ? 'done' : 'preferences');
  reactMascot('wave', 'navigate');
}

export function completeSupabaseAuth(user: AuthUser) {
  const alreadyOnboarded = get(prefs).onboardingCompleted;
  authUser.set(user);
  updatePrefs((p) => {
    p.authMode = 'supabase';
    if (!p.name && user.displayName) {
      p.name = user.displayName.slice(0, 100);
    }
    if (
      user.adminSector === 'gerencia' ||
      user.adminSector === 'producao' ||
      user.adminSector === 'controle-qualidade' ||
      user.adminSector === 'atendimento-externo'
    ) {
      p.sector = user.adminSector;
      p.sectorChosen = true;
    }
  });
  onboardingStage.set(alreadyOnboarded ? 'done' : 'preferences');
  reactMascot('celebrate', 'connected');
  notify(`Bem-vindo, ${user.displayName || user.email}!`);
}

export function completeOnboardingPreferences(sector: SectorId) {
  const currentAdminSector = get(authUser)?.adminSector;
  const finalSector = currentAdminSector === 'gerencia' ? 'gerencia' : sector;
  const label = SECTORS.find((s) => s.id === finalSector)?.label ?? '';
  updatePrefs((p) => {
    p.sector = finalSector;
    p.sectorChosen = true;
    p.onboardingCompleted = true;
  });
  onboardingStage.set('done');
  reactMascot('proud', 'proud');
  if (label) {
    notify(`Tudo pronto! Setor: ${label}.`);
  }
}

export function openLoginScreen() {
  activeModal.set(null);
  onboardingStage.set('welcome');
  Sound.play('navigate');
}

export function openPreferencesOnboarding() {
  activeModal.set(null);
  onboardingStage.set('preferences');
  Sound.play('navigate');
}

export async function signOutAccount() {
  await supabaseService.signOut();
  authUser.set(null);
  updatePrefs((p) => {
    p.authMode = '';
  });
  activeModal.set(null);
  onboardingStage.set('welcome');
  reactMascot('wave', 'navigate');
  notify('Você saiu da conta.');
}

// Divergence group expand/collapse controls
export function toggleGroupCollapsed(groupId: string) {
  let nowCollapsed = false;
  collapsedGroups.update((map) => {
    nowCollapsed = !map[groupId];
    return { ...map, [groupId]: nowCollapsed };
  });
  reactMascot(nowCollapsed ? 'wink' : 'curious', nowCollapsed ? 'fold' : 'expand');
}

export function setAllGroupsCollapsed(collapseAll: boolean) {
  const next: Record<string, boolean> = {};
  if (collapseAll) {
    for (const g of get(groups)) next[g.id] = true;
  }
  collapsedGroups.set(next);
  reactMascot(collapseAll ? 'focused' : 'proud', collapseAll ? 'fold' : 'expand');
}

// Clipboard copy/paste with lively mascot & sound feedback
let copyBusy = false;
export async function copyOrPasteText(text: string) {
  if (copyBusy) return;
  copyBusy = true;
  const mode = get(prefs).copyMode;
  try {
    if (tauriService.isNative) {
      if (mode === 'copy') {
        await tauriService.copyText(text);
        notify('Texto copiado para a área de transferência.');
      } else {
        const pasted = await tauriService.pasteText(text);
        notify(pasted ? 'Texto colado.' : 'Texto copiado. Use Ctrl + V no campo desejado.');
      }
    } else {
      await navigator.clipboard.writeText(text);
      notify('Texto copiado. Cole no campo desejado.');
    }
    reactMascot(Math.random() > 0.45 ? 'proud' : 'celebrate', 'finish');
  } catch {
    notify('Não foi possível copiar. Tente novamente.', true);
    reactMascot('glitch', 'glitch');
  } finally {
    copyBusy = false;
  }
}

export async function chooseDivergenceItem(item: Item) {
  await copyOrPasteText(directText(item.text));
}

// Global shortcuts configuration
let keyChain = Promise.resolve();
export async function configureAppShortcuts() {
  const $prefs = get(prefs);
  const $groups = get(groups);
  const activeCityId = $prefs.city;
  const bindings = [
    { id: '__open', shortcut: 'Control+Shift+D' },
    { id: '__chat', shortcut: 'Control+Shift+Space' },
    { id: '__search', shortcut: 'Control+Shift+F' },
    ...$groups.map((g) => ({ id: g.id, shortcut: getGroupShortcut(g.name) }))
  ];
  const enabled = $prefs.shortcuts;

  keyChain = keyChain
    .then(async () => {
      if (!tauriService.isNative) return;
      const issues = await tauriService.configureShortcuts(bindings, enabled);
      if (get(prefs).city !== activeCityId) return;
      keyIssues.set(Object.fromEntries(issues.map((i) => [i.id, i.message])));
      const special = issues
        .filter((i) => i.id.startsWith('__'))
        .map(
          (i) =>
            `${
              i.id === '__chat'
                ? 'Chat (Ctrl + Shift + Espaço)'
                : i.id === '__search'
                  ? 'Pesquisa (Ctrl + Shift + F)'
                  : 'Painel (Ctrl + Shift + D)'
            }: ${i.message}`
        )
        .join(' · ');
      shortcutError.set(
        issues.length
          ? special || `${issues.length} atalho(s) de categoria indisponível(is). Troque os destacados nos grupos.`
          : ''
      );
    })
    .catch((e) => {
      keyIssues.set(Object.fromEntries(bindings.map((b) => [b.id, 'Não foi possível ativar'])));
      shortcutError.set(String(e));
    });
  await keyChain;
}
