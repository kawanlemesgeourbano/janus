<script lang="ts">
  import { directText } from '../../models/model.mjs';
  import { shortcutText } from '../../models/import-model.mjs';
  import { guidanceTokens } from '../../models/guidance-format.mjs';
  import { parameterLabel, projectLabel } from '../../models/project-ui.mjs';
  import { agentLabel } from '../../models/interaction-model.mjs';
  import Button from '../common/Button.svelte';
  import PluginsView from '../../modules/plugins/PluginsView.svelte';
  import { activePluginPanels } from '../../modules/plugins/registry';
  import { Sound } from '../../modules/avatar/sound';
  import { tauriService } from '../../services/tauri';
  import { APP_VERSION, type Item } from '../../app/config';
  import {
    activeCity,
    activeModal,
    activePage,
    botEngine,
    catalog,
    categoriesList,
    categoryFilter,
    chatOpen,
    chooseDivergenceItem,
    collapsedGroups,
    configureAppShortcuts,
    connectedAgent,
    copyOrPasteText,
    currentGreeting,
    filledParameters,
    getCategoryNote,
    getGroupShortcut,
    groupedVisibleDivergences,
    groups,
    guidanceMenuData,
    janusAiStatus,
    keyIssues,
    prefs,
    projectEditorMode,
    query,
    radialLayout,
    reactMascot,
    searchOpen,
    searchOverride,
    setAllGroupsCollapsed,
    setMascotActivity,
    shortcutEditorTarget,
    toggleGroupCollapsed,
    updatePrefs
  } from '../../app/state';
  import {
    closeSearch,
    openChat,
    openSettings,
    resetProjectFilters,
    showPage,
    showRadial
  } from '../../app/navigation';

  let {
    onPluginOperate,
    onPluginImport,
    onJanusAiOperate,
    onModuleToggle,
    onModuleRemove
  }: {
    onPluginOperate: (action: 'install' | 'toggle' | 'remove', enabled?: boolean) => void;
    onPluginImport: (file: File) => void;
    onJanusAiOperate: (action: 'install' | 'toggle' | 'remove', enabled?: boolean) => void;
    onModuleToggle: (id: string, enabled: boolean) => void;
    onModuleRemove: (id: string) => void;
  } = $props();

  let allCollapsed = $derived(
    $groupedVisibleDivergences.length > 0 &&
      $groupedVisibleDivergences.every((g) => Boolean($collapsedGroups[g.id]))
  );

  let activeModulePanel = $derived(
    $activePage.startsWith('module:')
      ? $activePluginPanels.find((p) => `module:${p.id}` === $activePage) ?? null
      : null
  );

  let noActiveMenu = $derived(
    !$searchOverride &&
      $activePage !== 'plugins' &&
      !activeModulePanel &&
      !$prefs.showDivergences &&
      !$prefs.showParameters
  );

  function handleCityChange(e: Event) {
    const id = (e.currentTarget as HTMLSelectElement).value;
    updatePrefs((p) => {
      p.city = id;
    });
    resetProjectFilters();
    reactMascot('scanning', 'scan');
    void configureAppShortcuts();
  }

  function handleSearchInput(e: Event) {
    const prev = $query.trim();
    const next = (e.currentTarget as HTMLInputElement).value;
    query.set(next);
    if (next.trim() && !prev) {
      setMascotActivity('focused', 'focus');
    } else if (!next.trim() && prev && botEngine.getActivity() === 'focused') {
      setMascotActivity($chatOpen ? 'listening' : 'idle');
    }
  }

  function handleCategoryFilterChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value;
    categoryFilter.set(val);
    reactMascot(val ? 'focused' : 'happy', val ? 'focus' : 'navigate');
  }

  function toggleCopyMode() {
    updatePrefs((p) => {
      p.copyMode = p.copyMode === 'paste' ? 'copy' : 'paste';
    });
    reactMascot('wink', 'toggle');
  }

  function openProjectModal(edit: boolean) {
    projectEditorMode.set({ edit });
    activeModal.set('project-editor');
    reactMascot('curious', 'open');
  }

  function openShortcutEditor(item: Item) {
    shortcutEditorTarget.set(item);
    activeModal.set('shortcut-editor');
    reactMascot('curious', 'open');
  }

  function openCategoryGuidance(name: string) {
    guidanceMenuData.set({ title: name, text: getCategoryNote(name) });
    activeModal.set('guidance-menu');
    reactMascot('idea', 'idea');
  }

  function openDocumentGuide() {
    activeModal.set('document-guide');
    reactMascot('idea', 'idea');
  }

  function itemPosition(items: Item[], key: string): number {
    return items.findIndex((i) => i.key === key) + 1;
  }
