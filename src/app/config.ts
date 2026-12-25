// Layer 1: Application configuration, constants, and shared UI types.
import { validProject, mergeProjects } from '../models/project-ui.mjs';
import { welcomeText } from '../models/interaction-model.mjs';

export const APP_VERSION = '2.0a.2';
export const STORAGE_PREFS_KEY = 'janus.preferences';

export type CornerMode = 'rounded' | 'square';
export type ThemeMode = 'light' | 'dark';
export type FontPreset = 'jetbrains' | 'classic';
export type CopyMode = 'copy' | 'paste';
export type AuthMode = '' | 'local' | 'supabase';
export type SectorId = '' | 'producao' | 'controle-qualidade' | 'atendimento-externo' | 'gerencia';

export const FONT_PRESETS: { id: FontPreset; label: string; detail: string; family: string }[] = [
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    detail: 'Fonte técnica monoespaçada (padrão atual).',
    family: "'JetBrains Mono', 'Segoe UI', system-ui, monospace"
  },
  {
    id: 'classic',
    label: 'Clássica (Segoe UI)',
    detail: 'Fonte original limpa do sistema.',
    family: "'Segoe UI', system-ui, sans-serif"
  }
];

export const SELF_SELECTABLE_SECTORS: { id: Exclude<SectorId, '' | 'gerencia'>; label: string }[] = [
  { id: 'controle-qualidade', label: 'Controle de Qualidade' },
  { id: 'producao', label: 'Produção' },
  { id: 'atendimento-externo', label: 'Atendimento Externo' }
];

export const SECTORS: { id: Exclude<SectorId, ''>; label: string }[] = [
  ...SELF_SELECTABLE_SECTORS,
  { id: 'gerencia', label: 'Gerência' }
];
const VALID_SECTORS = new Set<string>(['', ...SECTORS.map((s) => s.id)]);

export type PositionPoint = { x: number; y: number };
export type PositionSlots = [PositionPoint | null, PositionPoint | null, PositionPoint | null];

export type PageId = 'divergences' | 'parameters' | 'plugins' | `module:${string}`;
export type SettingsSection = 'general' | 'appearance' | 'window' | 'shortcuts' | 'agent';
export type ActiveModal =
  | null
  | 'settings'
  | 'about'
  | 'project-editor'
  | 'shortcut-editor'
  | 'category-picker'
  | 'guidance-menu'
  | 'document-guide'
  | 'sector-onboarding';

export type Item = { key: string; category: string; text: string };
export type Guidance = { parameters: { title: string; text: string }[]; notes: Record<string, string> };
export type City = {
  id: string;
  name: string;
  source: string;
  items: Item[];
  documentText?: string;
  guidance?: Guidance;
};

export type Prefs = {
  settingsVersion: number;
  name: string;
  authMode: AuthMode;
  onboardingCompleted: boolean;
  sector: SectorId;
  sectorChosen: boolean;
  theme: ThemeMode;
  fontPreset: FontPreset;
  anchor: string;
  position?: PositionPoint;
  lastPosition?: PositionPoint;
  positionSlots: PositionSlots;
  radialCompact?: boolean;
  geminiModel: string;
  autoGreeting: boolean;
  showHelp: boolean;
  welcomeAttempt?: string;
  welcomeCache?: { key: string; text: string };
  showDivergences: boolean;
  showParameters: boolean;
  showPickerGuidance: boolean;
  smartTransparency: boolean;
  corners: CornerMode;
  customCities: City[];
  bindings: Record<string, Record<string, string>>;
  city: string;
  assistant: boolean;
  sound: boolean;
  pinned: boolean;
  opacity: number;
  divergenceOpacity: number;
  copyMode: CopyMode;
  hover: boolean;
  shortcuts: boolean;
  prefix: string;
};

export const EMPTY_PROJECT: City = { id: '', name: 'Nenhum projeto', source: '', items: [] };

export const DEFAULT_PREFS: Prefs = {
  settingsVersion: 17,
  showHelp: true,
  autoGreeting: true,
  showDivergences: true,
  showParameters: true,
  showPickerGuidance: true,
  name: '',
  authMode: '',
  onboardingCompleted: false,
  sector: '',
  sectorChosen: false,
  theme: 'light',
  fontPreset: 'jetbrains',
  anchor: 'custom',
  positionSlots: [null, null, null],
  smartTransparency: true,
  corners: 'rounded',
  customCities: [],
  bindings: {},
  city: '',
  geminiModel: 'gemini-flash-latest',
  assistant: true,
  sound: true,
  pinned: true,
  opacity: 96,
  divergenceOpacity: 100,
  copyMode: 'paste',
  hover: true,
  shortcuts: true,
  prefix: 'Control+Shift'
};

const VALID_ANCHORS = new Set([
  'custom',
  'top-center',
  'slot-1',
  'slot-2',
  'slot-3',
  'top-right',
  'top-left',
  'bottom-left',
  'bottom-right'
]);

