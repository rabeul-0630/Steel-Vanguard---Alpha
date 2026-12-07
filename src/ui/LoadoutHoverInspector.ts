/**
 * @file LoadoutHoverInspector.ts
 * @description Docked Right-Panel 3D Model Preview & Spec Comparison Inspector for Hangar & Field Armory ([B]).
 *
 * WebGL Resource & Context Protection:
 * - Maintains strictly ONE shared mini THREE.WebGLRenderer instance, lazily initialized on first render
 *   and mounted inside the fixed right inspector panel viewport slot (zero floating popups).
 * - Swaps only the inner 3D model group on target change and safely disposes non-shared resources via `disposeObject3D`
 *   (preserving all `userData.shared === true` battle geometries & materials).
 * - Immediately pauses the turntable animation loop when leaving Hangar/Field Armory or entering combat,
 *   and fully disposes all GPU resources (`envMap`, lights, grid, geometries, materials, renderer) on `dispose()`.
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

export interface WeaponInspectorTarget {
  readonly kind: 'weapon';
  readonly side: 'left' | 'right';
  readonly weaponType: WeaponType;
  readonly equippedWeaponType: WeaponType;
  readonly faction: FactionId;
}

export interface FrameInspectorTarget {
  readonly kind: 'frame';
  readonly frameType: MainFrameType;
  readonly equippedFrameType: MainFrameType;
  readonly faction: FactionId;
  readonly camoId: CamoId;
}

export interface CamoInspectorTarget {
  readonly kind: 'camo';
  readonly camoId: CamoId;
  readonly equippedCamoId: CamoId;
  readonly frameType: MainFrameType;
  readonly leftWeaponType: WeaponType;
  readonly rightWeaponType: WeaponType;
  readonly faction: FactionId;
}

export type LoadoutInspectorTarget =
  | WeaponInspectorTarget
  | FrameInspectorTarget
  | CamoInspectorTarget;

export interface WeaponCardSummaryMetrics {
  /** Normalized sustained firepower score (0..100) for compact card summary */
  readonly firepowerPct: number;
  /** Normalized reload agility score (0..100, shorter reload = higher bar) */
  readonly reloadSpeedPct: number;
  /** Live sustained DPS (`fireRate * damage`) */
  readonly dps: number;
  /** Live damage per shot */
  readonly damage: number;
  /** Live reload duration in seconds */
  readonly reloadDuration: number;
  /** Live magazine size */
  readonly magazineSize: number;
  /** Translation key for the primary ammo/projectile classification */
  readonly ammoTagKey: string;
}

export interface WeaponDpsDelta {
  readonly candidateDps: number;
  readonly equippedDps: number;
  readonly delta: number;
  readonly state: 'same' | 'gain' | 'loss';
  readonly formattedDelta: string;
}

