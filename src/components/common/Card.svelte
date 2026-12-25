<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title?: string;
    description?: string;
    muted?: boolean;
    class?: string;
    children?: Snippet;
  }

  let { title = '', description = '', muted = false, class: className = '', children }: Props = $props();
</script>

<div class={`j-card ${muted ? 'j-card-muted' : ''} ${className}`}>
  {#if title}
    <h3>{title}</h3>
  {/if}
  {#if description}
    <p class="j-card-desc">{description}</p>
  {/if}
  {@render children?.()}
</div>

<style>
  .j-card {
    background: var(--surface-card-strong);
    border: 1px solid var(--border-card);
    border-radius: var(--radius-lg);
    padding: 13px 14px;
    transition: border-radius 0.2s ease, border-color 0.16s ease;
  }

  .j-card-muted {
    background: var(--surface-muted);
  }

  .j-card h3 {
    font-size: 12px;
    color: var(--accent);
    font-weight: 650;
    margin: 0 0 5px;
  }

  .j-card-desc {
    font-size: 10.5px;
    line-height: 1.55;
    color: var(--ink-muted);
    margin: 0 0 8px;
  }
</style>
