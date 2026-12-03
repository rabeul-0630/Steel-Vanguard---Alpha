/**
 * @file ObstacleAssetLibrary.ts
 * @description [Phase 80 Requirement 4] Shared Procedural Geometry, CanvasTexture & Material Library
 * for the Remade Urban Ruins (4 Building Variations) & Desert Expanse (3 Rock / Field Container Variations).
 *
 * - All CanvasTextures, BufferGeometries, and MeshStandardMaterials are generated ONCE and cached
 *   with `userData.shared = true`, so every obstacle instance reuses GPU resources with zero frame drops.
 * - `disposeObject3D()` in `ObjectPool.ts` respects `userData.shared = true`, ensuring `cleanupBattleScene()`
 *   removes obstacle instances cleanly from the scene without breaking subsequent sorties.
 */

import * as THREE from 'three';

export interface ObstacleAssetBundle {
  // Shared Unit & Custom Low-Poly Geometries
  readonly unitBoxGeo: THREE.BoxGeometry;
  readonly unitBoxBottomGeo: THREE.BoxGeometry;
  readonly unitCylBottomGeo: THREE.CylinderGeometry;
  readonly rubblePileGeo: THREE.BufferGeometry;
  readonly rockBaseMoundGeo: THREE.BufferGeometry;
  readonly rockJaggedPeakGeo: THREE.BufferGeometry;
  readonly rockBoulderGeo: THREE.BufferGeometry;

  // Urban Ruins Shared Materials
  readonly urbanConcreteFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanConcreteWarmFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanConcretePlainMat: THREE.MeshStandardMaterial;
  readonly urbanConcreteWarmPlainMat: THREE.MeshStandardMaterial;
  readonly urbanBrickFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanBrickPlainMat: THREE.MeshStandardMaterial;
  readonly urbanHighriseFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanInteriorDarkMat: THREE.MeshStandardMaterial;
  readonly urbanSlabEdgeMat: THREE.MeshStandardMaterial;
  readonly urbanRubbleMat: THREE.MeshStandardMaterial;
  readonly urbanBeamWoodRustMat: THREE.MeshStandardMaterial;
  readonly urbanRebarDarkMat: THREE.MeshStandardMaterial;
  readonly urbanWindowRecessMat: THREE.MeshStandardMaterial;

  // Pre-assembled 6-face material arrays (avoiding per-mesh array allocations)
  readonly urbanConcreteBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanConcreteWarmBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanBrickBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanHighriseBoxMats: THREE.MeshStandardMaterial[];

  // Desert Expanse Shared Materials
  readonly desertRockTerracottaMat: THREE.MeshStandardMaterial;
  readonly desertRockOchreMat: THREE.MeshStandardMaterial;
  readonly desertRockDarkUmberMat: THREE.MeshStandardMaterial;
  readonly desertContainerTanMat: THREE.MeshStandardMaterial;
  readonly desertContainerTanAltMat: THREE.MeshStandardMaterial;
  readonly desertContainerFrontMat: THREE.MeshStandardMaterial;
  readonly desertContainerFrameMat: THREE.MeshStandardMaterial;
  readonly desertContainerRoofMat: THREE.MeshStandardMaterial;
  readonly desertWindowGlassMat: THREE.MeshStandardMaterial;
  readonly desertDoorTrimMat: THREE.MeshStandardMaterial;
  readonly desertAntennaSteelMat: THREE.MeshStandardMaterial;
  readonly desertSandbagMat: THREE.MeshStandardMaterial;

  // Pre-assembled 6-face material arrays for Desert Field Containers
  readonly desertContainerMainMats: THREE.MeshStandardMaterial[];
  readonly desertContainerAltMats: THREE.MeshStandardMaterial[];

  // Outer Arena Boundary Wall Materials
  readonly urbanBoundaryWallMat: THREE.MeshStandardMaterial;
  readonly desertBoundaryWallMat: THREE.MeshStandardMaterial;
  readonly boundaryCapMat: THREE.MeshStandardMaterial;
}

let _cachedBundle: ObstacleAssetBundle | null = null;

function markShared<T extends THREE.BufferGeometry | THREE.Material>(asset: T): T {
  asset.userData = { ...(asset.userData || {}), shared: true };
  return asset;
}

/** Deterministic PRNG for crisp, reproducible procedural weathering textures & faceted rocks */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finalizeCanvasTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates weathered concrete facade texture with recessed dark window grids,
 * water/soot streaks, cracks, and subtle exposed plaster patches.
 */
