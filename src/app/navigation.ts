// Layer 1: Navigation, window sizing/docking, compact/responsive transitions, and Svelte RadialMenu coordination.
import { get } from 'svelte/store';
import { tauriService } from '../services/tauri';
import type { RadialFrame } from '../modules/radial/radial';
import type { Layout } from '../modules/plugins/plugin-manager';
import { moveSelection, PAGE_SIZE } from '../models/radial-model.mjs';
import { pickerAction } from '../models/interaction-model.mjs';
import { Sound } from '../modules/avatar/sound';
import type { PageId, SettingsSection } from './config';
import {
  activeCity,
  activeModal,
  activePage,
  aiBusy,
  botEngine,
  categoryFilter,
  chatOpen,
  chooseDivergenceItem,
  compact,
  connectedAgent,
  getCategoryNote,
  groups,
  maximized,
  notify,
  pickerState,
  prefs,
  query,
  radialAutoSide,
  radialLayout,
  radialPicker,
  radialRoute,
  radialShown,
  reactMascot,
  savePrefs,
  searchOpen,
  searchOverride,
  setMascotActivity,
  settingsSection,
  updatePrefs
} from './state';

let rootElement: HTMLElement | null = null;
let lastRadialFrame: RadialFrame | null = null;
let radialSizing = Promise.resolve();
let movingProgrammatically = false;
let chatReturnCompact = false;
let pickerReturnCompact = false;
let pickerReturnRadial = false;
let categoryQueue = Promise.resolve();
let pdfBusyFlag = false;

export function bindNavigationRoot(el: HTMLElement | null) {
  rootElement = el;
}

export function setPdfBusy(busy: boolean) {
  pdfBusyFlag = busy;
}

export function isPdfBusy() {
  return pdfBusyFlag;
}

export function isMovingProgrammatically() {
  return movingProgrammatically;
}

export function isRadialFolding() {
  return false;
}

export function syncRadialAgentName() {
  /* Handled reactively by RadialMenu.svelte via connectedAgent store */
}

export async function refreshRadialSide() {
  if (!tauriService.isNative) {
    const anchor = get(prefs).anchor;
    radialAutoSide.set(anchor.endsWith('left') ? 'left' : 'right');
    return;
  }
  const side = await tauriService.windowSide();
  radialAutoSide.set(side);
}

function slotIndexFromAnchor(anchor: string): 0 | 1 | 2 | null {
  if (anchor === 'slot-1') return 0;
  if (anchor === 'slot-2') return 1;
  if (anchor === 'slot-3') return 2;
  return null;
}

export async function savePositionSlot(index: 0 | 1 | 2) {
  const pos = tauriService.isNative
    ? await tauriService.outerPosition()
    : { x: 120 + index * 240, y: 80 + index * 60 };
  const anchorKey = (`slot-${index + 1}`) as 'slot-1' | 'slot-2' | 'slot-3';
  updatePrefs((draft) => {
    const nextSlots: [
      { x: number; y: number } | null,
      { x: number; y: number } | null,
      { x: number; y: number } | null
    ] = [...draft.positionSlots];
    nextSlots[index] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    draft.positionSlots = nextSlots;
    draft.anchor = anchorKey;
    draft.lastPosition = { x: Math.round(pos.x), y: Math.round(pos.y) };
  });
  notify(`Posição atual salva no Slot ${index + 1}.`);
  reactMascot('happy', 'save');
  await refreshRadialSide();
}

export async function usePositionSlot(index: 0 | 1 | 2) {
  const slotPos = get(prefs).positionSlots[index];
  if (!slotPos) {
    await savePositionSlot(index);
    return;
  }
  const anchorKey = (`slot-${index + 1}`) as 'slot-1' | 'slot-2' | 'slot-3';
  updatePrefs((draft) => {
    draft.anchor = anchorKey;
  });
  await dockWindow(true);
  notify(`Janus movido para o Slot ${index + 1}.`);
  reactMascot('happy', 'navigate');
}

export function clearPositionSlot(index: 0 | 1 | 2) {
  const anchorKey = `slot-${index + 1}`;
  updatePrefs((draft) => {
    const nextSlots: [
      { x: number; y: number } | null,
      { x: number; y: number } | null,
      { x: number; y: number } | null
    ] = [...draft.positionSlots];
    nextSlots[index] = null;
    draft.positionSlots = nextSlots;
    if (draft.anchor === anchorKey) {
      draft.anchor = 'custom';
    }
  });
  notify(`Slot ${index + 1} limpo.`);
}

