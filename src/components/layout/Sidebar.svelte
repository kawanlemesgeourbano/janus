<script lang="ts">
  import { projectLabel } from '../../models/project-ui.mjs';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import Button from '../common/Button.svelte';
  import { SECTORS, type SectorId } from '../../app/config';
  import {
    activeModal,
    activePage,
    catalog,
    configureAppShortcuts,
    connectedAgent,
    filledParameters,
    groups,
    prefs,
    projectEditorMode,
    reactMascot,
    setSector,
    updatePrefs
  } from '../../app/state';
  import { openSettings, resetProjectFilters, showPage } from '../../app/navigation';
  import { Sound } from '../../modules/avatar/sound';
  import { activePluginPanels } from '../../modules/plugins/registry';

  function handleCityChange(e: Event) {
    const id = (e.currentTarget as HTMLSelectElement).value;
    updatePrefs((p) => {
      p.city = id;
    });
    resetProjectFilters();
    reactMascot('scanning', 'scan');
    void configureAppShortcuts();
  }

  function handleSectorChange(e: Event) {
    setSector((e.currentTarget as HTMLSelectElement).value as SectorId);
  }

  function openProjectModal(edit: boolean) {
    projectEditorMode.set({ edit });
    activeModal.set('project-editor');
    reactMascot('curious', 'open');
  }
</script>

<aside class="sidebar" aria-label="Navegação lateral do Janus">
  <div>
    <div class="city-row">
      <label class="field-label" style="margin:0" for="sidebar-city">PROJETO ATIVO</label>
      <button
        type="button"
        class="local"
        title={$prefs.showHelp
          ? $connectedAgent
            ? `${$connectedAgent.provider} · ${$connectedAgent.model}`
            : 'Configurar agente IA'
          : undefined}
        onclick={() => openSettings('agent')}
      >
        <i></i>
        <span>{$connectedAgent ? agentLabel($connectedAgent) : 'Local'}</span>
      </button>
    </div>

    <div class="city-select">
      <div class="project-select-wrap">
        <select
          id="sidebar-city"
          aria-label="Projeto ativo"
          value={$prefs.city}
          disabled={!$catalog.length}
          onchange={handleCityChange}
        >
          {#if !$catalog.length}
            <option value="">Nenhum projeto cadastrado</option>
          {:else}
            {#each $catalog as item (item.id)}
              <option value={item.id}>{projectLabel(item.name)}</option>
            {/each}
          {/if}
        </select>
        <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg>
      </div>
      <Button
        variant="secondary"
        style="padding:0;width:32px;flex-shrink:0;"
        disabled={!$catalog.length}
        aria-label="Editar projeto ativo"
        title={$prefs.showHelp ? 'Editar projeto ativo' : undefined}
        onclick={() => openProjectModal(true)}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="m15 4 5 5M4 20l4-1L20 7a2 2 0 0 0-5-5L3 14l-1 6z" />
        </svg>
      </Button>
      <Button
        variant="secondary"
        style="padding:0;width:32px;flex-shrink:0;font-size:18px;"
        aria-label="Adicionar projeto ou importar PDF"
        title={$prefs.showHelp ? 'Adicionar projeto ou importar PDF' : undefined}
        onclick={() => openProjectModal(false)}
      >
        +
      </Button>
    </div>
  </div>

  <div>
    <label class="field-label" style="margin:0 0 6px" for="sidebar-sector">SETOR</label>
    <div class="project-select-wrap">
      <select
        id="sidebar-sector"
        aria-label="Setor de atuação"
        value={$prefs.sector}
        onchange={handleSectorChange}
      >
        <option value="">Selecionar setor…</option>
        {#each SECTORS as sector (sector.id)}
          <option value={sector.id}>{sector.label}</option>
        {/each}
      </select>
      <svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg>
    </div>
  </div>

  <nav class="sidebar-nav" aria-label="Menus do projeto">
    {#if $prefs.showDivergences}
      <button
        type="button"
        class={['sidebar-nav-btn', $activePage === 'divergences' && 'active']}
        onclick={() => {
          Sound.play('navigate');
          showPage('divergences');
        }}
      >
        <span>Divergências</span>
        <span class="pill-count">{$groups.length}</span>
      </button>
    {/if}

    {#if $prefs.showParameters}
      <button
        type="button"
        class={['sidebar-nav-btn', $activePage === 'parameters' && 'active']}
        onclick={() => showPage('parameters')}
      >
        <span>Parâmetros</span>
        <span class="pill-count">{$filledParameters.length}</span>
      </button>
    {/if}

    {#each $activePluginPanels as panel (panel.id)}
      <button
        type="button"
        class={['sidebar-nav-btn', $activePage === `module:${panel.id}` && 'active']}
        onclick={() => showPage(`module:${panel.id}`)}
      >
        <span>{panel.tabLabel}</span>
        <span class="pill-count">{panel.items.length}</span>
      </button>
    {/each}

    <button
      type="button"
      class={['sidebar-nav-btn', $activePage === 'plugins' && 'active']}
      onclick={() => showPage('plugins')}
    >
      <span>Plugins+</span>
      <span class="pill-count">+</span>
    </button>

    <button type="button" class="sidebar-nav-btn" onclick={() => openSettings('general')}>
      <span>Configurações</span>
    </button>
  </nav>
</aside>