export function sanitizePrefs(saved: unknown, baseCatalog: City[]): { prefs: Prefs; mergedCatalog: City[] } {
  const next: Prefs = structuredClone(DEFAULT_PREFS);
  let mergedCatalog: City[] = structuredClone(baseCatalog);

  if (!saved || typeof saved !== 'object') {
    return { prefs: next, mergedCatalog };
  }
  const s = saved as Partial<Prefs>;

  if (Array.isArray(s.customCities)) {
    next.customCities = s.customCities.filter((c): c is City => validProject(c)).slice(0, 50);
  }
  mergedCatalog = mergeProjects(baseCatalog, next.customCities) as City[];

  if (typeof s.name === 'string') next.name = s.name.slice(0, 100);
  if (s.authMode === 'local' || s.authMode === 'supabase' || s.authMode === '') {
    next.authMode = s.authMode;
  }
  if (typeof s.onboardingCompleted === 'boolean') {
    next.onboardingCompleted = s.onboardingCompleted;
  }
  if (typeof s.sector === 'string' && VALID_SECTORS.has(s.sector)) {
    next.sector = s.sector as SectorId;
  }
  if (typeof s.sectorChosen === 'boolean') {
    next.sectorChosen = s.sectorChosen;
  } else if (next.sector) {
    next.sectorChosen = true;
  }
  if (s.theme === 'light' || s.theme === 'dark') {
    next.theme = s.theme;
  }
  if (s.fontPreset === 'jetbrains' || s.fontPreset === 'classic') {
    next.fontPreset = s.fontPreset;
  }
  if (typeof s.anchor === 'string' && VALID_ANCHORS.has(s.anchor)) {
    next.anchor = s.anchor;
  }
  if (Number.isFinite(s.position?.x) && Number.isFinite(s.position?.y)) next.position = s.position;
  if (Number.isFinite(s.lastPosition?.x) && Number.isFinite(s.lastPosition?.y)) next.lastPosition = s.lastPosition;
  if (Array.isArray(s.positionSlots)) {
    next.positionSlots = [0, 1, 2].map((i) => {
      const slot = s.positionSlots?.[i];
      return slot && Number.isFinite(slot.x) && Number.isFinite(slot.y) ? { x: Math.round(slot.x), y: Math.round(slot.y) } : null;
    }) as PositionSlots;
  }
  if (typeof s.geminiModel === 'string') next.geminiModel = s.geminiModel;
  if (
    s.welcomeCache &&
    typeof s.welcomeCache.key === 'string' &&
    s.welcomeCache.key.length < 1000 &&
    typeof s.welcomeCache.text === 'string' &&
    s.welcomeCache.text.length <= 180
  ) {
    next.welcomeCache = { key: s.welcomeCache.key, text: welcomeText(s.welcomeCache.text) };
  }
  if (typeof s.welcomeAttempt === 'string' && s.welcomeAttempt.length < 1000) next.welcomeAttempt = s.welcomeAttempt;
  if (typeof s.radialCompact === 'boolean') next.radialCompact = s.radialCompact;
  if (s.corners === 'rounded' || s.corners === 'square') next.corners = s.corners;

  if (s.bindings && typeof s.bindings === 'object') {
    for (const c of mergedCatalog) {
      const entries = s.bindings[c.id];
      if (entries && typeof entries === 'object') {
        next.bindings[c.id] = Object.fromEntries(
          Object.entries(entries).filter(
            ([key, value]) =>
              key.startsWith('category:') &&
              c.items.some((i) => 'category:' + i.category === key) &&
              typeof value === 'string' &&
              value.length < 80
          ) as [string, string][]
        );
      }
    }
  }

  for (const k of [
    'assistant',
    'sound',
    'pinned',
    'hover',
    'shortcuts',
    'smartTransparency',
    'showPickerGuidance',
    'showDivergences',
    'showParameters',
    'autoGreeting',
    'showHelp'
  ] as const) {
    if (typeof s[k] === 'boolean') next[k] = s[k];
  }

  if (!s.settingsVersion) next.sound = true;
  if (!s.settingsVersion || s.settingsVersion < 11) next.hover = true;
  if ((!s.settingsVersion || s.settingsVersion < 16) && next.anchor === 'top-right') next.anchor = 'custom';
  if (typeof s.city === 'string' && mergedCatalog.some((c) => c.id === s.city)) next.city = s.city;
  if (typeof s.prefix === 'string' && ['Control+Shift', 'Alt+Shift'].includes(s.prefix)) next.prefix = s.prefix;
  if (Number.isFinite(s.opacity)) next.opacity = Math.max(0, Math.min(100, Number(s.opacity)));
  if (Number.isFinite(s.divergenceOpacity)) {
    next.divergenceOpacity = Math.max(0, Math.min(100, Number(s.divergenceOpacity)));
  }
  if (s.copyMode === 'copy' || s.copyMode === 'paste') next.copyMode = s.copyMode;

  if (!mergedCatalog.some((c) => c.id === next.city)) {
    next.city = mergedCatalog[0]?.id || '';
  }

  return { prefs: next, mergedCatalog };
}
