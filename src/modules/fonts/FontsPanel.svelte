<script lang="ts">
  import Card from '../../components/common/Card.svelte';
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
  <h3 style="margin:0 0 4px;font-size:14px;color:var(--accent);">Fontes do Janus</h3>
  <p class="small" style="margin:0 0 10px;">
    Escolha arquivos TTF, OTF, WOFF ou WOFF2 de até 10 MB. As escolhas valem para todos os projetos.
  </p>

  <div style="display:flex;flex-direction:column;gap:10px;">
    {#each roles as role (role)}
      <Card title={FONT_ROLE_LABELS[role]}>
        <small class="small" style="display:block;margin:0 0 6px;">
          {$fontStatus.selectedNames[role] ?? 'Padrão · Segoe UI'}
        </small>
        <p class={`font-sample font-sample-${role}`}>{FONT_ROLE_SAMPLES[role]}</p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;">
          <label class="plugin-import-button">
            Selecionar arquivo
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              aria-label={`Selecionar ${FONT_ROLE_LABELS[role].toLowerCase()}`}
              disabled={$fontStatus.busy || !$fontStatus.enabled}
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
      </Card>
    {/each}
  </div>

  <p class="small" role="status" style="margin-top:10px;">
    {$fontStatus.busy ? 'Aplicando fonte…' : $fontStatus.message}
  </p>
</div>
