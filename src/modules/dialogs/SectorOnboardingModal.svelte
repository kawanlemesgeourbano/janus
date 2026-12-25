<script lang="ts">
  import Modal from '../../components/common/Modal.svelte';
  import Button from '../../components/common/Button.svelte';
  import { SECTORS, type SectorId } from '../../app/config';
  import { activeModal, notify, prefs, reactMascot, updatePrefs } from '../../app/state';

  const SECTOR_DETAILS: Record<Exclude<SectorId, ''>, string> = {
    producao: 'Aplicação ágil de divergências e rotina de cadastramento.',
    'controle-qualidade': 'Conferência técnica, revisão de critérios e parâmetros.',
    'atendimento-externo': 'Apoio operacional a demandas externas e orientações.',
    gerencia: 'Visão consolidada, acompanhamento e padrões da equipe.'
  };

  let open = $derived($activeModal === 'sector-onboarding');
  let selected = $state<SectorId>('');

  $effect(() => {
    if (open) {
      selected = $prefs.sector || 'producao';
    }
  });

  function confirmSelection() {
    if (!selected) return;
    const label = SECTORS.find((s) => s.id === selected)?.label ?? '';
    updatePrefs((p) => {
      p.sector = selected;
      p.sectorChosen = true;
    });
    activeModal.set(null);
    reactMascot('proud', 'proud');
    notify(`Setor definido: ${label}. Você pode alterar depois em Configurações.`);
  }

  function skipForNow() {
    updatePrefs((p) => {
      p.sectorChosen = true;
    });
    activeModal.set(null);
  }
</script>

<Modal
  {open}
  id="sector-onboarding"
  eyebrow="BEM-VINDO AO JANUS"
  title="Qual é o seu setor?"
  closeLabel="Fechar seleção de setor"
  maxWidth="420px"
  onclose={skipForNow}
>
  <p class="small" style="margin:0 0 12px;line-height:1.6;">
    Escolha o setor em que você atua para preparar o Janus e contextualizar o chat. Você poderá alterar essa escolha a
    qualquer momento em <strong>Configurações → Geral</strong>.
  </p>

  <div class="sector-grid" role="radiogroup" aria-label="Escolha seu setor de atuação">
    {#each SECTORS as sector (sector.id)}
      <button
        type="button"
        role="radio"
        aria-checked={selected === sector.id}
        class={['sector-option', selected === sector.id && 'selected']}
        onclick={() => {
          selected = sector.id;
        }}
      >
        <span class="sector-option-head">
          <strong>{sector.label}</strong>
          <span class="sector-dot" aria-hidden="true"></span>
        </span>
        <small>{SECTOR_DETAILS[sector.id]}</small>
      </button>
    {/each}
  </div>

  <div class="sector-actions">
    <Button variant="primary" disabled={!selected} onclick={confirmSelection}>Confirmar setor</Button>
    <Button variant="ghost" style="width:100%;" onclick={skipForNow}>Definir depois</Button>
  </div>
</Modal>

<style>
  .sector-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
    margin-bottom: 14px;
  }

  .sector-option {
    width: 100%;
    text-align: left;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1.5px solid var(--border-card);
    background: var(--surface-card);
    display: flex;
    flex-direction: column;
    gap: 3px;
    transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease;
  }

  .sector-option:hover {
    border-color: var(--border-accent);
    background: var(--surface-card-strong);
  }

  .sector-option.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
    box-shadow: 0 2px 8px rgba(48, 83, 107, 0.12);
  }

  .sector-option-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .sector-option strong {
    font-size: 12px;
    color: var(--ink-primary);
  }

  .sector-option small {
    font-size: 10.5px;
    color: var(--ink-secondary);
    line-height: 1.45;
  }

  .sector-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid var(--border-accent);
    flex-shrink: 0;
    position: relative;
  }

  .sector-option.selected .sector-dot {
    border-color: var(--accent);
    background: var(--accent);
    box-shadow: inset 0 0 0 3px var(--accent-soft);
  }

  .sector-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
</style>