function createUrbanConcreteFacadeTexture(
  baseColor: string,
  stainColor: string,
  cols: number,
  rows: number,
  seed: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  // 1. Base weathered concrete
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);

  // 2. Organic damp & soot mottling
  for (let i = 0; i < 36; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 24 + rand() * 90;
    const h = 20 + rand() * 80;
    ctx.fillStyle = stainColor;
    ctx.globalAlpha = 0.06 + rand() * 0.14;
    ctx.fillRect(x, y, w, h);
  }
  ctx.globalAlpha = 1.0;

  // 3. Subtle horizontal floor spandrel seams
  const rowH = size / rows;
  const colW = size / cols;
  ctx.fillStyle = 'rgba(20, 24, 28, 0.28)';
  for (let r = 0; r < rows; r++) {
    ctx.fillRect(0, r * rowH, size, 4);
  }

  // 4. Recessed dark window openings with mullions & soot drips
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const padX = colW * 0.2;
      const padY = rowH * 0.2;
      const wx = c * colW + padX;
      const wy = r * rowH + padY;
      const ww = colW - padX * 2;
      const wh = rowH - padY * 2;

      // Soot smudge below window sill
      const grad = ctx.createLinearGradient(wx, wy + wh, wx, wy + wh + rowH * 0.36);
      grad.addColorStop(0, 'rgba(18, 20, 22, 0.42)');
      grad.addColorStop(1, 'rgba(18, 20, 22, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(wx - 2, wy + wh, ww + 4, rowH * 0.36);

      // Outer concrete lintel & sill highlight
      ctx.fillStyle = 'rgba(230, 232, 226, 0.28)';
      ctx.fillRect(wx - 3, wy - 4, ww + 6, 4);
      ctx.fillStyle = 'rgba(25, 28, 32, 0.55)';
      ctx.fillRect(wx - 3, wy + wh, ww + 6, 5);

      // Dark hollowed window interior
      ctx.fillStyle = rand() > 0.22 ? '#11151b' : '#1b2128';
      ctx.fillRect(wx, wy, ww, wh);

      // Inner top shadow depth
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(wx, wy, ww, wh * 0.28);

      // Broken / intact dark wooden or steel window mullions
      ctx.fillStyle = '#3b3732';
      if (rand() > 0.25) {
        ctx.fillRect(wx + ww * 0.47, wy, Math.max(2, ww * 0.07), wh);
      }
      if (rand() > 0.3) {
        ctx.fillRect(wx, wy + wh * 0.42, ww, Math.max(2, wh * 0.06));
      }

      // Occasional faint cracked glass glint
      if (rand() > 0.65) {
        ctx.fillStyle = 'rgba(130, 155, 175, 0.16)';
        ctx.beginPath();
        ctx.moveTo(wx + 2, wy + wh - 2);
        ctx.lineTo(wx + ww * 0.55, wy + wh - 2);
        ctx.lineTo(wx + 2, wy + wh * 0.45);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // 5. Fine concrete cracks & battle blast scorching near bottom
  ctx.strokeStyle = 'rgba(20, 22, 24, 0.45)';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 16; i++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rand() - 0.5) * 32;
      cy += rand() * 24;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  const bottomGrad = ctx.createLinearGradient(0, size * 0.72, 0, size);
  bottomGrad.addColorStop(0, 'rgba(18, 18, 18, 0.0)');
  bottomGrad.addColorStop(1, 'rgba(18, 18, 18, 0.44)');
  ctx.fillStyle = bottomGrad;
  ctx.fillRect(0, size * 0.72, size, size * 0.28);

  return finalizeCanvasTexture(canvas);
}

/**
 * Generates weathered plain concrete texture (cracks, grime, panel seams, no windows).
 */
function createUrbanConcretePlainTexture(
  baseColor: string,
  seed: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(25,28,32,0.12)' : 'rgba(220,222,214,0.09)';
    ctx.fillRect(
      rand() * size,
      rand() * size,
      12 + rand() * 44,
      10 + rand() * 42
    );
  }

  // Concrete panel grid seams
  ctx.strokeStyle = 'rgba(20, 22, 26, 0.22)';
  ctx.lineWidth = 1.5;
  for (let p = 64; p < size; p += 64) {
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
  }

  // Cracks
  ctx.strokeStyle = 'rgba(15, 17, 20, 0.42)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 10; i++) {
    let x = rand() * size;
    let y = rand() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      x += (rand() - 0.5) * 28;
      y += (rand() - 0.5) * 28;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  return finalizeCanvasTexture(canvas);
}

/**
 * Generates dark weathered brick/old-town facade texture with soot & recessed windows (Type C).
 */
const URBAN_BRICK_PALETTE = [
  '#4e3c31',
  '#584438',
  '#624c3e',
  '#6c5444',
  '#755b4a',
] as const;

function createUrbanBrickFacadeTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  // Dark weathered brown/taupe masonry base
  ctx.fillStyle = '#5e493c';
  ctx.fillRect(0, 0, size, size);

  // Subtle brick courses (pre-computed palette avoids per-brick string allocation)
  const brickH = 8;
  const brickW = 18;
  for (let y = 0; y < size; y += brickH) {
    const offset = ((y / brickH) % 2) * (brickW * 0.5);
    for (let x = -brickW; x < size; x += brickW) {
      ctx.fillStyle =
        URBAN_BRICK_PALETTE[Math.floor(rand() * URBAN_BRICK_PALETTE.length)];
      ctx.fillRect(x + offset + 1, y + 1, brickW - 2, brickH - 2);
    }
  }

  // Heavy soot & burnt blast streaks
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = 'rgba(16, 12, 10, 0.22)';
    ctx.fillRect(
      rand() * size,
      rand() * size,
      14 + rand() * 44,
      16 + rand() * 48
    );
  }

  // 3x4 Recessed dark window openings with stone lintels
  const cols = 3;
  const rows = 4;
  const colW = size / cols;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    // Stone cornice band
    ctx.fillStyle = 'rgba(34, 27, 22, 0.55)';
    ctx.fillRect(0, r * rowH, size, 6);
    for (let c = 0; c < cols; c++) {
      const wx = c * colW + colW * 0.23;
      const wy = r * rowH + rowH * 0.2;
      const ww = colW * 0.54;
      const wh = rowH * 0.6;

      ctx.fillStyle = '#7e6a5a';
      ctx.fillRect(wx - 4, wy - 5, ww + 8, 5);
      ctx.fillRect(wx - 4, wy + wh, ww + 8, 6);

      ctx.fillStyle = '#120f0e';
      ctx.fillRect(wx, wy, ww, wh);

      ctx.fillStyle = '#3a2d25';
      ctx.fillRect(wx + ww * 0.46, wy, 4, wh);
      ctx.fillRect(wx, wy + wh * 0.42, ww, 4);
    }
  }

  return finalizeCanvasTexture(canvas);
}

/**
 * Generates crushed concrete rubble & ash debris texture.
 */
function createUrbanRubbleTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  ctx.fillStyle = '#535552';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 240; i++) {
    const shade = 48 + Math.floor(rand() * 82);
    ctx.fillStyle = `rgb(${shade}, ${shade - 2}, ${shade - 5})`;
    const w = 6 + rand() * 18;
    const h = 5 + rand() * 16;
    ctx.fillRect(rand() * size, rand() * size, w, h);
  }
  for (let i = 0; i < 80; i++) {
    ctx.fillStyle = 'rgba(18, 20, 22, 0.42)';
    ctx.fillRect(rand() * size, rand() * size, 4 + rand() * 10, 4 + rand() * 10);
  }

  return finalizeCanvasTexture(canvas, 2, 2);
}

/**
 * Generates crisp Desert Tan military field container side panel texture (modular steel seams & sand dust).
 */
function createDesertContainerSideTexture(
  baseHex: string,
  seed: number
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Crisp vertical insulated wall panel seams (modular flat-pack container ribs)
  const panelCount = 6;
  const panelW = size / panelCount;
  for (let i = 0; i < panelCount; i++) {
    const px = i * panelW;
    ctx.fillStyle = 'rgba(65, 52, 30, 0.22)';
    ctx.fillRect(px, 0, 2, size);
    ctx.fillStyle = 'rgba(255, 248, 228, 0.16)';
    ctx.fillRect(px + 2, 0, 1.5, size);
  }

  // Subtle top/bottom structural rail bands
  ctx.fillStyle = 'rgba(72, 58, 34, 0.28)';
  ctx.fillRect(0, 0, size, 10);
  ctx.fillRect(0, size - 12, size, 12);

  // Fine desert dust weathering along lower third
  const dustGrad = ctx.createLinearGradient(0, size * 0.65, 0, size);
  dustGrad.addColorStop(0, 'rgba(130, 102, 62, 0.0)');
  dustGrad.addColorStop(1, 'rgba(122, 94, 56, 0.32)');
  ctx.fillStyle = dustGrad;
  ctx.fillRect(0, size * 0.65, size, size * 0.35);

  // Faint sun-faded weathering speckles
  for (let i = 0; i < 32; i++) {
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(255, 246, 220, 0.06)' : 'rgba(85, 68, 40, 0.06)';
    ctx.fillRect(rand() * size, rand() * size, 10 + rand() * 20, 6 + rand() * 12);
  }

  return finalizeCanvasTexture(canvas);
}

/**
 * Generates Desert Tan field container front/end texture with recessed framed window & steel door.
 */
