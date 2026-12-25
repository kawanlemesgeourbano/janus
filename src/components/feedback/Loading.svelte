<script lang="ts">
  interface Props {
    label?: string;
  }

  let { label = 'Janus está pensando' }: Props = $props();
</script>

<div class="j-loading" role="status" aria-label={label}>
  <span></span>
  <span></span>
  <span></span>
</div>

<style>
  .j-loading {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 28px;
    padding: 6px 4px;
  }

  .j-loading span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    animation: janus-thinking 1.2s ease-in-out infinite;
  }

  .j-loading span:nth-child(2) {
    animation-delay: 0.16s;
  }

  .j-loading span:nth-child(3) {
    animation-delay: 0.32s;
  }
</style>
