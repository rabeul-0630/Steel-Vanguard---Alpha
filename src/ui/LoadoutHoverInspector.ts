/**
 * @file LoadoutHoverInspector.ts
 * @description Shared 3D Model Preview & Spec Diff Bar Hover Inspector for Hangar & Field Armory ([B]).
 *
 * WebGL Resource & Context Protection:
 * - Maintains strictly ONE shared mini THREE.WebGLRenderer instance (`280 x 150px`), lazily initialized on first hover.
 * - Swaps only the inner 3D model group on target change and safely disposes non-shared resources via `disposeObject3D`
 *   (preserving all `userData.shared === true` battle geometries & materials).
 * - Immediately pauses the turntable animation loop when hidden or leaving loadout screens, and fully disposes all GPU
 *   resources (`envMap`, lights, grid, geometries, materials, renderer) when `dispose()` is invoked.
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  WEAPONS_CONFIG,
  WeaponDataSpec,
  WeaponType,
} from '../config/WeaponConfig';
import {
  ARM_CONFIGS,
  CAMO_PALETTES,
  CamoId,
  MAIN_FRAMES_CONFIG,
  MainFrameSpec,
  MainFrameType,
} from '../config/MechConfig';
import type { FactionId } from '../config/SceneConfig';
import { t } from '../config/i18n';
import { disposeObject3D } from '../core/ObjectPool';
import {
  buildMainFrameBipedalChassis,
  buildMainFrameCore,
  buildProceduralWeapon,
} from '../entities/models/MechProceduralModels';
import { ArmPart } from '../entities/ArmPart';

export type InspectorPlacement = 'right' | 'left' | 'top';

export interface WeaponHoverTarget {
  readonly kind: 'weapon';
  readonly side: 'left' | 'right';
  readonly weaponType: WeaponType;
  readonly equippedWeaponType: WeaponType;
  readonly faction: FactionId;
  readonly anchorRect: DOMRect;
  readonly placement: InspectorPlacement;
}

export interface FrameHoverTarget {
  readonly kind: 'frame';
  readonly frameType: MainFrameType;
  readonly equippedFrameType: MainFrameType;
  readonly faction: FactionId;
  readonly camoId: CamoId;
  readonly anchorRect: DOMRect;
  readonly placement: InspectorPlacement;
}

export type LoadoutHoverTarget = WeaponHoverTarget | FrameHoverTarget;

export interface WeaponCardSummaryMetrics {
  /** Normalized sustained firepower score (0..100) for compact card summary bar */
  readonly firepowerPct: number;
  /** Normalized reload agility score (0..100, shorter reload = higher bar) */
  readonly reloadSpeedPct: number;
  /** Live damage per shot */
  readonly damage: number;
  /** Live reload duration in seconds */
  readonly reloadDuration: number;
  /** Live magazine size */
  readonly magazineSize: number;
  /** Translation key for the primary ammo/projectile classification */
  readonly ammoTagKey: string;
}

interface SpecRowData {
  readonly labelKey: string;
  readonly codeLabel: string;
  /** Normalized 0..100 performance score for hovered part */
  readonly hoveredPct: number;
  /** Normalized 0..100 performance score for currently equipped part */
  readonly equippedPct: number;
  /** Formatted actual value displayed on the right */
  readonly valueText: string;
  /** Performance comparison state relative to equipped part */
  readonly diffState: 'same' | 'gain' | 'loss';
  /** Formatted delta string (e.g. "+42", "-0.4s") */
  readonly diffText: string;
}

interface WeaponBounds {
  readonly maxDamage: number;
  readonly maxDps: number;
  readonly maxMagazine: number;
  readonly maxRange: number;
  readonly minReload: number;
}

interface FrameBounds {
  readonly maxHp: number;
  readonly maxSpeed: number;
  readonly maxThruster: number;
  readonly maxAgility: number;
  readonly maxWeightTier: number;
}

const VIEWPORT_WIDTH = 280;
const VIEWPORT_HEIGHT = 150;
const POPUP_WIDTH = 310;
const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 12;
const SHOW_DEBOUNCE_MS = 60;
const HIDE_FADE_MS = 120;
const TURNTABLE_RAD_PER_SEC = 0.6;

// Reusable scratch math objects (zero per-frame GC allocations)
const _bbox = new THREE.Box3();
const _boxSize = new THREE.Vector3();
const _boxCenter = new THREE.Vector3();

let _cachedSoftwareGl: boolean | null = null;

function detectSoftwareWebGL(): boolean {
  if (_cachedSoftwareGl !== null) return _cachedSoftwareGl;
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) {
      _cachedSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    _cachedSoftwareGl =
      /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    _cachedSoftwareGl = false;
  }
  return _cachedSoftwareGl;
}

function getWeaponRangeMeters(spec: WeaponDataSpec): number {
  if (spec.projectile.isHitscanBeam && typeof spec.projectile.maxRange === 'number') {
    return spec.projectile.maxRange;
  }
  return spec.projectile.speed * spec.projectile.maxLifetime;
}

function getWeaponDps(spec: WeaponDataSpec): number {
  return spec.fireRate * spec.projectile.damage;
}

function getWeaponAmmoTagKey(spec: WeaponDataSpec): string {
  const p = spec.projectile;
  if (p.isHitscanBeam) return 'inspector_ammo_beam';
  if (p.appliesBurnDot) return 'inspector_ammo_flame';
  if (p.hasMissileTrail) return 'inspector_ammo_missile';
  if (p.isExplosive) return 'inspector_ammo_explosive';
  if (p.speed >= 300) return 'inspector_ammo_hitscan';
  return 'inspector_ammo_projectile';
}

function getWeaponBounds(): WeaponBounds {
  const specs = Object.values(WEAPONS_CONFIG);
  let maxDamage = 1;
  let maxDps = 1;
  let maxMagazine = 1;
  let maxRange = 1;
  let minReload = Number.POSITIVE_INFINITY;

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    if (s.projectile.damage > maxDamage) maxDamage = s.projectile.damage;
    const dps = getWeaponDps(s);
    if (dps > maxDps) maxDps = dps;
    if (s.magazineSize > maxMagazine) maxMagazine = s.magazineSize;
    const range = getWeaponRangeMeters(s);
    if (range > maxRange) maxRange = range;
    if (s.reloadDuration < minReload) minReload = s.reloadDuration;
  }

  return {
    maxDamage,
    maxDps,
    maxMagazine,
    maxRange,
    minReload: Number.isFinite(minReload) && minReload > 0 ? minReload : 1.0,
  };
}

function getFrameAgility(spec: MainFrameSpec): number {
  return (spec.turnSpeed + spec.aimTurnSpeed) * 0.5;
}