export async function dockWindow(home = true) {
  if (!tauriService.isNative) {
    await refreshRadialSide();
    return;
  }
  const $prefs = get(prefs);
  const slotIdx = slotIndexFromAnchor($prefs.anchor);

  if (slotIdx !== null) {
    const slotPos = $prefs.positionSlots[slotIdx];
    const targetPos = home ? slotPos : ($prefs.lastPosition ?? slotPos);
    if (!targetPos) {
      await refreshRadialSide();
      return;
    }
    movingProgrammatically = true;
    try {
      await tauriService.dockWindow('custom', targetPos.x, targetPos.y);
    } finally {
      movingProgrammatically = false;
    }
    const p = await tauriService.outerPosition();
    updatePrefs((draft) => {
      draft.lastPosition = { x: p.x, y: p.y };
    });
    await refreshRadialSide();
    return;
  }

  const savedPos = home ? ($prefs.position ?? $prefs.lastPosition) : ($prefs.lastPosition ?? $prefs.position);

  // In default free mode ('custom') with no prior saved coordinates, keep the current/centered window position.
  if ($prefs.anchor === 'custom' && !savedPos) {
    await refreshRadialSide();
    return;
  }

  const targetAnchor = home ? $prefs.anchor : savedPos ? 'custom' : $prefs.anchor;
  movingProgrammatically = true;
  try {
    await tauriService.dockWindow(targetAnchor, savedPos?.x ?? null, savedPos?.y ?? null);
  } finally {
    movingProgrammatically = false;
  }
  if (home) {
    const p = await tauriService.outerPosition();
    updatePrefs((draft) => {
      draft.lastPosition = { x: p.x, y: p.y };
      if (draft.anchor === 'custom') {
        draft.position = { x: p.x, y: p.y };
      }
    });
  }
  await refreshRadialSide();
}

export async function syncRadialFrame(frame: RadialFrame, force = false) {
  const old = lastRadialFrame;
  lastRadialFrame = frame;
  if (rootElement) {
    rootElement.style.setProperty('--radial-width', `${frame.geometry.width}px`);
    rootElement.style.setProperty('--radial-height', `${frame.geometry.height}px`);
  }
  if (!tauriService.isNative) return;
  if (
    !force &&
    old &&
    old.geometry.width === frame.geometry.width &&
    old.geometry.height === frame.geometry.height &&
    JSON.stringify(old.polygons) === JSON.stringify(frame.polygons)
  ) {
    return;
  }
  radialSizing = radialSizing
    .then(async () => {
      const position = await tauriService.outerPosition();
      const scale = window.devicePixelRatio || 1;
      const $prefs = get(prefs);
      movingProgrammatically = true;
      try {
        const resized = !old || old.geometry.width !== frame.geometry.width || old.geometry.height !== frame.geometry.height;
        if (resized) {
          await tauriService.setResizable(false);
          await tauriService.resizeWindow(frame.geometry.width, frame.geometry.height, null, null);
        }
        const x = old ? position.x + (old.geometry.cx - frame.geometry.cx) * scale : ($prefs.lastPosition?.x ?? position.x);
        const y = old ? position.y + (old.geometry.cy - frame.geometry.cy) * scale : ($prefs.lastPosition?.y ?? position.y);
        if (resized) {
          const isCornerOrTop =
            $prefs.anchor === 'top-left' ||
            $prefs.anchor === 'top-right' ||
            $prefs.anchor === 'top-center' ||
            $prefs.anchor === 'bottom-left' ||
            $prefs.anchor === 'bottom-right';
          await tauriService.dockWindow(
            !old && $prefs.pinned && isCornerOrTop ? $prefs.anchor : 'custom',
            Math.round(x),
            Math.round(y)
          );
        }
        await tauriService.setRadialRegion(frame.polygons);
        const p = await tauriService.outerPosition();
        updatePrefs((draft) => {
          draft.lastPosition = { x: p.x, y: p.y };
        });
      } finally {
        movingProgrammatically = false;
      }
      await refreshRadialSide();
    })
    .catch(() => notify('Não foi possível ajustar o menu circular. Use Plugins+ para desativá-lo.', true));
  await radialSizing;
}

