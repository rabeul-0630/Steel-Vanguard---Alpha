/**
 * @file TacticalGround.ts
 * @description [Phase 14, Phase 82 & Phase 83] Multi-Biome Battlefield Ground:
 * - **`urban` (`URBAN RUINS` — Phase 83 Grid-Based Road & City Block Algorithm)**:
 *   - Divides the 300m × 300m urban arena into a symmetric 15×15 logical 2D city grid (`20m × 20m` cells).
 *   - Classifies every cell into 3 distinct categories (`5` tile subtypes):
 *     1. **Connected Road Network (`ROAD_H`, `ROAD_V`, `INTERSECTION`)**:
 *        - Continuous horizontal (`ROAD_H`) and vertical (`ROAD_V`) asphalt avenues with uninterrupted faded yellow double centerlines,
 *          white dashed lane dividers, curb storm-drain gratings, asphalt cracks, and subtle edge moss/weed tones.
 *        - Crosswalks & stop lines appear ONLY at 4-way/3-way intersections (`INTERSECTION`), eliminating broken road tiles.
 *     2. **City Block / Flat Land Tiles (`BLOCK` — Building Lots)**:
 *        - Quadrangular blocks formed between roads, rendered with concrete sidewalk/paver textures and elevated by a
 *          3D `InstancedMesh` Concrete Curb Pad (`Y + 0.10m`) with beveled curb edges.
 *        - All Urban Ruin buildings (Phase 80 4 types) spawn EXCLUSIVELY on `BLOCK` tiles (`getUrbanCityCells('BLOCK')`),
 *          guaranteeing zero road or plaza encroachment.
 *     3. **Open Plaza Tiles (`PLAZA` — Special Tactical Zones)**:
 *        - Dedicated obstacle-free reinforced concrete plazas at Corporate/Mercenary Spawn Bases, all 6 Field Repair Stations,
 *          and Domination Capture Points `A / B / C` (plus Survival central plaza).
 * - **`desert` (`DESERT EXPANSE` — Phase 82 Sand Ripple Expanse)**:
 *   - Preserved 100% intact with layered red-ochre clay, sinusoidal wind-swept sand ripples, gravel debris, and mech track marks.
 * - `receiveShadow = true` across the entire 300×300 floor.
 */

import * as THREE from 'three';
import { GroundConfig, MAP_PRESETS, MapType } from '../config/SceneConfig';

export type UrbanTileType =
  | 'ROAD_H'
  | 'ROAD_V'
  | 'INTERSECTION'
  | 'BLOCK'
  | 'PLAZA';

export interface UrbanCityCell {
  readonly row: number;
  readonly col: number;
  /** World-space X center of this 20m × 20m city cell */
  readonly x: number;
  /** World-space Z center of this 20m × 20m city cell */
  readonly z: number;
  readonly size: number;
  readonly type: UrbanTileType;
  /** True when the cell is near the outer perimeter (boundary walls at ±147m) and unsuitable for building placement */
  readonly isPerimeterEdge: boolean;
}

export const URBAN_GRID_DIVISIONS = 15;
export const URBAN_ARENA_SIZE = 300;
export const URBAN_CELL_SIZE = URBAN_ARENA_SIZE / URBAN_GRID_DIVISIONS; // 20.0m per grid cell
export const URBAN_BLOCK_ELEVATION = 0.1; // Elevated concrete block pad height (0.08 ~ 0.12m)

/** Road avenue indices on the 15x15 grid (0..14) — perfectly symmetric around center index 7 */
const URBAN_ROAD_INDICES = new Set<number>([1, 4, 7, 10, 13]);

/**
 * Symmetric Special Plaza coordinates `(row, col)` on the 15x15 grid:
 * - Covers Corporate Spawn `(-92, 92)` -> `(11, 2)-(12, 3)` & Mercenary Spawn `(92, -92)` -> `(2, 11)-(3, 12)`
 * - Secondary corners `(-92, -92)` -> `(2, 2)` & `(92, 92)` -> `(12, 12)`
 * - 6 Field Repair Stations: `(-86, 24)`->`(8, 3)`, `(-52, 52)`->`(9, 5)`/`(10, 5)`, `(-24, 86)`->`(11, 6)`,
 *   `(24, -86)`->`(3, 8)`, `(52, -52)`->`(5, 9)`/`(4, 9)`, `(86, -24)`->`(6, 11)`
 * - Domination A `(-64, -64)`->`(3, 3)`/`(4, 4)`, B `(0, 0)`->`(7, 7)`, C `(64, 64)`->`(11, 11)`/`(10, 10)`
 */
const URBAN_PLAZA_COORDS = new Set<string>([
  // Corporate Spawn Base (Bottom-Left: -X, +Z)
  '11,2',
  '11,3',
  '12,2',
  '12,3',
  // Mercenary Spawn Base (Top-Right: +X, -Z)
  '2,11',
  '2,12',
  '3,11',
  '3,12',
  // Domination A (-64, -64) & Top-Left Corner Plaza
  '2,2',
  '3,3',
  // Domination C (+64, +64) & Bottom-Right Corner Plaza
  '11,11',
  '12,12',
  // 6 Field Repair Station Plazas (Point-Symmetric)
  '8,3',
  '6,11',
  '9,5',
  '5,9',
  '11,6',
  '3,8',
]);

