<script lang="ts">
  import Button from '../../components/common/Button.svelte';
  import type { GeoPreviewFeature, GeoPreviewPayload } from '../../services/tauri';

  let {
    preview,
    highlightedIds = [],
    selectedId = '',
    onSelectFeature
  }: {
    preview: GeoPreviewPayload;
    highlightedIds?: string[];
    selectedId?: string;
    onSelectFeature?: (feature: GeoPreviewFeature) => void;
  } = $props();

  let zoom = $state(1);

  const WIDTH = 420;
  const HEIGHT = 240;
  const PAD = 18;

  let highlightSet = $derived(new Set(highlightedIds));

  let proj = $derived.by(() => {
    const bb = preview.bbox;
    if (!bb) return null;
    const [minx, miny, maxx, maxy] = bb;
    const dx = Math.max(maxx - minx, 1e-9);
    const dy = Math.max(maxy - miny, 1e-9);
    const scale = Math.min((WIDTH - PAD * 2) / dx, (HEIGHT - PAD * 2) / dy);
    const ox = (WIDTH - dx * scale) / 2;
    const oy = (HEIGHT - dy * scale) / 2;
    return {
      project: (x: number, y: number): [number, number] => [
        ox + (x - minx) * scale,
        HEIGHT - (oy + (y - miny) * scale)
      ]
    };
  });

  function ringToPath(ring: unknown, project: (x: number, y: number) => [number, number]): string {
    if (!Array.isArray(ring) || ring.length < 2) return '';
    const cmds: string[] = [];
    for (let i = 0; i < ring.length; i++) {
      const pt = ring[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const [px, py] = project(Number(pt[0]), Number(pt[1]));
      cmds.push(`${i === 0 ? 'M' : 'L'}${px.toFixed(2)},${py.toFixed(2)}`);
    }
    return cmds.join(' ') + ' Z';
  }

  function geomToSvg(
    geom: GeoPreviewFeature['geometry'],
    project: (x: number, y: number) => [number, number]
  ): { path?: string; points?: [number, number][] } {
    if (!geom || !geom.coordinates) return {};
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      const d = (geom.coordinates as unknown[]).map((r) => ringToPath(r, project)).join(' ');
      return { path: d };
    }
    if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      const d = (geom.coordinates as unknown[])
        .flatMap((poly) => (Array.isArray(poly) ? poly.map((r) => ringToPath(r, project)) : []))
        .join(' ');
      return { path: d };
    }
    if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
      const pts = (geom.coordinates as unknown[])
        .filter((p): p is number[] => Array.isArray(p) && p.length >= 2)
        .map((p, i) => {
          const [px, py] = project(Number(p[0]), Number(p[1]));
          return `${i === 0 ? 'M' : 'L'}${px.toFixed(2)},${py.toFixed(2)}`;
        })
        .join(' ');
      return { path: pts };
    }
    if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      return { points: [project(Number(geom.coordinates[0]), Number(geom.coordinates[1]))] };
    }
    return {};
  }

  let viewBox = $derived.by(() => {
    const w = WIDTH / zoom;
    const h = HEIGHT / zoom;
    const x = (WIDTH - w) / 2;
    const y = (HEIGHT - h) / 2;
    return `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`;
  });

  let selectedFeature = $derived(preview.features.find((f) => f.id === selectedId) ?? null);
</script>

<div class="geo-map-wrap">
  <div class="geo-map-bar">
    <span class="geo-map-meta">
      <strong>{preview.layer}</strong> · {preview.crs} · {preview.returned_features}/{preview.total_features} feição(ões)
    </span>
    <div class="geo-map-controls">
      <Button variant="secondary" style="width:auto;padding:2px 7px;font-size:10px;" onclick={() => (zoom = Math.min(6, zoom * 1.4))}>
        +
      </Button>
      <Button variant="secondary" style="width:auto;padding:2px 7px;font-size:10px;" onclick={() => (zoom = Math.max(1, zoom / 1.4))}>
        −
      </Button>
      <Button variant="ghost" style="width:auto;padding:2px 7px;font-size:10px;" onclick={() => (zoom = 1)}>
        Reset
      </Button>
    </div>
  </div>

  {#if proj}
    <svg class="geo-map-svg" {viewBox} role="img" aria-label={`Visualização cartográfica de ${preview.layer}`}>
      {#each preview.features as feat (feat.id)}
        {@const shape = geomToSvg(feat.geometry, proj.project)}
        {@const isHighlighted = highlightSet.has(feat.id)}
        {@const isSelected = feat.id === selectedId}
        {#if shape.path}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <path
            d={shape.path}
            class={['geo-feat', isHighlighted && 'is-divergent', isSelected && 'is-selected']}
            onclick={() => onSelectFeature?.(feat)}
          >
            <title>{feat.id}</title>
          </path>
        {/if}
        {#if shape.points}
          {#each shape.points as [cx, cy], pi (pi)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <circle
              {cx}
              {cy}
              r={isSelected ? 5 : 3.5}
              class={['geo-point', isHighlighted && 'is-divergent', isSelected && 'is-selected']}
              onclick={() => onSelectFeature?.(feat)}
            >
              <title>{feat.id}</title>
            </circle>
          {/each}
        {/if}
      {/each}
    </svg>
  {:else}
    <p class="small" style="margin:8px;">Sem geometrias válidas para desenhar nesta camada.</p>
  {/if}

  {#if selectedFeature}
    <div class="geo-inspect-bar">
      <strong>Feição selecionada: {selectedFeature.id}</strong>
      <div class="geo-inspect-props">
        {#each Object.entries(selectedFeature.properties) as [k, v] (k)}
          <span><em>{k}:</em> {v ?? '—'}</span>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .geo-map-wrap {
    border: 1px solid var(--border-card);
    border-radius: var(--radius-md);
    background: var(--surface-card-strong);
    overflow: hidden;
  }

  .geo-map-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 9px;
    border-bottom: 1px solid var(--border-subtle);
    background: var(--surface-header);
  }

  .geo-map-meta {
    font-size: 10px;
    color: var(--ink-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .geo-map-controls {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .geo-map-svg {
    display: block;
    width: 100%;
    height: 220px;
    background: var(--surface-input);
  }

  .geo-feat {
    fill: var(--accent-soft);
    stroke: var(--accent);
    stroke-width: 1.2;
    cursor: pointer;
    transition: fill 0.14s ease, stroke-width 0.14s ease;
  }

  .geo-feat:hover {
    stroke-width: 2;
  }

  .geo-feat.is-divergent {
    fill: var(--danger-bg);
    stroke: var(--danger);
    stroke-width: 1.6;
  }

  .geo-feat.is-selected {
    fill: var(--accent);
    fill-opacity: 0.45;
    stroke: var(--ink-primary);
    stroke-width: 2.2;
  }

  .geo-point {
    fill: var(--accent);
    stroke: var(--surface-card-strong);
    stroke-width: 1;
    cursor: pointer;
  }

  .geo-point.is-divergent {
    fill: var(--danger);
  }

  .geo-inspect-bar {
    padding: 7px 9px;
    border-top: 1px solid var(--border-subtle);
    background: var(--surface-card);
    font-size: 10px;
  }

  .geo-inspect-bar strong {
    display: block;
    color: var(--accent);
    margin-bottom: 3px;
  }

  .geo-inspect-props {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    color: var(--ink-secondary);
  }

  .geo-inspect-props em {
    font-style: normal;
    color: var(--ink-muted);
  }
</style>
