<script lang="ts">
  import { onDestroy } from 'svelte';
  import { brief, pickerPage } from '../../models/radial-model.mjs';
  import { directText } from '../../models/model.mjs';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import { computeRadialFrame, RADIAL_ICONS, type RadialMode } from './radial';
  import {
    activeModal,
    compact,
    connectedAgent,
    pickerState,
    prefs,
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

  let mode = $derived<RadialMode>(
    $radialPicker ? 'picker' : $compact ? 'compact' : $radialRoute !== 'home' ? 'workspace' : 'home'
  );

  let leftSide = $derived($prefs.anchor.endsWith('left'));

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
      : mode === 'home' && $radialLayout
        ? $radialLayout.slots.map((slot) => ({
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

  let frame = $derived(computeRadialFrame(mode, leftSide, petalItems.length));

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
    hoveredIndex = null;
  });
</script>

{#if $radialShown && $radialLayout}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <section
    id="radial-root"
    class="radial-surface"
    data-mode={mode}
    aria-label={mode === 'compact'
      ? 'Janus circular recolhido'
      : mode === 'picker'
        ? 'Selecionar divergência no menu circular'
        : 'Menu circular do Janus'}
    style={`width:${frame.geometry.width}px;height:${frame.geometry.height}px;`}
    onmouseenter={handleSurfaceEnter}
    onmouseleave={handleSurfaceLeave}
  >
    <!-- Layered SVG petal fan with sculptural depth and hover elevation -->
    {#if frame.petals.length > 0}
      <svg
        class="radial-shapes"
        viewBox={`0 0 ${frame.geometry.width} ${frame.geometry.height}`}
        aria-hidden="true"
      >
        <defs>
          <filter id="radial-petal-shadow" x="-18%" y="-18%" width="136%" height="142%">
            <feDropShadow dx="0" dy="4" stdDeviation="4.5" flood-color="#152c3d" flood-opacity="0.16" />
          </filter>
          <filter id="radial-petal-shadow-active" x="-20%" y="-20%" width="140%" height="146%">
            <feDropShadow dx="0" dy="7" stdDeviation="6.5" flood-color="#152c3d" flood-opacity="0.25" />
          </filter>
          <linearGradient id="radial-paper-depth" x1="0" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stop-color="#fbfaf4" />
            <stop offset="52%" stop-color={$radialLayout.palette.paper} />
            <stop offset="100%" stop-color="#dde1d8" />
          </linearGradient>
          <linearGradient id="radial-paper-hover" x1="0" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stop-color="#f3f8fb" />
            <stop offset="55%" stop-color="#ddeaf1" />
            <stop offset="100%" stop-color="#c9dce6" />
          </linearGradient>
          <linearGradient id="radial-rim-gloss" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.85" />
            <stop offset="100%" stop-color="#5d7b8e" stop-opacity="0.48" />
          </linearGradient>
        </defs>

        {#each frame.petals as petal, index (petalItems[index]?.key ?? index)}
          {@const active = hoveredIndex === index || Boolean(petalItems[index]?.selected)}
          <g
            class={['radial-sector-group', active && 'active']}
            style={`transform-origin:${frame.geometry.cx}px ${frame.geometry.cy}px;animation-delay:${index * 28}ms;`}
          >
            <path
              d={petal.path}
              class={['radial-sector-base', active && 'selected']}
              filter={active ? 'url(#radial-petal-shadow-active)' : 'url(#radial-petal-shadow)'}
            />
            <path
              d={petal.path}
              class="radial-sector-bevel"
            />
          </g>
        {/each}
      </svg>

      {#each frame.petals as petal, index (petalItems[index]?.key ?? index)}
        {@const item = petalItems[index]}
        {#if item}
          <button
            type="button"
            class={['radial-petal', (hoveredIndex === index || item.selected) && 'hovered']}
            data-radial-index={index}
            aria-label={item.title}
            aria-pressed={mode === 'picker' ? item.selected : undefined}
            style={`left:${petal.x}px;top:${petal.y}px;width:${petal.w}px;height:${petal.h}px;clip-path:${petal.clipPath};transform-origin:${petal.originX}px ${petal.originY}px;animation-delay:${index * 28}ms;`}
            onclick={item.onClick}
            onpointerenter={() => {
              hoveredIndex = index;
              handleSurfaceEnter();
              item.onFocus?.();
            }}
            onpointerleave={() => {
              if (hoveredIndex === index) hoveredIndex = null;
            }}
            onfocus={() => {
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

    <!-- Sculpted Circular Hub (hover opens/closes automatically; no toggle button) -->
    <div
      class={['radial-hub', mode === 'compact' && 'hub-compact', mode === 'home' && 'hub-open']}
      style={`left:${frame.geometry.cx - frame.geometry.hub}px;top:${frame.geometry.cy - frame.geometry.hub}px;width:${frame.geometry.hub * 2}px;height:${frame.geometry.hub * 2}px;`}
      onmouseenter={handleSurfaceEnter}
    >
      <span class="radial-hub-ring" aria-hidden="true"></span>

      {#if mode === 'workspace'}
        <button
          type="button"
          class="radial-home"
          aria-label="Voltar ao menu circular"
          onclick={() => void radialAction('home')}
        >
          ← Voltar
        </button>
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