let _cachedUrbanGridCells: UrbanCityCell[] | null = null;

/**
 * Builds and caches the deterministic, point-symmetric 15×15 Urban City Grid layout.
 */
export function getUrbanCityGrid(): readonly UrbanCityCell[] {
  if (_cachedUrbanGridCells) {
    return _cachedUrbanGridCells;
  }

  const cells: UrbanCityCell[] = [];
  const halfArena = URBAN_ARENA_SIZE * 0.5; // 150m

  for (let row = 0; row < URBAN_GRID_DIVISIONS; row++) {
    for (let col = 0; col < URBAN_GRID_DIVISIONS; col++) {
      const x = -halfArena + (col + 0.5) * URBAN_CELL_SIZE;
      const z = -halfArena + (row + 0.5) * URBAN_CELL_SIZE;
      const isPerimeterEdge =
        row === 0 ||
        row === URBAN_GRID_DIVISIONS - 1 ||
        col === 0 ||
        col === URBAN_GRID_DIVISIONS - 1;

      const isRoadRow = URBAN_ROAD_INDICES.has(row);
      const isRoadCol = URBAN_ROAD_INDICES.has(col);
      const coordKey = `${row},${col}`;

      let type: UrbanTileType;
      if (isRoadRow && isRoadCol) {
        type = 'INTERSECTION';
      } else if (isRoadRow) {
        type = 'ROAD_H';
      } else if (isRoadCol) {
        type = 'ROAD_V';
      } else if (isPerimeterEdge || URBAN_PLAZA_COORDS.has(coordKey)) {
        type = 'PLAZA';
      } else {
        type = 'BLOCK';
      }

      cells.push({
        row,
        col,
        x,
        z,
        size: URBAN_CELL_SIZE,
        type,
        isPerimeterEdge,
      });
    }
  }

  _cachedUrbanGridCells = cells;
  return _cachedUrbanGridCells;
}

/**
 * Returns all Urban City Cells matching the requested `UrbanTileType` (e.g., `'BLOCK'` for exclusive building placement).
 */
export function getUrbanCityCellsByType(
  type: UrbanTileType
): readonly UrbanCityCell[] {
  return getUrbanCityGrid().filter((cell) => cell.type === type);
}

interface BiomeTexturePair {
  readonly albedoMap: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
}

let _cachedUrbanTextures: BiomeTexturePair | null = null;
let _cachedDesertTextures: BiomeTexturePair | null = null;
let _cachedUrbanBlockPadAssets: {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
} | null = null;