function createDesertContainerFrontTexture(baseHex: string): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(0.5, 0.5);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Vertical seam lines
  ctx.fillStyle = 'rgba(65, 52, 30, 0.2)';
  ctx.fillRect(size * 0.5, 0, 3, size);
  ctx.fillRect(0, 0, size, 18);
  ctx.fillRect(0, size - 22, size, 22);

  // Left half: Recessed Tactical Framed Window (matches GS Housing desert container reference)
  const wx = 52;
  const wy = 112;
  const ww = 180;
  const wh = 165;
  ctx.fillStyle = '#8b7752';
  ctx.fillRect(wx - 10, wy - 10, ww + 20, wh + 20);
  ctx.fillStyle = '#e5d4a6';
  ctx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
  ctx.fillStyle = '#182029';
  ctx.fillRect(wx, wy, ww, wh);
  // Subtle glass reflection diagonal
  ctx.fillStyle = 'rgba(180, 210, 230, 0.14)';
  ctx.beginPath();
  ctx.moveTo(wx, wy + wh);
  ctx.lineTo(wx + ww * 0.58, wy);
  ctx.lineTo(wx + ww * 0.78, wy);
  ctx.lineTo(wx + ww * 0.2, wy + wh);
  ctx.closePath();
  ctx.fill();
  // Window divider bars
  ctx.fillStyle = '#d4c192';
  ctx.fillRect(wx + ww * 0.48, wy, 7, wh);
  ctx.fillRect(wx, wy + wh * 0.52, ww, 5);

  // Right half: Recessed Steel Access Door with hinge & handle detail
  const dx = 294;
  const dy = 74;
  const dw = 166;
  const dh = 414;
  ctx.fillStyle = '#7e6b48';
  ctx.fillRect(dx - 8, dy - 8, dw + 16, dh + 8);
  ctx.fillStyle = '#cbb580';
  ctx.fillRect(dx, dy, dw, dh);
  ctx.strokeStyle = 'rgba(62, 50, 30, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(dx + 14, dy + 16, dw - 28, dh * 0.42);
  ctx.strokeRect(dx + 14, dy + dh * 0.48, dw - 28, dh * 0.44);
  // Door handle
  ctx.fillStyle = '#2d333b';
  ctx.fillRect(dx + 20, dy + dh * 0.48, 22, 8);
  ctx.fillRect(dx + 22, dy + dh * 0.44, 8, 22);

  // Lower dust wash
  const dustGrad = ctx.createLinearGradient(0, size * 0.7, 0, size);
  dustGrad.addColorStop(0, 'rgba(130, 102, 62, 0.0)');
  dustGrad.addColorStop(1, 'rgba(118, 90, 52, 0.34)');
  ctx.fillStyle = dustGrad;
  ctx.fillRect(0, size * 0.7, size, size * 0.3);

  return finalizeCanvasTexture(canvas);
}

/**
 * Builds an angular, faceted low-poly rock geometry (non-indexed for razor-sharp flat shading)
 * with base resting flush at `y = 0` and unit radius/height around `1.0`.
 */
function createFacetedRockGeometry(
  kind: 'mound' | 'peak' | 'boulder',
  seed: number
): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  let baseGeo: THREE.BufferGeometry;

  if (kind === 'peak') {
    // Tall angular sedimentary spire (6-sided tapered prism with jagged displaced vertices)
    baseGeo = new THREE.ConeGeometry(0.55, 1.0, 6, 3);
    baseGeo.translate(0, 0.5, 0);
  } else if (kind === 'mound') {
    // Broad stratified rock pedestal
    baseGeo = new THREE.CylinderGeometry(0.42, 0.62, 1.0, 7, 2);
    baseGeo.translate(0, 0.5, 0);
  } else {
    // Angular boulder chunk
    baseGeo = new THREE.DodecahedronGeometry(0.55, 0);
    baseGeo.translate(0, 0.36, 0);
  }

  const posAttr = baseGeo.attributes.position as THREE.BufferAttribute;
  // Quantized spatial hash so shared vertices displace identically before non-indexing
  const dispCache = new Map<string, [number, number, number]>();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);

    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    let delta = dispCache.get(key);
    if (!delta) {
      if (y <= 0.02) {
        // Keep base flush with ground plane `y = 0`
        const radialSpread = 0.85 + rand() * 0.32;
        delta = [x * (radialSpread - 1), -y, z * (radialSpread - 1)];
      } else if (kind === 'peak') {
        const strataShearX = y * 0.22; // Slanted sedimentary strata feel
        const jitter = (1.0 - y * 0.45) * 0.16;
        delta = [
          strataShearX + (rand() - 0.5) * jitter,
          (rand() - 0.5) * 0.09,
          (rand() - 0.5) * jitter,
        ];
      } else if (kind === 'mound') {
        const jitter = 0.18;
        delta = [
          (rand() - 0.5) * jitter,
          (rand() - 0.5) * 0.12,
          (rand() - 0.5) * jitter,
        ];
      } else {
        delta = [
          (rand() - 0.5) * 0.16,
          (rand() - 0.5) * 0.12,
          (rand() - 0.5) * 0.16,
        ];
      }
      dispCache.set(key, delta);
    }

    posAttr.setXYZ(i, x + delta[0], Math.max(0, y + delta[1]), z + delta[2]);
  }

  const nonIndexed = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  if (nonIndexed !== baseGeo) {
    baseGeo.dispose();
  }
  nonIndexed.computeVertexNormals();
  return markShared(nonIndexed);
}

