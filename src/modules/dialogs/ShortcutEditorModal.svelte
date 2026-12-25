<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import Button from '../../components/common/Button.svelte';
  import { shortcutFromEvent, shortcutText } from '../../models/import-model.mjs';
  import { canonicalShortcut, categoryShortcut } from '../../models/categories.mjs';
  import {
    activeModal,
    configureAppShortcuts,
    getGroupShortcut,
    groups,
    prefs,
    reactMascot,
    shortcutEditorTarget,
    updatePrefs
  } from '../../app/state';

  let open = $derived($activeModal === 'shortcut-editor' && Boolean($shortcutEditorTarget));
  let pendingShortcut = $state('');
  let keyError = $state('');

  $effect(() => {
    if (open && $shortcutEditorTarget) {
      pendingShortcut = getGroupShortcut($shortcutEditorTarget.category);
      keyError = '';
    }
  });

  function handleCapture(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') return;
    e.preventDefault();
    try {
      const key = shortcutFromEvent(e);
      if (key) {
        pendingShortcut = key;
        keyError = '';
      }
    } catch (err) {
      keyError = (err as Error).message;
    }
  }

  function useDefault() {
    if (!$shortcutEditorTarget) return;
    const idx = $groups.findIndex((g) => g.name === $shortcutEditorTarget!.category);
    pendingShortcut = categoryShortcut(idx, $prefs.prefix);
    keyError = '';
  }

  async function saveShortcut() {
    const target = $shortcutEditorTarget;
    if (!target) return;
    if (
      pendingShortcut &&
      (['Control+Shift+D', 'Control+Shift+Space', 'Control+Shift+F'].includes(canonicalShortcut(pendingShortcut)) ||
        $groups.some(
          (g) =>
            g.name !== target.category &&
            canonicalShortcut(getGroupShortcut(g.name)) === canonicalShortcut(pendingShortcut)
        ))
    ) {
      keyError = 'Esta combinação já está atribuída no Janus. Escolha outra.';
      return;
    }

    updatePrefs((p) => {
      p.bindings[p.city] ??= {};
      p.bindings[p.city]['category:' + target.category] = pendingShortcut;
    });
    await configureAppShortcuts();
    reactMascot('wink', 'toggle');
    activeModal.set(null);
  }
</script>

<Modal
  {open}
  id="shortcut-editor"
  eyebrow="ATALHO DESTA CATEGORIA"
  title={$shortcutEditorTarget?.category || ''}
  closeLabel="Fechar atalho"
  maxWidth="400px"
  onclose={() => activeModal.set(null)}
>
  <label class="field-label" style="margin-top:0;" for="key-capture">PRESSIONE A COMBINAÇÃO DE TECLAS</label>
  <input
    id="key-capture"
    readonly
    style="text-align:center;font-weight:650;"
    placeholder="Ex.: Ctrl + Shift + 1"
    value={pendingShortcut ? shortcutText(pendingShortcut) : 'Sem atalho'}
    onkeydown={handleCapture}
  />
  <p class="small">
    Use Ctrl ou Alt com uma letra, número ou tecla F1–F12. A cópia por botão continua disponível.
  </p>

  <div class="position-buttons">
    <Button variant="secondary" onclick={() => (pendingShortcut = '')}>Sem atalho</Button>
    <Button variant="secondary" onclick={useDefault}>Usar padrão</Button>
  </div>

  {#if keyError}
    <p class="error" role="alert">{keyError}</p>
  {/if}

  <div style="margin-top:14px;">
    <Button variant="primary" onclick={() => void saveShortcut()}>Salvar atalho</Button>
  </div>
</Modal>