/** Deterministic pseudo-random helper [0, 1) for reproducible procedural ground detail */
function hash2D(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * [Phase 83 Requirement 2] Generates the full 2048×2048 Urban Ruins City Layout Texture
 * directly from the 15×15 logical city grid (`ROAD_H`, `ROAD_V`, `INTERSECTION`, `BLOCK`, `PLAZA`),
 * so straight avenues connect seamlessly across the map and crosswalks only appear at intersections.
 */
function getOrCreateUrbanRuinsTextures(
  maxAnisotropy: number
): BiomeTexturePair {
  if (_cachedUrbanTextures) {
    return _cachedUrbanTextures;
  }

  const size = 2048;
  const texSize = 512;
  const canvas = document.createElement('canvas');
  canvas.width = texSize;
  canvas.height = texSize;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(texSize / size, texSize / size);

  const cellPx = size / URBAN_GRID_DIVISIONS; // ~136.533 logical px per 20m tile
  const cells = getUrbanCityGrid();

  // Base dark asphalt fill
  ctx.fillStyle = '#1c2128';
  ctx.fillRect(0, 0, size, size);

  // Pass 1: Draw each tile according to its logical type (ROAD_H, ROAD_V, INTERSECTION, BLOCK, PLAZA)
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const px = cell.col * cellPx;
    const py = cell.row * cellPx;
    const seed = cell.row * 31 + cell.col * 17 + 7;

    if (cell.type === 'ROAD_H' || cell.type === 'ROAD_V' || cell.type === 'INTERSECTION') {
      // Weathered dark asphalt road surface
      const shade = 26 + Math.floor(hash2D(seed) * 6);
      ctx.fillStyle = `rgb(${shade}, ${shade + 5}, ${shade + 12})`;
      ctx.fillRect(px - 0.5, py - 0.5, cellPx + 1, cellPx + 1);

      // Subtle darker oil/wear patch along wheel tracks
      ctx.fillStyle = 'rgba(12, 15, 20, 0.34)';
      if (cell.type === 'ROAD_H') {
        ctx.fillRect(px, py + cellPx * 0.22, cellPx + 1, cellPx * 0.18);
        ctx.fillRect(px, py + cellPx * 0.6, cellPx + 1, cellPx * 0.18);
      } else if (cell.type === 'ROAD_V') {
        ctx.fillRect(px + cellPx * 0.22, py, cellPx * 0.18, cellPx + 1);
        ctx.fillRect(px + cellPx * 0.6, py, cellPx * 0.18, cellPx + 1);
      } else {
        // Intersection center wear
        const grad = ctx.createRadialGradient(
          px + cellPx * 0.5,
          py + cellPx * 0.5,
          4,
          px + cellPx * 0.5,
          py + cellPx * 0.5,
          cellPx * 0.55
        );
        grad.addColorStop(0, 'rgba(12, 15, 20, 0.42)');
        grad.addColorStop(1, 'rgba(12, 15, 20, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(px, py, cellPx, cellPx);
      }

      // Continuous Road Markings
      const midX = px + cellPx * 0.5;
      const midY = py + cellPx * 0.5;

      if (cell.type === 'ROAD_H') {
        // Unbroken horizontal double yellow centerline + white outer lane shoulders
        ctx.strokeStyle = 'rgba(224, 172, 38, 0.56)';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(px, midY - 3.6);
        ctx.lineTo(px + cellPx, midY - 3.6);
        ctx.moveTo(px, midY + 3.6);
        ctx.lineTo(px + cellPx, midY + 3.6);
        ctx.stroke();

        // Faded white dashed lane dividers
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.30)';
        ctx.lineWidth = 3.0;
        ctx.setLineDash([16, 14]);
        ctx.beginPath();
        ctx.moveTo(px, py + cellPx * 0.24);
        ctx.lineTo(px + cellPx, py + cellPx * 0.24);
        ctx.moveTo(px, py + cellPx * 0.76);
        ctx.lineTo(px + cellPx, py + cellPx * 0.76);
        ctx.stroke();
        ctx.setLineDash([]);

        // Curbside storm-drain gratings & subtle moss/weed stains along road edges
        ctx.fillStyle = 'rgba(64, 82, 54, 0.22)';
        ctx.fillRect(px + cellPx * 0.15, py + 2, cellPx * 0.35, 7);
        ctx.fillRect(px + cellPx * 0.45, py + cellPx - 9, cellPx * 0.38, 7);

        // Storm drain grating
        ctx.fillStyle = '#0d1015';
        ctx.fillRect(px + cellPx * 0.42, py + 4, 22, 10);
        ctx.fillRect(px + cellPx * 0.42, py + cellPx - 14, 22, 10);
      } else if (cell.type === 'ROAD_V') {
        // Unbroken vertical double yellow centerline + white outer lane shoulders
        ctx.strokeStyle = 'rgba(224, 172, 38, 0.56)';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(midX - 3.6, py);
        ctx.lineTo(midX - 3.6, py + cellPx);
        ctx.moveTo(midX + 3.6, py);
        ctx.lineTo(midX + 3.6, py + cellPx);
        ctx.stroke();

        // Faded white dashed lane dividers
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.30)';
        ctx.lineWidth = 3.0;
        ctx.setLineDash([16, 14]);
        ctx.beginPath();
        ctx.moveTo(px + cellPx * 0.24, py);
        ctx.lineTo(px + cellPx * 0.24, py + cellPx);
        ctx.moveTo(px + cellPx * 0.76, py);
        ctx.lineTo(px + cellPx * 0.76, py + cellPx);
        ctx.stroke();
        ctx.setLineDash([]);

        // Curbside moss/weed tone & storm drain grating
        ctx.fillStyle = 'rgba(64, 82, 54, 0.22)';
        ctx.fillRect(px + 2, py + cellPx * 0.18, 7, cellPx * 0.35);
        ctx.fillRect(px + cellPx - 9, py + cellPx * 0.48, 7, cellPx * 0.35);

        ctx.fillStyle = '#0d1015';
        ctx.fillRect(px + 4, py + cellPx * 0.42, 10, 22);
        ctx.fillRect(px + cellPx - 14, py + cellPx * 0.42, 10, 22);
      } else {
        // INTERSECTION: Crosswalks on all 4 approaches + stop lines (ONLY drawn at actual road intersections!)
        ctx.fillStyle = 'rgba(212, 222, 234, 0.24)';
        const stripeStart = cellPx * 0.16;
        const stripeEnd = cellPx * 0.84;
        const stripeStep = cellPx * 0.11;
        const stripeThick = cellPx * 0.055;
        const crosswalkLen = cellPx * 0.14;

        for (let s = stripeStart; s <= stripeEnd; s += stripeStep) {
          // North & South crosswalks
          ctx.fillRect(px + s, py + 4, stripeThick, crosswalkLen);
          ctx.fillRect(
            px + s,
            py + cellPx - crosswalkLen - 4,
            stripeThick,
            crosswalkLen
          );
          // West & East crosswalks
          ctx.fillRect(px + 4, py + s, crosswalkLen, stripeThick);
          ctx.fillRect(
            px + cellPx - crosswalkLen - 4,
            py + s,
            crosswalkLen,
            stripeThick
          );
        }

        // Intersection central manhole cover
        ctx.fillStyle = '#141820';
        ctx.beginPath();
        ctx.arc(midX, midY, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#384150';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    } else if (cell.type === 'PLAZA') {
      // Open tactical concrete plaza (Spawn Bases, Field Repair Stations, Domination A/B/C zones)
      ctx.fillStyle = '#282f39';
      ctx.fillRect(px, py, cellPx, cellPx);

      // Clean concrete plaza slab grid joints
      ctx.strokeStyle = 'rgba(16, 20, 26, 0.55)';
      ctx.lineWidth = 1.6;
      const subStep = cellPx / 3;
      for (let k = 1; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(px + k * subStep, py);
        ctx.lineTo(px + k * subStep, py + cellPx);
        ctx.moveTo(px, py + k * subStep);
        ctx.lineTo(px + cellPx, py + k * subStep);
        ctx.stroke();
      }

      // Subtle tactical corner framing on interior plazas
      if (!cell.isPerimeterEdge) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(px + 8, py + 8, cellPx - 16, cellPx - 16);
      }
    } else {
      // BLOCK (Elevated City Block / Building Lot foundation apron)
      ctx.fillStyle = '#323944';
      ctx.fillRect(px, py, cellPx, cellPx);

      // Inner concrete foundation slab & rubble dust tone
      ctx.fillStyle = 'rgba(116, 105, 90, 0.16)';
      ctx.fillRect(px + 10, py + 10, cellPx - 20, cellPx - 20);

      // Sidewalk paver grid lines along the block perimeter
      ctx.strokeStyle = 'rgba(18, 22, 28, 0.65)';
      ctx.lineWidth = 1.5;
      const paverStep = cellPx / 4;
      for (let k = 1; k < 4; k++) {
        ctx.beginPath();
        ctx.moveTo(px + k * paverStep, py);
        ctx.lineTo(px + k * paverStep, py + cellPx);
        ctx.moveTo(px, py + k * paverStep);
        ctx.lineTo(px + cellPx, py + k * paverStep);
        ctx.stroke();
      }

      // Subtle overgrown moss/weed patches along building block edges
      ctx.fillStyle = 'rgba(68, 86, 56, 0.2)';
      ctx.beginPath();
      ctx.arc(
        px + 16 + hash2D(seed + 2) * (cellPx - 32),
        py + 14,
        11,
        0,
        Math.PI * 2
      );
      ctx.arc(
        px + 14,
        py + 16 + hash2D(seed + 5) * (cellPx - 32),
        10,
        0,
        Math.PI * 2
      );
      ctx.fill();

      // Raised curb border shadow & highlight around the city block
      ctx.strokeStyle = '#11151b';
      ctx.lineWidth = 4;
      ctx.strokeRect(px + 2, py + 2, cellPx - 4, cellPx - 4);
      ctx.strokeStyle = '#525c6b';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 5, py + 5, cellPx - 10, cellPx - 10);
    }

    // Pass 2: Per-cell jagged asphalt/concrete crack network & weathered wear
    const cx = px + (0.28 + hash2D(seed + 11) * 0.44) * cellPx;
    const cy = py + (0.28 + hash2D(seed + 13) * 0.44) * cellPx;
    const maxCrackLen = cellPx * 0.28;
    ctx.strokeStyle = 'rgba(10, 12, 16, 0.72)';
    ctx.lineWidth = 1.6;
    for (let b = 0; b < 4; b++) {
      let curX = cx;
      let curY = cy;
      let ang = (b / 4) * Math.PI * 2 + hash2D(seed + b * 7) * 0.6;
      ctx.beginPath();
      ctx.moveTo(curX, curY);
      for (let s = 0; s < 3; s++) {
        const step = (maxCrackLen / 3) * (0.7 + hash2D(seed + b * 13 + s) * 0.5);
        ang += (hash2D(seed + b * 19 + s) - 0.5) * 0.7;
        curX += Math.cos(ang) * step;
        curY += Math.sin(ang) * step;
        ctx.lineTo(curX, curY);
      }
      ctx.stroke();
    }
  }

  // Pass 3: Global Asphalt Aggregate Grit & Ruin Dust Specks (Phase 91 optimized loop count)
  for (let i = 0; i < 480; i++) {
    const rx = Math.floor(hash2D(i * 3 + 1) * size);
    const ry = Math.floor(hash2D(i * 3 + 2) * size);
    const sz = 4 + (i % 4);
    if (i % 6 === 0) {
      ctx.fillStyle = 'rgba(128, 116, 98, 0.24)'; // Ruin concrete dust speck
    } else if (i % 7 === 0) {
      ctx.fillStyle = 'rgba(68, 86, 56, 0.22)'; // Subtle moss/weed speck
    } else if (i % 2 === 0) {
      ctx.fillStyle = 'rgba(13, 16, 21, 0.34)'; // Dark aggregate pit
    } else {
      ctx.fillStyle = 'rgba(74, 82, 94, 0.22)'; // Light aggregate grit
    }
    ctx.fillRect(rx, ry, sz, sz);
  }

  const albedoMap = new THREE.CanvasTexture(canvas);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.ClampToEdgeWrapping;
  albedoMap.wrapT = THREE.ClampToEdgeWrapping;
  albedoMap.repeat.set(1, 1);
  albedoMap.anisotropy = maxAnisotropy;
  albedoMap.userData.shared = true;

  // Matching 256x256 City Layout Bump Map (Phase 91 optimized resolution)
  const bumpSize = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpSize;
  bumpCanvas.height = bumpSize;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, bumpSize, bumpSize);

  const bCellPx = bumpSize / URBAN_GRID_DIVISIONS;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell.type === 'BLOCK') {
      const bx = cell.col * bCellPx;
      const by = cell.row * bCellPx;
      bCtx.strokeStyle = '#b0b0b0';
      bCtx.lineWidth = 1.5;
      bCtx.strokeRect(bx + 1, by + 1, bCellPx - 2, bCellPx - 2);
    }
  }

  for (let i = 0; i < 180; i++) {
    const bx = Math.floor(hash2D(i * 5 + 9) * bumpSize);
    const by = Math.floor(hash2D(i * 5 + 11) * bumpSize);
    bCtx.fillStyle = i % 2 === 0 ? '#969696' : '#666666';
    bCtx.fillRect(bx, by, 2, 2);
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.repeat.set(1, 1);
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.userData.shared = true;

  _cachedUrbanTextures = { albedoMap, bumpMap };
  return _cachedUrbanTextures;
}