/**
 * Builds a low-poly sloped concrete rubble mound geometry resting flush at `y = 0`.
 */
function createRubblePileGeometry(seed: number): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const raw = new THREE.CylinderGeometry(0.24, 0.62, 1.0, 7, 2);
  raw.translate(0, 0.5, 0);

  const posAttr = raw.attributes.position as THREE.BufferAttribute;
  const cache = new Map<string, [number, number, number]>();
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    let d = cache.get(key);
    if (!d) {
      if (y <= 0.02) {
        d = [(rand() - 0.5) * 0.14, -y, (rand() - 0.5) * 0.14];
      } else {
        d = [
          (rand() - 0.5) * 0.2,
          (rand() - 0.5) * 0.18,
          (rand() - 0.5) * 0.2,
        ];
      }
      cache.set(key, d);
    }
    posAttr.setXYZ(i, x + d[0], Math.max(0, y + d[1]), z + d[2]);
  }

  const nonIndexed = raw.index ? raw.toNonIndexed() : raw;
  if (nonIndexed !== raw) {
    raw.dispose();
  }
  nonIndexed.computeVertexNormals();
  return markShared(nonIndexed);
}

interface UrbanObstacleSubBundle {
  readonly rubblePileGeo: THREE.BufferGeometry;
  readonly urbanConcreteFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanConcreteWarmFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanConcretePlainMat: THREE.MeshStandardMaterial;
  readonly urbanConcreteWarmPlainMat: THREE.MeshStandardMaterial;
  readonly urbanBrickFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanBrickPlainMat: THREE.MeshStandardMaterial;
  readonly urbanHighriseFacadeMat: THREE.MeshStandardMaterial;
  readonly urbanInteriorDarkMat: THREE.MeshStandardMaterial;
  readonly urbanSlabEdgeMat: THREE.MeshStandardMaterial;
  readonly urbanRubbleMat: THREE.MeshStandardMaterial;
  readonly urbanBeamWoodRustMat: THREE.MeshStandardMaterial;
  readonly urbanRebarDarkMat: THREE.MeshStandardMaterial;
  readonly urbanWindowRecessMat: THREE.MeshStandardMaterial;
  readonly urbanConcreteBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanConcreteWarmBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanBrickBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanHighriseBoxMats: THREE.MeshStandardMaterial[];
  readonly urbanBoundaryWallMat: THREE.MeshStandardMaterial;
}

interface DesertObstacleSubBundle {
  readonly rockBaseMoundGeo: THREE.BufferGeometry;
  readonly rockJaggedPeakGeo: THREE.BufferGeometry;
  readonly rockBoulderGeo: THREE.BufferGeometry;
  readonly desertRockTerracottaMat: THREE.MeshStandardMaterial;
  readonly desertRockOchreMat: THREE.MeshStandardMaterial;
  readonly desertRockDarkUmberMat: THREE.MeshStandardMaterial;
  readonly desertContainerTanMat: THREE.MeshStandardMaterial;
  readonly desertContainerTanAltMat: THREE.MeshStandardMaterial;
  readonly desertContainerFrontMat: THREE.MeshStandardMaterial;
  readonly desertContainerFrameMat: THREE.MeshStandardMaterial;
  readonly desertContainerRoofMat: THREE.MeshStandardMaterial;
  readonly desertWindowGlassMat: THREE.MeshStandardMaterial;
  readonly desertDoorTrimMat: THREE.MeshStandardMaterial;
  readonly desertAntennaSteelMat: THREE.MeshStandardMaterial;
  readonly desertSandbagMat: THREE.MeshStandardMaterial;
  readonly desertContainerMainMats: THREE.MeshStandardMaterial[];
  readonly desertContainerAltMats: THREE.MeshStandardMaterial[];
  readonly desertBoundaryWallMat: THREE.MeshStandardMaterial;
}

let _cachedUrbanSubBundle: UrbanObstacleSubBundle | null = null;
let _cachedDesertSubBundle: DesertObstacleSubBundle | null = null;

