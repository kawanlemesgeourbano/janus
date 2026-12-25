<script lang="ts">
  import { toastState } from '../../app/state';
</script>

<div
  id="toast"
  class="j-toast"
  class:visible={$toastState.visible}
  class:bad={$toastState.error}
  role="status"
  aria-live="polite"
>
  {$toastState.message}
</div>

<style>
  .j-toast {
    position: absolute;
    bottom: 48px;
    left: 16px;
    right: 16px;
    max-width: 440px;
    margin: 0 auto;
    background: var(--accent);
    color: #ffffff;
    border-radius: var(--radius-md);
    padding: 11px 14px;
    font-size: 12px;
    box-shadow: 0 6px 20px rgba(24, 52, 68, 0.22);
    opacity: 0;
    transform: translateY(6px);
    pointer-events: none;
    transition: opacity 0.2s ease, transform 0.2s ease;
    z-index: 30;
  }

  .j-toast.visible {
    opacity: 1;
    transform: translateY(0);
  }

  .j-toast.bad {
    background: var(--danger);
  }
</style>