/**
 * [Phase 83 Requirement 2 & 4] Returns shared geometry & material for the 3D elevated
 * City Block Concrete Pads (`BLOCK` tiles raised by `Y + 0.10m` with beveled concrete sidewalk finish).
 */
function getOrCreateUrbanBlockPadAssets(maxAnisotropy: number): {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
} {
  if (_cachedUrbanBlockPadAssets) {
    return _cachedUrbanBlockPadAssets;
  }

  const padWidth = URBAN_CELL_SIZE - 0.75; // 19.25m concrete block pad with clean gutter margin
  const geometry = new THREE.BoxGeometry(
    padWidth,
    URBAN_BLOCK_ELEVATION,
    padWidth
  );
  geometry.translate(0, URBAN_BLOCK_ELEVATION * 0.5, 0);
  geometry.userData.shared = true;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Concrete block surface with sidewalk curb border & weathered paver joints
  ctx.fillStyle = '#38404c';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#2f3640';
  ctx.fillRect(16, 16, size - 32, size - 32);

  // Warm ruin dust & subtle moss wash
  ctx.fillStyle = 'rgba(118, 106, 90, 0.18)';
  ctx.fillRect(20, 20, size - 40, size - 40);

  // Sidewalk paver grid lines
  ctx.strokeStyle = 'rgba(16, 20, 26, 0.65)';
  ctx.lineWidth = 2;
  const step = size / 4;
  for (let k = 1; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(k * step, 0);
    ctx.lineTo(k * step, size);
    ctx.moveTo(0, k * step);
    ctx.lineTo(size, k * step);
    ctx.stroke();
  }

  // Beveled concrete curb rim highlight
  ctx.strokeStyle = '#5c6778';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, size - 6, size - 6);
  ctx.strokeStyle = '#181c23';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, size - 28, size - 28);

  // Concrete cracks & aggregate noise
  for (let i = 0; i < 320; i++) {
    const rx = Math.floor(hash2D(i * 7 + 1) * size);
    const ry = Math.floor(hash2D(i * 7 + 3) * size);
    ctx.fillStyle =
      i % 5 === 0
        ? 'rgba(68, 88, 56, 0.25)'
        : i % 2 === 0
        ? 'rgba(18, 22, 28, 0.35)'
        : 'rgba(130, 120, 105, 0.25)';
    ctx.fillRect(rx, ry, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.userData.shared = true;

  const material = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.9,
    metalness: 0.08,
  });
  material.userData.shared = true;

  _cachedUrbanBlockPadAssets = { geometry, material };
  return _cachedUrbanBlockPadAssets;
}

