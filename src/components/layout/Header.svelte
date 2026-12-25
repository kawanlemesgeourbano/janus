<script lang="ts">
  import { onMount } from 'svelte';
  import MascotCanvas from '../../modules/avatar/MascotCanvas.svelte';
  import { setupLogo } from '../../modules/avatar/logo';
  import { Sound } from '../../modules/avatar/sound';
  import Button from '../common/Button.svelte';
  import { tauriService } from '../../services/tauri';
  import {
    chatOpen,
    compact,
    maximized,
    notify,
    prefs,
    radialShown,
    reactMascot,
    savePrefs,
    showMascot,
    updatePrefs
  } from '../../app/state';
  import { dockWindow, setCompact, toggleMaximize } from '../../app/navigation';

  let logoCanvas: HTMLCanvasElement | undefined = $state();
  let lastHeaderPress = { time: 0, x: 0, y: 0 };

  onMount(() => {
    if (logoCanvas) {
      void setupLogo(logoCanvas).catch(() => notify('Não foi possível carregar a animação.', true));
    }
  });

  function handleHeaderPointerDown(e: PointerEvent) {
    if (!tauriService.isNative || e.button !== 0 || (e.target as HTMLElement).closest('button,.brand')) return;
    const now = performance.now();
    const doubleClick =
      now - lastHeaderPress.time < 400 && Math.hypot(e.screenX - lastHeaderPress.x, e.screenY - lastHeaderPress.y) < 6;
    lastHeaderPress = { time: now, x: e.screenX, y: e.screenY };
    if (doubleClick) {
      lastHeaderPress.time = 0;
      void dockWindow(true);
    } else {
      void tauriService.startDragging();
    }
  }

  function handleHeaderDblClick(e: MouseEvent) {
    if (!tauriService.isNative && !(e.target as HTMLElement).closest('button')) {
      void toggleMaximize();
    }
  }

  function handleLogoKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      logoCanvas?.click();
      reactMascot('happy', 'wave');
    }
  }

  async function togglePin() {
    const nextPinned = !$prefs.pinned;
    updatePrefs((p) => {
      p.pinned = nextPinned;
    });
    reactMascot('wink', nextPinned ? 'pin' : 'unpin');
    try {
      if (tauriService.isNative) {
        await tauriService.setAlwaysOnTop(nextPinned);
        if ($radialShown && nextPinned) await dockWindow(true);
      }
    } catch {
      notify('Não foi possível fixar o painel.', true);
    }
  }

  function handleCollapse() {
    if ($radialShown && tauriService.isNative) {
      void tauriService.minimizeWindow();
    } else {
      void setCompact(true);
    }
  }

  function handleClose() {
    if (tauriService.isNative) {
      void savePrefs().then(() => tauriService.closeWindow());
    } else {
      notify('No aplicativo Windows, este botão encerra o Janus.');
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<header
  class="topbar"
  class:mascot-hidden={!$showMascot}
  id="dragbar"
  onpointerdown={handleHeaderPointerDown}
  ondblclick={handleHeaderDblClick}
>
  <div class="topbar-left">
    {#if $showMascot}
      <MascotCanvas />
    {/if}
  </div>

  <div
    class="brand"
    title={$prefs.showHelp ? 'Clique para reproduzir · dois cliques no cabeçalho para ajustar' : undefined}
  >
    <canvas
      bind:this={logoCanvas}
      id="logo"
      role="img"
      aria-label="Janus animado"
      tabindex="0"
      onclick={() => reactMascot('wave', 'greet')}
      onkeydown={handleLogoKeydown}
    ></canvas>
  </div>

  <div class="window-actions">
    {#if $compact && !$chatOpen}
      <Button
        id="expand"
        variant="icon"
        aria-label="Expandir painel"
        title={$prefs.showHelp ? 'Expandir painel' : undefined}
        onclick={() => void setCompact(false)}
      >
        ↗
      </Button>
    {:else if !$radialShown}
      <Button
        id="maximize"
        variant="icon"
        aria-label={$maximized ? 'Restaurar tamanho do painel' : 'Aumentar tamanho do painel'}
        title={$prefs.showHelp ? ($maximized ? 'Restaurar tamanho' : 'Aumentar janela') : undefined}
        onclick={() => void toggleMaximize()}
      >
        {#if $maximized}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <rect x="4" y="8" width="11" height="11" rx="1.5" />
            <path d="M9 8V5.5A1.5 1.5 0 0 1 10.5 4H18.5A1.5 1.5 0 0 1 20 5.5V13.5A1.5 1.5 0 0 1 18.5 15H15" />
          </svg>
        {:else}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="1.5" />
          </svg>
        {/if}
      </Button>
    {/if}

    {#if !$compact}
      <Button
        id="pin"
        variant="icon"
        class="pin-icon"
        selected={$prefs.pinned}
        aria-pressed={$prefs.pinned}
        aria-label="Fixar sobre outras janelas"
        title={$prefs.showHelp ? 'Fixar sobre outras janelas' : undefined}
        onclick={() => void togglePin()}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9 3 6 0-1 6 4 4v2H6v-2l4-4-1-6Z M12 15v7" />
        </svg>
      </Button>
    {/if}

    {#if !$compact && !$chatOpen}
      <Button
        id="collapse"
        variant="icon"
        aria-label={$radialShown ? 'Minimizar Janus' : 'Recolher painel'}
        title={$prefs.showHelp ? ($radialShown ? 'Minimizar Janus' : 'Recolher painel') : undefined}
        onclick={handleCollapse}
      >
        −
      </Button>
    {/if}

    <Button
      id="close"
      variant="icon"
      aria-label="Fechar Janus"
      title={$prefs.showHelp ? 'Fechar Janus' : undefined}
      onclick={handleClose}
    >
      ×
    </Button>
  </div>
</header>
