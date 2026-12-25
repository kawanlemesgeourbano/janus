<script lang="ts">
  import Button from '../../components/common/Button.svelte';
  import { FONT_ROLES } from '../../models/font-model.mjs';
  import { FONT_ROLE_LABELS, FONT_ROLE_SAMPLES, type FontRole } from './fonts';
  import { fontStatus, reactMascot } from '../../app/state';

  let {
    onSelectFont,
    onRestoreFont
  }: {
    onSelectFont: (role: FontRole, file: File) => void;
    onRestoreFont: (role: FontRole) => void;
  } = $props();

  const roles = FONT_ROLES as FontRole[];

  function handlePick(role: FontRole, e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      reactMascot('proud', 'toggle');
      onSelectFont(role, file);
      input.value = '';
    }
  }
</script>

<div class="fonts-panel">
  <p class="small" style="margin:0 0 10px;">
    Substitua individualmente as fontes usando arquivos TTF, OTF, WOFF ou WOFF2 (até 10 MB).
  </p>

  <div style="display:flex;flex-direction:column;gap:8px;">
    {#each roles as role (role)}
      <div class="font-role-card">
        <div class="font-role-head">
          <strong>{FONT_ROLE_LABELS[role]}</strong>
          <small class="small">{$fontStatus.selectedNames[role] ?? 'Padrão do tema'}</small>
        </div>
        <p class={`font-sample font-sample-${role}`}>{FONT_ROLE_SAMPLES[role]}</p>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">
          <label class="plugin-import-button">
            Escolher arquivo
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              aria-label={`Selecionar ${FONT_ROLE_LABELS[role].toLowerCase()}`}
              disabled={$fontStatus.busy}
              onchange={(e) => handlePick(role, e)}
            />
          </label>
          <Button
            variant="secondary"
            aria-label={`Restaurar ${FONT_ROLE_LABELS[role].toLowerCase()}`}
            disabled={$fontStatus.busy || !$fontStatus.selectedNames[role]}
            onclick={() => onRestoreFont(role)}
          >
            Restaurar padrão
          </Button>
        </div>
      </div>
    {/each}
  </div>

  <p class="small" role="status" style="margin:8px 0 0;">
    {$fontStatus.busy ? 'Aplicando fonte…' : $fontStatus.message}
  </p>
</div>

<style>
  .font-role-card {
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    padding: 10px;
    background: var(--surface-card);
  }

  .font-role-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
    flex-wrap: wrap;
  }

  .font-role-head strong {
    font-size: 12px;
    color: var(--ink-primary);
  }
</style>