function getOrCreateDesertExpanseTextures(
  config: GroundConfig,
  maxAnisotropy: number
): BiomeTexturePair {
  if (_cachedDesertTextures) {
    return _cachedDesertTextures;
  }

  const size = 1024;
  const texSize = 512;
  const canvas = document.createElement('canvas');
  canvas.width = texSize;
  canvas.height = texSize;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(texSize / size, texSize / size);

  // 1. Base Warm Red-Ochre Loess & Golden Desert Sand (#c59b68)
  ctx.fillStyle = '#c59b68';
  ctx.fillRect(0, 0, size, size);

  // 2. Layered Red-Clay (붉은 황토) & Pale Sand Strata Patches
  const strataPatches: readonly [number, number, number, string][] = [
    [190, 210, 280, 'rgba(172, 108, 64, 0.34)'], // Reddish terracotta clay
    [760, 260, 310, 'rgba(218, 184, 134, 0.36)'], // Sun-bleached dune sand
    [490, 560, 330, 'rgba(164, 102, 58, 0.32)'], // Deep red-ochre loess
    [210, 810, 270, 'rgba(224, 192, 142, 0.34)'], // Pale windblown sand
    [820, 780, 290, 'rgba(156, 98, 56, 0.35)'], // Red clay basin
    [512, 160, 220, 'rgba(138, 96, 62, 0.25)'], // Field-base hardpan dust
  ];
  for (let i = 0; i < strataPatches.length; i++) {
    const [px, py, rad, col] = strataPatches[i];
    const grad = ctx.createRadialGradient(px, py, 16, px, py, rad);
    grad.addColorStop(0, col);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Organic Sinusoidal Wind-Swept Sand Ripples (바람결 모래 물결)
  const rippleStep = 22;
  for (let baseY = 0; baseY < size; baseY += rippleStep) {
    // Sunlit ridge crest
    ctx.strokeStyle = 'rgba(242, 214, 168, 0.34)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 32) {
      const waveY =
        baseY +
        Math.sin((x / size) * Math.PI * 4 + baseY * 0.025) * 6.5 +
        Math.cos((x / size) * Math.PI * 2) * 3.0;
      if (x === 0) ctx.moveTo(x, waveY);
      else ctx.lineTo(x, waveY);
    }
    ctx.stroke();

    // Shaded ripple trough in red-ochre clay tone
    ctx.strokeStyle = 'rgba(136, 86, 48, 0.28)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let x = 0; x <= size; x += 32) {
      const waveY =
        baseY +
        9 +
        Math.sin((x / size) * Math.PI * 4 + baseY * 0.025) * 6.5 +
        Math.cos((x / size) * Math.PI * 2) * 3.0;
      if (x === 0) ctx.moveTo(x, waveY);
      else ctx.lineTo(x, waveY);
    }
    ctx.stroke();
  }

  // 4. Heavy Armored Track / Mech Footprint Marks (궤도 및 메카 발자국 흔적)
  ctx.save();
  ctx.strokeStyle = 'rgba(116, 76, 44, 0.32)';
  ctx.fillStyle = 'rgba(108, 70, 40, 0.24)';
  // Diagonal twin vehicle/crawler tread tracks across the tile
  for (let t = 0; t < size; t += 24) {
    const tx = t;
    const ty = (t * 0.65 + 140) % size;
    ctx.fillRect(tx, ty, 14, 6);
    ctx.fillRect(tx, ty + 28, 14, 6);
  }
  // Stamped bipedal mech talon/wedge footprint depressions
  const footprints: readonly [number, number, number][] = [
    [280, 320, 0.35],
    [340, 390, 0.38],
    [295, 465, 0.34],
    [660, 580, -0.45],
    [715, 650, -0.42],
  ];
  for (let f = 0; f < footprints.length; f++) {
    const [fx, fy, rot] = footprints[f];
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(rot);
    ctx.fillStyle = 'rgba(98, 64, 38, 0.28)';
    ctx.fillRect(-14, -18, 28, 36);
    ctx.strokeStyle = 'rgba(232, 200, 152, 0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-14, -18, 28, 36);
    ctx.restore();
  }
  ctx.restore();

  // 5. Dry Hardpan Mud/Clay Fissure Lines
  const desertCracks: readonly [number, number][] = [
    [230, 240],
    [790, 740],
    [510, 520],
  ];
  ctx.strokeStyle = 'rgba(104, 64, 36, 0.42)';
  ctx.lineWidth = 1.8;
  for (let c = 0; c < desertCracks.length; c++) {
    const [cx, cy] = desertCracks[c];
    for (let b = 0; b < 5; b++) {
      const ang = (b / 5) * Math.PI * 2 + c * 0.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * 28, cy + Math.sin(ang) * 28);
      ctx.lineTo(
        cx + Math.cos(ang + 0.3) * 54,
        cy + Math.sin(ang + 0.3) * 54
      );
      ctx.stroke();
    }
  }

  // 6. Scattered Angular Gravel, Red Sandstone Pebbles & Fine Sand Grain (Phase 91 optimized loop)
  for (let i = 0; i < 420; i++) {
    const rx = Math.floor(hash2D(i * 7 + 3) * size);
    const ry = Math.floor(hash2D(i * 7 + 5) * size);
    const rSize = 2 + (i % 4);
    if (i % 4 === 0) {
      ctx.fillStyle = 'rgba(128, 72, 42, 0.44)'; // Red sandstone pebble
    } else if (i % 3 === 0) {
      ctx.fillStyle = 'rgba(92, 66, 44, 0.38)'; // Dark gravel chip
    } else {
      ctx.fillStyle = 'rgba(246, 224, 184, 0.36)'; // Sunlit quartz sand grain
    }
    ctx.fillRect(rx, ry, rSize, rSize);
  }

  const albedoMap = new THREE.CanvasTexture(canvas);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.repeat.set(config.tileDivision, config.tileDivision);
  albedoMap.anisotropy = maxAnisotropy;
  albedoMap.userData.shared = true;

  // Matching Wind-Rippled Sand & Gravel Bump Map (Phase 91 optimized 256x256 resolution)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.scale(0.5, 0.5);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 16) {
    bCtx.strokeStyle = '#9c9c9c';
    bCtx.lineWidth = 4;
    bCtx.beginPath();
    for (let x = 0; x <= 512; x += 32) {
      const wy = y + Math.sin((x / 512) * Math.PI * 4 + y * 0.04) * 3.5;
      if (x === 0) bCtx.moveTo(x, wy);
      else bCtx.lineTo(x, wy);
    }
    bCtx.stroke();
  }

  for (let i = 0; i < 180; i++) {
    const bx = Math.floor(hash2D(i * 9 + 1) * 512);
    const by = Math.floor(hash2D(i * 9 + 2) * 512);
    bCtx.fillStyle = i % 2 === 0 ? '#a4a4a4' : '#5e5e5e';
    bCtx.fillRect(bx, by, 3, 3);
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(config.tileDivision, config.tileDivision);
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.userData.shared = true;

  _cachedDesertTextures = { albedoMap, bumpMap };
  return _cachedDesertTextures;
}

