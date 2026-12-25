// Layer 2: Pure geometry & anti-aliased hit-test frame builder for the Svelte RadialMenu component.
import { RADIAL, COMPACT, PICKER, WORKSPACE, orient, sector } from '../../models/radial-model.mjs';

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

function clampPoint(p: number[], width: number, height: number): number[] {
  return [
    Math.max(0, Math.min(width, p[0])),
    Math.max(0, Math.min(height, p[1]))
  ];
}

// Padded circular region leaves generous room for 8-bit WebView2 antialiasing and drop shadows
// so Win32 SetWindowRgn (a 1-bit binary mask) never creates jagged edges ("serrilhado").
function paddedCircle(geometry: Geometry, pad = 16): number[][] {
  const r = geometry.hub + pad;
  const steps = 96;
  return Array.from({ length: steps }, (_, i) => {
    const rad = ((i * 360) / steps) * (Math.PI / 180);
    return clampPoint(
      [geometry.cx + r * Math.cos(rad), geometry.cy + r * Math.sin(rad)],
      geometry.width,
      geometry.height
    );
  });
}

function paddedSectorPolygon(index: number, count: number, geometry: Geometry, pad = 18): number[][] {
  const { cx, cy, outer } = geometry;
  const left = geometry.side !== 'right';
  const step = 180 / count;
  // Slightly expand the angular bounds and outer radius so hover scale + drop shadow never clip.
  const anglePad = 1.4;
  const start = left ? -90 - index * step + anglePad : -90 + index * step - anglePad;
  const end = left ? -90 - (index + 1) * step - anglePad : -90 + (index + 1) * step + anglePad;
  const hitOuter = outer + pad;
  const pts: number[][] = [[cx, cy]];
  const arcSteps = 32;
  for (let i = 0; i <= arcSteps; i++) {
    const deg = start + ((end - start) * i) / arcSteps;
    const rad = (deg * Math.PI) / 180;
    pts.push(
      clampPoint(
        [cx + hitOuter * Math.cos(rad), cy + hitOuter * Math.sin(rad)],
        geometry.width,
        geometry.height
      )
    );
  }
  return pts;
}

export function buildPetals(geometry: Geometry, petalCount: number): PetalGeometry[] {
  const petals: PetalGeometry[] = [];
  for (let index = 0; index < petalCount; index++) {
    const shape = sector(index, petalCount, geometry);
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
  return petals;
}

export function computeRadialFrame(
  mode: RadialMode,
  left: boolean,
  petalCount: number,
  keepExpandedHitRegion = false
): RadialFrame {
  const base = mode === 'picker' ? PICKER : mode === 'compact' ? COMPACT : mode === 'workspace' ? WORKSPACE : RADIAL;
  const geometry = orient(base, left) as Geometry;
  const polygons: number[][][] = [paddedCircle(geometry, mode === 'workspace' ? 14 : 16)];
  const includePetalsInRegion = mode === 'home' || mode === 'picker' || (mode === 'compact' && keepExpandedHitRegion);
  const petals = mode === 'home' || mode === 'picker' || mode === 'compact' ? buildPetals(geometry, petalCount) : [];

  if (includePetalsInRegion && petalCount > 0) {
    for (let index = 0; index < petalCount; index++) {
      polygons.push(paddedSectorPolygon(index, petalCount, geometry, 18));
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
