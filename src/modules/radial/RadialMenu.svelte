<script lang="ts">
  import { onDestroy } from 'svelte';
  import { brief, pickerPage } from '../../models/radial-model.mjs';
  import { directText } from '../../models/model.mjs';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import { computeRadialFrame, RADIAL_ICONS, type RadialMode } from './radial';
  import {
    compact,
    connectedAgent,
    pickerState,
    prefs,
    radialAutoSide,
    radialLayout,
    radialPicker,
    radialRoute,
    radialShown,
    reactMascot,
    updatePrefs
  } from '../../app/state';
  import {
    closeCategory,
    enterRadialHover,
    leaveRadialHover,
    pickCategoryItem,
    radialAction,
    syncRadialFrame
  } from '../../app/navigation';

  let hoveredIndex = $state<number | null>(null);
  // Keep expanded Win32 hit-region briefly while closing so petals glide smoothly behind the hub without clipping.
  let closingRegionHold = $state(false);
  let closeHoldTimer = 0;
  let prevMode = $state<RadialMode>('compact');

  let mode = $derived<RadialMode>(
    $radialPicker ? 'picker' : $compact ? 'compact' : $radialRoute !== 'home' ? 'workspace' : 'home'
  );

  let isDark = $derived($prefs.theme === 'dark');

  // Automatically orient fan away from whichever side of the screen the Janus window sits on!
  let leftSide = $derived($radialAutoSide === 'left');

  let pageInfo = $derived(
    $radialPicker ? pickerPage($pickerState.items.length, $pickerState.index) : null
  );

  let visiblePickerItems = $derived(
    $radialPicker && pageInfo
      ? $pickerState.items.slice(pageInfo.start, pageInfo.end).map((item, offset) => ({
          index: pageInfo!.start + offset,
          text: directText(item.text)
        }))
      : []
  );

  let homeSlots = $derived($radialLayout ? $radialLayout.slots : []);

  let petalItems = $derived(
    mode === 'picker'
      ? visiblePickerItems.map((entry) => ({
          key: `pick-${entry.index}`,
          title: brief(entry.text),
          icon: '',
          selected: entry.index === $pickerState.index,
          onClick: () => void pickCategoryItem(entry.index),
          onFocus: () => {
            if (entry.index !== $pickerState.index) {
              pickerState.update((s) => ({ ...s, index: entry.index }));
            }
          }
        }))
      : (mode === 'home' || mode === 'compact') && $radialLayout
        ? homeSlots.map((slot) => ({
            key: slot.action,
            title: slot.action === 'agent' ? ($connectedAgent ? agentLabel($connectedAgent) : 'Agente IA') : slot.label,
            icon: slot.icon,
            selected: false,
            onClick: () => {
              hoveredIndex = null;
              reactMascot('happy', 'navigate');
              void radialAction(slot.action);
            },
            onFocus: undefined
          }))
        : []
  );

  let fanVisible = $derived(mode === 'home' || mode === 'picker');

  let frame = $derived(computeRadialFrame(mode, leftSide, petalItems.length, closingRegionHold));

  // Track home -> compact transitions to keep Win32 hit region alive for 260ms during the fluid fold animation
  $effect(() => {
    const next = mode;
    if (prevMode === 'home' && next === 'compact') {
      window.clearTimeout(closeHoldTimer);
      closingRegionHold = true;
      closeHoldTimer = window.setTimeout(() => {
        closingRegionHold = false;
      }, 270);
    } else if (next !== 'compact') {
      window.clearTimeout(closeHoldTimer);
      closingRegionHold = false;
    }
    prevMode = next;
  });

  // Sync window size & native hit-test polygons reactively whenever geometry changes
  $effect(() => {
    if ($radialShown && $radialLayout) {
      document.documentElement.style.setProperty('--radial-cx', `${frame.geometry.cx}px`);
      document.documentElement.style.setProperty('--radial-cy', `${frame.geometry.cy}px`);
      document.documentElement.style.setProperty('--radial-hub-size', `${frame.geometry.hub}px`);
      for (const [key, color] of Object.entries($radialLayout.palette)) {
        document.documentElement.style.setProperty(`--radial-${key}`, color);
      }
      void syncRadialFrame(frame);
    }
  });

  function handleSurfaceEnter() {
    enterRadialHover();
  }

  function handleSurfaceLeave() {
    hoveredIndex = null;
    leaveRadialHover();
  }

  onDestroy(() => {
    window.clearTimeout(closeHoldTimer);
    hoveredIndex = null;
  });
</script>