export class TacticalGround {
  public readonly group = new THREE.Group();
  /** Primary 300x300 ground mesh receiving real-time PCFSoftShadowMap shadows */
  public readonly groundMesh: THREE.Mesh;
  public readonly groundMaterial: THREE.MeshStandardMaterial;
  public readonly gridHelper: THREE.GridHelper;
  /**
   * [Phase 83 & Phase 91] Lazily constructed `InstancedMesh` rendering all elevated `BLOCK`
   * concrete curb pads (`Y + 0.10m`) in 1 draw call during Urban battles (never allocated on Title or Desert).
   */
  public urbanBlockPadsMesh: THREE.InstancedMesh | null = null;
  /** Mathematical plane (y = 0) for zero-allocation Raycaster.ray.intersectPlane */
  public readonly mathPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  /** Red spherical Cursor Marker + tactical ring showing live Raycaster ground intersection */
  public readonly cursorReticle: THREE.Group;

  private readonly maxAnisotropy: number;
  private currentMapType: MapType = 'urban';
  private battleBlockPadsActive = false;
  private isBossArena = false;
  private isShowcaseMode = true;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly gridMaterials: THREE.Material[] = [];

  constructor(config: GroundConfig, maxAnisotropy: number) {
    this.maxAnisotropy = maxAnisotropy;
    this.group.name = 'BattlefieldGround_300x300';

    const groundGeo = new THREE.PlaneGeometry(
      config.arenaSize,
      config.arenaSize,
      1,
      1
    );
    groundGeo.rotateX(-Math.PI / 2);
    this.geometries.push(groundGeo);

    // [Phase 91] Start in zero-CanvasTexture Hangar Showcase mode for instantaneous initial load
    this.groundMaterial = new THREE.MeshStandardMaterial({
      color: 0x1b212b,
      map: null,
      bumpMap: null,
      bumpScale: 0.0,
      roughness: 0.88,
      metalness: 0.14,
    });
    this.materials.push(this.groundMaterial);

    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMaterial);
    this.groundMesh.name = 'BattlefieldPlane_300x300';
    this.groundMesh.receiveShadow = true;
    this.group.add(this.groundMesh);

