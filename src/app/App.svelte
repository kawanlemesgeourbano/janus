<script lang="ts">
  import { onMount } from 'svelte';
  import Header from '../components/layout/Header.svelte';
  import Sidebar from '../components/layout/Sidebar.svelte';
  import Workspace from '../components/layout/Workspace.svelte';
  import ResizeHandles from '../components/layout/ResizeHandles.svelte';
  import Notifications from '../components/feedback/Notifications.svelte';
  import ChatView from '../modules/ai/ChatView.svelte';
  import JanusAiHub from '../modules/janus-ai/JanusAiHub.svelte';
  import RadialMenu from '../modules/radial/RadialMenu.svelte';
  import SettingsModal from '../modules/dialogs/SettingsModal.svelte';
  import ProjectEditorModal from '../modules/dialogs/ProjectEditorModal.svelte';
  import CategoryPickerModal from '../modules/dialogs/CategoryPickerModal.svelte';
  import ShortcutEditorModal from '../modules/dialogs/ShortcutEditorModal.svelte';
  import InfoModals from '../modules/dialogs/InfoModals.svelte';
  import OnboardingFlow from '../modules/onboarding/OnboardingFlow.svelte';
  import type { FontRole } from '../modules/fonts/fonts';
  import { applyActiveThemeModules, installedModules } from '../modules/plugins/registry';
  import { Sound } from '../modules/avatar/sound';
  import {
    activeModal,
    activePage,
    chatOpen,
    compact,
    janusAiStatus,
    maximized,
    onboardingStage,
    pickerState,
    prefs,
    radialRoute,
    radialShown
  } from './state';
  import { bindNavigationRoot, enterRadialHover, leaveRadialHover, setCompact } from './navigation';
  import { tauriService, type JanusAiConfig } from '../services/tauri';

  let {
    onPluginOperate,
    onPluginImport,
    onJanusAiOperate,
    onJanusAiService,
    onJanusAiSaveConfig,
    onJanusAiSetupVenv,
    onJanusAiInstallDeps,
    onSelectFont,
    onRestoreFont,
    onModuleToggle,
    onModuleRemove,
    onCheckUpdate,
    onToggleAutoUpdate,
    onApplyUpdate
  }: {
    onPluginOperate: (action: 'install' | 'toggle' | 'remove', enabled?: boolean) => void;
    onPluginImport: (file: File) => void;
    onJanusAiOperate: (action: 'install' | 'toggle' | 'remove', enabled?: boolean) => void;
    onJanusAiService: (action: 'start' | 'stop' | 'ping') => void;
    onJanusAiSaveConfig: (config: JanusAiConfig) => void;
    onJanusAiSetupVenv: () => void;
    onJanusAiInstallDeps: () => void;
    onSelectFont: (role: FontRole, file: File) => void;
    onRestoreFont: (role: FontRole) => void;
    onModuleToggle: (id: string, enabled: boolean) => void;
    onModuleRemove: (id: string) => void;
    onCheckUpdate: () => void;
    onToggleAutoUpdate: (enabled: boolean) => void;
    onApplyUpdate: () => void;
  } = $props();

  let rootEl: HTMLDivElement | undefined = $state();
  let foldTimer = 0;

  onMount(() => {
    if (rootEl) bindNavigationRoot(rootEl);
    if (!tauriService.isNative) document.body.classList.add('web-mode');
    return () => {
      bindNavigationRoot(null);
      window.clearTimeout(foldTimer);
    };
  });

  // Reactive visual token + theme + font preset + modular theme sync
  $effect(() => {
    document.documentElement.style.setProperty('--opacity', String($prefs.opacity / 100));
    document.documentElement.style.setProperty('--content-opacity', String($prefs.divergenceOpacity / 100));
    document.documentElement.dataset.corners = $prefs.corners;
    document.documentElement.dataset.theme = $prefs.theme;
    document.documentElement.dataset.font = $prefs.fontPreset;
    document.body.classList.toggle('no-help', !$prefs.showHelp);
    Sound.enabled = $prefs.sound;
    applyActiveThemeModules($installedModules, $prefs.sector);
  });

  function handleMouseEnter() {
    window.clearTimeout(foldTimer);
    if ($onboardingStage !== 'done') return;
    if ($radialShown) {
      enterRadialHover();
      return;
    }
    if (tauriService.isNative && $compact && $prefs.hover) {
      void setCompact(false);
    }
  }

  function handleMouseLeave() {
    if ($onboardingStage !== 'done') return;
    if ($radialShown) {
      leaveRadialHover();
      return;
    }
    if (
      tauriService.isNative &&
      $prefs.hover &&
      !$compact &&
      !$chatOpen &&
      !$pickerState.active &&
      !$activeModal &&
      !$maximized
    ) {
      foldTimer = window.setTimeout(() => void setCompact(true), 180);
    }
  }