interface SpecRowData {
  readonly labelKey: string;
  readonly codeLabel: string;
  /** Normalized 0..100 performance score for target part */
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

const DEFAULT_VIEWPORT_WIDTH = 266;
const DEFAULT_VIEWPORT_HEIGHT = 148;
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
  if (
    spec.projectile.isHitscanBeam &&
    typeof spec.projectile.maxRange === 'number'
  ) {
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
 * Computes compact, live-synced summary metrics for 2-line weapon list cards
 * in Hangar and Field Armory ([B]). Reads directly from `WEAPONS_CONFIG`.
 */
export function computeWeaponCardSummary(
  weaponType: WeaponType
): WeaponCardSummaryMetrics {
  const spec = WEAPONS_CONFIG[weaponType];
  const bounds = getWeaponBounds();
  const dps = getWeaponDps(spec);
  const burstRatio = spec.projectile.damage / bounds.maxDamage;
  const dpsRatio = dps / bounds.maxDps;
  const firepowerPct = clampPct((burstRatio * 0.48 + dpsRatio * 0.52) * 100);
  const reloadSpeedPct = clampPct(
    (bounds.minReload / Math.max(0.1, spec.reloadDuration)) * 100
  );

  return {
    firepowerPct,
    reloadSpeedPct,
    dps,
    damage: spec.projectile.damage,
    reloadDuration: spec.reloadDuration,
    magazineSize: spec.magazineSize,
    ammoTagKey: getWeaponAmmoTagKey(spec),
  };
}

/**
 * Computes candidate-vs-equipped sustained DPS delta for compact left-panel weapon cards.
 */
export function computeWeaponDpsDelta(
  candidateType: WeaponType,
  equippedType: WeaponType
): WeaponDpsDelta {
  const candidateDps = getWeaponDps(WEAPONS_CONFIG[candidateType]);
  const equippedDps = getWeaponDps(WEAPONS_CONFIG[equippedType]);
  const delta = Math.round(candidateDps - equippedDps);
  if (candidateType === equippedType || delta === 0) {
    return {
      candidateDps,
      equippedDps,
      delta: 0,
      state: 'same',
      formattedDelta: '',
    };
  }
  return {
    candidateDps,
    equippedDps,
    delta,
    state: delta > 0 ? 'gain' : 'loss',
    formattedDelta: delta > 0 ? `+${delta}` : `${delta}`,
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

  const hMag = h.magazineSize;
  const eMag = e.magazineSize;

  const hRange = getWeaponRangeMeters(h);
  const eRange = getWeaponRangeMeters(e);

  const hReload = h.reloadDuration;
  const eReload = e.reloadDuration;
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
      0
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
    makeRow(
      'inspector_stat_armor',
      'ARMOR / HP',
      h.maxHp,
      e.maxHp,
      bounds.maxHp,
      '',
      0
    ),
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

function buildCamoCompositeSpecRows(target: CamoInspectorTarget): SpecRowData[] {
  const frame = MAIN_FRAMES_CONFIG[target.frameType];
  const frameBounds = getFrameBounds();
  const weaponBounds = getWeaponBounds();
  const leftDps = getWeaponDps(WEAPONS_CONFIG[target.leftWeaponType]);
  const rightDps = getWeaponDps(WEAPONS_CONFIG[target.rightWeaponType]);
  const combinedDps = leftDps + rightDps;
  const maxCombinedDps = Math.max(1, weaponBounds.maxDps * 2);

  return [
    {
      labelKey: 'inspector_stat_total_hp',
      codeLabel: 'TOTAL HP',
      hoveredPct: clampPct((frame.maxHp / frameBounds.maxHp) * 100),
      equippedPct: clampPct((frame.maxHp / frameBounds.maxHp) * 100),
      valueText: `${formatNum(frame.maxHp, 0)}`,
      diffState: 'same',
      diffText: '',
    },
    {
      labelKey: 'inspector_stat_mobility',
      codeLabel: 'MOBILITY',
      hoveredPct: clampPct((frame.maxSpeed / frameBounds.maxSpeed) * 100),
      equippedPct: clampPct((frame.maxSpeed / frameBounds.maxSpeed) * 100),
      valueText: `${formatNum(frame.maxSpeed, 1)}m/s`,
      diffState: 'same',
      diffText: '',
    },
    {
      labelKey: 'inspector_stat_thruster',
      codeLabel: 'THRUSTER',
      hoveredPct: clampPct((frame.maxThruster / frameBounds.maxThruster) * 100),
      equippedPct: clampPct((frame.maxThruster / frameBounds.maxThruster) * 100),
      valueText: `${formatNum(frame.maxThruster, 0)}`,
      diffState: 'same',
      diffText: '',
    },
    {
      labelKey: 'inspector_stat_combined_dps',
      codeLabel: 'L+R DPS',
      hoveredPct: clampPct((combinedDps / maxCombinedDps) * 100),
      equippedPct: clampPct((combinedDps / maxCombinedDps) * 100),
      valueText: `${formatNum(combinedDps, 0)}/s`,
      diffState: 'same',
      diffText: '',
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
  private readonly headerStatusBadgeEl: HTMLSpanElement;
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

  private mountedHostEl: HTMLElement | null = null;
  private viewportWidth = DEFAULT_VIEWPORT_WIDTH;
  private viewportHeight = DEFAULT_VIEWPORT_HEIGHT;

  private isActive = false;
  private isLoopRunning = false;
  private rafId: number | null = null;
  private softwareTimerId: number | null = null;
  private lastTickTimeMs = 0;

  private currentTarget: LoadoutInspectorTarget | null = null;
  private currentModelKey = '';
  private currentFaction: FactionId = 'corporate';

  private readonly onContextLostBound: (ev: Event) => void;
  private readonly onContextRestoredBound: () => void;
  private readonly onWindowResizeBound: () => void;

  constructor() {
    this.isSoftwareGl = detectSoftwareWebGL();

    // Docked fixed-panel root (mounted inside right panel slot — never floating over center 3D mech)
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'sv-tabular';
    this.rootEl.style.cssText = [
      'width: 100%',
      'height: 100%',
      'display: flex',
      'flex-direction: column',
      'color: var(--sv-text-primary)',
      'box-sizing: border-box',
      'user-select: none',
      'min-height: 0',
    ].join(';');

    // Upper Section: Fixed 3D Preview Viewport Frame (148px height, responsive full width)
    this.viewportFrameEl = document.createElement('div');
    this.viewportFrameEl.style.cssText = [
      'position: relative',
      'width: 100%',
      `height: ${DEFAULT_VIEWPORT_HEIGHT}px`,
      'flex-shrink: 0',
      'margin-bottom: 10px',
      'background: radial-gradient(circle at 50% 42%, #0c1729 0%, #050a14 100%)',
      'border: 1px solid var(--sv-hairline)',
      'overflow: hidden',
    ].join(';');

    this.canvasHostEl = document.createElement('div');
    this.canvasHostEl.style.cssText =
      'width: 100%; height: 100%; position: relative;';
    this.viewportFrameEl.appendChild(this.canvasHostEl);

    // Subtle 1px L-corner brackets on 3D viewport
    const corners: readonly [string, string, string][] = [
      ['top: 4px; left: 4px;', 'border-top: 1.5px solid', 'border-left: 1.5px solid'],
      ['top: 4px; right: 4px;', 'border-top: 1.5px solid', 'border-right: 1.5px solid'],
      ['bottom: 4px; left: 4px;', 'border-bottom: 1.5px solid', 'border-left: 1.5px solid'],
      ['bottom: 4px; right: 4px;', 'border-bottom: 1.5px solid', 'border-right: 1.5px solid'],
    ];
    for (let i = 0; i < corners.length; i++) {
      const bracket = document.createElement('span');
      bracket.className = 'inspector-corner-bracket';
      bracket.style.cssText = `position: absolute; width: 9px; height: 9px; pointer-events: none; ${corners[i][0]} ${corners[i][1]} var(--sv-accent-sub); ${corners[i][2]} var(--sv-accent-sub);`;
      this.viewportFrameEl.appendChild(bracket);
    }

    // WebGL context-loss fallback banner
    this.contextFallbackEl = document.createElement('div');
    this.contextFallbackEl.style.cssText = [
      'position: absolute',
      'inset: 0',
      'display: none',
      'align-items: center',
      'justify-content: center',
      'font-size: 11px',
      'color: var(--sv-text-muted)',
      'background: rgba(5, 10, 20, 0.92)',
      'letter-spacing: 0.06em',
    ].join(';');
    this.contextFallbackEl.className = 'font-mono-tabular';
    this.viewportFrameEl.appendChild(this.contextFallbackEl);

    this.rootEl.appendChild(this.viewportFrameEl);

    // Header Block: Part Name + Equipped/Preview Status Badge + Ammo/Class Tag
    const headerBlock = document.createElement('div');
    headerBlock.style.cssText =
      'padding-bottom: 8px; margin-bottom: 8px; border-bottom: 1px solid var(--sv-hairline); flex-shrink: 0;';

    const titleRow = document.createElement('div');
    titleRow.style.cssText =
      'display: flex; align-items: center; justify-content: space-between; gap: 6px;';

    this.headerTitleEl = document.createElement('div');
    this.headerTitleEl.className = 'font-display';
    this.headerTitleEl.style.cssText =
      'font-size: 14px; font-weight: 800; color: var(--sv-text-primary); letter-spacing: 0.03em; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';

    this.headerStatusBadgeEl = document.createElement('span');
    this.headerStatusBadgeEl.className = 'font-mono-tabular';
    this.headerStatusBadgeEl.style.cssText = [
      'display: inline-block',
      'flex-shrink: 0',
      'font-size: 9.5px',
      'font-weight: 800',
      'letter-spacing: 0.04em',
      'padding: 2px 6px',
      'white-space: nowrap',
    ].join(';');

    titleRow.appendChild(this.headerTitleEl);
    titleRow.appendChild(this.headerStatusBadgeEl);
    headerBlock.appendChild(titleRow);

    const metaRow = document.createElement('div');
    metaRow.style.cssText =
      'display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 5px;';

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

    // Context comparison note
    this.compareNoteEl = document.createElement('div');
    this.compareNoteEl.className = 'font-mono-tabular';
    this.compareNoteEl.style.cssText =
      'font-size: 10px; color: #94a3b8; margin-bottom: 8px; display: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0;';
    this.rootEl.appendChild(this.compareNoteEl);

    // Spec Graph Rows Container
    this.specRowsContainerEl = document.createElement('div');
    this.specRowsContainerEl.style.cssText =
      'display: flex; flex-direction: column; gap: 8px; overflow-y: auto; flex: 1 1 auto; min-height: 0;';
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
      if (this.currentTarget && this.isActive && this.mountedHostEl) {
        this.currentModelKey = '';
        this.rebuildPreviewModel(this.currentTarget);
        this.startLoop();
      }
    };

    this.onWindowResizeBound = () => {
      if (this.isActive && this.mountedHostEl) {
        this.syncViewportSize();
      }
    };
    window.addEventListener('resize', this.onWindowResizeBound);
  }

  /**
   * Mounts the docked inspector DOM into the fixed right-panel host slot.
   */
  public mount(hostEl: HTMLElement): void {
    if (this.isDisposed) return;
    if (this.mountedHostEl !== hostEl) {
      if (this.rootEl.parentNode) {
        this.rootEl.parentNode.removeChild(this.rootEl);
      }
      hostEl.appendChild(this.rootEl);
      this.mountedHostEl = hostEl;
    }
    this.isActive = true;
    this.syncViewportSize();
    if (this.currentTarget) {
      const webglReady = this.ensureWebGLInitialized();
      if (webglReady) {
        this.syncViewportSize();
        this.rebuildPreviewModel(this.currentTarget);
        this.renderSingleFrame();
        this.startLoop();
      }
    }
  }

  /**
   * Detaches the inspector from its host slot and immediately pauses the 3D loop.
   */
  public unmount(hostEl?: HTMLElement): void {
    if (hostEl && this.mountedHostEl !== hostEl) return;
    this.pause();
    if (this.rootEl.parentNode) {
      this.rootEl.parentNode.removeChild(this.rootEl);
    }
    this.mountedHostEl = null;
  }

  /**
   * Synchronizes the shared mini WebGLRenderer canvas resolution with the docked viewport frame.
   */
  public syncViewportSize(): void {
    const rect = this.viewportFrameEl.getBoundingClientRect();
    const nextW = Math.max(180, Math.round(rect.width || DEFAULT_VIEWPORT_WIDTH));
    const nextH = Math.max(120, Math.round(rect.height || DEFAULT_VIEWPORT_HEIGHT));
    if (nextW === this.viewportWidth && nextH === this.viewportHeight) return;
    this.viewportWidth = nextW;
    this.viewportHeight = nextH;

    if (this.renderer && this.camera) {
      this.renderer.setSize(nextW, nextH, false);
      const canvas = this.renderer.domElement;
      canvas.style.width = `${nextW}px`;
      canvas.style.height = `${nextH}px`;
      this.camera.aspect = nextW / nextH;
      this.camera.updateProjectionMatrix();
      if (this.currentTarget && this.isActive && !this.isContextLost) {
        this.currentModelKey = '';
        this.rebuildPreviewModel(this.currentTarget);
        this.renderSingleFrame();
      }
    }
  }

  /**
   * Updates the docked right-panel target immediately (equipped baseline or hovered candidate).
   */
  public setTarget(target: LoadoutInspectorTarget): void {
    if (this.isDisposed) return;
    this.currentTarget = target;
    this.applyFactionTheme(target.faction);
    this.renderSpecPanel(target);

    if (!this.mountedHostEl) return;
    this.isActive = true;

    const webglReady = this.ensureWebGLInitialized();
    if (webglReady) {
      this.syncViewportSize();
      this.rebuildPreviewModel(target);
      this.renderSingleFrame();
      this.startLoop();
    }
  }

  /**
   * Immediately pauses the turntable animation loop when closing Hangar/Armory or entering combat.
   */
  public pause(): void {
    this.isActive = false;
    this.stopLoop();
  }

  /**
   * Re-renders localized text when language toggles while open.
   */
  public refreshLocalization(): void {
    if (this.isDisposed || !this.currentTarget) return;
    this.renderSpecPanel(this.currentTarget);
  }

  /**
   * Lazily initializes the single shared mini WebGLRenderer & preview scene once.
   */
  private ensureWebGLInitialized(): boolean {
    if (this.isDisposed) return false;
    if (this.isWebGLInitialized) {
      return this.renderer !== null && !this.isContextLost;
    }
    this.isWebGLInitialized = true;

    try {
      const rect = this.viewportFrameEl.getBoundingClientRect();
      this.viewportWidth = Math.max(
        180,
        Math.round(rect.width || DEFAULT_VIEWPORT_WIDTH)
      );
      this.viewportHeight = Math.max(
        120,
        Math.round(rect.height || DEFAULT_VIEWPORT_HEIGHT)
      );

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
      renderer.setSize(this.viewportWidth, this.viewportHeight, false);
      renderer.shadowMap.enabled = false;

      const canvas = renderer.domElement;
      canvas.style.width = `${this.viewportWidth}px`;
      canvas.style.height = `${this.viewportHeight}px`;
      canvas.style.display = 'block';
      canvas.addEventListener('webglcontextlost', this.onContextLostBound, false);
      canvas.addEventListener(
        'webglcontextrestored',
        this.onContextRestoredBound,
        false
      );
      this.canvasHostEl.appendChild(canvas);
      this.renderer = renderer;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x050a14);
      scene.fog = new THREE.FogExp2(0x050a14, 0.085);
      this.scene = scene;

      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = this.envRenderTarget.texture;
      roomEnv.dispose();
      pmrem.dispose();

      const camera = new THREE.PerspectiveCamera(
        34,
        this.viewportWidth / this.viewportHeight,
        0.05,
        80
      );
      camera.position.set(0, 1.5, 4.0);
      camera.lookAt(0, 0.6, 0);
      this.camera = camera;

      // 3-Point Studio Lighting Rig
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

      this.rebuildTacticalGrid(this.currentFaction);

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
    const bracketColor = isMerc ? '#fbbf24' : '#38bdf8';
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
   * Swaps ONLY the inner 3D model group inside the shared scene & auto-frames camera via Box3.
   */
  private rebuildPreviewModel(target: LoadoutInspectorTarget): void {
    if (!this.scene || !this.camera || !this.turntablePivot) return;

    const nextKey =
      target.kind === 'weapon'
        ? `weapon:${target.weaponType}:${target.side}`
        : target.kind === 'frame'
        ? `frame:${target.frameType}:${target.faction}:${target.camoId}`
        : `camo:${target.frameType}:${target.leftWeaponType}:${target.rightWeaponType}:${target.faction}:${target.camoId}`;

    if (nextKey === this.currentModelKey && this.activeModelGroup) {
      return;
    }
    this.currentModelKey = nextKey;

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

      const coreY = frameSpec.legHeight + frameSpec.coreHeight * 0.38;
      const coreRes = buildMainFrameCore(frameSpec, camo, target.faction);
      coreRes.group.scale.setScalar(frameSpec.coreScale);
      coreRes.group.position.set(0, coreY, 0);
      wrapper.add(coreRes.group);

      // In [도색] tab, assemble full-body mech including currently equipped LMB & RMB arms
      if (target.kind === 'camo') {
        const leftWeaponRes = buildProceduralWeapon(
          target.leftWeaponType,
          ARM_CONFIGS.left
        );
        const leftMulZ = ArmPart.getWeaponLengthMultiplierZ(
          target.leftWeaponType
        );
        leftWeaponRes.group.scale.set(1.0, 1.0, leftMulZ);
        leftWeaponRes.group.position.set(
          frameSpec.leftArmOffset[0],
          coreY + frameSpec.leftArmOffset[1],
          frameSpec.leftArmOffset[2]
        );
        wrapper.add(leftWeaponRes.group);

        const rightWeaponRes = buildProceduralWeapon(
          target.rightWeaponType,
          ARM_CONFIGS.right
        );
        const rightMulZ = ArmPart.getWeaponLengthMultiplierZ(
          target.rightWeaponType
        );
        rightWeaponRes.group.scale.set(1.0, 1.0, rightMulZ);
        rightWeaponRes.group.position.set(
          frameSpec.rightArmOffset[0],
          coreY + frameSpec.rightArmOffset[1],
          frameSpec.rightArmOffset[2]
        );
        wrapper.add(rightWeaponRes.group);
      }
    }

    this.turntablePivot.rotation.set(0, 0, 0);
    this.turntablePivot.add(wrapper);
    wrapper.updateMatrixWorld(true);

    _bbox.setFromObject(wrapper);
    _bbox.getSize(_boxSize);
    _bbox.getCenter(_boxCenter);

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

    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const hFovRad =
      2 * Math.atan(Math.tan(vFovRad * 0.5) * this.camera.aspect);

    const distForHeight = (modelHeight * 0.5) / Math.tan(vFovRad * 0.5);
    const distForWidth = (horizontalSpan * 0.5) / Math.tan(hFovRad * 0.5);
    const framingPadding = isWeapon ? 1.16 : 1.24;
    const camDistance = Math.max(distForHeight, distForWidth) * framingPadding;

    const elevationRad = THREE.MathUtils.degToRad(isWeapon ? 16 : 18);
    this.camera.position.set(
      0,
      targetY + camDistance * Math.sin(elevationRad),
      camDistance * Math.cos(elevationRad)
    );
    this.camera.lookAt(0, targetY, 0);

    if (this.contactShadowMesh) {
      const footprint = Math.max(_boxSize.x, _boxSize.z, 0.9);
      this.contactShadowMesh.scale.setScalar(
        footprint * (isWeapon ? 0.52 : 0.62)
      );
    }

    this.turntablePivot.rotation.y = isWeapon ? Math.PI * 0.28 : Math.PI * 0.16;
    this.activeModelGroup = wrapper;
  }

  /**
   * Renders the lower spec panel: header, equipped/preview badge, ammo/class tag, and diff bars.
   */
  private renderSpecPanel(target: LoadoutInspectorTarget): void {
    const isEquipped =
      target.kind === 'weapon'
        ? target.weaponType === target.equippedWeaponType
        : target.kind === 'frame'
        ? target.frameType === target.equippedFrameType
        : target.camoId === target.equippedCamoId;

    if (target.kind === 'weapon') {
      const spec = WEAPONS_CONFIG[target.weaponType];
      this.headerTitleEl.textContent = t(`weapon_name_${target.weaponType}`);
      this.headerTagEl.textContent = t(getWeaponAmmoTagKey(spec));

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

      if (isEquipped) {
        this.compareNoteEl.style.display = 'none';
      } else {
        this.compareNoteEl.textContent = `${t('inspector_compare_prefix')} ${t(
          `weapon_name_${target.equippedWeaponType}`
        )}`;
        this.compareNoteEl.style.display = 'block';
      }
    } else if (target.kind === 'frame') {
      const spec = MAIN_FRAMES_CONFIG[target.frameType];
      const camo = CAMO_PALETTES[target.camoId];
      this.headerTitleEl.textContent = t(`frame_${target.frameType}_full`);
      this.headerTagEl.textContent = spec.codeName;
      this.headerSubMetaEl.textContent = `${
        target.faction === 'mercenary'
          ? t('faction_mercenary_short')
          : t('faction_corporate_short')
      } · ${t(`camo_${camo.id}`)}`;

      if (isEquipped) {
        this.compareNoteEl.style.display = 'none';
      } else {
        this.compareNoteEl.textContent = `${t('inspector_compare_prefix')} ${t(
          `frame_${target.equippedFrameType}_full`
        )}`;
        this.compareNoteEl.style.display = 'block';
      }
    } else {
      const frameSpec = MAIN_FRAMES_CONFIG[target.frameType];
      const camo = CAMO_PALETTES[target.camoId];
      this.headerTitleEl.textContent = t(`camo_${camo.id}`);
      this.headerTagEl.textContent = t('inspector_camo_tag');
      this.headerSubMetaEl.textContent = `${frameSpec.codeName} · ${t(
        `weapon_short_${target.leftWeaponType}`
      )} / ${t(`weapon_short_${target.rightWeaponType}`)}`;
      this.compareNoteEl.textContent = t('inspector_camo_summary_note');
      this.compareNoteEl.style.display = 'block';
    }

    // Status badge: always clearly distinguishes [현재 장착 중] vs [교체 미리보기]
    if (isEquipped) {
      this.headerStatusBadgeEl.textContent = t('inspector_equipped_badge');
      this.headerStatusBadgeEl.style.color = 'var(--sv-accent-text)';
      this.headerStatusBadgeEl.style.background = 'var(--sv-accent-soft)';
      this.headerStatusBadgeEl.style.border = '1px solid var(--sv-accent-border)';
    } else {
      this.headerStatusBadgeEl.textContent = t('inspector_preview_badge');
      this.headerStatusBadgeEl.style.color = '#fde68a';
      this.headerStatusBadgeEl.style.background = 'rgba(245, 158, 11, 0.16)';
      this.headerStatusBadgeEl.style.border = '1px solid rgba(251, 191, 36, 0.55)';
    }

    const rows =
      target.kind === 'weapon'
        ? buildWeaponSpecRows(target.weaponType, target.equippedWeaponType)
        : target.kind === 'frame'
        ? buildFrameSpecRows(target.frameType, target.equippedFrameType)
        : buildCamoCompositeSpecRows(target);

    this.specRowsContainerEl.innerHTML = '';

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowEl = document.createElement('div');
      rowEl.style.cssText = 'display: flex; flex-direction: column; gap: 3px;';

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

      const trackEl = document.createElement('div');
      trackEl.className = 'sv-bar-track sv-bar-segmented';
      trackEl.style.cssText = 'width: 100%; height: 8px;';

      for (let tick = 1; tick <= 3; tick++) {
        const tickEl = document.createElement('span');
        tickEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: ${
          tick * 25
        }%; width: 1px; background: rgba(148, 163, 184, 0.18); pointer-events: none; z-index: 3;`;
        trackEl.appendChild(tickEl);
      }

      if (isEquipped || row.diffState === 'same') {
        const fillEl = document.createElement('div');
        fillEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: 0; width: ${row.hoveredPct.toFixed(
          2
        )}%; background: linear-gradient(90deg, var(--sv-accent) 0%, var(--sv-accent-sub) 100%); z-index: 1;`;
        trackEl.appendChild(fillEl);
      } else if (row.diffState === 'gain') {
        const basePct = Math.min(row.equippedPct, row.hoveredPct);
        const deltaPct = Math.max(1.5, row.hoveredPct - basePct);

        const baseEl = document.createElement('div');
        baseEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: 0; width: ${basePct.toFixed(
          2
        )}%; background: rgba(var(--sv-accent-rgb), 0.56); z-index: 1;`;
        trackEl.appendChild(baseEl);

        const gainEl = document.createElement('div');
        gainEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: ${basePct.toFixed(
          2
        )}%; width: ${deltaPct.toFixed(
          2
        )}%; background: var(--sv-ok); z-index: 2;`;
        trackEl.appendChild(gainEl);
      } else {
        const keptPct = Math.min(row.hoveredPct, row.equippedPct);
        const lossPct = Math.max(1.5, row.equippedPct - keptPct);

        const keptEl = document.createElement('div');
        keptEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: 0; width: ${keptPct.toFixed(
          2
        )}%; background: linear-gradient(90deg, var(--sv-accent) 0%, var(--sv-accent-sub) 100%); z-index: 1;`;
        trackEl.appendChild(keptEl);

        const lossEl = document.createElement('div');
        lossEl.style.cssText = `position: absolute; top: 0; bottom: 0; left: ${keptPct.toFixed(
          2
        )}%; width: ${lossPct.toFixed(
          2
        )}%; background: var(--sv-critical); z-index: 2;`;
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
    if (
      this.isLoopRunning ||
      this.isDisposed ||
      this.isContextLost ||
      !this.isActive
    ) {
      return;
    }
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
    if (
      !this.isLoopRunning ||
      this.isDisposed ||
      !this.isActive ||
      this.isContextLost
    ) {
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
        if (!this.isLoopRunning || this.isDisposed || !this.isActive) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync
          ? gl.getSyncParameter(sync, gl.SYNC_STATUS)
          : gl.SIGNALED;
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
    if (
      !this.isLoopRunning ||
      this.isDisposed ||
      !this.isActive ||
      this.isContextLost
    ) {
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
   * Completely disposes all GPU buffers, textures, environment map, WebGLRenderer, listeners, and DOM node.
   */
  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.pause();
    window.removeEventListener('resize', this.onWindowResizeBound);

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
      canvas.removeEventListener(
        'webglcontextlost',
        this.onContextLostBound,
        false
      );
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
    this.mountedHostEl = null;
    this.rootEl.remove();
  }
}