export function refreshRadialScale() {
  if (get(radialShown) && lastRadialFrame) {
    void syncRadialFrame(lastRadialFrame, true);
  }
}

export async function showRadial(value = false) {
  if (!get(radialLayout)) return;
  const wasShown = get(radialShown);
  const wasCompact = get(compact);

  radialRoute.set('home');
  activeModal.set(null);
  if (get(chatOpen)) {
    chatOpen.set(false);
    setMascotActivity(get(aiBusy) ? 'thinking' : 'idle');
  }
  const changed = get(prefs).radialCompact !== value;
  if (changed) {
    updatePrefs((p) => {
      p.radialCompact = value;
    }, false);
  }
  compact.set(value);
  radialShown.set(true);
  radialPicker.set(false);

  if (wasShown && wasCompact !== value) {
    Sound.play(value ? 'radialClose' : 'radialOpen');
  }
  void refreshRadialSide();
  if (changed) void savePrefs();
}

let radialHoverTimer = 0;

export function enterRadialHover() {
  window.clearTimeout(radialHoverTimer);
  if (
    get(radialShown) &&
    get(compact) &&
    get(radialRoute) === 'home' &&
    !get(radialPicker) &&
    !get(activeModal)
  ) {
    void showRadial(false);
  }
}

export function leaveRadialHover() {
  window.clearTimeout(radialHoverTimer);
  if (
    get(radialShown) &&
    !get(compact) &&
    get(radialRoute) === 'home' &&
    !get(radialPicker) &&
    !get(activeModal)
  ) {
    radialHoverTimer = window.setTimeout(() => {
      if (
        get(radialShown) &&
        !get(compact) &&
        get(radialRoute) === 'home' &&
        !get(radialPicker) &&
        !get(activeModal)
      ) {
        void showRadial(true);
      }
    }, 220);
  }
}

export async function leaveRadial() {
  window.clearTimeout(radialHoverTimer);
  if (!get(radialShown)) return;
  radialShown.set(false);
  radialPicker.set(false);
  await radialSizing;
  lastRadialFrame = null;
  compact.set(false);
  radialRoute.set('home');
  if (rootElement) {
    rootElement.style.removeProperty('--radial-width');
    rootElement.style.removeProperty('--radial-height');
  }
  if (tauriService.isNative) {
    await tauriService.setRadialRegion(null);
    await tauriService.setResizable(true);
    await tauriService.resizeWindow(460, 740, 320, 480);
    await dockWindow(false);
  }
}

export async function radialAction(action: string, section: SettingsSection = 'general') {
  if (!get(radialLayout)) return;
  if (get(pickerState).active) await closeCategory();
  if (action === 'home') {
    await showRadial(false);
    return;
  }
  activeModal.set(null);
  if (action !== 'agent' && get(chatOpen)) {
    chatOpen.set(false);
    setMascotActivity(get(aiBusy) ? 'thinking' : 'idle');
  }
  radialRoute.set(action);
  compact.set(false);
  radialShown.set(true);
  radialPicker.set(false);

  if (action === 'settings') {
    openSettings(section);
    return;
  }
  if (action === 'agent') {
    if (get(connectedAgent)) await openChat();
    else openSettings('agent');
    return;
  }
  showPage(action === 'parameters' ? 'parameters' : action === 'plugins' ? 'plugins' : 'divergences');
}

export async function changeRadialPlugin(layout: Layout | null) {
  if (get(pickerState).active) await closeCategory();
  if (get(radialShown) && !layout) await leaveRadial();
  radialLayout.set(layout);
  if (layout) {
    if (get(chatOpen)) await closeChat();
    activeModal.set(null);
    // Open expanded so the user immediately sees the functional circular petals
    await showRadial(false);
  }
}

export async function rebuildRadialSide() {
  /* Handled reactively by RadialMenu.svelte via prefs.anchor */
}

export function showPage(page: PageId, override = false) {
  const $prefs = get(prefs);
  let target = page;
  if (target === 'divergences' && !$prefs.showDivergences && !override) {
    target = $prefs.showParameters ? 'parameters' : 'divergences';
  }
  if (target === 'parameters' && !$prefs.showParameters) {
    target = $prefs.showDivergences ? 'divergences' : 'parameters';
  }
  activePage.set(target);
  searchOverride.set(override);
  if (target === 'parameters') {
    reactMascot('idea', 'navigate');
  } else if (target === 'plugins' || target.startsWith('module:')) {
    reactMascot('curious', 'navigate');
  }
}

