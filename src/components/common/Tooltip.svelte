<script lang="ts">
  import type { Snippet } from 'svelte';
  import { prefs } from '../../app/state';

  interface Props {
    text: string;
    children?: Snippet;
  }

  let { text, children }: Props = $props();
</script>

<span class="j-tooltip-wrap" title={$prefs.showHelp ? text : undefined}>
  {@render children?.()}
</span>

<style>
  .j-tooltip-wrap {
    display: inline-flex;
    align-items: center;
  }
</style>
