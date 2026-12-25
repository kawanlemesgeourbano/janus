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
  import { dockWindow, enterRadialHover, leaveRadialHover, setCompact, toggleMaximize } from '../../app/navigation';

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
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="topbar-left" onmouseenter={enterRadialHover} onmouseleave={leaveRadialHover}>
    {#if $showMascot}
      <MascotCanvas />
    {/if}
  </div>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="brand"
    title={$prefs.showHelp ? 'Clique para reproduzir · dois cliques no cabeçalho para ajustar' : undefined}
    onmouseenter={enterRadialHover}
    onmouseleave={leaveRadialHover}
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

  <div
    class="window-actions"
    role="toolbar"
    aria-label="Controles da janela"
    onmouseenter={enterRadialHover}
    onmouseleave={leaveRadialHover}
  >
    <Button
      id="pin"
      variant="icon"
      class="win-ctrl win-pin"
      selected={$prefs.pinned}
      aria-pressed={$prefs.pinned}
      aria-label={$prefs.pinned ? 'Desafixar janela do topo' : 'Fixar janela sobre outras'}
      title={$prefs.showHelp ? ($prefs.pinned ? 'Fixado no topo · clique para soltar' : 'Fixar sobre outras janelas') : undefined}
      onclick={() => void togglePin()}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill={$prefs.pinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m9 3 6 0-1 6 4 4v2H6v-2l4-4-1-6Z" />
        <path d="M12 15v6" fill="none" />
      </svg>
    </Button>

    <span class="chrome-divider" aria-hidden="true"></span>

    <div class="os-window-controls">
      {#if $compact && !$chatOpen}
        <Button
          id="expand"
          variant="icon"
          class="win-ctrl"
          aria-label="Expandir painel"
          title={$prefs.showHelp ? 'Expandir painel' : undefined}
          onclick={() => void setCompact(false)}
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M7 17 17 7M9 7h8v8" />
          </svg>
        </Button>
      {:else if !$radialShown}
        {#if !$chatOpen}
          <Button
            id="collapse"
            variant="icon"
            class="win-ctrl"
            aria-label="Recolher ou minimizar painel"
            title={$prefs.showHelp ? 'Recolher painel' : undefined}
            onclick={handleCollapse}
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M5 12h14" />
            </svg>
          </Button>
        {/if}

        <Button
          id="maximize"
          variant="icon"
          class="win-ctrl"
          aria-label={$maximized ? 'Restaurar tamanho da janela' : 'Maximizar janela'}
          title={$prefs.showHelp ? ($maximized ? 'Restaurar tamanho' : 'Maximizar janela') : undefined}
          onclick={() => void toggleMaximize()}
        >
          {#if $maximized}
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="8" width="11" height="11" rx="1.2" />
              <path d="M9 8V5.2A1.2 1.2 0 0 1 10.2 4H18.8A1.2 1.2 0 0 1 20 5.2V13.8A1.2 1.2 0 0 1 18.8 15H15" />
            </svg>
          {:else}
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true">
              <rect x="4.5" y="4.5" width="15" height="15" rx="1.2" />
            </svg>
          {/if}
        </Button>
      {/if}

      <Button
        id="close"
        variant="icon"
        class="win-ctrl win-close"
        aria-label="Fechar Janus"
        title={$prefs.showHelp ? 'Fechar Janus' : undefined}
        onclick={handleClose}
      >
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6 18 18M18 6 6 18" />
        </svg>
      </Button>
    </div>
  </div>
</header>