function getFrameBounds(): FrameBounds {
  const specs = Object.values(MAIN_FRAMES_CONFIG);
  let maxHp = 1;
  let maxSpeed = 1;
  let maxThruster = 1;
  let maxAgility = 1;
  let maxWeightTier = 3;

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    if (s.maxHp > maxHp) maxHp = s.maxHp;
    if (s.maxSpeed > maxSpeed) maxSpeed = s.maxSpeed;
    if (s.maxThruster > maxThruster) maxThruster = s.maxThruster;
    const ag = getFrameAgility(s);
    if (ag > maxAgility) maxAgility = ag;
    if (s.durabilityTier > maxWeightTier) maxWeightTier = s.durabilityTier;
  }

  return { maxHp, maxSpeed, maxThruster, maxAgility, maxWeightTier };
}

function clampPct(value: number): number {
  return Math.max(4, Math.min(100, value));
}

function formatNum(value: number, decimals = 0): string {
  if (decimals === 0) return String(Math.round(value));
  const fixed = value.toFixed(decimals);
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
}

/**
 * Computes compact, live-synced summary metrics for streamlined weapon list cards
 * in Hangar and Field Armory ([B]). Reads directly from `WEAPONS_CONFIG`.
 */
export function computeWeaponCardSummary(
  weaponType: WeaponType
): WeaponCardSummaryMetrics {
  const spec = WEAPONS_CONFIG[weaponType];
  const bounds = getWeaponBounds();
  // Blend burst damage & sustained DPS so both high-alpha cannons and rapid gatlings read accurately
  const burstRatio = spec.projectile.damage / bounds.maxDamage;
  const dpsRatio = getWeaponDps(spec) / bounds.maxDps;
  const firepowerPct = clampPct((burstRatio * 0.48 + dpsRatio * 0.52) * 100);
  const reloadSpeedPct = clampPct((bounds.minReload / Math.max(0.1, spec.reloadDuration)) * 100);

  return {
    firepowerPct,
    reloadSpeedPct,
    damage: spec.projectile.damage,
    reloadDuration: spec.reloadDuration,
    magazineSize: spec.magazineSize,
    ammoTagKey: getWeaponAmmoTagKey(spec),
  };
}

function buildWeaponSpecRows(
  hoveredType: WeaponType,
  equippedType: WeaponType
): SpecRowData[] {
  const h = WEAPONS_CONFIG[hoveredType];
  const e = WEAPONS_CONFIG[equippedType];
  const bounds = getWeaponBounds();
  const isSelf = hoveredType === equippedType;

  const hDmg = h.projectile.damage;
  const eDmg = e.projectile.damage;
  const dmgDiff = hDmg - eDmg;

  const hDps = getWeaponDps(h);
  const eDps = getWeaponDps(e);
  const dpsDiff = hDps - eDps;

  const hMag = h.magazineSize;
  const eMag = e.magazineSize;
  const magDiff = hMag - eMag;

  const hRange = getWeaponRangeMeters(h);
  const eRange = getWeaponRangeMeters(e);
  const rangeDiff = hRange - eRange;

  const hReload = h.reloadDuration;
  const eReload = e.reloadDuration;
  // Shorter reload time is better performance
  const reloadDiff = hReload - eReload;

  const makeStandardRow = (
    labelKey: string,
    codeLabel: string,
    hVal: number,
    eVal: number,
    maxVal: number,
    unit: string,
    decimals = 0
  ): SpecRowData => {
    const delta = hVal - eVal;
    const epsilon = decimals > 0 ? 0.05 : 0.4;
    let diffState: 'same' | 'gain' | 'loss' = 'same';
    let diffText = '';
    if (!isSelf) {
      if (delta > epsilon) {
        diffState = 'gain';
        diffText = `+${formatNum(delta, decimals)}${unit}`;
      } else if (delta < -epsilon) {
        diffState = 'loss';
        diffText = `-${formatNum(Math.abs(delta), decimals)}${unit}`;
      }
    }
    return {
      labelKey,
      codeLabel,
      hoveredPct: clampPct((hVal / maxVal) * 100),
      equippedPct: clampPct((eVal / maxVal) * 100),
      valueText: `${formatNum(hVal, decimals)}${unit}`,
      diffState,
      diffText,
    };
  };

  let reloadDiffState: 'same' | 'gain' | 'loss' = 'same';
  let reloadDiffText = '';
  if (!isSelf) {
    if (reloadDiff < -0.04) {
      reloadDiffState = 'gain';
      reloadDiffText = `-${Math.abs(reloadDiff).toFixed(1)}s`;
    } else if (reloadDiff > 0.04) {
      reloadDiffState = 'loss';
      reloadDiffText = `+${reloadDiff.toFixed(1)}s`;
    }
  }

  return [
    makeStandardRow(
      'inspector_stat_damage',
      'DAMAGE',
      hDmg,
      eDmg,
      bounds.maxDamage,
      '',
      hDmg % 1 !== 0 || Math.abs(dmgDiff % 1) > 0.01 ? 1 : 0
    ),
    makeStandardRow(
      'inspector_stat_dps',
      'DPS',
      hDps,
      eDps,
      bounds.maxDps,
      '/s',
      Math.abs(dpsDiff) < 10 ? 0 : 0
    ),
    makeStandardRow(
      'inspector_stat_magazine',
      'MAGAZINE',
      hMag,
      eMag,
      bounds.maxMagazine,
      t('mech_ammo_unit'),
      0
    ),
    makeStandardRow(
      'inspector_stat_range',
      'RANGE',
      hRange,
      eRange,
      bounds.maxRange,
      'm',
      0
    ),
    {
      labelKey: 'inspector_stat_reload',
      codeLabel: 'RELOAD',
      hoveredPct: clampPct((bounds.minReload / Math.max(0.1, hReload)) * 100),
      equippedPct: clampPct((bounds.minReload / Math.max(0.1, eReload)) * 100),
      valueText: `${hReload.toFixed(1)}s`,
      diffState: reloadDiffState,
      diffText: reloadDiffText,
    },
  ];
}

