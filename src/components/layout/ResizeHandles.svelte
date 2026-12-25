<script lang="ts">
  import { compact, maximized, radialShown } from '../../app/state';
  import { tauriService, type ResizeDirection } from '../../services/tauri';

  const active = $derived(tauriService.isNative && !$compact && !$radialShown && !$maximized);

  function beginResize(e: PointerEvent, direction: ResizeDirection) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    void tauriService.startResizeDragging(direction);
  }
</script>

{#if active}
  <div class="resize-handles" aria-hidden="true">
    <div class="resize-handle edge-n" onpointerdown={(e) => beginResize(e, 'North')}></div>
    <div class="resize-handle edge-s" onpointerdown={(e) => beginResize(e, 'South')}></div>
    <div class="resize-handle edge-w" onpointerdown={(e) => beginResize(e, 'West')}></div>
    <div class="resize-handle edge-e" onpointerdown={(e) => beginResize(e, 'East')}></div>
    <div class="resize-handle corner-nw" onpointerdown={(e) => beginResize(e, 'NorthWest')}></div>
    <div class="resize-handle corner-ne" onpointerdown={(e) => beginResize(e, 'NorthEast')}></div>
    <div class="resize-handle corner-sw" onpointerdown={(e) => beginResize(e, 'SouthWest')}></div>
    <div
      class="resize-handle corner-se"
      title="Arraste para redimensionar"
      onpointerdown={(e) => beginResize(e, 'SouthEast')}
    >
      <span class="resize-grip"></span>
    </div>
  </div>
{/if}

<style>
  .resize-handles {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 45;
  }

  .resize-handle {
    position: absolute;
    pointer-events: auto;
    user-select: none;
    touch-action: none;
  }

  .edge-n {
    top: 0;
    left: 18px;
    right: 18px;
    height: 7px;
    cursor: ns-resize;
  }

  .edge-s {
    bottom: 0;
    left: 18px;
    right: 18px;
    height: 8px;
    cursor: ns-resize;
  }

  .edge-w {
    left: 0;
    top: 18px;
    bottom: 18px;
    width: 8px;
    cursor: ew-resize;
  }

  .edge-e {
    right: 0;
    top: 18px;
    bottom: 18px;
    width: 8px;
    cursor: ew-resize;
  }

  .corner-nw {
    top: 0;
    left: 0;
    width: 18px;
    height: 18px;
    cursor: nwse-resize;
  }

  .corner-ne {
    top: 0;
    right: 0;
    width: 18px;
    height: 18px;
    cursor: nesw-resize;
  }

  .corner-sw {
    bottom: 0;
    left: 0;
    width: 18px;
    height: 18px;
    cursor: nesw-resize;
  }

  .corner-se {
    bottom: 0;
    right: 0;
    width: 20px;
    height: 20px;
    cursor: nwse-resize;
    display: flex;
    align-items: flex-end;
    justify-content: flex-end;
    padding: 4px;
  }

  .resize-grip {
    width: 10px;
    height: 10px;
    opacity: 0.45;
    border-radius: 2px;
    background:
      linear-gradient(
        135deg,
        transparent 0 42%,
        var(--ink-muted) 42% 52%,
        transparent 52% 68%,
        var(--ink-muted) 68% 78%,
        transparent 78%
      );
    transition: opacity 0.16s ease;
  }

  .corner-se:hover .resize-grip {
    opacity: 0.9;
  }
</style>