function getOrCreateUrbanSubBundle(): UrbanObstacleSubBundle {
  if (_cachedUrbanSubBundle) return _cachedUrbanSubBundle;

  const rubblePileGeo = createRubblePileGeometry(8011);

  const urbanConcreteFacadeTex = createUrbanConcreteFacadeTexture(
    '#9fa39c',
    '#434844',
    4,
    4,
    8101
  );
  const urbanConcreteWarmTex = createUrbanConcreteFacadeTexture(
    '#afa58e',
    '#4c4538',
    4,
    3,
    8102
  );
  const urbanConcretePlainTex = createUrbanConcretePlainTexture('#8e928d', 8103);
  const urbanConcreteWarmPlainTex = createUrbanConcretePlainTexture('#9c927d', 8104);
  const urbanBrickFacadeTex = createUrbanBrickFacadeTexture(8105);
  const urbanHighriseFacadeTex = createUrbanConcreteFacadeTexture(
    '#878a87',
    '#2f3235',
    5,
    6,
    8106
  );
  const urbanRubbleTex = createUrbanRubbleTexture(8107);

  const urbanConcreteFacadeMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanConcreteFacadeTex,
      roughness: 0.88,
      metalness: 0.06,
    })
  );
  const urbanConcreteWarmFacadeMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanConcreteWarmTex,
      roughness: 0.89,
      metalness: 0.05,
    })
  );
  const urbanConcretePlainMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanConcretePlainTex,
      roughness: 0.91,
      metalness: 0.05,
    })
  );
  const urbanConcreteWarmPlainMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanConcreteWarmPlainTex,
      roughness: 0.91,
      metalness: 0.05,
    })
  );
  const urbanBrickFacadeMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanBrickFacadeTex,
      roughness: 0.9,
      metalness: 0.06,
    })
  );
  const urbanBrickPlainMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x5c473b,
      roughness: 0.92,
      metalness: 0.06,
    })
  );
  const urbanHighriseFacadeMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanHighriseFacadeTex,
      roughness: 0.86,
      metalness: 0.08,
    })
  );
  const urbanInteriorDarkMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x1b1e23,
      roughness: 0.96,
      metalness: 0.05,
    })
  );
  const urbanSlabEdgeMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x8b8e88,
      roughness: 0.9,
      metalness: 0.06,
    })
  );
  const urbanRubbleMat = markShared(
    new THREE.MeshStandardMaterial({
      map: urbanRubbleTex,
      roughness: 0.95,
      metalness: 0.04,
      flatShading: true,
    })
  );
  const urbanBeamWoodRustMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x564133,
      roughness: 0.86,
      metalness: 0.24,
    })
  );
  const urbanRebarDarkMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x262a30,
      roughness: 0.54,
      metalness: 0.78,
    })
  );
  const urbanWindowRecessMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x0d1117,
      roughness: 0.36,
      metalness: 0.3,
    })
  );
  const urbanBoundaryWallMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x222831,
      roughness: 0.85,
      metalness: 0.3,
    })
  );

  // BoxGeometry face order: [+X, -X, +Y (Roof), -Y (Bottom), +Z, -Z]
  const urbanConcreteBoxMats = [
    urbanConcreteFacadeMat,
    urbanConcreteFacadeMat,
    urbanConcretePlainMat,
    urbanInteriorDarkMat,
    urbanConcreteFacadeMat,
    urbanConcreteFacadeMat,
  ];
  const urbanConcreteWarmBoxMats = [
    urbanConcreteWarmFacadeMat,
    urbanConcreteWarmFacadeMat,
    urbanConcreteWarmPlainMat,
    urbanInteriorDarkMat,
    urbanConcreteWarmFacadeMat,
    urbanConcreteWarmFacadeMat,
  ];
  const urbanBrickBoxMats = [
    urbanBrickFacadeMat,
    urbanBrickFacadeMat,
    urbanBrickPlainMat,
    urbanInteriorDarkMat,
    urbanBrickFacadeMat,
    urbanBrickFacadeMat,
  ];
  const urbanHighriseBoxMats = [
    urbanHighriseFacadeMat,
    urbanHighriseFacadeMat,
    urbanConcretePlainMat,
    urbanInteriorDarkMat,
    urbanHighriseFacadeMat,
    urbanHighriseFacadeMat,
  ];

  _cachedUrbanSubBundle = {
    rubblePileGeo,
    urbanConcreteFacadeMat,
    urbanConcreteWarmFacadeMat,
    urbanConcretePlainMat,
    urbanConcreteWarmPlainMat,
    urbanBrickFacadeMat,
    urbanBrickPlainMat,
    urbanHighriseFacadeMat,
    urbanInteriorDarkMat,
    urbanSlabEdgeMat,
    urbanRubbleMat,
    urbanBeamWoodRustMat,
    urbanRebarDarkMat,
    urbanWindowRecessMat,
    urbanConcreteBoxMats,
    urbanConcreteWarmBoxMats,
    urbanBrickBoxMats,
    urbanHighriseBoxMats,
    urbanBoundaryWallMat,
  };
  return _cachedUrbanSubBundle;
}