</script>

<section class="workspace">
  {#if $radialLayout}
    <button type="button" id="radial-return" class="radial-return" onclick={() => void showRadial(false)}>
      ← Voltar ao menu circular
    </button>
  {/if}

  <!-- Narrow/Medium project selector, sector selector & tabs (Sidebar hosts these on wide viewports) -->
  {#if $activePage !== 'plugins'}
    <div class="mobile-only-controls">
      <div class="city-row">
        <label class="field-label" style="margin:0" for="city">PROJETO ATIVO</label>
        <button
          type="button"
          id="open-ai"
          class="local"
          title={$prefs.showHelp
            ? $connectedAgent
              ? `${$connectedAgent.provider} · ${$connectedAgent.model}`
              : 'Configurar agente IA'
            : undefined}
          onclick={() => openSettings('agent')}
        >
          <i></i>
          <span id="ai-badge">{$connectedAgent ? agentLabel($connectedAgent) : 'Local'}</span>
        </button>
      </div>

      <div class="city-select">
        <div class="project-select-wrap">
          <select
            id="city"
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
          id="edit-city"
          variant="secondary"
          style="padding:0;width:34px;flex-shrink:0;"
          disabled={!$catalog.length}
          aria-label="Editar projeto ativo"
          title={$prefs.showHelp ? 'Editar projeto ativo' : undefined}
          onclick={() => openProjectModal(true)}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="m15 4 5 5M4 20l4-1L20 7a2 2 0 0 0-5-5L3 14l-1 6z" />
          </svg>
        </Button>
        <Button
          id="add-city"
          variant="secondary"
          style="padding:0;width:34px;flex-shrink:0;font-size:19px;"
          aria-label="Adicionar projeto ou importar PDF"
          title={$prefs.showHelp ? 'Adicionar projeto ou importar PDF' : undefined}
          onclick={() => openProjectModal(false)}
        >
          +
        </Button>
      </div>
    </div>

    <div class="intro">
      <h2 id="greeting">{$currentGreeting.title}</h2>
      <p
        id="day-message"
        title={$prefs.showHelp
          ? $currentGreeting.isAi
            ? 'Recepção criada pelo seu agente IA'
            : 'Recepção local do Janus'
          : undefined}
      >
        {$currentGreeting.message}
      </p>
    </div>

    <nav class="tabs mobile-only-controls" aria-label="Menus do projeto">
      {#if $prefs.showDivergences}
        <button
          id="all"
          type="button"
          class={[$activePage === 'divergences' && 'active']}
          onclick={() => {
            Sound.play('navigate');
            showPage('divergences');
          }}
        >
          Divergências <span id="all-count">{$groups.length}</span>
        </button>
      {/if}
      {#if $prefs.showParameters}
        <button
          id="parameters-tab"
          type="button"
          class={[$activePage === 'parameters' && 'active']}
          onclick={() => showPage('parameters')}
        >
          Parâmetros <span id="parameters-count">{$filledParameters.length}</span>
        </button>
      {/if}
      {#each $activePluginPanels as panel (panel.id)}
        <button
          type="button"
          class={[$activePage === `module:${panel.id}` && 'active']}
          onclick={() => showPage(`module:${panel.id}`)}
        >
          {panel.tabLabel} <span>{panel.items.length}</span>
        </button>
      {/each}
      {#if $janusAiStatus.enabled}
        <button type="button" onclick={() => void openChat()}>
          JanusAI <span>{$janusAiStatus.sidecar.running ? 'ON' : 'Geo'}</span>
        </button>
      {/if}
      <div class="project-tools">
        <button
          id="plugins-tab"
          type="button"
          class="plugins-launch"
          aria-label="Abrir Plugins+"
          onclick={() => showPage('plugins')}
        >
          <span class="plugins-launch-mark" aria-hidden="true">+</span>
          <span>Plugins+</span>
        </button>
        <Button
          id="settings"
          variant="secondary"
          style="padding:0;width:29px;height:29px;"
          aria-label="Abrir configurações"
          title={$prefs.showHelp ? 'Configurações' : undefined}
          onclick={() => openSettings('general')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="m9.7 3-.5 2-1.5.9-2-.5-2.3 4 1.5 1.4v1.8L3.4 14l2.3 4 2-.5 1.5.9.5 2h4.6l.5-2 1.5-.9 2 .5 2.3-4-1.5-1.4v-1.8l1.5-1.4-2.3-4-2 .5-1.5-.9-.5-2z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </Button>
      </div>
    </nav>
  {/if}

  <!-- Page: Divergences -->
  {#if $activePage === 'divergences' && ($prefs.showDivergences || $searchOverride)}
    <section id="divergences-page" class="content-page">
      <div class="radial-div-toolbar" aria-label="Controles de divergências no menu circular">
        <div class="radial-div-row">
          <select
            aria-label="Projeto ativo no menu circular"
            value={$prefs.city}
            disabled={!$catalog.length}
            onchange={handleCityChange}
          >
            {#if !$catalog.length}
              <option value="">Sem projeto</option>
            {:else}
              {#each $catalog as item (item.id)}
                <option value={item.id}>{projectLabel(item.name)}</option>
              {/each}
            {/if}
          </select>
          <button
            type="button"
            class="radial-div-mini-btn"
            aria-label="Adicionar projeto ou importar PDF"
            title="Adicionar projeto"
            onclick={() => openProjectModal(false)}
          >
            +
          </button>
          <button
            type="button"
            class={['radial-div-mini-btn', $prefs.copyMode === 'paste' && 'active']}
            aria-label={$prefs.copyMode === 'paste' ? 'Modo colar ativo' : 'Modo copiar ativo'}
            title={$prefs.copyMode === 'paste' ? 'Colar (Ctrl+V)' : 'Copiar (Ctrl+C)'}
            onclick={toggleCopyMode}
          >
            {$prefs.copyMode === 'paste' ? 'V' : 'C'}
          </button>
          {#if $groupedVisibleDivergences.length > 0}
            <button
              type="button"
              class="radial-div-mini-btn"
              aria-label={allCollapsed ? 'Expandir grupos' : 'Recolher grupos'}
              title={allCollapsed ? 'Expandir grupos' : 'Recolher grupos'}
              onclick={() => setAllGroupsCollapsed(!allCollapsed)}
            >
              {allCollapsed ? '▾' : '▴'}
            </button>
          {/if}
        </div>
        <div class="radial-div-row">
          <input
            type="search"
            placeholder="Filtrar texto…"
            aria-label="Buscar divergências no menu circular"
            autocomplete="off"
            value={$query}
            oninput={handleSearchInput}
          />
          <select
            aria-label="Filtrar categoria no menu circular"
            value={$categoryFilter}
            onchange={handleCategoryFilterChange}
          >
            <option value="">Categorias</option>
            {#each $categoriesList as cat (cat)}
              <option value={cat}>{cat}</option>
            {/each}
          </select>
        </div>
      </div>

      {#if $searchOpen}
        <div class="search-box animate-fade-up" id="search-panel">
          <span aria-hidden="true">⌕</span>
          <input
            id="search"
            type="search"
            placeholder="Buscar por texto ou categoria…"
            aria-label="Buscar divergências"
            autocomplete="off"
            value={$query}
            oninput={handleSearchInput}
          />
          <kbd data-help>Ctrl Shift F</kbd>
          <Button variant="icon" style="width:24px;height:24px;font-size:17px;" aria-label="Fechar pesquisa" onclick={closeSearch}>
            ×
          </Button>
        </div>
      {/if}

      <div class="filter-row">
        <select
          id="category"
          aria-label="Filtrar categoria"
          value={$categoryFilter}
          onchange={handleCategoryFilterChange}
        >
          <option value="">Todas as categorias</option>
          {#each $categoriesList as cat (cat)}
            <option value={cat}>{cat}</option>
          {/each}
        </select>

        <div class="filter-actions">
          {#if $groupedVisibleDivergences.length > 0}
            <button
              type="button"
              class="fold-toggle-btn"
              aria-label={allCollapsed ? 'Expandir todos os campos de divergência' : 'Recolher todos os campos de divergência'}
              title={$prefs.showHelp
                ? allCollapsed
                  ? 'Expandir todos os grupos'
                  : 'Recolher todos os grupos'
                : undefined}
              onclick={() => setAllGroupsCollapsed(!allCollapsed)}
            >
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                {#if allCollapsed}
                  <path d="m4 6 4 4 4-4" />
                {:else}
                  <path d="m4 10 4-4 4 4" />
                {/if}
              </svg>
              <span>{allCollapsed ? 'Expandir' : 'Recolher'}</span>
            </button>
          {/if}

          <button
            id="copy-mode"
            type="button"
            class="copy-mode"
            role="switch"
            aria-checked={$prefs.copyMode === 'paste'}
            aria-label={$prefs.copyMode === 'copy'
              ? 'Apenas copiar. Alternar para colar.'
              : 'Copiar e colar. Alternar para apenas copiar.'}
            title={$prefs.showHelp
              ? $prefs.copyMode === 'copy'
                ? 'Disquete · Apenas copia (Ctrl + C). Clique para colar.'
                : 'Prancheta · Copia e cola automaticamente (Ctrl + V).'
              : undefined}
            onclick={toggleCopyMode}
          >
            <span aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M4 3h13l4 4v14H3V3zM7 3v7h10V3M7 21v-7h10v7" /></svg>
            </span>
            <span aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M8 5H5v17h14V5h-3M9 2h6v6H9zM8 12h8M8 16h8" /></svg>
            </span>
          </button>
        </div>
      </div>

      {#if $activeCity.documentText}
        <button id="city-guide" type="button" class="guide-link" onclick={openDocumentGuide}>
          Ver orientações do PDF
        </button>
      {/if}

      <div id="list" class="list" aria-label="Divergências">
        {#if !$groupedVisibleDivergences.length}
          <p class="empty">
            {$activeCity.items.length
              ? 'Nenhum texto encontrado.'
              : 'Nenhum projeto cadastrado. Use o botão + para criar um projeto ou importar seu PDF.'}
          </p>
        {:else}
          {#each $groupedVisibleDivergences as g (g.id)}
            <section
              class={['divergence-group', !$collapsedGroups[g.id] && 'expanded']}
              aria-label={`${g.number}. ${g.name}`}
            >
              <div class="group-heading">
                <button
                  type="button"
                  class="group-toggle"
                  aria-expanded={!$collapsedGroups[g.id]}
                  onclick={() => toggleGroupCollapsed(g.id)}
                >
                  <svg class="group-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="m4 6 4 4 4-4" />
                  </svg>
                  <h3>{g.number}. {g.name}</h3>
                  <span class="group-count-badge">{g.visibleItems.length}</span>
                </button>

                <button
                  type="button"
                  class={['shortcut-chip', (Boolean($keyIssues[g.id]) || !$prefs.shortcuts) && 'unavailable']}
                  aria-label={`Atalho da categoria ${g.name}`}
                  title={$prefs.showHelp ? $keyIssues[g.id] || 'Alterar atalho desta categoria' : undefined}
                  onclick={() => openShortcutEditor(g.items[0])}
                >
                  {shortcutText(getGroupShortcut(g.name))}
                </button>

                <button
                  type="button"
                  class="guidance-document"
                  aria-label={`Orientações: ${g.number}. ${g.name}`}
                  title={$prefs.showHelp ? 'Ver orientações' : undefined}
                  onclick={() => openCategoryGuidance(g.name)}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6" />
                  </svg>
                </button>
              </div>

              {#if !$collapsedGroups[g.id]}
                <div class="group-items animate-fade-up">
                  {#each g.visibleItems as item (item.key)}
                    <button
                      type="button"
                      class="sub-divergence"
                      aria-label={`${$prefs.copyMode === 'paste' ? 'Colar' : 'Copiar'}: ${directText(item.text)}`}
                      onclick={() => void chooseDivergenceItem(item)}
                    >
                      <span class="sub-number">{g.number}.{itemPosition(g.items, item.key)}</span>
                      <span class="divergence-text">{directText(item.text)}</span>
                      <span class="paste-label">{$prefs.copyMode === 'paste' ? 'Colar' : 'Copiar'}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </section>
          {/each}
        {/if}
      </div>
    </section>
  {/if}

  <!-- Page: Parameters -->
  {#if $activePage === 'parameters' && $prefs.showParameters}
    <section id="parameters-page" class="content-page" aria-label="Parâmetros do projeto">
      <div id="parameters-list" class="parameters-list">
        {#if !$filledParameters.length}
          <p class="empty-parameters">
            Este projeto ainda não tem parâmetros. Use o lápis para cadastrar ou importar um PDF.
          </p>
        {:else}
          {#each $filledParameters as section, index (section.title + index)}
            <details class="parameter-menu" ontoggle={() => reactMascot('idea')}>
              <summary>
                <span class="parameter-number">{String(index + 1).padStart(2, '0')}</span>
                <span>{parameterLabel(section.title)}</span>
              </summary>
              <div class="guidance-text">
                {#each section.text.split('\n').filter((line) => line.trim()) as line, li (li)}
                  <p class="guidance-line">
                    {#each guidanceTokens(line) as token, ti (ti)}
                      {#if token.emphasis}
                        <strong>{token.text}</strong>
                      {:else}
                        {token.text}
                      {/if}
                    {/each}
                  </p>
                {/each}
              </div>
            </details>
          {/each}
        {/if}
      </div>
    </section>
  {/if}

  <!-- Page: Custom Modular Plugin Panel -->
  {#if activeModulePanel}
    <section class="content-page" aria-label={activeModulePanel.name}>
      <div class="parameters-list">
        <p class="small" style="margin:0 0 6px;">{activeModulePanel.description}</p>
        {#each activeModulePanel.items as item, idx (idx)}
          <div class="divergence-group expanded">
            <div class="group-heading" style="grid-template-columns:minmax(0,1fr) auto;">
              <h3 style="padding:2px 4px;">{item.title}</h3>
              {#if item.action !== 'note'}
                <Button variant="chip" onclick={() => void copyOrPasteText(item.text)}>
                  {$prefs.copyMode === 'paste' ? 'Colar' : 'Copiar'}
                </Button>
              {/if}
            </div>
            <div class="guidance-text" style="padding:10px 12px;">
              <p class="guidance-line" style="margin:0;padding:0;border:0;">{item.text}</p>
            </div>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  <!-- Page: Plugins+ -->
  {#if $activePage === 'plugins'}
    <PluginsView {onPluginOperate} {onPluginImport} {onJanusAiOperate} {onModuleToggle} {onModuleRemove} />
  {/if}

  <!-- Fallback: No Active Menu -->
  {#if noActiveMenu}
    <section id="no-active-menu" class="no-active-menu">
      <span aria-hidden="true">☁</span>
      <p>Nenhum menu ativo por aqui...</p>
      <small>Você pode ativar os menus nas configurações.</small>
    </section>
  {/if}

  <!-- Footer -->
  {#if $activePage !== 'plugins'}
    <footer class="app-footer">
      <span id="shortcut-hint" data-help>
        {tauriService.isNative && $prefs.shortcuts
          ? 'Ctrl + Shift + D · abrir / recolher'
          : 'Cópia local · seus dados ficam aqui'}
      </span>
      <img class="gi-logo" src="./gi-logo.jpg" alt="GI Geotecnologia" width="38" height="35" decoding="async" />
      <button
        id="about"
        type="button"
        class="release-button"
        aria-label={`Sobre o Janus ${APP_VERSION}`}
        onclick={() => {
          activeModal.set('about');
          reactMascot('proud', 'navigate');
        }}
      >
        Janus {APP_VERSION}
      </button>
    </footer>
  {/if}
</section>
