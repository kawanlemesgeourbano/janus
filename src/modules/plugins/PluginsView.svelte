<script lang="ts">
  import Button from '../../components/common/Button.svelte';
  import { fontStatus, pluginStatus, radialLayout, reactMascot } from '../../app/state';
  import { showPage, showRadial } from '../../app/navigation';

  let {
    onPluginOperate,
    onPluginImport,
    onFontOperate
  }: {
    onPluginOperate: (action: 'install' | 'toggle' | 'remove', enabled?: boolean) => void;
    onPluginImport: (file: File) => void;
    onFontOperate: (action: 'install' | 'toggle' | 'remove') => void;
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
</script>

<section id="plugins-page" class="plugins-page" aria-label="Plugins+">
  <div class="plugins-page-top">
    <Button id="plugins-back" variant="primary" style="width:auto;padding:7px 14px;" onclick={handleBack}>
      ← Voltar
    </Button>
    <h2>Plugins</h2>
  </div>

  <div class="plugin-import-bar" style="display:flex;justify-content:flex-end;">
    <label class="plugin-import-button">
      + Adicionar arquivo
      <input
        type="file"
        accept=".json,.janus-plugin.json,application/json"
        aria-label="Adicionar plugin manualmente"
        disabled={$pluginStatus.busy}
        onchange={handleFileChange}
      />
    </label>
  </div>

  <!-- Circular menu plugin card -->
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
        <Button
          variant="ghost"
          disabled={$pluginStatus.busy}
          onclick={() => onPluginOperate('remove')}
        >
          Remover
        </Button>
      {/if}
    </div>
  </article>

  <!-- Fontes plugin card -->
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

  <small class="plugins-footer-note">
    Arquivos JSON de layout compatíveis. A ativação independe do projeto.
  </small>
</section>