function getOrCreateDesertSubBundle(): DesertObstacleSubBundle {
  if (_cachedDesertSubBundle) return _cachedDesertSubBundle;

  const rockBaseMoundGeo = createFacetedRockGeometry('mound', 8021);
  const rockJaggedPeakGeo = createFacetedRockGeometry('peak', 8031);
  const rockBoulderGeo = createFacetedRockGeometry('boulder', 8041);

  const desertContainerSideTex = createDesertContainerSideTexture('#d6c294', 8201);
  const desertContainerSideAltTex = createDesertContainerSideTexture('#c8b07a', 8202);
  const desertContainerFrontTex = createDesertContainerFrontTexture('#d6c294');

  const desertRockTerracottaMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x9e5a3c,
      roughness: 0.93,
      metalness: 0.04,
      flatShading: true,
    })
  );
  const desertRockOchreMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xb8734b,
      roughness: 0.91,
      metalness: 0.04,
      flatShading: true,
    })
  );
  const desertRockDarkUmberMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x7c4329,
      roughness: 0.95,
      metalness: 0.05,
      flatShading: true,
    })
  );
  const desertContainerTanMat = markShared(
    new THREE.MeshStandardMaterial({
      map: desertContainerSideTex,
      roughness: 0.66,
      metalness: 0.24,
    })
  );
  const desertContainerTanAltMat = markShared(
    new THREE.MeshStandardMaterial({
      map: desertContainerSideAltTex,
      roughness: 0.7,
      metalness: 0.22,
    })
  );
  const desertContainerFrontMat = markShared(
    new THREE.MeshStandardMaterial({
      map: desertContainerFrontTex,
      roughness: 0.66,
      metalness: 0.24,
    })
  );
  const desertContainerFrameMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xb59c6a,
      roughness: 0.56,
      metalness: 0.4,
    })
  );
  const desertContainerRoofMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xc9b584,
      roughness: 0.76,
      metalness: 0.2,
    })
  );
  const desertWindowGlassMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x151e28,
      roughness: 0.22,
      metalness: 0.65,
    })
  );
  const desertDoorTrimMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x7a6a4b,
      roughness: 0.64,
      metalness: 0.36,
    })
  );
  const desertAntennaSteelMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x2c323b,
      roughness: 0.44,
      metalness: 0.82,
    })
  );
  const desertSandbagMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xb79d6e,
      roughness: 0.94,
      metalness: 0.03,
      flatShading: true,
    })
  );
  const desertBoundaryWallMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x6e432b,
      roughness: 0.9,
      metalness: 0.14,
    })
  );

  const desertContainerMainMats = [
    desertContainerFrontMat,
    desertContainerFrontMat,
    desertContainerRoofMat,
    desertContainerFrameMat,
    desertContainerTanMat,
    desertContainerTanMat,
  ];
  const desertContainerAltMats = [
    desertContainerFrontMat,
    desertContainerFrontMat,
    desertContainerRoofMat,
    desertContainerFrameMat,
    desertContainerTanAltMat,
    desertContainerTanAltMat,
  ];

  _cachedDesertSubBundle = {
    rockBaseMoundGeo,
    rockJaggedPeakGeo,
    rockBoulderGeo,
    desertRockTerracottaMat,
    desertRockOchreMat,
    desertRockDarkUmberMat,
    desertContainerTanMat,
    desertContainerTanAltMat,
    desertContainerFrontMat,
    desertContainerFrameMat,
    desertContainerRoofMat,
    desertWindowGlassMat,
    desertDoorTrimMat,
    desertAntennaSteelMat,
    desertSandbagMat,
    desertContainerMainMats,
    desertContainerAltMats,
    desertBoundaryWallMat,
  };
  return _cachedDesertSubBundle;
}

/**
 * [Phase 91] Returns the lazily initialized, biome-isolated shared asset bundle for map obstacles.
 * Common unit primitives are created immediately, while Urban Ruins and Desert Expanse CanvasTextures
 * & custom geometries are strictly generated ONLY when deploying into their respective biome.
 */
