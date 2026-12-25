// Layer 2: Pure geometry & hit-test frame builder for the Svelte RadialMenu component.
import { RADIAL, COMPACT, PICKER, WORKSPACE, orient, sector, circle } from '../../models/radial-model.mjs';

export type RadialMode = 'compact' | 'home' | 'workspace' | 'picker';

export type Geometry = {
  width: number;
  height: number;
  cx: number;
  cy: number;
  hub: number;
  inner: number;
  outer: number;
  side?: string;
};

export type PetalGeometry = {
  path: string;
  points: number[][];
  label: [number, number];
  x: number;
  y: number;
  w: number;
  h: number;
  clipPath: string;
  originX: number;
  originY: number;
};

export type RadialFrame = {
  mode: RadialMode;
  geometry: Geometry;
  polygons: number[][][];
  petals: PetalGeometry[];
};

export function computeRadialFrame(mode: RadialMode, left: boolean, petalCount: number): RadialFrame {
  const base = mode === 'picker' ? PICKER : mode === 'compact' ? COMPACT : mode === 'workspace' ? WORKSPACE : RADIAL;
  const geometry = orient(base, left) as Geometry;
  const polygons: number[][][] = [circle(geometry)];
  const petals: PetalGeometry[] = [];

  if (mode === 'home' || mode === 'picker') {
    for (let index = 0; index < petalCount; index++) {
      const shape = sector(index, petalCount, geometry);
      const hit = sector(index, petalCount, { ...geometry, inner: 0, outer: geometry.outer + 4 });
      polygons.push(hit.points);

      const xs = shape.points.map((p: number[]) => p[0]);
      const ys = shape.points.map((p: number[]) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      const w = Math.max(1, Math.max(...xs) - x);
      const h = Math.max(1, Math.max(...ys) - y);
      const clipPath =
        'polygon(' +
        shape.points.map((p: number[]) => `${((p[0] - x) / w) * 100}% ${((p[1] - y) / h) * 100}%`).join(',') +
        ')';

      petals.push({
        path: shape.path,
        points: shape.points,
        label: shape.label as [number, number],
        x,
        y,
        w,
        h,
        clipPath,
        originX: geometry.cx - x,
        originY: geometry.cy - y
      });
    }
  }

  return { mode, geometry, polygons, petals };
}

export const RADIAL_ICONS: Record<string, string> = {
  warning: '<path d="M12 3 2 21h20z"/><path d="M12 9v5m0 3v1"/>',
  parameters: '<path d="M5 3h14v18H5zM8 7h8M8 11h8M8 15h5"/>',
  plugins: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 7v10M7 12h10"/>',
  agent: '<rect x="4" y="6" width="16" height="13" rx="5"/><path d="M12 2v4M8 11v2m8-2v2m-6 3h4"/>',
  settings:
    '<path d="m9.7 3-.5 2-1.5.9-2-.5-2.3 4 1.5 1.4v1.8L3.4 14l2.3 4 2-.5 1.5.9.5 2h4.6l.5-2 1.5-.9 2 .5 2.3-4-1.5-1.4v-1.8l1.5-1.4-2.3-4-2 .5-1.5-.9-.5-2z"/><circle cx="12" cy="12" r="3"/>'
};
