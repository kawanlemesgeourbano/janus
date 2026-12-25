<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  type Variant = 'primary' | 'secondary' | 'ghost' | 'icon' | 'chip';

  interface Props extends HTMLButtonAttributes {
    variant?: Variant;
    selected?: boolean;
    children?: Snippet;
  }

  let {
    variant = 'secondary',
    selected = false,
    class: className = '',
    type = 'button',
    children,
    ...rest
  }: Props = $props();
</script>

<button {type} class={`j-btn j-btn-${variant} ${selected ? 'selected' : ''} ${className}`} {...rest}>
  {@render children?.()}
</button>

<style>
  .j-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border-radius: var(--radius-sm);
    font-size: 11.5px;
    font-weight: 600;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.12s ease;
  }

  .j-btn-primary {
    width: 100%;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--accent);
    color: var(--accent-ink);
  }

  .j-btn-primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .j-btn-secondary {
    padding: 7px 11px;
    background: var(--surface-control);
    border: 1px solid var(--border-control);
    color: var(--accent);
  }

  .j-btn-secondary:hover:not(:disabled) {
    background: var(--surface-control-hover);
  }

  .j-btn-ghost {
    padding: 6px 9px;
    color: var(--ink-secondary);
  }

  .j-btn-ghost:hover:not(:disabled) {
    background: var(--surface-control);
    color: var(--ink-primary);
  }

  .j-btn-icon {
    width: 30px;
    height: 30px;
    padding: 0;
    font-size: 18px;
    font-weight: 400;
    border-radius: var(--radius-sm);
    color: var(--ink-primary);
  }

  .j-btn-icon:hover:not(:disabled) {
    background: var(--surface-control);
  }

  .j-btn-icon.selected {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .j-btn-chip {
    font-size: 9.5px;
    padding: 4px 8px;
    background: var(--surface-control);
    border: 1px solid var(--border-control);
    border-radius: var(--radius-xs);
    color: var(--accent);
  }

  .j-btn-chip:hover:not(:disabled) {
    background: var(--surface-control-hover);
  }
</style>