export function getSharedObstacleAssets(): ObstacleAssetBundle {
  if (_cachedBundle) return _cachedBundle;

  // Lightweight biome-agnostic primitives
  const unitBoxGeo = markShared(new THREE.BoxGeometry(1, 1, 1));
  const unitBoxBottomGeo = markShared(new THREE.BoxGeometry(1, 1, 1));
  unitBoxBottomGeo.translate(0, 0.5, 0);
  const unitCylBottomGeo = markShared(new THREE.CylinderGeometry(0.5, 0.5, 1, 8));
  unitCylBottomGeo.translate(0, 0.5, 0);
  const boundaryCapMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x161a22,
      roughness: 0.66,
      metalness: 0.65,
    })
  );

  _cachedBundle = {
    unitBoxGeo,
    unitBoxBottomGeo,
    unitCylBottomGeo,
    boundaryCapMat,

    // Lazy Urban Ruins Getters (generated ONLY when deploying into Urban Ruins)
    get rubblePileGeo() {
      return getOrCreateUrbanSubBundle().rubblePileGeo;
    },
    get urbanConcreteFacadeMat() {
      return getOrCreateUrbanSubBundle().urbanConcreteFacadeMat;
    },
    get urbanConcreteWarmFacadeMat() {
      return getOrCreateUrbanSubBundle().urbanConcreteWarmFacadeMat;
    },
    get urbanConcretePlainMat() {
      return getOrCreateUrbanSubBundle().urbanConcretePlainMat;
    },
    get urbanConcreteWarmPlainMat() {
      return getOrCreateUrbanSubBundle().urbanConcreteWarmPlainMat;
    },
    get urbanBrickFacadeMat() {
      return getOrCreateUrbanSubBundle().urbanBrickFacadeMat;
    },
    get urbanBrickPlainMat() {
      return getOrCreateUrbanSubBundle().urbanBrickPlainMat;
    },
    get urbanHighriseFacadeMat() {
      return getOrCreateUrbanSubBundle().urbanHighriseFacadeMat;
    },
    get urbanInteriorDarkMat() {
      return getOrCreateUrbanSubBundle().urbanInteriorDarkMat;
    },
    get urbanSlabEdgeMat() {
      return getOrCreateUrbanSubBundle().urbanSlabEdgeMat;
    },
    get urbanRubbleMat() {
      return getOrCreateUrbanSubBundle().urbanRubbleMat;
    },
    get urbanBeamWoodRustMat() {
      return getOrCreateUrbanSubBundle().urbanBeamWoodRustMat;
    },
    get urbanRebarDarkMat() {
      return getOrCreateUrbanSubBundle().urbanRebarDarkMat;
    },
    get urbanWindowRecessMat() {
      return getOrCreateUrbanSubBundle().urbanWindowRecessMat;
    },
    get urbanConcreteBoxMats() {
      return getOrCreateUrbanSubBundle().urbanConcreteBoxMats;
    },
    get urbanConcreteWarmBoxMats() {
      return getOrCreateUrbanSubBundle().urbanConcreteWarmBoxMats;
    },
    get urbanBrickBoxMats() {
      return getOrCreateUrbanSubBundle().urbanBrickBoxMats;
    },
    get urbanHighriseBoxMats() {
      return getOrCreateUrbanSubBundle().urbanHighriseBoxMats;
    },
    get urbanBoundaryWallMat() {
      return getOrCreateUrbanSubBundle().urbanBoundaryWallMat;
    },

    // Lazy Desert Expanse Getters (generated ONLY when deploying into Desert Expanse)
    get rockBaseMoundGeo() {
      return getOrCreateDesertSubBundle().rockBaseMoundGeo;
    },
    get rockJaggedPeakGeo() {
      return getOrCreateDesertSubBundle().rockJaggedPeakGeo;
    },
    get rockBoulderGeo() {
      return getOrCreateDesertSubBundle().rockBoulderGeo;
    },
    get desertRockTerracottaMat() {
      return getOrCreateDesertSubBundle().desertRockTerracottaMat;
    },
    get desertRockOchreMat() {
      return getOrCreateDesertSubBundle().desertRockOchreMat;
    },
    get desertRockDarkUmberMat() {
      return getOrCreateDesertSubBundle().desertRockDarkUmberMat;
    },
    get desertContainerTanMat() {
      return getOrCreateDesertSubBundle().desertContainerTanMat;
    },
    get desertContainerTanAltMat() {
      return getOrCreateDesertSubBundle().desertContainerTanAltMat;
    },
    get desertContainerFrontMat() {
      return getOrCreateDesertSubBundle().desertContainerFrontMat;
    },
    get desertContainerFrameMat() {
      return getOrCreateDesertSubBundle().desertContainerFrameMat;
    },
    get desertContainerRoofMat() {
      return getOrCreateDesertSubBundle().desertContainerRoofMat;
    },
    get desertWindowGlassMat() {
      return getOrCreateDesertSubBundle().desertWindowGlassMat;
    },
    get desertDoorTrimMat() {
      return getOrCreateDesertSubBundle().desertDoorTrimMat;
    },
    get desertAntennaSteelMat() {
      return getOrCreateDesertSubBundle().desertAntennaSteelMat;
    },
    get desertSandbagMat() {
      return getOrCreateDesertSubBundle().desertSandbagMat;
    },
    get desertContainerMainMats() {
      return getOrCreateDesertSubBundle().desertContainerMainMats;
    },
    get desertContainerAltMats() {
      return getOrCreateDesertSubBundle().desertContainerAltMats;
    },
    get desertBoundaryWallMat() {
      return getOrCreateDesertSubBundle().desertBoundaryWallMat;
    },
  };

  return _cachedBundle;
}
