<script lang="ts">
  import type { Snippet } from 'svelte';
  import Button from './Button.svelte';

  interface Props {
    open: boolean;
    title?: string;
    subtitle?: string;
    eyebrow?: string;
    maxWidth?: string;
    id?: string;
    closeLabel?: string;
    canDismiss?: boolean;
    onclose: () => void;
    headerExtra?: Snippet;
    children?: Snippet;
  }

  let {
    open,
    title = '',
    subtitle = '',
    eyebrow = '',
    maxWidth = '440px',
    id = '',
    closeLabel = 'Fechar',
    canDismiss = true,
    onclose,
    headerExtra,
    children
  }: Props = $props();

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && canDismiss) {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    }
  }

  function handleBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget && canDismiss) {
      onclose();
    }
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="j-modal-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label={title || eyebrow || 'Janela'}
    {id}
    tabindex="-1"
    onclick={handleBackdrop}
    onkeydown={handleKeydown}
  >
    <div class="j-modal animate-pop" style={`max-width:${maxWidth}`}>
      <div class="j-modal-header settings-heading">
        <div class="j-modal-top">
          <div class="j-modal-titles">
            {#if eyebrow}
              <span class="eyebrow">{eyebrow}</span>
            {/if}
            {#if title}
              <h2>{title}</h2>
            {/if}
            {#if subtitle}
              <p class="j-modal-subtitle">{subtitle}</p>
            {/if}
          </div>
          {#if canDismiss}
            <Button variant="icon" aria-label={closeLabel} onclick={onclose}>×</Button>
          {/if}
        </div>
        {@render headerExtra?.()}
      </div>
      <div class="modal-body">
        {@render children?.()}
      </div>
    </div>
  </div>
{/if}

<style>
  .j-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    display: grid;
    place-items: center;
    padding: 14px;
    background: rgba(30, 44, 53, 0.34);
    backdrop-filter: blur(2.5px);
  }

  .j-modal {
    width: 100%;
    max-height: calc(100dvh - 28px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--surface-modal);
    color: var(--ink-primary);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-modal);
    box-shadow: 0 16px 52px rgba(10, 20, 30, 0.34);
  }

  .j-modal-header {
    padding: 14px 16px 10px;
    background: var(--surface-modal-header);
    border-bottom: 1px solid var(--border-subtle);
    flex-shrink: 0;
    cursor: grab;
    user-select: none;
  }

  .j-modal-header:active {
    cursor: grabbing;
  }

  .j-modal-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .j-modal-titles {
    min-width: 0;
  }

  .j-modal-titles h2 {
    margin: 3px 0 2px;
    font-size: 19px;
    letter-spacing: -0.4px;
    line-height: 1.25;
  }

  .j-modal-subtitle {
    margin: 2px 0 0;
    font-size: 10.5px;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .modal-body {
    overflow-y: auto;
    flex: 1;
    min-height: 0;
    padding: 14px 16px 16px;
  }
</style>