    // Subtle tactical reference grid
    this.gridHelper = new THREE.GridHelper(
      config.arenaSize,
      URBAN_GRID_DIVISIONS,
      0x334155,
      0x1e293b
    );
    this.gridHelper.position.y = 0.012;
    const gridMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.18;
      m.depthWrite = false;
      this.gridMaterials.push(m);
      this.materials.push(m);
    });
    this.geometries.push(this.gridHelper.geometry);
    this.group.add(this.gridHelper);

    // Interactive Red Spherical Cursor Marker
    this.cursorReticle = this.buildCursorMarker();
    this.group.add(this.cursorReticle);
  }

  private ensureUrbanBlockPadsMesh(): THREE.InstancedMesh {
    if (this.urbanBlockPadsMesh) {
      return this.urbanBlockPadsMesh;
    }

    const blockCells = getUrbanCityCellsByType('BLOCK');
    const padAssets = getOrCreateUrbanBlockPadAssets(this.maxAnisotropy);
    const instanced = new THREE.InstancedMesh(
      padAssets.geometry,
      padAssets.material,
      blockCells.length
    );
    instanced.name = 'UrbanCityBlockCurbPads_Instanced';
    instanced.receiveShadow = true;
    instanced.castShadow = false;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < blockCells.length; i++) {
      const cell = blockCells[i];
      dummy.position.set(cell.x, 0, cell.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      instanced.setMatrixAt(i, dummy.matrix);
    }
    instanced.instanceMatrix.needsUpdate = true;
    instanced.visible = false;
    this.urbanBlockPadsMesh = instanced;
    this.group.add(instanced);
    return instanced;
  }

  private syncUrbanBlockPadsVisibility(): void {
    const shouldShow =
      !this.isShowcaseMode &&
      this.battleBlockPadsActive &&
      !this.isBossArena &&
      this.currentMapType === 'urban';
    if (shouldShow) {
      this.ensureUrbanBlockPadsMesh().visible = true;
    } else if (this.urbanBlockPadsMesh) {
      this.urbanBlockPadsMesh.visible = false;
    }
  }

  private setGridOpacity(opacity: number): void {
    for (let i = 0; i < this.gridMaterials.length; i++) {
      this.gridMaterials[i].opacity = opacity;
    }
  }

  /**
   * [Phase 91] Lightweight zero-CanvasTexture Hangar Showcase floor mode for Title/Menu screens.
   * Prevents heavy procedural battlefield textures from being generated during initial startup.
   */
  public setShowcaseMode(): void {
    this.isShowcaseMode = true;
    this.battleBlockPadsActive = false;
    this.isBossArena = false;
    this.groundMaterial.color.setHex(0x1b212b);
    this.groundMaterial.map = null;
    this.groundMaterial.bumpMap = null;
    this.groundMaterial.bumpScale = 0.0;
    this.groundMaterial.roughness = 0.88;
    this.groundMaterial.metalness = 0.14;
    this.groundMaterial.needsUpdate = true;
    this.gridHelper.visible = true;
    this.setGridOpacity(0.18);
    if (this.urbanBlockPadsMesh) {
      this.urbanBlockPadsMesh.visible = false;
    }
  }

  /**
   * [Phase 83 Req 4] Toggles whether the 3D elevated Urban City Block curb pads (`Y + 0.10m`)
   * are active in the battlefield scene. Automatically hidden in Desert map, Boss Arena, or when returning to Title Hangar.
   */
  public setBattleBlockPadsActive(active: boolean): void {
    this.battleBlockPadsActive = active;
    this.syncUrbanBlockPadsVisibility();
  }

  /**
   * [Phase 84 Req 2] Toggles Mech Production Zone (Boss Arena) ground mode:
   * hides center city block curb pads so the central open arena is completely flat.
   */
  public setBossArenaMode(isBossArena: boolean): void {
    this.isBossArena = isBossArena;
    this.syncUrbanBlockPadsVisibility();
  }

  /**
   * [Phase 14, Phase 82, Phase 83 & Phase 91] Lazily builds and caches ground textures for the deployed biome
   * ('urban' or 'desert') only upon entering battle.
   */
  public setMapType(mapType: MapType): void {
    this.currentMapType = mapType;
    this.isShowcaseMode = false;
    this.groundMaterial.color.setHex(0xffffff);

    const preset = MAP_PRESETS[mapType].ground;
    if (mapType === 'desert') {
      const { albedoMap, bumpMap } = getOrCreateDesertExpanseTextures(
        preset,
        this.maxAnisotropy
      );
      this.groundMaterial.map = albedoMap;
      this.groundMaterial.bumpMap = bumpMap;
      this.groundMaterial.bumpScale = 0.095;
      this.groundMaterial.roughness = 0.94;
      this.groundMaterial.metalness = 0.04;
      this.groundMaterial.needsUpdate = true;
      this.gridHelper.visible = false;
      this.syncUrbanBlockPadsVisibility();
    } else {
      const { albedoMap, bumpMap } = getOrCreateUrbanRuinsTextures(
        this.maxAnisotropy
      );
      this.groundMaterial.map = albedoMap;
      this.groundMaterial.bumpMap = bumpMap;
      this.groundMaterial.bumpScale = 0.075;
      this.groundMaterial.roughness = 0.88;
      this.groundMaterial.metalness = 0.1;
      this.groundMaterial.needsUpdate = true;
      this.gridHelper.visible = true;
      this.setGridOpacity(0.04);
      this.syncUrbanBlockPadsVisibility();
    }
  }

  private buildCursorMarker(): THREE.Group {
    const markerGroup = new THREE.Group();
    markerGroup.name = 'RedCursorSphereMarker';

    const sphereGeo = new THREE.SphereGeometry(0.32, 20, 20);
    sphereGeo.translate(0, 0.32, 0);
    const sphereMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 0.75,
      roughness: 0.2,
      metalness: 0.3,
    });

    const ringGeo = new THREE.RingGeometry(0.52, 0.65, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });

    this.geometries.push(sphereGeo, ringGeo);
    this.materials.push(sphereMat, ringMat);

    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    sphereMesh.castShadow = true;
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.02;

    markerGroup.add(sphereMesh, ringMesh);
    markerGroup.position.set(0, 0, 7);

    return markerGroup;
  }

  public setCursorWorldPosition(point: THREE.Vector3): void {
    this.cursorReticle.position.set(point.x, 0, point.z);
  }

  public dispose(): void {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
