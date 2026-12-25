<script lang="ts">
  import { onMount } from 'svelte';
  import { botEngine, connectedAgent, prefs, reactMascot } from '../../app/state';
  import { openChat } from '../../app/navigation';
  import { Sound } from './sound';
  import { tauriService } from '../../services/tauri';

  let canvasEl: HTMLCanvasElement | undefined = $state();
  let lookTarget = { x: 0, y: 0 };
  let tapCount = 0;
  let tapReset = 0;
  let curiosityTimer = 0;
  let shyTimer = 0;

  function pointAt(x: number, y: number) {
    if (!canvasEl) return;
    const box = canvasEl.getBoundingClientRect();
    if (!box.width || !box.height) return;
    lookTarget = {
      x: Math.tanh((x - box.x - box.width / 2) / 300),
      y: Math.tanh((y - box.y - box.height / 2) / 300)
    };
  }

  function handleClick() {
    if ($connectedAgent) {
      void openChat();
      return;
    }
    window.clearTimeout(tapReset);
    tapCount++;
    tapReset = window.setTimeout(() => {
      tapCount = 0;
    }, 1600);
    if (tapCount >= 5) {
      reactMascot('annoyed', 'annoyed');
    } else if (tapCount >= 3) {
      reactMascot('dizzy', 'dizzy');
    } else {
      botEngine.slap();
      Sound.play('slap');
    }
  }

  function handleMouseEnter() {
    reactMascot('love', 'love');
    window.clearTimeout(curiosityTimer);
    window.clearTimeout(shyTimer);
    curiosityTimer = window.setTimeout(() => reactMascot('curious', 'curious'), 2200);
    shyTimer = window.setTimeout(() => reactMascot('shy', 'shy'), 5000);
  }

  function handleMouseLeave() {
    window.clearTimeout(curiosityTimer);
    window.clearTimeout(shyTimer);
  }

  onMount(() => {
    let raf = 0;
    let last = performance.now();
    let unlistenCursor: (() => void) | undefined;

    const onPointer = (e: PointerEvent) => pointAt(e.clientX, e.clientY);
    if (tauriService.isNative) {
      void tauriService
        .listenCursor(([x, y]) => pointAt(x, y))
        .then((fn) => {
          unlistenCursor = fn;
        })
        .catch(() => {});
    } else {
      document.addEventListener('pointermove', onPointer, { passive: true });
    }

    const drawFrame = (now: number) => {
      raf = 0;
      if (document.hidden || !canvasEl) return;
      const ctx = canvasEl.getContext('2d');
      if (!ctx) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const ease = 1 - Math.exp(-10 * dt);
      botEngine.lookX += (lookTarget.x - botEngine.lookX) * ease;
      botEngine.lookY += (lookTarget.y - botEngine.lookY) * ease;
      botEngine.update(dt);
      ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
      botEngine.draw(ctx, canvasEl.width, canvasEl.height);
      raf = requestAnimationFrame(drawFrame);
    };

    const startLoop = () => {
      if (!raf && !document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(drawFrame);
      }
    };

    const onVisibility = () => {
      if (document.hidden && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    startLoop();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(tapReset);
      window.clearTimeout(curiosityTimer);
      window.clearTimeout(shyTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointermove', onPointer);
      unlistenCursor?.();
    };
  });
</script>

<button
  class="mascot"
  id="mascot"
  type="button"
  aria-label="Interagir com o Janus"
  title={$prefs.showHelp ? ($connectedAgent ? 'Conversar com o Janus' : 'Olá! Clique para interagir') : undefined}
  onclick={handleClick}
  onmouseenter={handleMouseEnter}
  onmouseleave={handleMouseLeave}
>
  <canvas bind:this={canvasEl} width="160" height="160"></canvas>
</button>