</script>

<!-- White-key SVG filters for GI logo transparency in light & dark themes -->
<svg width="0" height="0" aria-hidden="true" style="position:absolute;pointer-events:none;">
  <defs>
    <filter id="janus-white-key" color-interpolation-filters="sRGB">
      <feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 -4 -4 -4 0 11.6" />
      <feComposite in2="SourceAlpha" operator="in" />
    </filter>
    <filter id="janus-white-key-dark" color-interpolation-filters="sRGB">
      <feColorMatrix
        type="matrix"
        values="0.55 0 0 0 0.42  0 0.62 0 0 0.56  0 0 0.65 0 0.68  -4 -4 -4 0 11.5"
      />
      <feComposite in2="SourceAlpha" operator="in" />
    </filter>
  </defs>
</svg>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={rootEl}
  class={[
    'app-root',
    $onboardingStage !== 'done' && 'onboarding-active',
    $compact && $onboardingStage === 'done' && 'compact',
    $chatOpen && $onboardingStage === 'done' && 'chatting',
    $prefs.smartTransparency && 'smart-transparency',
    !$prefs.showHelp && 'no-help',
    $radialShown && $onboardingStage === 'done' && 'radial-mode',
    $pickerState.active && $onboardingStage === 'done' && 'picking',
    $activePage === 'plugins' && $onboardingStage === 'done' && 'plugins-open',
    !tauriService.isNative && !$maximized && !($radialShown && $onboardingStage === 'done') && 'web-compact'
  ]}
  data-corners={$prefs.corners}
  data-radial-page={$radialShown && $onboardingStage === 'done' ? $radialRoute : undefined}
  onmouseenter={handleMouseEnter}
  onmouseleave={handleMouseLeave}
>
  <main class="shell">
    <Header />

    {#if $onboardingStage !== 'done'}
      <OnboardingFlow />
    {:else if $chatOpen}
      {#if $janusAiStatus.enabled}
        <JanusAiHub
          onServiceAction={onJanusAiService}
          onSaveConfig={onJanusAiSaveConfig}
          onSetupVenv={onJanusAiSetupVenv}
          onInstallDeps={onJanusAiInstallDeps}
        />
      {:else}
        <ChatView />
      {/if}
    {:else}
      <div class="shell-body">
        <Sidebar />
        <Workspace
          {onPluginOperate}
          {onPluginImport}
          {onJanusAiOperate}
          {onModuleToggle}
          {onModuleRemove}
        />
      </div>
    {/if}

    {#if $onboardingStage === 'done'}
      <RadialMenu />
    {/if}
    <ResizeHandles />
    <Notifications />
  </main>

  <SettingsModal
    {onCheckUpdate}
    {onToggleAutoUpdate}
    {onApplyUpdate}
    {onSelectFont}
    {onRestoreFont}
  />
  <ProjectEditorModal />
  <CategoryPickerModal />
  <ShortcutEditorModal />
  <InfoModals />
</div>

<style>
  .app-root.web-compact {
    max-width: 100%;
    margin: 0 auto;
  }
</style>
