// Layer 1: Navigation, window sizing/docking, compact/responsive transitions, and radial menu coordination.
import { get } from 'svelte/store';
import { tauriService } from '../services/tauri';
import { RadialView, type RadialFrame } from '../modules/radial/radial';
import type { Layout } from '../modules/plugins/plugin-manager';
import { moveSelection, PAGE_SIZE } from '../models/radial-model.mjs';
import { directText } from '../models/model.mjs';
import { agentLabel, pickerAction } from '../models/interaction-model.mjs';
import { Sound } from '../modules/avatar/sound';
import type { PageId, SettingsSection } from './config';
import {
  activeCity,
  activeGuidance,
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
let radialView: RadialView | null = null;
let radialFrame: RadialFrame | null = null;
let radialSizing = Promise.resolve();
let radialTransition = 0;
let radialFolding = false;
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
  return radialFolding;
}

export function syncRadialAgentName() {
  const agent = get(connectedAgent);
  radialView?.setAgentName(agent ? agentLabel(agent) : 'Agente IA');
}

export async function dockWindow(home = true) {
  if (!tauriService.isNative) return;
  const $prefs = get(prefs);
  movingProgrammatically = true;
  try {
    const p = home ? $prefs.position : $prefs.lastPosition;
    await tauriService.dockWindow(home ? $prefs.anchor : p ? 'custom' : $prefs.anchor, p?.x ?? null, p?.y ?? null);
  } finally {
    movingProgrammatically = false;
  }
  if (home) {
    const p = await tauriService.outerPosition();
    updatePrefs((draft) => {
      draft.lastPosition = { x: p.x, y: p.y };
    });
  }
}

export async function sizeRadial(frame: RadialFrame, force = false) {
  const old = radialFrame;
  radialFrame = frame;
  if (rootElement) {
    rootElement.style.width = frame.geometry.width + 'px';
    rootElement.style.height = frame.geometry.height + 'px';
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
          await tauriService.dockWindow(
            !old && $prefs.pinned && $prefs.anchor !== 'custom' ? $prefs.anchor : 'custom',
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
    })
    .catch(() => notify('Não foi possível ajustar o menu circular. Use Plugins+ para desativá-lo.', true));
  await radialSizing;
}

export function refreshRadialScale() {
  if (get(radialShown) && radialFrame) {
    void sizeRadial(radialFrame, true);
  }
}

export async function showRadial(value = false) {
  const wasShown = get(radialShown);
  const wasCompact = get(compact);
  const transition = ++radialTransition;

  if (
    value &&
    wasShown &&
    !wasCompact &&
    !get(radialPicker) &&
    get(radialRoute) === 'home' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    radialFolding = true;
    radialView?.element.classList.add('radial-retract');
    await new Promise((resolve) => setTimeout(resolve, 320));
    if (transition !== radialTransition) return;
  }
  radialFolding = false;
  radialView?.element.classList.remove('radial-retract');

  if (!get(radialLayout) || !radialView) return;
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

  const frame = radialView.main(
    value,
    {
      divergences: get(groups).length,
      parameters: get(activeGuidance).parameters.filter((s) => s.text.trim()).length
    },
    (action) => void radialAction(action)
  );
  await sizeRadial(frame);
  if (wasShown && wasCompact !== value) {
    Sound.play(value ? 'radialClose' : 'radialOpen');
  }
  if (changed) void savePrefs();
}

export async function leaveRadial() {
  if (!get(radialShown)) return;
  ++radialTransition;
  radialFolding = false;
  radialShown.set(false);
  radialPicker.set(false);
  await radialSizing;
  radialFrame = null;
  compact.set(false);
  radialRoute.set('home');
  if (rootElement) {
    rootElement.style.width = '';
    rootElement.style.height = '';
  }
  if (tauriService.isNative) {
    await tauriService.setRadialRegion(null);
    await tauriService.setResizable(true);
    await tauriService.resizeWindow(460, 740, 320, 480);
    await dockWindow(false);
  }
}

export async function radialAction(action: string, section: SettingsSection = 'general') {
  if (!radialView) return;
  if (get(pickerState).active) await closeCategory();
  ++radialTransition;
  radialFolding = false;
  radialView.element.classList.remove('radial-retract');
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

  const frame = radialView.main(
    false,
    {
      divergences: get(groups).length,
      parameters: get(activeGuidance).parameters.filter((s) => s.text.trim()).length
    },
    (name) => void radialAction(name),
    true,
    action
  );
  await sizeRadial(frame);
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
  if (get(radialShown)) await leaveRadial();
  radialView?.destroy();
  radialView = null;
  radialLayout.set(layout);
  if (layout && rootElement) {
    if (get(chatOpen)) await closeChat();
    activeModal.set(null);
    const agent = get(connectedAgent);
    radialView = new RadialView(rootElement, layout, get(prefs).anchor.endsWith('left'), agent ? agentLabel(agent) : 'Agente IA');
    await showRadial(true);
  }
}

export async function rebuildRadialSide() {
  const layout = get(radialLayout);
  if (!layout || !rootElement) return;
  radialView?.destroy();
  const agent = get(connectedAgent);
  radialView = new RadialView(rootElement, layout, get(prefs).anchor.endsWith('left'), agent ? agentLabel(agent) : 'Agente IA');
  if (get(radialRoute) === 'home') await showRadial(get(compact));
  else await radialAction(get(radialRoute));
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
  } else if (target === 'plugins') {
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
  if (get(compact)) {
    await setCompact(false);
  }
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

function paintRadialPicker(focus = false) {
  if (!radialView) return;
  const p = get(pickerState);
  const $prefs = get(prefs);
  const frame = radialView.picker({
    title: p.title,
    items: p.items.map((item) => ({ text: directText(item.text) })),
    index: p.index,
    note: p.note,
    guidance: $prefs.showPickerGuidance,
    copyMode: $prefs.copyMode,
    pick: (index) => void pickCategoryItem(index),
    select: (index) => {
      if (index === get(pickerState).index) return;
      pickerState.update((s) => ({ ...s, index }));
      paintRadialPicker();
    },
    close: () => void closeCategory(),
    toggleGuidance: () => {
      updatePrefs((d) => {
        d.showPickerGuidance = !d.showPickerGuidance;
      });
      paintRadialPicker();
    }
  });
  void sizeRadial(frame);
  if (focus) radialView.focus(p.index % PAGE_SIZE);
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

  if (get(radialLayout) && radialView) {
    radialShown.set(true);
    radialPicker.set(true);
    compact.set(false);
    paintRadialPicker(true);
    await radialSizing;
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
      pickerState.update((s) => ({ ...s, index: moveSelection(s.index, p.items.length, e.key) }));
      paintRadialPicker(true);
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
      radialView?.focus(moveSelection(index, 5, e.key));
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