{#if $radialShown && $radialLayout}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <section
    id="radial-root"
    class={['radial-surface', fanVisible ? 'fan-open' : 'fan-closed', leftSide ? 'side-left' : 'side-right']}
    data-mode={mode}
    data-side={leftSide ? 'left' : 'right'}
    aria-label={mode === 'compact'
      ? 'Janus circular recolhido'
      : mode === 'picker'
        ? 'Selecionar divergência no menu circular'
        : 'Menu circular do Janus'}
    style={`width:${frame.geometry.width}px;height:${frame.geometry.height}px;`}
    onmouseenter={handleSurfaceEnter}
    onmouseleave={handleSurfaceLeave}
  >
    <!-- Layered SVG petal fan with geometricPrecision anti-aliasing and fluid spring open/close -->
    {#if frame.petals.length > 0 && mode !== 'workspace'}
      <svg
        class="radial-shapes"
        viewBox={`0 0 ${frame.geometry.width} ${frame.geometry.height}`}
        shape-rendering="geometricPrecision"
        aria-hidden="true"
      >
        <defs>
          <filter id="radial-petal-shadow" x="-22%" y="-22%" width="144%" height="148%">
            <feDropShadow
              dx="0"
              dy="4"
              stdDeviation="4.5"
              flood-color={isDark ? '#03080e' : '#152c3d'}
              flood-opacity={isDark ? '0.42' : '0.16'}
            />
          </filter>
          <filter id="radial-petal-shadow-active" x="-24%" y="-24%" width="148%" height="152%">
            <feDropShadow
              dx="0"
              dy="7"
              stdDeviation="6.5"
              flood-color={isDark ? '#03080e' : '#152c3d'}
              flood-opacity={isDark ? '0.56' : '0.26'}
            />
          </filter>
          <linearGradient id="radial-paper-depth" x1="0" y1="0" x2="0.85" y2="1">
            {#if isDark}
              <stop offset="0%" stop-color="#283647" />
              <stop offset="54%" stop-color="#1e2936" />
              <stop offset="100%" stop-color="#17202b" />
            {:else}
              <stop offset="0%" stop-color="#fbfaf4" />
              <stop offset="52%" stop-color={$radialLayout.palette.paper} />
              <stop offset="100%" stop-color="#dde1d8" />
            {/if}
          </linearGradient>
          <linearGradient id="radial-paper-hover" x1="0" y1="0" x2="0.85" y2="1">
            {#if isDark}
              <stop offset="0%" stop-color="#354b62" />
              <stop offset="55%" stop-color="#283b4e" />
              <stop offset="100%" stop-color="#1f2f3f" />
            {:else}
              <stop offset="0%" stop-color="#f3f8fb" />
              <stop offset="55%" stop-color="#ddeaf1" />
              <stop offset="100%" stop-color="#c9dce6" />
            {/if}
          </linearGradient>
          <linearGradient id="radial-rim-gloss" x1="0" y1="0" x2="0" y2="1">
            {#if isDark}
              <stop offset="0%" stop-color="#9ad0f5" stop-opacity="0.44" />
              <stop offset="100%" stop-color="#38526a" stop-opacity="0.35" />
            {:else}
              <stop offset="0%" stop-color="#ffffff" stop-opacity="0.88" />
              <stop offset="100%" stop-color="#5d7b8e" stop-opacity="0.48" />
            {/if}
          </linearGradient>
        </defs>

        {#each frame.petals as petal, index (petalItems[index]?.key ?? index)}
          {@const active = fanVisible && (hoveredIndex === index || Boolean(petalItems[index]?.selected))}
          {@const count = frame.petals.length}
          {@const foldDeg = (leftSide ? -1 : 1) * (14 - index * 3)}
          <g
            class={['radial-sector-group', active && 'active', fanVisible ? 'is-open' : 'is-closed']}
            style={`transform-origin:${frame.geometry.cx}px ${frame.geometry.cy}px;--i:${index};--rev:${Math.max(0, count - 1 - index)};--fold-deg:${foldDeg}deg;`}
          >
            <path
              d={petal.path}
              class={['radial-sector-base', active && 'selected']}
              filter={active ? 'url(#radial-petal-shadow-active)' : 'url(#radial-petal-shadow)'}
            />
            <path d={petal.path} class="radial-sector-bevel" />
          </g>
        {/each}
      </svg>

      {#each frame.petals as petal, index (petalItems[index]?.key ?? index)}
        {@const item = petalItems[index]}
        {@const count = frame.petals.length}
        {@const foldDeg = (leftSide ? -1 : 1) * (14 - index * 3)}
        {#if item}
          <button
            type="button"
            class={['radial-petal', fanVisible ? 'is-open' : 'is-closed', (hoveredIndex === index || item.selected) && 'hovered']}
            data-radial-index={index}
            aria-label={item.title}
            aria-hidden={!fanVisible}
            tabindex={fanVisible ? 0 : -1}
            aria-pressed={mode === 'picker' ? item.selected : undefined}
            style={`left:${petal.x}px;top:${petal.y}px;width:${petal.w}px;height:${petal.h}px;clip-path:${petal.clipPath};transform-origin:${petal.originX}px ${petal.originY}px;--i:${index};--rev:${Math.max(0, count - 1 - index)};--fold-deg:${foldDeg}deg;`}
            onclick={item.onClick}
            onpointerenter={() => {
              if (!fanVisible) return;
              hoveredIndex = index;
              handleSurfaceEnter();
              item.onFocus?.();
            }}
            onpointerleave={() => {
              if (hoveredIndex === index) hoveredIndex = null;
            }}
            onfocus={() => {
              if (!fanVisible) return;
              hoveredIndex = index;
              item.onFocus?.();
            }}
            onblur={() => {
              if (hoveredIndex === index) hoveredIndex = null;
            }}
          >
            <span
              class="radial-petal-copy"
              style={`left:${petal.label[0] - petal.x}px;top:${petal.label[1] - petal.y}px;`}
            >
              {#if item.icon}
                <span class="radial-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
                    {@html RADIAL_ICONS[item.icon] || RADIAL_ICONS.plugins}
                  </svg>
                </span>
              {/if}
              <strong>{item.title}</strong>
            </span>
          </button>
        {/if}
      {/each}
    {/if}

    <!-- Sculpted Circular Hub (hover opens/closes automatically; smooth glow on opening side) -->
    <div
      class={['radial-hub', mode === 'compact' && 'hub-compact', mode === 'home' && 'hub-open', mode === 'workspace' && 'hub-workspace']}
      style={`left:${frame.geometry.cx - frame.geometry.hub}px;top:${frame.geometry.cy - frame.geometry.hub}px;width:${frame.geometry.hub * 2}px;height:${frame.geometry.hub * 2}px;`}
      onmouseenter={handleSurfaceEnter}
    >
      <span class="radial-hub-ring" aria-hidden="true"></span>

      {#if mode === 'workspace'}
        <nav class="radial-workspace-dock" aria-label="Navegação rápida circular">
          <button
            type="button"
            class="radial-dock-btn radial-dock-home"
            title="Voltar ao leque circular"
            aria-label="Voltar ao menu circular"
            onclick={() => void radialAction('home')}
          >
            ← Menu
          </button>
          {#each homeSlots as slot (slot.action)}
            <button
              type="button"
              class={['radial-dock-btn', $radialRoute === slot.action && 'active']}
              title={slot.action === 'agent' ? ($connectedAgent ? agentLabel($connectedAgent) : 'Agente IA') : slot.label}
              aria-label={slot.label}
              aria-current={$radialRoute === slot.action ? 'page' : undefined}
              onclick={() => {
                reactMascot('happy', 'navigate');
                void radialAction(slot.action);
              }}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {@html RADIAL_ICONS[slot.icon] || RADIAL_ICONS.plugins}
              </svg>
            </button>
          {/each}
        </nav>
      {:else if mode === 'picker' && pageInfo}
        <div class="radial-preview">
          <div class="radial-preview-top">
            <button
              type="button"
              class="radial-picker-back"
              aria-label="Voltar"
              onclick={() => void closeCategory()}
            >
              ←
            </button>
            <small>{$pickerState.title}</small>
          </div>

          <p class="radial-full-text" aria-live="polite">
            {$pickerState.items[$pickerState.index]
              ? directText($pickerState.items[$pickerState.index].text)
              : 'Nenhuma opção disponível.'}
          </p>

          <button
            type="button"
            class="radial-confirm"
            disabled={!$pickerState.items.length}
            onclick={() => void pickCategoryItem($pickerState.index)}
          >
            {$prefs.copyMode === 'paste' ? 'Colar' : 'Copiar'} · Enter
          </button>

          <button
            type="button"
            class="radial-guidance-toggle"
            aria-expanded={$prefs.showPickerGuidance}
            onclick={() =>
              updatePrefs((p) => {
                p.showPickerGuidance = !p.showPickerGuidance;
              })}
          >
            {$prefs.showPickerGuidance ? 'Ocultar orientação' : 'Mostrar orientação'}
          </button>

          {#if $prefs.showPickerGuidance}
            <p class="radial-note">{$pickerState.note}</p>
          {/if}

          <div class="radial-pages">
            <button
              type="button"
              aria-label="Página anterior"
              disabled={pageInfo.page === 0}
              onclick={() => pickerState.update((s) => ({ ...s, index: pageInfo!.start - 1 }))}
            >
              ‹
            </button>
            <span>{$pickerState.index + 1}/{$pickerState.items.length} · {pageInfo.page + 1}/{pageInfo.pages}</span>
            <button
              type="button"
              aria-label="Próxima página"
              disabled={pageInfo.page >= pageInfo.pages - 1}
              onclick={() => pickerState.update((s) => ({ ...s, index: pageInfo!.end }))}
            >
              ›
            </button>
          </div>
        </div>
      {/if}
    </div>
  </section>
{/if}