export function openSettings(section: SettingsSection = 'general') {
  settingsSection.set(section);
  if (get(radialShown) && get(radialRoute) !== 'settings' && get(radialRoute) !== 'agent') {
    void radialAction('settings', section);
    return;
  }
  activeModal.set('settings');
  reactMascot('curious', 'navigate');
}

export async function setCompact(value: boolean) {
  if (get(radialShown) && !get(radialPicker)) {
    await showRadial(value);
    return;
  }
  if (value && get(activeModal)) return;
  const changed = get(compact) !== value;
  compact.set(value);
  if (changed) {
    Sound.play(value ? 'fold' : 'expand');
    if (!value) reactMascot('happy');
  }
  if (tauriService.isNative) {
    if (value) {
      maximized.set(false);
      await tauriService.setResizable(false);
      await tauriService.resizeWindow(300, 88, null, null);
      await dockWindow(true);
    } else {
      await tauriService.setResizable(true);
      await tauriService.resizeWindow(460, 740, 320, 480);
      await dockWindow(true);
    }
  }
}

export async function toggleMaximize() {
  if (get(radialShown)) return;
  if (get(compact)) await setCompact(false);
  if (tauriService.isNative) {
    const nowMax = await tauriService.toggleMaximize();
    maximized.set(nowMax);
    reactMascot(nowMax ? 'proud' : 'happy', nowMax ? 'expand' : 'fold');
  } else {
    maximized.update((m) => {
      const next = !m;
      reactMascot(next ? 'proud' : 'happy', next ? 'expand' : 'fold');
      return next;
    });
  }
}

export function closeSearch() {
  searchOpen.set(false);
  query.set('');
  if (botEngine.getActivity() === 'focused') {
    setMascotActivity(get(chatOpen) ? 'listening' : 'idle');
  }
  showPage(get(activePage), false);
}

export async function openSearch() {
  if (get(radialShown)) await radialAction('divergences');
  if (pdfBusyFlag) return;
  if (get(chatOpen)) await closeChat();
  if (get(pickerState).active) await closeCategory();
  activeModal.set(null);
  if (!get(radialShown)) await setCompact(false);
  showPage('divergences', true);
  searchOpen.set(true);
  setMascotActivity('focused', 'focus');
  if (tauriService.isNative) await tauriService.showAndFocus();
  requestAnimationFrame(() => document.getElementById('search')?.focus());
}

export async function openChat() {
  if (get(radialShown) && get(radialRoute) !== 'agent') {
    await radialAction('agent');
    return;
  }
  if (pdfBusyFlag) {
    notify('Aguarde a leitura do PDF.');
    return;
  }
  if (get(pickerState).active) await closeCategory();
  activeModal.set(null);
  if (get(chatOpen)) {
    if (tauriService.isNative) await tauriService.showAndFocus();
    requestAnimationFrame(() => document.getElementById('ai-question')?.focus());
    return;
  }
  chatReturnCompact = get(compact);
  chatOpen.set(true);
  compact.set(false);
  if (tauriService.isNative) {
    if (!get(radialShown)) {
      await tauriService.setResizable(true);
      await tauriService.resizeWindow(460, 700, 320, 480);
    }
    await tauriService.showAndFocus();
  }
  setMascotActivity(get(aiBusy) ? 'thinking' : 'listening');
  reactMascot('happy', 'question');
  requestAnimationFrame(() => document.getElementById('ai-question')?.focus());
}

export async function closeChat() {
  if (!get(chatOpen)) return;
  chatOpen.set(false);
  setMascotActivity(get(aiBusy) ? 'thinking' : 'idle');
  Sound.play('close');
  if (get(radialShown)) await showRadial(false);
  else await setCompact(chatReturnCompact);
}

export async function togglePanel() {
  if (get(chatOpen)) await closeChat();
  if (get(radialLayout)) {
    if (pdfBusyFlag) {
      notify('Aguarde a leitura do PDF.');
      return;
    }
    if (get(pickerState).active) await closeCategory();
    activeModal.set(null);
    await showRadial(get(radialShown) ? !get(compact) : false);
    if (tauriService.isNative) await tauriService.showAndFocus();
    return;
  }
  if (tauriService.isNative && (await tauriService.isMinimized())) {
    await tauriService.showAndFocus();
    await setCompact(false);
    return;
  }
  if (pdfBusyFlag) {
    notify('Aguarde a leitura do PDF.');
    return;
  }
  if (get(pickerState).active) {
    await closeCategory();
    await setCompact(true);
    return;
  }
  activeModal.set(null);
  await setCompact(!get(compact));
  if (!get(compact) && tauriService.isNative) {
    await tauriService.showAndFocus();
  }
}