function buildFrameSpecRows(
  hoveredType: MainFrameType,
  equippedType: MainFrameType
): SpecRowData[] {
  const h = MAIN_FRAMES_CONFIG[hoveredType];
  const e = MAIN_FRAMES_CONFIG[equippedType];
  const bounds = getFrameBounds();
  const isSelf = hoveredType === equippedType;

  const hAg = getFrameAgility(h);
  const eAg = getFrameAgility(e);

  const makeRow = (
    labelKey: string,
    codeLabel: string,
    hVal: number,
    eVal: number,
    maxVal: number,
    unit: string,
    decimals = 0
  ): SpecRowData => {
    const delta = hVal - eVal;
    const epsilon = decimals > 0 ? 0.05 : 0.4;
    let diffState: 'same' | 'gain' | 'loss' = 'same';
    let diffText = '';
    if (!isSelf) {
      if (delta > epsilon) {
        diffState = 'gain';
        diffText = `+${formatNum(delta, decimals)}${unit}`;
      } else if (delta < -epsilon) {
        diffState = 'loss';
        diffText = `-${formatNum(Math.abs(delta), decimals)}${unit}`;
      }
    }
    return {
      labelKey,
      codeLabel,
      hoveredPct: clampPct((hVal / maxVal) * 100),
      equippedPct: clampPct((eVal / maxVal) * 100),
      valueText: `${formatNum(hVal, decimals)}${unit}`,
      diffState,
      diffText,
    };
  };

  const tierDelta = h.durabilityTier - e.durabilityTier;
  const tierValueKey =
    h.durabilityTier === 1
      ? 'inspector_weight_tier_1'
      : h.durabilityTier === 2
      ? 'inspector_weight_tier_2'
      : 'inspector_weight_tier_3';

  return [
    makeRow('inspector_stat_armor', 'ARMOR / HP', h.maxHp, e.maxHp, bounds.maxHp, '', 0),
    makeRow(
      'inspector_stat_mobility',
      'MOBILITY',
      h.maxSpeed,
      e.maxSpeed,
      bounds.maxSpeed,
      'm/s',
      1
    ),
    makeRow(
      'inspector_stat_thruster',
      'THRUSTER',
      h.maxThruster,
      e.maxThruster,
      bounds.maxThruster,
      '',
      0
    ),
    makeRow(
      'inspector_stat_agility',
      'AGILITY',
      hAg,
      eAg,
      bounds.maxAgility,
      ' rad/s',
      1
    ),
    {
      labelKey: 'inspector_stat_weight',
      codeLabel: 'WEIGHT CLASS',
      hoveredPct: clampPct((h.durabilityTier / bounds.maxWeightTier) * 100),
      equippedPct: clampPct((e.durabilityTier / bounds.maxWeightTier) * 100),
      valueText: t(tierValueKey),
      diffState:
        isSelf || tierDelta === 0 ? 'same' : tierDelta > 0 ? 'gain' : 'loss',
      diffText:
        isSelf || tierDelta === 0
          ? ''
          : `${tierDelta > 0 ? '+' : '-'}${Math.abs(tierDelta)}T`,
    },
  ];
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.06,
      size * 0.5,
      size * 0.5,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class LoadoutHoverInspector {
  private readonly rootEl: HTMLDivElement;
  private readonly headerTitleEl: HTMLDivElement;
  private readonly headerTagEl: HTMLSpanElement;
  private readonly headerEquippedBadgeEl: HTMLSpanElement;
  private readonly headerSubMetaEl: HTMLDivElement;
  private readonly viewportFrameEl: HTMLDivElement;
  private readonly canvasHostEl: HTMLDivElement;
  private readonly contextFallbackEl: HTMLDivElement;
  private readonly compareNoteEl: HTMLDivElement;
  private readonly specRowsContainerEl: HTMLDivElement;

  // Strictly ONE shared mini WebGL renderer & Three.js preview scene
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private turntablePivot: THREE.Group | null = null;
  private activeModelGroup: THREE.Group | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private gridHelper: THREE.GridHelper | null = null;
  private contactShadowMesh: THREE.Mesh | null = null;
  private contactShadowGeo: THREE.PlaneGeometry | null = null;
  private contactShadowMat: THREE.MeshBasicMaterial | null = null;
  private contactShadowTex: THREE.CanvasTexture | null = null;

  private readonly isSoftwareGl: boolean;
  private isWebGLInitialized = false;
  private isContextLost = false;
  private isDisposed = false;

  private isVisible = false;
  private isLoopRunning = false;
  private rafId: number | null = null;
  private softwareTimerId: number | null = null;
  private lastTickTimeMs = 0;

  private showDebounceTimer: number | null = null;
  private hideFadeTimer: number | null = null;

  private currentTarget: LoadoutHoverTarget | null = null;
  private currentModelKey = '';
  private currentFaction: FactionId = 'corporate';

  // Bound event listeners for clean removal on dispose()
  private readonly onContextLostBound: (ev: Event) => void;
  private readonly onContextRestoredBound: () => void;

  constructor() {
    this.isSoftwareGl = detectSoftwareWebGL();

    // Build root overlay container (`pointer-events: none`, fixed positioning, compositor-only transitions)
    this.rootEl = document.createElement('div');
    this.rootEl.setAttribute('aria-hidden', 'true');
    this.rootEl.style.cssText = [
      'position: fixed',
      'left: 0',
      'top: 0',
      `width: ${POPUP_WIDTH}px`,
      'z-index: 60',
      'pointer-events: none',
      'visibility: hidden',
      'opacity: 0',
      'transform: translate3d(0px, 6px, 0px)',
      `transition: opacity ${HIDE_FADE_MS}ms ease-out, transform ${HIDE_FADE_MS}ms cubic-bezier(0.16, 1, 0.3, 1)`,
      'background: rgba(6, 11, 20, 0.96)',
      'border: 1px solid rgba(56, 189, 248, 0.55)',
      'box-shadow: 0 18px 42px rgba(0, 0, 0, 0.85), 0 0 24px rgba(14, 165, 233, 0.16), inset 0 1px 0 rgba(148, 163, 184, 0.14)',
      'padding: 12px',
      'color: #e2e8f0',
      'box-sizing: border-box',
      'user-select: none',
    ].join(';');

    // Upper Section: 280 x 150px 3D Preview Viewport Frame
    this.viewportFrameEl = document.createElement('div');
    this.viewportFrameEl.style.cssText = [
      'position: relative',
      `width: ${VIEWPORT_WIDTH}px`,
      `height: ${VIEWPORT_HEIGHT}px`,
      'margin: 0 auto 10px auto',
      'background: radial-gradient(circle at 50% 42%, #0c1729 0%, #050a14 100%)',
      'border: 1px solid rgba(51, 65, 85, 0.85)',
      'overflow: hidden',
    ].join(';');

    this.canvasHostEl = document.createElement('div');
    this.canvasHostEl.style.cssText = 'width: 100%; height: 100%; position: relative;';
    this.viewportFrameEl.appendChild(this.canvasHostEl);

    // Subtle tactical corner brackets on 3D viewport (pure static CSS borders, zero pulsing dots)
    const corners: readonly [string, string, string, string][] = [
      ['top: 4px; left: 4px;', 'border-top: 1.5px solid', 'border-left: 1.5px solid', ''],
      ['top: 4px; right: 4px;', 'border-top: 1.5px solid', 'border-right: 1.5px solid', ''],
      ['bottom: 4px; left: 4px;', 'border-bottom: 1.5px solid', 'border-left: 1.5px solid', ''],
      ['bottom: 4px; right: 4px;', 'border-bottom: 1.5px solid', 'border-right: 1.5px solid', ''],
    ];
    for (let i = 0; i < corners.length; i++) {
      const bracket = document.createElement('span');
      bracket.className = 'inspector-corner-bracket';
      bracket.style.cssText = `position: absolute; width: 9px; height: 9px; pointer-events: none; ${corners[i][0]} ${corners[i][1]} rgba(56, 189, 248, 0.72); ${corners[i][2]} rgba(56, 189, 248, 0.72);`;
      this.viewportFrameEl.appendChild(bracket);
    }

    // WebGL context-loss fallback banner (hidden unless WebGL context is lost or unavailable)
    this.contextFallbackEl = document.createElement('div');
    this.contextFallbackEl.style.cssText = [
      'position: absolute',
      'inset: 0',
      'display: none',
      'align-items: center',
      'justify-content: center',
      'font-size: 11px',
      'color: #94a3b8',
      'background: rgba(5, 10, 20, 0.92)',
      'letter-spacing: 0.06em',
    ].join(';');
    this.contextFallbackEl.className = 'font-mono-tabular';
    this.viewportFrameEl.appendChild(this.contextFallbackEl);

    this.rootEl.appendChild(this.viewportFrameEl);

    // Lower Section Header: Title + Equipped Status + Ammo/Role Classification
    const headerBlock = document.createElement('div');
    headerBlock.style.cssText =
      'padding-bottom: 8px; margin-bottom: 8px; border-bottom: 1px solid rgba(51, 65, 85, 0.65);';

    const titleRow = document.createElement('div');
    titleRow.style.cssText =
      'display: flex; align-items: center; justify-content: space-between; gap: 8px;';

    this.headerTitleEl = document.createElement('div');
    this.headerTitleEl.className = 'font-display';
    this.headerTitleEl.style.cssText =
      'font-size: 14px; font-weight: 800; color: #f8fafc; letter-spacing: 0.03em; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';

    this.headerEquippedBadgeEl = document.createElement('span');
    this.headerEquippedBadgeEl.className = 'font-mono-tabular';
    this.headerEquippedBadgeEl.style.cssText = [
      'display: none',
      'flex-shrink: 0',
      'font-size: 10px',
      'font-weight: 700',
      'letter-spacing: 0.04em',
      'padding: 2px 6px',
      'color: #67e8f9',
      'background: rgba(8, 47, 73, 0.85)',
      'border: 1px solid rgba(34, 211, 238, 0.6)',
    ].join(';');

    titleRow.appendChild(this.headerTitleEl);
    titleRow.appendChild(this.headerEquippedBadgeEl);
    headerBlock.appendChild(titleRow);

    const metaRow = document.createElement('div');
    metaRow.style.cssText =
      'display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px;';

    this.headerTagEl = document.createElement('span');
    this.headerTagEl.className = 'font-mono-tabular';
    this.headerTagEl.style.cssText = [
      'display: inline-block',
      'font-size: 10px',
      'font-weight: 700',
      'letter-spacing: 0.04em',
      'padding: 1px 6px',
      'color: #e2e8f0',
      'background: rgba(30, 41, 59, 0.9)',
      'border: 1px solid rgba(100, 116, 139, 0.55)',
      'white-space: nowrap',
    ].join(';');

    this.headerSubMetaEl = document.createElement('div');
    this.headerSubMetaEl.className = 'font-mono-tabular';
    this.headerSubMetaEl.style.cssText =
      'font-size: 10px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;';

    metaRow.appendChild(this.headerTagEl);
    metaRow.appendChild(this.headerSubMetaEl);
    headerBlock.appendChild(metaRow);

    this.rootEl.appendChild(headerBlock);

    // Comparison context line (shown when comparing against a different equipped part)
    this.compareNoteEl = document.createElement('div');
    this.compareNoteEl.className = 'font-mono-tabular';
    this.compareNoteEl.style.cssText =
      'font-size: 10px; color: #94a3b8; margin-bottom: 7px; display: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;';
    this.rootEl.appendChild(this.compareNoteEl);

    // 5-Row Spec Graph Container
    this.specRowsContainerEl = document.createElement('div');
    this.specRowsContainerEl.style.cssText =
      'display: flex; flex-direction: column; gap: 7px;';
    this.rootEl.appendChild(this.specRowsContainerEl);

    this.onContextLostBound = (ev: Event) => {
      ev.preventDefault();
      this.isContextLost = true;
      this.stopLoop();
      this.contextFallbackEl.textContent = t('inspector_preview_unavailable');
      this.contextFallbackEl.style.display = 'flex';
    };

    this.onContextRestoredBound = () => {
      this.isContextLost = false;
      this.contextFallbackEl.style.display = 'none';
      if (this.currentTarget && this.isVisible) {
        this.currentModelKey = '';
        this.rebuildPreviewModel(this.currentTarget);
        this.startLoop();
      }
    };

    document.body.appendChild(this.rootEl);
  }

  /**
   * Lazily initializes the single shared mini WebGLRenderer & preview scene once.
   */
  private ensureWebGLInitialized(): boolean {
    if (this.isDisposed) return false;
    if (this.isWebGLInitialized) return this.renderer !== null && !this.isContextLost;
    this.isWebGLInitialized = true;

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: !this.isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.setPixelRatio(
        this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
      renderer.setSize(VIEWPORT_WIDTH, VIEWPORT_HEIGHT, false);
      renderer.shadowMap.enabled = false;

      const canvas = renderer.domElement;
      canvas.style.width = `${VIEWPORT_WIDTH}px`;
      canvas.style.height = `${VIEWPORT_HEIGHT}px`;
      canvas.style.display = 'block';
      canvas.addEventListener('webglcontextlost', this.onContextLostBound, false);
      canvas.addEventListener(
        'webglcontextrestored',
        this.onContextRestoredBound,
        false
      );
      this.canvasHostEl.appendChild(canvas);
      this.renderer = renderer;

      // Preview Scene & Atmosphere
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x050a14);
      scene.fog = new THREE.FogExp2(0x050a14, 0.085);
      this.scene = scene;

      // Studio PBR Environment Reflections (`RoomEnvironment` via PMREMGenerator, 1-time creation)
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = this.envRenderTarget.texture;
      roomEnv.dispose();
      pmrem.dispose();

      // Camera (Isometric 3/4 view, framed dynamically via Box3 per model)
      const camera = new THREE.PerspectiveCamera(
        34,
        VIEWPORT_WIDTH / VIEWPORT_HEIGHT,
        0.05,
        80
      );
      camera.position.set(0, 1.5, 4.0);
      camera.lookAt(0, 0.6, 0);
      this.camera = camera;

      // 3-Point Studio Lighting Rig (Warm Key + Cool Hemisphere Fill + Dynamic Faction Rim)
      const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.25);
      keyLight.position.set(3.8, 5.2, 4.4);
      scene.add(keyLight);

      const fillLight = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.95);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 2.5);
      rimLight.position.set(-4.2, 2.8, -4.6);
      scene.add(rimLight);
      this.rimLight = rimLight;

      const underBounce = new THREE.DirectionalLight(0x334155, 0.45);
      underBounce.position.set(0.8, -2.5, 2.2);
      scene.add(underBounce);

      // Tactical Grid Floor
      this.rebuildTacticalGrid('corporate');

      // Soft Radial Contact Shadow Disc for Grounding
      this.contactShadowTex = createContactShadowTexture();
      this.contactShadowGeo = new THREE.PlaneGeometry(2.6, 2.6);
      this.contactShadowGeo.rotateX(-Math.PI / 2);
      this.contactShadowMat = new THREE.MeshBasicMaterial({
        map: this.contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      this.contactShadowMesh = new THREE.Mesh(
        this.contactShadowGeo,
        this.contactShadowMat
      );
      this.contactShadowMesh.position.y = 0.008;
      scene.add(this.contactShadowMesh);

      // Turntable Pivot Group
      const pivot = new THREE.Group();
      pivot.name = 'LoadoutPreviewTurntable';
      scene.add(pivot);
      this.turntablePivot = pivot;

      return true;
    } catch {
      this.contextFallbackEl.textContent = t('inspector_preview_unavailable');
      this.contextFallbackEl.style.display = 'flex';
      return false;
    }
  }

  private rebuildTacticalGrid(faction: FactionId): void {
    if (!this.scene) return;
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      if (Array.isArray(this.gridHelper.material)) {
        for (let i = 0; i < this.gridHelper.material.length; i++) {
          this.gridHelper.material[i].dispose();
        }
      } else {
        this.gridHelper.material.dispose();
      }
      this.gridHelper = null;
    }
    const isMerc = faction === 'mercenary';
    const majorHex = isMerc ? 0x9a3412 : 0x0e7490;
    const minorHex = isMerc ? 0x2c160c : 0x0f2238;
    const grid = new THREE.GridHelper(12, 24, majorHex, minorHex);
    grid.position.y = 0;
    this.scene.add(grid);
    this.gridHelper = grid;
  }

  private applyFactionTheme(faction: FactionId): void {
    const isMerc = faction === 'mercenary';
    const borderCss = isMerc
      ? 'rgba(249, 115, 22, 0.72)'
      : 'rgba(56, 189, 248, 0.62)';
    const glowCss = isMerc
      ? 'rgba(234, 88, 12, 0.22)'
      : 'rgba(14, 165, 233, 0.18)';
    this.rootEl.style.borderColor = borderCss;
    this.rootEl.style.boxShadow = `0 18px 42px rgba(0, 0, 0, 0.86), 0 0 24px ${glowCss}, inset 0 1px 0 rgba(148, 163, 184, 0.14)`;

    const bracketColor = isMerc
      ? 'rgba(251, 146, 60, 0.8)'
      : 'rgba(56, 189, 248, 0.78)';
    const brackets = this.viewportFrameEl.querySelectorAll<HTMLSpanElement>(
      '.inspector-corner-bracket'
    );
    for (let i = 0; i < brackets.length; i++) {
      brackets[i].style.borderColor = bracketColor;
    }

    if (this.rimLight) {
      this.rimLight.color.setHex(isMerc ? 0xf97316 : 0x38bdf8);
    }

    if (this.currentFaction !== faction) {
      this.currentFaction = faction;
      if (this.scene) {
        this.rebuildTacticalGrid(faction);
      }
    }
  }

  /**
   * Triggers hover preview with 60ms entry debounce (or instant swap when already open).
   */
  public show(target: LoadoutHoverTarget): void {
    if (this.isDisposed) return;

    if (this.hideFadeTimer !== null) {
      window.clearTimeout(this.hideFadeTimer);
      this.hideFadeTimer = null;
    }
    if (this.showDebounceTimer !== null) {
      window.clearTimeout(this.showDebounceTimer);
      this.showDebounceTimer = null;
    }

    const executeShow = () => {
      if (this.isDisposed) return;
      this.currentTarget = target;
      this.applyFactionTheme(target.faction);
      this.renderSpecPanel(target);

      const webglReady = this.ensureWebGLInitialized();
      if (webglReady) {
        this.rebuildPreviewModel(target);
      }

      // Position after DOM content updates so height measurement is exact
      this.rootEl.style.visibility = 'visible';
      this.positionPopup(target.anchorRect, target.placement);

      this.isVisible = true;
      // Trigger compositor fade-in on next frame when transitioning from hidden
      this.rootEl.style.opacity = '1';
      this.rootEl.style.transform = 'translate3d(0px, 0px, 0px)';

      if (webglReady) {
        this.renderSingleFrame();
        this.startLoop();
      }
    };

    // Instant switch when gliding between adjacent loadout cards; 60ms debounce on initial hover
    if (this.isVisible) {
      executeShow();
    } else {
      this.showDebounceTimer = window.setTimeout(() => {
        this.showDebounceTimer = null;
        executeShow();
      }, SHOW_DEBOUNCE_MS);
    }
  }

  /**
   * Smoothly updates equipped comparison state & camo/faction if the player clicks while hovering.
   */
  public syncLiveLoadoutState(state: {
    leftWeapon: WeaponType;
    rightWeapon: WeaponType;
    mainFrame: MainFrameType;
    camoId: CamoId;
    faction: FactionId;
  }): void {
    if (this.isDisposed || !this.isVisible || !this.currentTarget) return;

    const prev = this.currentTarget;
    let updated: LoadoutHoverTarget;
    if (prev.kind === 'weapon') {
      const nextEquipped =
        prev.side === 'left' ? state.leftWeapon : state.rightWeapon;
      if (
        prev.equippedWeaponType === nextEquipped &&
        prev.faction === state.faction
      ) {
        return;
      }
      updated = {
        ...prev,
        equippedWeaponType: nextEquipped,
        faction: state.faction,
      };
    } else {
      if (
        prev.equippedFrameType === state.mainFrame &&
        prev.camoId === state.camoId &&
        prev.faction === state.faction
      ) {
        return;
      }
      updated = {
        ...prev,
        equippedFrameType: state.mainFrame,
        camoId: state.camoId,
        faction: state.faction,
      };
    }

    this.currentTarget = updated;
    this.applyFactionTheme(updated.faction);
    this.renderSpecPanel(updated);
    if (this.renderer && !this.isContextLost) {
      this.rebuildPreviewModel(updated);
      this.renderSingleFrame();
    }
  }

  /**
   * Re-renders localized text if the user switches language while open.
   */
  public refreshLocalization(): void {
    if (this.isDisposed || !this.isVisible || !this.currentTarget) return;
    this.renderSpecPanel(this.currentTarget);
  }

  /**
   * Smooth 120ms fadeout on mouseleave; pauses the 3D loop once hidden.
   */
  public hide(): void {
    if (this.isDisposed) return;

    if (this.showDebounceTimer !== null) {
      window.clearTimeout(this.showDebounceTimer);
      this.showDebounceTimer = null;
    }

    if (!this.isVisible) return;

    this.rootEl.style.opacity = '0';
    this.rootEl.style.transform = 'translate3d(0px, 6px, 0px)';

    if (this.hideFadeTimer !== null) {
      window.clearTimeout(this.hideFadeTimer);
    }
    this.hideFadeTimer = window.setTimeout(() => {
      this.hideFadeTimer = null;
      this.isVisible = false;
      this.currentTarget = null;
      this.rootEl.style.visibility = 'hidden';
      this.stopLoop();
    }, HIDE_FADE_MS);
  }

  /**
   * Immediately hides popup and halts the 3D render loop (used on tab switches or entering combat).
   */
  public hideImmediate(): void {
    if (this.isDisposed) return;
    if (this.showDebounceTimer !== null) {
      window.clearTimeout(this.showDebounceTimer);
      this.showDebounceTimer = null;
    }
    if (this.hideFadeTimer !== null) {
      window.clearTimeout(this.hideFadeTimer);
      this.hideFadeTimer = null;
    }
    this.isVisible = false;
    this.currentTarget = null;
    this.rootEl.style.opacity = '0';
    this.rootEl.style.transform = 'translate3d(0px, 6px, 0px)';
    this.rootEl.style.visibility = 'hidden';
    this.stopLoop();
  }

  /**
   * Smart viewport-clamped placement around hovered cards so the central 3D mech stays unobstructed.
   */
  private positionPopup(anchorRect: DOMRect, placement: InspectorPlacement): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popupW = this.rootEl.offsetWidth || POPUP_WIDTH;
    const popupH = this.rootEl.offsetHeight || 390;

    let left = 0;
    let top = 0;

    if (placement === 'right') {
      // Left weapon list -> place to the right of the hovered card
      left = anchorRect.right + ANCHOR_GAP;
      if (left + popupW > vw - VIEWPORT_MARGIN) {
        left = anchorRect.left - popupW - ANCHOR_GAP;
      }
      top = anchorRect.top + anchorRect.height * 0.5 - popupH * 0.5;
    } else if (placement === 'left') {
      // Right weapon list -> place to the left of the hovered card
      left = anchorRect.left - popupW - ANCHOR_GAP;
      if (left < VIEWPORT_MARGIN) {
        left = anchorRect.right + ANCHOR_GAP;
      }
      top = anchorRect.top + anchorRect.height * 0.5 - popupH * 0.5;
    } else {
      // Main Frame card -> place above the card, centered horizontally, fallback to side if cramped
      left = anchorRect.left + anchorRect.width * 0.5 - popupW * 0.5;
      top = anchorRect.top - popupH - ANCHOR_GAP;
      if (top < VIEWPORT_MARGIN) {
        // Fallback to right or left open space if viewport height is short
        const spaceRight = vw - anchorRect.right;
        const spaceLeft = anchorRect.left;
        if (spaceRight >= popupW + ANCHOR_GAP + VIEWPORT_MARGIN) {
          left = anchorRect.right + ANCHOR_GAP;
          top = anchorRect.bottom - popupH;
        } else if (spaceLeft >= popupW + ANCHOR_GAP + VIEWPORT_MARGIN) {
          left = anchorRect.left - popupW - ANCHOR_GAP;
          top = anchorRect.bottom - popupH;
        } else {
          top = VIEWPORT_MARGIN;
        }
      }
    }

    // Strict viewport boundary clamp
    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(left, vw - popupW - VIEWPORT_MARGIN)
    );
    const clampedTop = Math.max(
      VIEWPORT_MARGIN,
      Math.min(top, vh - popupH - VIEWPORT_MARGIN)
    );

    this.rootEl.style.left = `${Math.round(clampedLeft)}px`;
    this.rootEl.style.top = `${Math.round(clampedTop)}px`;
  }

  /**
   * Swaps ONLY the inner 3D model group inside the shared scene & auto-frames camera via Box3.
   */
  private rebuildPreviewModel(target: LoadoutHoverTarget): void {
    if (!this.scene || !this.camera || !this.turntablePivot) return;

    const nextKey =
      target.kind === 'weapon'
        ? `weapon:${target.weaponType}:${target.side}`
        : `frame:${target.frameType}:${target.faction}:${target.camoId}`;

    if (nextKey === this.currentModelKey && this.activeModelGroup) {
      return;
    }
    this.currentModelKey = nextKey;

    // Safely detach and dispose ONLY non-shared geometries/materials of the previous preview group
    if (this.activeModelGroup) {
      this.turntablePivot.remove(this.activeModelGroup);
      disposeObject3D(this.activeModelGroup);
      this.activeModelGroup = null;
    }

    const wrapper = new THREE.Group();
    const isWeapon = target.kind === 'weapon';

    if (target.kind === 'weapon') {
      const armSpec = ARM_CONFIGS[target.side];
      const weaponRes = buildProceduralWeapon(target.weaponType, armSpec);
      const lengthMulZ = ArmPart.getWeaponLengthMultiplierZ(target.weaponType);
      weaponRes.group.scale.set(1.0, 1.0, lengthMulZ);
      wrapper.add(weaponRes.group);
    } else {
      const frameSpec = MAIN_FRAMES_CONFIG[target.frameType];
      const camo = CAMO_PALETTES[target.camoId];

      const legsRig = buildMainFrameBipedalChassis(
        frameSpec,
        camo,
        target.faction
      );
      legsRig.group.scale.set(
        frameSpec.legScale[0],
        frameSpec.legScale[1],
        frameSpec.legScale[2]
      );
      wrapper.add(legsRig.group);

      const coreRes = buildMainFrameCore(frameSpec, camo, target.faction);
      coreRes.group.scale.setScalar(frameSpec.coreScale);
      coreRes.group.position.set(
        0,
        frameSpec.legHeight + frameSpec.coreHeight * 0.38,
        0
      );
      wrapper.add(coreRes.group);
    }

    // Reset pivot before computing exact Box3
    this.turntablePivot.rotation.set(0, 0, 0);
    this.turntablePivot.add(wrapper);
    wrapper.updateMatrixWorld(true);

    _bbox.setFromObject(wrapper);
    _bbox.getSize(_boxSize);
    _bbox.getCenter(_boxCenter);

    // Center X/Z at origin; seat Main Frame feet on grid (Y=0) and elevate standalone weapon cleanly
    const floorLift = isWeapon ? 0.24 : 0.0;
    wrapper.position.set(
      -_boxCenter.x,
      -_bbox.min.y + floorLift,
      -_boxCenter.z
    );
    wrapper.updateMatrixWorld(true);

    const modelHeight = Math.max(0.2, _boxSize.y);
    const horizontalSpan = Math.max(0.25, Math.hypot(_boxSize.x, _boxSize.z));
    const targetY = modelHeight * 0.5 + floorLift;

    // Fit full 360-degree turntable silhouette cleanly inside 280x150 viewport without clipping
    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const hFovRad =
      2 * Math.atan(Math.tan(vFovRad * 0.5) * this.camera.aspect);

    const distForHeight = (modelHeight * 0.5) / Math.tan(vFovRad * 0.5);
    const distForWidth = (horizontalSpan * 0.5) / Math.tan(hFovRad * 0.5);
    const framingPadding = isWeapon ? 1.16 : 1.24;
    const camDistance = Math.max(distForHeight, distForWidth) * framingPadding;

    // Isometric 3/4 elevation angle
    const elevationRad = THREE.MathUtils.degToRad(isWeapon ? 16 : 18);
    this.camera.position.set(
      0,
      targetY + camDistance * Math.sin(elevationRad),
      camDistance * Math.cos(elevationRad)
    );
    this.camera.lookAt(0, targetY, 0);

    // Scale contact shadow disc proportionally to model footprint
    if (this.contactShadowMesh) {
      const footprint = Math.max(_boxSize.x, _boxSize.z, 0.9);
      this.contactShadowMesh.scale.setScalar(footprint * (isWeapon ? 0.52 : 0.62));
    }

    // Start at a crisp 3/4 diagonal presentation angle
    this.turntablePivot.rotation.y = isWeapon ? Math.PI * 0.28 : Math.PI * 0.16;
    this.activeModelGroup = wrapper;
  }

  /**
   * Renders the lower spec panel: header, ammo/class tag, equipped status, and 5 diff comparison bars.
   */
  private renderSpecPanel(target: LoadoutHoverTarget): void {
    const isSelf =
      target.kind === 'weapon'
        ? target.weaponType === target.equippedWeaponType
        : target.frameType === target.equippedFrameType;

    if (target.kind === 'weapon') {
      const spec = WEAPONS_CONFIG[target.weaponType];
      this.headerTitleEl.textContent = t(`weapon_name_${target.weaponType}`);
      this.headerTagEl.textContent = t(getWeaponAmmoTagKey(spec));

      // Quiet inline secondary tactical trait (zero meta terms)
      const traits: string[] = [];
      if (spec.projectile.splashRadius) {
        traits.push(
          `${t('inspector_trait_splash')} ${spec.projectile.splashRadius}m`
        );
      }
      if (spec.projectile.burnDamagePerSec) {
        traits.push(
          `${t('inspector_trait_burn')} ${spec.projectile.burnDamagePerSec}/s`
        );
      }
      if (spec.projectile.penetrating) {
        traits.push(t('inspector_trait_pierce'));
      }
      if (traits.length === 0) {
        traits.push(`${spec.fireRate.toFixed(1)} ${t('inspector_trait_rps')}`);
      }
      this.headerSubMetaEl.textContent = traits.join(' · ');

      if (isSelf) {
        this.compareNoteEl.style.display = 'none';
      } else {
        this.compareNoteEl.textContent = `${t('inspector_compare_prefix')} ${t(
          `weapon_name_${target.equippedWeaponType}`
        )}`;
        this.compareNoteEl.style.display = 'block';
      }
    } else {
      const spec = MAIN_FRAMES_CONFIG[target.frameType];
      const camo = CAMO_PALETTES[target.camoId];
      this.headerTitleEl.textContent = t(`frame_${target.frameType}_full`);
      this.headerTagEl.textContent = spec.codeName;
      this.headerSubMetaEl.textContent = `${
        target.faction === 'mercenary'
          ? t('faction_mercenary_short')
          : t('faction_corporate_short')
      } · ${t(`camo_${camo.id}`)}`;

      if (isSelf) {
        this.compareNoteEl.style.display = 'none';
      } else {
        this.compareNoteEl.textContent = `${t('inspector_compare_prefix')} ${t(
          `frame_${target.equippedFrameType}_full`
        )}`;
        this.compareNoteEl.style.display = 'block';
      }
    }

    if (isSelf) {
      this.headerEquippedBadgeEl.textContent = t('inspector_equipped_badge');
      this.headerEquippedBadgeEl.style.display = 'inline-block';
    } else {
      this.headerEquippedBadgeEl.style.display = 'none';
    }

    const rows =
      target.kind === 'weapon'
        ? buildWeaponSpecRows(target.weaponType, target.equippedWeaponType)
        : buildFrameSpecRows(target.frameType, target.equippedFrameType);

    this.specRowsContainerEl.innerHTML = '';

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowEl = document.createElement('div');
      rowEl.style.cssText = 'display: flex; flex-direction: column; gap: 3px;';

      // Top line: Korean Label + Metric Code | Actual Value + Diff Arrow/Delta
      const topLine = document.createElement('div');
      topLine.style.cssText =
        'display: flex; align-items: baseline; justify-content: space-between; gap: 6px;';

      const labelWrap = document.createElement('div');
      labelWrap.style.cssText =
        'display: flex; align-items: baseline; gap: 5px; min-width: 0;';

      const koLabel = document.createElement('span');
      koLabel.style.cssText =
        'font-size: 11px; font-weight: 700; color: #cbd5e1; white-space: nowrap;';
      koLabel.textContent = t(row.labelKey);

      const codeSpan = document.createElement('span');
      codeSpan.className = 'font-mono-tabular';
      codeSpan.style.cssText =
        'font-size: 9px; font-weight: 600; color: #64748b; letter-spacing: 0.04em; white-space: nowrap;';
      codeSpan.textContent = row.codeLabel;

      labelWrap.appendChild(koLabel);
      labelWrap.appendChild(codeSpan);

      const valWrap = document.createElement('div');
      valWrap.className = 'font-mono-tabular';
      valWrap.style.cssText =
        'display: flex; align-items: baseline; gap: 5px; flex-shrink: 0;';

      const valSpan = document.createElement('span');
      valSpan.style.cssText =
        'font-size: 11px; font-weight: 700; color: #f8fafc;';
      valSpan.textContent = row.valueText;
      valWrap.appendChild(valSpan);

      if (row.diffState !== 'same' && row.diffText) {
        const diffSpan = document.createElement('span');
        const isGain = row.diffState === 'gain';
        diffSpan.style.cssText = `font-size: 10px; font-weight: 800; color: ${
          isGain ? '#10b981' : '#ef4444'
        };`;
        diffSpan.textContent = `${isGain ? '▲' : '▼'} (${row.diffText})`;
        valWrap.appendChild(diffSpan);
      }

      topLine.appendChild(labelWrap);
      topLine.appendChild(valWrap);
      rowEl.appendChild(topLine);

      // Single-bar split diff visualization track
      const trackEl = document.createElement('div');
      trackEl.style.cssText = [
        'position: relative',
        'width: 100%',
        'height: 7px',
        'background: rgba(15, 23, 42, 0.94)',
        'border: 1px solid rgba(51, 65, 85, 0.6)',
        'overflow: hidden',
      ].join(';');

      // Subtle 25% / 50% / 75% tactical scale ticks
      for (let tick = 1; tick <= 3; tick++) {
        const tickEl = document.createElement('span');
        tickEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: ${
          tick * 25
        }%; width: 1px; background: rgba(148, 163, 184, 0.14); pointer-events: none; z-index: 3;`;
        trackEl.appendChild(tickEl);
      }

      if (isSelf || row.diffState === 'same') {
        // Default Cyan bar for currently equipped part or identical stat
        const fillEl = document.createElement('div');
        fillEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: 0; width: ${row.hoveredPct.toFixed(
          2
        )}%; background: linear-gradient(90deg, #0891b2 0%, #22d3ee 100%); z-index: 1;`;
        trackEl.appendChild(fillEl);
      } else if (row.diffState === 'gain') {
        // Common base up to equippedPct + emerald gain highlight segment up to hoveredPct
        const basePct = Math.min(row.equippedPct, row.hoveredPct);
        const deltaPct = Math.max(1.5, row.hoveredPct - basePct);

        const baseEl = document.createElement('div');
        baseEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: 0; width: ${basePct.toFixed(
          2
        )}%; background: rgba(34, 211, 238, 0.56); z-index: 1;`;
        trackEl.appendChild(baseEl);

        const gainEl = document.createElement('div');
        gainEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: ${basePct.toFixed(
          2
        )}%; width: ${deltaPct.toFixed(
          2
        )}%; background: #10b981; box-shadow: 0 0 8px rgba(16, 185, 129, 0.6); z-index: 2;`;
        trackEl.appendChild(gainEl);
      } else {
        // Kept portion up to hoveredPct in cyan + red loss segment from hoveredPct to equippedPct
        const keptPct = Math.min(row.hoveredPct, row.equippedPct);
        const lossPct = Math.max(1.5, row.equippedPct - keptPct);

        const keptEl = document.createElement('div');
        keptEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: 0; width: ${keptPct.toFixed(
          2
        )}%; background: linear-gradient(90deg, #0891b2 0%, #22d3ee 100%); z-index: 1;`;
        trackEl.appendChild(keptEl);

        const lossEl = document.createElement('div');
        lossEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: ${keptPct.toFixed(
          2
        )}%; width: ${lossPct.toFixed(
          2
        )}%; background: rgba(239, 68, 68, 0.85); z-index: 2;`;
        trackEl.appendChild(lossEl);
      }

      rowEl.appendChild(trackEl);
      this.specRowsContainerEl.appendChild(rowEl);
    }
  }

  private renderSingleFrame(): void {
    if (!this.renderer || !this.scene || !this.camera || this.isContextLost) {
      return;
    }
    this.renderer.render(this.scene, this.camera);
  }

  private startLoop(): void {
    if (this.isLoopRunning || this.isDisposed || this.isContextLost) return;
    this.isLoopRunning = true;
    this.lastTickTimeMs = performance.now();
    this.scheduleNextTick();
  }

  private stopLoop(): void {
    this.isLoopRunning = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.softwareTimerId !== null) {
      window.clearTimeout(this.softwareTimerId);
      this.softwareTimerId = null;
    }
  }

  private scheduleNextTick(): void {
    if (!this.isLoopRunning || this.isDisposed || !this.isVisible || this.isContextLost) {
      this.isLoopRunning = false;
      return;
    }

    if (this.isSoftwareGl && this.renderer) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync =
        typeof gl.fenceSync === 'function'
          ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
          : null;
      gl.flush();
      const poll = () => {
        if (!this.isLoopRunning || this.isDisposed || !this.isVisible) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.softwareTimerId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.softwareTimerId = window.setTimeout(() => {
            this.softwareTimerId = null;
            this.tick();
          }, 80);
        }
      };
      this.softwareTimerId = window.setTimeout(poll, 5);
    } else {
      this.rafId = window.requestAnimationFrame(() => {
        this.rafId = null;
        this.tick();
      });
    }
  }

  private tick(): void {
    if (!this.isLoopRunning || this.isDisposed || !this.isVisible || this.isContextLost) {
      this.isLoopRunning = false;
      return;
    }

    const now = performance.now();
    const dt = Math.min(0.08, Math.max(0, (now - this.lastTickTimeMs) * 0.001));
    this.lastTickTimeMs = now;

    if (this.turntablePivot) {
      this.turntablePivot.rotation.y += dt * TURNTABLE_RAD_PER_SEC;
    }

    this.renderSingleFrame();
    this.scheduleNextTick();
  }

  /**
   * Completely disposes all GPU buffers, textures, environment map, WebGLRenderer, timers, and DOM node.
   */
  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.hideImmediate();

    if (this.activeModelGroup && this.turntablePivot) {
      this.turntablePivot.remove(this.activeModelGroup);
      disposeObject3D(this.activeModelGroup);
      this.activeModelGroup = null;
    }

    if (this.gridHelper && this.scene) {
      this.scene.remove(this.gridHelper);
      this.gridHelper.geometry.dispose();
      if (Array.isArray(this.gridHelper.material)) {
        for (let i = 0; i < this.gridHelper.material.length; i++) {
          this.gridHelper.material[i].dispose();
        }
      } else {
        this.gridHelper.material.dispose();
      }
      this.gridHelper = null;
    }

    if (this.contactShadowMesh && this.scene) {
      this.scene.remove(this.contactShadowMesh);
      this.contactShadowMesh = null;
    }
    this.contactShadowGeo?.dispose();
    this.contactShadowGeo = null;
    this.contactShadowMat?.dispose();
    this.contactShadowMat = null;
    this.contactShadowTex?.dispose();
    this.contactShadowTex = null;

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    if (this.scene) {
      this.scene.environment = null;
      this.scene.clear();
      this.scene = null;
    }

    if (this.renderer) {
      const canvas = this.renderer.domElement;
      canvas.removeEventListener('webglcontextlost', this.onContextLostBound, false);
      canvas.removeEventListener(
        'webglcontextrestored',
        this.onContextRestoredBound,
        false
      );
      this.renderer.dispose();
      canvas.remove();
      this.renderer = null;
    }

    this.camera = null;
    this.turntablePivot = null;
    this.rimLight = null;
    this.rootEl.remove();
  }
}
