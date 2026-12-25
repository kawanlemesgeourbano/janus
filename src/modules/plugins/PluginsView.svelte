<script lang="ts">
  import Button from '../../components/common/Button.svelte';
  import { fontStatus, pluginStatus, radialLayout, reactMascot } from '../../app/state';
  import { showPage, showRadial } from '../../app/navigation';
  import { installedModules, modulesBusy, modulesMessage } from './registry';

  let {
    onPluginOperate,
    onPluginImport,
    onFontOperate,
    onModuleToggle,
    onModuleRemove
  }: {
    onPluginOperate: (action: 'install' | 'toggle' | 'remove', enabled?: boolean) => void;
    onPluginImport: (file: File) => void;
    onFontOperate: (action: 'install' | 'toggle' | 'remove') => void;
    onModuleToggle: (id: string, enabled: boolean) => void;
    onModuleRemove: (id: string) => void;
  } = $props();

  function handleBack() {
    if ($radialLayout) void showRadial(false);
    else showPage('divergences');
  }

  function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      onPluginImport(file);
      input.value = '';
    }
  }

  function kindLabel(kind: string) {
    if (kind === 'interface.theme') return 'Tema';
    if (kind === 'workspace.panel') return 'Painel';
    return 'Módulo';
  }
</script>

<section id="plugins-page" class="plugins-page" aria-label="Plugins+">
  <div class="plugins-page-top">
    <Button id="plugins-back" variant="primary" style="width:auto;padding:7px 14px;" onclick={handleBack}>
      ← Voltar
    </Button>
    <h2>Plugins</h2>
  </div>

  <div class="plugin-import-bar" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
    <span class="field-label" style="margin:0;">SISTEMA MODULAR</span>
    <label class="plugin-import-button">
      + Inserir plugin (.json)
      <input
        type="file"
        accept=".json,.janus-plugin.json,application/json"
        aria-label="Inserir plugin modular (.json)"
        disabled={$pluginStatus.busy || $modulesBusy}
        onchange={handleFileChange}
      />
    </label>
  </div>

  {#if $modulesMessage}
    <p class="small" role="status" style="margin:0;color:var(--accent);font-weight:600;">{$modulesMessage}</p>
  {/if}

  <!-- Built-in official module: Menu circular -->
  <article class="plugin-list-row">
    <div style="min-width:0;">
      <h3>{$pluginStatus.layout?.name || 'Menu circular'}</h3>
      <p class="plugin-state" role="status">
        {$pluginStatus.busy ? 'Aguarde…' : $pluginStatus.message}
      </p>
    </div>
    <div class="plugin-actions">
      {#if !$pluginStatus.installed}
        <Button
          variant="secondary"
          disabled={$pluginStatus.busy}
          onclick={() => {
            reactMascot('scanning', 'scan');
            onPluginOperate('install');
          }}
        >
          Baixar
        </Button>
      {:else}
        <Button
          variant="secondary"
          role="switch"
          aria-checked={$pluginStatus.enabled}
          disabled={$pluginStatus.busy || (!$pluginStatus.layout && !$pluginStatus.enabled)}
          onclick={() => {
            reactMascot('wink', 'toggle');
            onPluginOperate('toggle', !$pluginStatus.enabled);
          }}
        >
          {$pluginStatus.enabled ? 'Desativar' : 'Ativar'}
        </Button>
        <Button variant="ghost" disabled={$pluginStatus.busy} onclick={() => onPluginOperate('remove')}>
          Remover
        </Button>
      {/if}
    </div>
  </article>

  <!-- Built-in official module: Fontes -->
  <article class="plugin-list-row" id="font-plugin-card">
    <div style="min-width:0;">
      <h3>Fontes</h3>
      <p class="plugin-state" role="status">
        {$fontStatus.busy ? 'Aguarde…' : $fontStatus.message}
      </p>
    </div>
    <div class="plugin-actions">
      {#if !$fontStatus.installed}
        <Button
          variant="secondary"
          aria-label="Baixar plugin Fontes"
          disabled={$fontStatus.busy}
          onclick={() => {
            reactMascot('scanning', 'scan');
            onFontOperate('install');
          }}
        >
          Baixar
        </Button>
      {:else}
        <Button
          variant="secondary"
          role="switch"
          aria-checked={$fontStatus.enabled}
          aria-label={`${$fontStatus.enabled ? 'Desativar' : 'Ativar'} plugin Fontes`}
          disabled={$fontStatus.busy}
          onclick={() => {
            reactMascot('wink', 'toggle');
            onFontOperate('toggle');
          }}
        >
          {$fontStatus.enabled ? 'Desativar' : 'Ativar'}
        </Button>
        <Button
          variant="ghost"
          aria-label="Remover plugin Fontes"
          disabled={$fontStatus.busy}
          onclick={() => onFontOperate('remove')}
        >
          Remover
        </Button>
      {/if}
    </div>
  </article>

  <!-- Custom installed modular plugins -->
  {#if $installedModules.length > 0}
    <span class="field-label" style="margin:6px 0 0;">MÓDULOS INSTALADOS ({$installedModules.length})</span>
    {#each $installedModules as mod (mod.id)}
      <article class="plugin-list-row">
        <div style="min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <h3 style="margin:0;">{mod.manifest.name}</h3>
            <span class="group-count-badge">{kindLabel(mod.manifest.kind)}</span>
          </div>
          <p class="small" style="margin:3px 0 2px;">{mod.manifest.description}</p>
          <p class="plugin-state" role="status">
            {mod.enabled ? 'Ativo' : 'Instalado · desativado'}
          </p>
        </div>
        <div class="plugin-actions">
          <Button
            variant="secondary"
            role="switch"
            aria-checked={mod.enabled}
            disabled={$modulesBusy}
            onclick={() => {
              reactMascot('wink', 'toggle');
              onModuleToggle(mod.id, !mod.enabled);
            }}
          >
            {mod.enabled ? 'Desativar' : 'Ativar'}
          </Button>
          <Button variant="ghost" disabled={$modulesBusy} onclick={() => onModuleRemove(mod.id)}>
            Remover
          </Button>
        </div>
      </article>
    {/each}
  {/if}

  <small class="plugins-footer-note">
    Suporta plugins modulares em JSON: layouts circulares (<code>layout.radial</code>), temas (<code>interface.theme</code>) e painéis personalizados (<code>workspace.panel</code>).
  </small>
</section>
