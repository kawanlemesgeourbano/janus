<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import Button from '../../components/common/Button.svelte';
  import { directText } from '../../models/model.mjs';
  import { activeModal, notify, pickerState, prefs, updatePrefs } from '../../app/state';
  import { closeCategory, pickCategoryItem, resizePickerWindow } from '../../app/navigation';

  let open = $derived($activeModal === 'category-picker' && $pickerState.active);

  function toggleGuidance() {
    updatePrefs((p) => {
      p.showPickerGuidance = !p.showPickerGuidance;
    });
    void resizePickerWindow().catch(() => notify('Não foi possível ajustar o tamanho da janela.', true));
  }

  function handleKeydown(e: KeyboardEvent) {
    const len = $pickerState.items.length;
    if (!len) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      pickerState.update((s) => ({ ...s, index: (s.index + (e.key === 'ArrowDown' ? 1 : -1) + len) % len }));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      pickerState.update((s) => ({ ...s, index: e.key === 'Home' ? 0 : len - 1 }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void pickCategoryItem($pickerState.index);
    }
  }
</script>

<Modal
  {open}
  id="category-picker"
  eyebrow="ESCOLHA A DIVERGÊNCIA"
  title={$pickerState.title}
  closeLabel="Fechar opções"
  maxWidth="420px"
  onclose={() => void closeCategory()}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div onkeydown={handleKeydown} style="display:flex;flex-direction:column;gap:8px;">
    <Button
      variant="chip"
      style="align-self:flex-start;"
      aria-expanded={$prefs.showPickerGuidance}
      onclick={toggleGuidance}
    >
      {$prefs.showPickerGuidance ? 'Ocultar orientações' : 'Mostrar orientações'}
    </Button>

    {#if $prefs.showPickerGuidance}
      <div
        style="max-height:140px;overflow-y:auto;border:1px solid var(--border-card);border-radius:var(--radius-sm);background:#e8ebe4;padding:9px 11px;font-size:11px;line-height:1.6;"
      >
        {#each $pickerState.note.split('\n').filter((l) => l.trim()) as line, i (i)}
          <p style="margin:0 0 6px;">{line}</p>
        {/each}
      </div>
    {/if}

    <p class="small" data-help style="margin:0;">
      ↑ ↓ para escolher · Enter para {$prefs.copyMode === 'paste' ? 'colar' : 'copiar'} · Esc para voltar
    </p>

    <div class="picker-options" role="listbox" aria-label="Opções da divergência">
      {#each $pickerState.items as item, index (item.key)}
        <button
          type="button"
          class="picker-option"
          role="option"
          aria-selected={index === $pickerState.index}
          onfocus={() => pickerState.update((s) => ({ ...s, index }))}
          onclick={() => void pickCategoryItem(index)}
        >
          {directText(item.text)}
        </button>
      {/each}
    </div>
  </div>
</Modal>