export function requestCategory(name: string) {
  categoryQueue = categoryQueue
    .then(() => openCategory(name))
    .catch(() => notify('Não foi possível abrir a divergência.', true));
  return categoryQueue;
}

export async function openCategory(name: string) {
  const current = get(pickerState);
  const action = pickerAction(current.active ? current.name : '', name);
  if (action === 'close') {
    await closeCategory();
    return;
  }
  if (!current.active && get(activeModal) && get(activeModal) !== 'guidance-menu') return;
  if (get(chatOpen)) await closeChat();
  Sound.play('open');
  if (!current.active) {
    pickerReturnCompact = get(compact);
    pickerReturnRadial = get(radialShown);
  }
  const $groups = get(groups);
  const items = get(activeCity).items.filter((i) => i.category === name);
  const title = `${$groups.findIndex((g) => g.name === name) + 1}. ${name}`;
  const note = getCategoryNote(name);

  pickerState.set({ active: true, name, title, items, index: 0, note });

  if (get(radialLayout)) {
    radialShown.set(true);
    radialPicker.set(true);
    compact.set(false);
    if (tauriService.isNative) await tauriService.showAndFocus();
    return;
  }

  activeModal.set('category-picker');
  if (tauriService.isNative) {
    await resizePickerWindow();
    await tauriService.showAndFocus();
  }
}

export async function resizePickerWindow() {
  const p = get(pickerState);
  if (!tauriService.isNative || !p.active) return;
  const h = Math.min(640, 240 + p.items.length * 65 + (get(prefs).showPickerGuidance ? 160 : 0));
  await tauriService.resizeWindow(420, h, null, null);
}

export async function closeCategory() {
  if (get(radialPicker)) {
    pickerState.set({ active: false, name: '', title: '', items: [], index: 0, note: '' });
    radialPicker.set(false);
    if (pickerReturnRadial) await showRadial(pickerReturnCompact);
    else {
      await leaveRadial();
      await setCompact(pickerReturnCompact);
    }
    return;
  }
  activeModal.set(null);
  pickerState.set({ active: false, name: '', title: '', items: [], index: 0, note: '' });
  await setCompact(pickerReturnCompact);
}

export async function pickCategoryItem(index: number) {
  const item = get(pickerState).items[index];
  await closeCategory();
  if (item) await chooseDivergenceItem(item);
}

function focusRadialPetal(index: number) {
  requestAnimationFrame(() => {
    document.querySelector<HTMLButtonElement>(`#radial-root [data-radial-index="${index}"]`)?.focus({
      preventScroll: true
    });
  });
}

export function handleRadialKeys(e: KeyboardEvent): boolean {
  if (
    !get(radialShown) ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    (e.target as HTMLElement).closest('input,textarea,select,[contenteditable]') ||
    get(activeModal)
  ) {
    return false;
  }
  if (get(radialPicker)) {
    const p = get(pickerState);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      e.preventDefault();
      const nextIdx = moveSelection(p.index, p.items.length, e.key);
      pickerState.update((s) => ({ ...s, index: nextIdx }));
      focusRadialPetal(nextIdx % PAGE_SIZE);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      void closeCategory();
      return true;
    }
    if (e.key === 'Enter' && (e.target as HTMLElement).closest('.radial-petal')) {
      e.preventDefault();
      void pickCategoryItem(p.index);
      return true;
    }
  } else {
    if (/^[1-5]$/.test(e.key) && !get(compact) && get(radialRoute) === 'home') {
      e.preventDefault();
      const slot = get(radialLayout)?.slots[Number(e.key) - 1];
      if (slot) void radialAction(slot.action);
      return true;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !get(compact) && get(radialRoute) === 'home') {
      e.preventDefault();
      const index = Number((document.activeElement as HTMLElement)?.dataset.radialIndex ?? -1);
      focusRadialPetal(moveSelection(index, 5, e.key));
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      void showRadial(true);
      return true;
    }
  }
  return false;
}

export function resetProjectFilters() {
  query.set('');
  categoryFilter.set('');
}
