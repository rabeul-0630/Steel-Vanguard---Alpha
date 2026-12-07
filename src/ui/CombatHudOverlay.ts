/**
 * @file CombatHudOverlay.ts
 * @description [Phase 24] Centralized High-Visibility Mecha HUD, Enlarged Cyberpunk Isometric Minimap & Precision Crosshair.
 *
 * Phase 24 Highlights:
 * 1. Responsive Scaling (`vh`, `vw`, `rem`, `clamp`) so HUD elements remain bold and legible on QHD/4K monitors.
 * 2. Top-Left Isometric 2D `<canvas>` Minimap enlarged by ~1.7x (`224x224`px) with a thick, high-contrast
 *    cyberpunk neon border frame and enlarged unit blips.
 * 3. Bottom-Center Centralized Status Panel (`createCentralizedBottomStatusPanel`):
 *    - Consolidates Left Weapon (LMB), Right Weapon (RMB), Thruster Gauge Bar, and Armor Integrity (HP) Bar
 *      into a single Bottom-Center tactical console using CSS Grid/Flexbox:
 *      [Left Wing: LMB Ammo & Cooldown Bar]  |  [Upper: Thin Cyan Thruster Bar / Lower: Wide Thick HP Bar (Green->Red)]  |  [Right Wing: RMB Ammo & Cooldown Bar]
 */

import * as THREE from 'three';
import { CoreMech } from '../entities/CoreMech';
import { Enemy } from '../entities/enemies/Enemy';
import { ObstacleEntity } from '../world/ObstacleManager';
import type { RepairStationEntity } from '../world/RepairStationManager';
import type { DominationZoneEntity } from '../world/DominationManager';
import type { AssaultMinimapSnapshot } from '../modes/BaseGameMode';
import { WeaponTelemetryState } from '../entities/weapons/BaseWeapon';
import { WeaponType } from '../config/WeaponConfig';
import { FactionId, GameMode, MapType, PvpSubMode } from '../config/SceneConfig';
import { subscribeUITextRefresh, t } from '../config/i18n';

// Scratch vector for Vector3.project(camera) to prevent GC allocation
const _projectedPos = new THREE.Vector3();
const _forwardVec = new THREE.Vector3();

export enum GameStateEnum {
  TITLE = 'TITLE',
  CATEGORY_SELECT = 'CATEGORY_SELECT',
  MODE_SELECT = 'MODE_SELECT',
  LOADING = 'LOADING',
  FACTION_SELECT = 'FACTION_SELECT',
  PRE_MATCH = 'PRE_MATCH',
  BOSS_INTRO = 'BOSS_INTRO',
  COUNTDOWN = 'COUNTDOWN',
  PLAYING = 'PLAYING',
  PAUSED = 'PAUSED',
  SWAP_MENU = 'SWAP_MENU',
  RESULT = 'RESULT',
}

export type GameState =
  | 'TITLE'
  | 'CATEGORY_SELECT'
  | 'MODE_SELECT'
  | 'LOADING'
  | 'FACTION_SELECT'
  | 'PRE_MATCH'
  | 'BOSS_INTRO'
  | 'COUNTDOWN'
  | 'PLAYING'
  | 'PAUSED'
  | 'SWAP_MENU'
  | 'RESULT';

interface EnemyHudNode {
  readonly root: HTMLDivElement;
  readonly iffBadge: HTMLSpanElement;
  readonly track: HTMLDivElement;
  readonly fillBar: HTMLDivElement;
  readonly statusTag: HTMLDivElement;
  readonly targetLabel: HTMLSpanElement;
}

interface AssaultPlantMarkerNode {
  readonly id: 'A' | 'B' | 'C';
  readonly root: HTMLDivElement;
  readonly bgCircle: SVGCircleElement;
  readonly ringCircle: SVGCircleElement;
  readonly letterEl: HTMLSpanElement;
  readonly lockBadge: HTMLSpanElement;
  readonly contestedTag: HTMLSpanElement;
  readonly circumference: number;
}

interface WeaponHudRefs {
  readonly card: HTMLDivElement;
  readonly slotEl: HTMLSpanElement;
  readonly slotKey: string;
  readonly badgeEl: HTMLSpanElement;
  readonly iconContainerEl: HTMLDivElement;
  readonly nameEl: HTMLSpanElement;
  readonly reloadHintEl: HTMLSpanElement;
  readonly ammoCurrentEl: HTMLSpanElement;
  readonly ammoMaxEl: HTMLSpanElement;
  readonly reloadAlertEl: HTMLDivElement;
  readonly reloadLabelEl: HTMLSpanElement;
  readonly reloadPercentEl: HTMLSpanElement;
  readonly barFillEl: HTMLDivElement;
  readonly chamberTrackEl: HTMLDivElement;
  readonly chamberFillEl: HTMLDivElement;
  lastWeaponId: WeaponType | '';
  lastLang: string;
}

const WEAPON_SVG_ICONS: Record<WeaponType, string> = {
  machineGun: `<svg viewBox="0 0 36 24" class="w-7 h-5 text-emerald-400" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="7" width="12" height="10" rx="1" fill="currentColor" fill-opacity="0.2"/><line x1="14" y1="8.5" x2="33" y2="8.5"/><line x1="14" y1="12" x2="34" y2="12"/><line x1="14" y1="15.5" x2="33" y2="15.5"/><rect x="28" y="6.5" width="4" height="11" rx="0.5"/></svg>`,
  railgun: `<svg viewBox="0 0 36 24" class="w-7 h-5 text-sky-400" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="2,6 15,6 18,9 18,15 15,18 2,18" fill="currentColor" fill-opacity="0.2"/><line x1="18" y1="9.5" x2="35" y2="9.5" stroke-width="2.2"/><line x1="18" y1="14.5" x2="35" y2="14.5" stroke-width="2.2"/><line x1="23" y1="7" x2="23" y2="17"/><line x1="29" y1="7" x2="29" y2="17"/></svg>`,
  flamethrower: `<svg viewBox="0 0 36 24" class="w-7 h-5 text-orange-400" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="8" width="14" height="9" rx="2" fill="currentColor" fill-opacity="0.2"/><path d="M16 10H24L27 8V16L24 14H16"/><path d="M29 12C31 9 34 10 35 12C34 14 31 15 29 12Z" fill="currentColor"/></svg>`,
  missileLauncher: `<svg viewBox="0 0 36 24" class="w-7 h-5 text-purple-400" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="5" y="3" width="24" height="18" rx="1.5" fill="currentColor" fill-opacity="0.2"/><circle cx="11" cy="7.5" r="1.5" fill="currentColor"/><circle cx="17" cy="7.5" r="1.5" fill="currentColor"/><circle cx="23" cy="7.5" r="1.5" fill="currentColor"/><circle cx="11" cy="12" r="1.5" fill="currentColor"/><circle cx="17" cy="12" r="1.5" fill="currentColor"/><circle cx="23" cy="12" r="1.5" fill="currentColor"/><circle cx="11" cy="16.5" r="1.5" fill="currentColor"/><circle cx="17" cy="16.5" r="1.5" fill="currentColor"/><circle cx="23" cy="16.5" r="1.5" fill="currentColor"/></svg>`,
  twinCannon: `<svg viewBox="0 0 36 24" class="w-7 h-5 text-amber-400" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="13" height="14" rx="1.5" fill="currentColor" fill-opacity="0.2"/><line x1="15" y1="8.5" x2="34" y2="8.5" stroke-width="2.4"/><line x1="15" y1="15.5" x2="34" y2="15.5" stroke-width="2.4"/><rect x="23" y="6.5" width="3" height="11" rx="0.5"/></svg>`,
  smoothboreCannon: `<svg viewBox="0 0 36 24" class="w-7 h-5 text-rose-400" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="6" width="12" height="12" rx="1" fill="currentColor" fill-opacity="0.25"/><line x1="14" y1="12" x2="35" y2="12" stroke-width="3.2"/><rect x="21" y="9" width="5" height="6" rx="1" fill="currentColor"/><rect x="32" y="9.5" width="3" height="5" rx="0.5"/></svg>`,
};

// [Phase 76 Requirement 3] Official Weapon Code Names for In-Game Bottom HUD (zero truncation / zero ellipsis)
const WEAPON_HUD_CODENAMES: Record<WeaponType, string> = {
  machineGun: 'EAGLE-C',
  railgun: 'DCDD-5',
  flamethrower: 'IGNIS',
  missileLauncher: 'IMR-9',
  twinCannon: 'VULCAN-2',
  smoothboreCannon: 'TITAN-120',
};

// [Phase 76 Requirement 2] Crisp HiDPI Minimap Canvas Resolution rendered inside compact 200px isometric diamond
const MINIMAP_SIZE_PX = 348;
const MINIMAP_WORLD_HALF_SPAN = 148; // Half of 300x300 battlefield
// [Phase 87 Requirement 4] Hoisted constant minimap marker coordinates (zero per-frame array allocation)
const MINIMAP_TDM_SPAWN_ANCHORS: readonly [number, number][] = [
  [-92, 92],
  [92, -92],
  [-92, -92],
  [92, 92],
  [0, 96],
  [0, -96],
  [-96, 0],
  [96, 0],
];
const MINIMAP_BOSS_CONTAINER_BAYS: readonly [number, number][] = [
  [0, -118],
  [0, 118],
  [-118, 0],
  [118, 0],
];
const SECTOR_ROW_LABELS = ['A', 'B', 'C', 'D'] as const;

export class CombatHudOverlay {
  private readonly parentContainer: HTMLElement;
  private readonly overlayRoot: HTMLDivElement;
  private readonly enemyBarsLayer: HTMLDivElement;
  private readonly assaultMarkersLayer: HTMLDivElement;
  private readonly unsubscribeLangRefresh: () => void;

  // Top-Left Enlarged Isometric Diamond 2D Canvas Tactical Minimap refs
  private readonly minimapCardEl: HTMLDivElement;
  private readonly minimapIsoPlaneEl: HTMLDivElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly minimapTitleEl: HTMLSpanElement;
  private readonly minimapCoordsEl: HTMLSpanElement;
  private readonly minimapLegendRowEl: HTMLDivElement;

  // Bottom-Center Centralized Status Panel DOM refs (HP, Thruster, Left LMB Wing, Right RMB Wing)
  private readonly bottomHudRootEl: HTMLDivElement;
  private readonly centerPanelEl: HTMLDivElement;
  private readonly hpTitleEl: HTMLSpanElement;
  private readonly hpFillEl: HTMLDivElement;
  private readonly hpValueEl: HTMLSpanElement;
  private readonly hpBarStatusEl: HTMLSpanElement;
  private readonly thrusterTitleEl: HTMLSpanElement;
  private readonly thrusterFillEl: HTMLDivElement;
  private readonly thrusterStatusEl: HTMLSpanElement;
  private readonly thrusterValueEl: HTMLSpanElement;
  private readonly chassisLegBadgeEl: HTMLSpanElement;
  private readonly speedReadoutEl: HTMLSpanElement;
  private readonly killsReadoutEl: HTMLSpanElement;
  private readonly leftRefs: WeaponHudRefs;
  private readonly rightRefs: WeaponHudRefs;

  // Precision Cursor-Tracking Crosshair (`clientX`, `clientY`)
  private readonly crosshairRoot: HTMLDivElement;
  private readonly crosshairOuterRing: HTMLDivElement;
  private readonly crosshairInnerRing: HTMLDivElement;
  private readonly crosshairCorePip: HTMLDivElement;
  private readonly crosshairStatusLabel: HTMLSpanElement;

  // Active Faction Theme ('corporate' | 'mercenary')
  private playerFaction: FactionId = 'corporate';

  // Active Bot UID -> Floating HTML Health Bar mapping
  private readonly enemyNodes = new Map<number, EnemyHudNode>();
  private readonly seenEnemyUids = new Set<number>();

  // [Phase 102] Pooled 3-node in-view projected Power Plant A/B/C world markers (Zero-GC)
  private readonly assaultPlantMarkers: AssaultPlantMarkerNode[] = [];

  private lastMinimapUpdateTime = -1;
  private readonly minimapUpdateInterval = 0.05; // [Phase 73 Requirement 2] 20fps (50ms interval) minimap refresh

  constructor(parentContainer: HTMLElement) {
    this.parentContainer = parentContainer;

    // Root absolute overlay container over the <canvas>
    this.overlayRoot = document.createElement('div');
    this.overlayRoot.className = 'theme-corporate';
    this.overlayRoot.style.position = 'absolute';
    this.overlayRoot.style.inset = '0';
    this.overlayRoot.style.pointerEvents = 'none';
    this.overlayRoot.style.overflow = 'hidden';
    this.overlayRoot.style.zIndex = '10';
    this.overlayRoot.style.display = 'none';

    // 1. Layer for World-to-Screen Floating Bot Health Bars
    this.enemyBarsLayer = document.createElement('div');
    this.enemyBarsLayer.style.position = 'absolute';
    this.enemyBarsLayer.style.inset = '0';
    this.enemyBarsLayer.style.pointerEvents = 'none';
    this.overlayRoot.appendChild(this.enemyBarsLayer);

    // 1b. [Phase 102] Layer for Projected In-View Assault Power Plant World Markers (A / B / C)
    this.assaultMarkersLayer = document.createElement('div');
    this.assaultMarkersLayer.style.position = 'absolute';
    this.assaultMarkersLayer.style.inset = '0';
    this.assaultMarkersLayer.style.pointerEvents = 'none';
    this.overlayRoot.appendChild(this.assaultMarkersLayer);

    const plantIds: readonly ('A' | 'B' | 'C')[] = ['A', 'B', 'C'];
    for (let i = 0; i < plantIds.length; i++) {
      const markerNode = this.createAssaultPlantMarkerNode(plantIds[i]);
      this.assaultPlantMarkers.push(markerNode);
      this.assaultMarkersLayer.appendChild(markerNode.root);
    }

    // 2. [Phase 24 Requirement 2] Top-Left Enlarged Isometric Diamond 2D HTML `<canvas>` Minimap UI
    const minimap = this.createTopLeftIsometricMinimapPanel();
    this.minimapCardEl = minimap.card;
    this.minimapIsoPlaneEl = minimap.isoPlane;
    this.minimapCanvas = minimap.canvas;
    this.minimapCtx = minimap.ctx;
    this.minimapTitleEl = minimap.titleEl;
    this.minimapCoordsEl = minimap.coordsEl;
    this.minimapLegendRowEl = minimap.legendRow;
    this.overlayRoot.appendChild(minimap.card);

    // 3. Precision Cursor-Tracking Crosshair (`clientX`, `clientY`)
    const sight = this.createCompactPrecisionCrosshair();
    this.crosshairRoot = sight.root;
    this.crosshairOuterRing = sight.outerRing;
    this.crosshairInnerRing = sight.innerRing;
    this.crosshairCorePip = sight.corePip;
    this.crosshairStatusLabel = sight.statusLabel;
    this.overlayRoot.appendChild(this.crosshairRoot);

    // 4. [Phase 24 Requirement 3] Centralized Bottom-Center Status Panel
    //    Consolidating Left Weapon (LMB), Thruster Bar + HP Bar, and Right Weapon (RMB)
    const centerHud = this.createCentralizedBottomStatusPanel();
    this.bottomHudRootEl = centerHud.root;
    this.centerPanelEl = centerHud.centerPanel;
    this.hpTitleEl = centerHud.hpTitleEl;
    this.hpFillEl = centerHud.hpFillEl;
    this.hpValueEl = centerHud.hpValueEl;
    this.hpBarStatusEl = centerHud.hpBarStatusEl;
    this.thrusterTitleEl = centerHud.thrusterTitleEl;
    this.thrusterFillEl = centerHud.thrusterFillEl;
    this.thrusterStatusEl = centerHud.thrusterStatusEl;
    this.thrusterValueEl = centerHud.thrusterValueEl;
    this.chassisLegBadgeEl = centerHud.chassisLegBadgeEl;
    this.speedReadoutEl = centerHud.speedReadoutEl;
    this.killsReadoutEl = centerHud.killsReadoutEl;
    this.leftRefs = centerHud.leftRefs;
    this.rightRefs = centerHud.rightRefs;
    this.overlayRoot.appendChild(centerHud.root);

    parentContainer.appendChild(this.overlayRoot);

    // [Phase 56 Requirement 4] Subscribe to dynamic language refresh (`updateAllUITexts()`)
    this.unsubscribeLangRefresh = subscribeUITextRefresh(() => {
      this.refreshLocalizedTexts();
    });
  }

  /**
   * [Phase 56 Requirement 4] Immediately updates all static/imperative HUD labels when language is toggled.
   */
  public refreshLocalizedTexts(): void {
    this.renderMinimapLegend();
    this.thrusterTitleEl.textContent = t('hud_thruster_title');
    this.hpTitleEl.textContent = t('hud_armor_title');

    this.leftRefs.slotEl.textContent = t(this.leftRefs.slotKey);
    this.leftRefs.reloadHintEl.textContent = t('hud_reload_key_hint');
    this.leftRefs.reloadLabelEl.textContent = t('hud_reloading_progress');
    if (this.leftRefs.lastWeaponId) {
      this.leftRefs.nameEl.textContent =
        WEAPON_HUD_CODENAMES[this.leftRefs.lastWeaponId];
    }

    this.rightRefs.slotEl.textContent = t(this.rightRefs.slotKey);
    this.rightRefs.reloadHintEl.textContent = t('hud_reload_key_hint');
    this.rightRefs.reloadLabelEl.textContent = t('hud_reloading_progress');
    if (this.rightRefs.lastWeaponId) {
      this.rightRefs.nameEl.textContent =
        WEAPON_HUD_CODENAMES[this.rightRefs.lastWeaponId];
    }

    const contestedText = t('hud_assault_contested_tag');
    for (let i = 0; i < this.assaultPlantMarkers.length; i++) {
      this.assaultPlantMarkers[i].contestedTag.textContent = contestedText;
    }
  }

  private renderMinimapLegend(): void {
    this.minimapLegendRowEl.innerHTML = `
      <span class="flex items-center justify-center gap-1 text-emerald-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400"></i>${t('hud_minimap_you')}</span>
      <span class="flex items-center justify-center gap-1 text-sky-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 rounded-full bg-sky-400"></i>${t('hud_minimap_ally')}</span>
      <span class="flex items-center justify-center gap-1 text-rose-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 rounded-full bg-rose-500"></i>${t('hud_minimap_hostile')}</span>
      <span class="flex items-center justify-center gap-1 text-slate-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 bg-slate-400"></i>${t('hud_minimap_cover')}</span>
    `;
  }

  /**
   * [Phase 59 Requirement 3] Applies dynamic Corporate (`.theme-corporate`) or Mercenary (`.theme-mercenary`)
   * HUD styling across the Minimap, Center Status Panel, Weapon Wings, and Crosshair.
   */
  public setPlayerFaction(faction: FactionId): void {
    this.playerFaction = faction;
    const isMerc = faction === 'mercenary';
    this.overlayRoot.className = isMerc ? 'theme-mercenary' : 'theme-corporate';

    this.minimapTitleEl.className = isMerc
      ? 'font-display font-extrabold tracking-widest text-amber-300'
      : 'font-display font-extrabold tracking-widest text-cyan-300';

    this.minimapIsoPlaneEl.style.border = isMerc
      ? '1px solid rgba(245, 158, 11, 0.72)'
      : '1px solid rgba(56, 189, 248, 0.72)';
    this.minimapIsoPlaneEl.style.boxShadow = isMerc
      ? '0 0 12px rgba(245, 158, 11, 0.26), inset 0 0 10px rgba(245, 158, 11, 0.16)'
      : '0 0 12px rgba(56, 189, 248, 0.26), inset 0 0 10px rgba(6, 182, 212, 0.16)';

    this.thrusterTitleEl.className = isMerc
      ? 'font-display font-extrabold tracking-wider text-amber-300 whitespace-nowrap'
      : 'font-display font-extrabold tracking-wider text-cyan-300 whitespace-nowrap';

    this.killsReadoutEl.className = isMerc
      ? 'text-amber-300 font-extrabold tracking-wider whitespace-nowrap shrink-0'
      : 'text-cyan-300 font-extrabold tracking-wider whitespace-nowrap shrink-0';

    this.crosshairOuterRing.style.border = isMerc
      ? '1.5px dashed rgba(245, 158, 11, 0.78)'
      : '1.5px dashed rgba(56, 189, 248, 0.72)';
  }

  public setUIState(state: GameState): void {
    const isPlaying = state === 'PLAYING';
    // Hide combat HUD in SWAP_MENU so the B-key 3D Mech live preview & bottom frame dock are 100% unobstructed
    const showHud = state === 'PLAYING' || state === 'PAUSED';

    this.overlayRoot.style.display = showHud ? 'block' : 'none';
    this.crosshairRoot.style.display = isPlaying ? 'block' : 'none';

    const cursorStyle = isPlaying ? 'none' : 'default';
    this.parentContainer.style.cursor = cursorStyle;
    document.body.style.cursor = cursorStyle;

    if (showHud) {
      window.requestAnimationFrame(() => {
        this.syncBottomHudSafeOffset();
      });
    }
  }

  /**
   * [Phase 99] Synchronizes HUD/minimap responsiveness when desktop window size or fullscreen state changes.
   * Preserves 1:1 scale on standard desktop/QHD/4K viewports and gently downscales on compact windows so nothing clips.
   */
  public handleViewportResize(width: number, height: number): void {
    const safeW = Math.max(320, width);
    const safeH = Math.max(240, height);
    const scaleW = safeW < 920 ? safeW / 920 : 1;
    const scaleH = safeH < 640 ? safeH / 640 : 1;
    const minimapScale = Math.max(0.65, Math.min(1, scaleW, scaleH));
    this.minimapCardEl.style.transformOrigin = 'top left';
    this.minimapCardEl.style.transform =
      minimapScale < 0.999 ? `scale(${minimapScale.toFixed(3)})` : '';
    // Force an immediate crisp minimap redraw on the next active tick
    this.lastMinimapUpdateTime = -1;
    this.syncBottomHudSafeOffset();
  }

  /**
   * Measures the actual rendered top edge of the bottom combat console and publishes
   * `--sv-death-strip-bottom` with a guaranteed >=24px vertical safety margin.
   */
  private syncBottomHudSafeOffset(): void {
    if (this.overlayRoot.style.display === 'none') return;
    const rect = this.bottomHudRootEl.getBoundingClientRect();
    if (rect.height <= 0) return;
    const occupiedFromBottom = Math.max(0, window.innerHeight - rect.top);
    const safeDeathStripBottom = Math.ceil(occupiedFromBottom + 24);
    document.documentElement.style.setProperty(
      '--sv-death-strip-bottom',
      `${safeDeathStripBottom}px`
    );
  }

  /**
   * Clears all floating Bot health bar DOM elements on `resetGame()`.
   */
  public clearAllUnitBars(): void {
    for (const node of this.enemyNodes.values()) {
      node.root.remove();
    }
    this.enemyNodes.clear();
    this.seenEnemyUids.clear();
    for (let i = 0; i < this.assaultPlantMarkers.length; i++) {
      this.assaultPlantMarkers[i].root.style.display = 'none';
    }
  }

  /**
   * [Phase 76 Requirement 2] Compact Top-Left Isometric Diamond 2D `<canvas>` Minimap Panel:
   * - Reduced overall container footprint by ~24% (`312px` wide) with tight padding so the
   *   `200px` rotated diamond radar (`283px` x `141px` projected bounds) fills the stage cleanly without wasted margins.
   */
  private createTopLeftIsometricMinimapPanel() {
    const card = document.createElement('div');
    card.id = 'minimap-container';
    card.className =
      'sv-bracket-frame fixed top-[42px] left-[10px] w-[304px] max-w-[304px] px-2.5 py-1.5 font-mono-tabular sv-tabular select-none';

    const headerRow = document.createElement('div');
    headerRow.className =
      'flex items-center justify-between text-[clamp(0.62rem,0.7vw,0.74rem)] mb-1 px-0.5 pb-0.5';
    headerRow.style.borderBottom = '1px solid var(--sv-hairline)';

    const titleEl = document.createElement('span');
    titleEl.className =
      'font-display font-extrabold tracking-widest text-cyan-300';
    titleEl.textContent = t('hud_minimap_title_urban');

    const coordsEl = document.createElement('span');
    coordsEl.className = 'text-slate-200 font-bold sv-tabular';
    coordsEl.textContent = '0, 0';

    headerRow.append(titleEl, coordsEl);

    // Compact stage wrapper closely hugging the projected diamond with zero wasted dark margin
    const stageWrap = document.createElement('div');
    stageWrap.className =
      'relative flex items-center justify-center mx-auto overflow-hidden';
    stageWrap.style.width = '100%';
    stageWrap.style.height = '144px';

    const isoPlane = document.createElement('div');
    isoPlane.style.width = '196px';
    isoPlane.style.height = '196px';
    isoPlane.style.flexShrink = '0';
    isoPlane.style.transform = 'rotateX(60deg) rotateZ(45deg)';
    isoPlane.style.transformOrigin = 'center center';
    isoPlane.style.border = '1px solid rgba(56, 189, 248, 0.72)';
    isoPlane.style.boxShadow =
      '0 0 12px rgba(56, 189, 248, 0.26), inset 0 0 10px rgba(6, 182, 212, 0.16)';
    isoPlane.style.backgroundColor = '#05080f';
    isoPlane.style.overflow = 'hidden';

    const canvas = document.createElement('canvas');
    canvas.id = 'minimap-canvas';
    canvas.width = MINIMAP_SIZE_PX;
    canvas.height = MINIMAP_SIZE_PX;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.objectFit = 'contain';
    canvas.style.display = 'block';
    isoPlane.appendChild(canvas);
    stageWrap.appendChild(isoPlane);

    const legendRow = document.createElement('div');
    legendRow.className =
      'grid grid-cols-4 gap-1 text-[clamp(0.56rem,0.62vw,0.68rem)] font-bold text-slate-200 mt-1 px-0.5 pt-1';
    legendRow.style.borderTop = '1px solid var(--sv-hairline)';
    legendRow.innerHTML = `
      <span class="flex items-center justify-center gap-1 text-emerald-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400"></i>${t('hud_minimap_you')}</span>
      <span class="flex items-center justify-center gap-1 text-sky-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 rounded-full bg-sky-400"></i>${t('hud_minimap_ally')}</span>
      <span class="flex items-center justify-center gap-1 text-rose-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 rounded-full bg-rose-500"></i>${t('hud_minimap_hostile')}</span>
      <span class="flex items-center justify-center gap-1 text-slate-300 whitespace-nowrap"><i class="inline-block w-1.5 h-1.5 bg-slate-400"></i>${t('hud_minimap_cover')}</span>
    `;

    card.append(headerRow, stageWrap, legendRow);

    const ctx = canvas.getContext('2d')!;
    return { card, isoPlane, canvas, ctx, titleEl, coordsEl, legendRow };
  }

  /**
   * [Phase 44 Requirement 3 & Phase 56 Requirement 4] Dynamically renders the Tactical Minimap (`drawMinimap`),
   * reading the live `obstacles` array positions and dimensions to draw grey/dark-charcoal
   * obstacle rectangles that mirror the procedurally generated battlefield 1:1, with localized canvas telemetry.
   */
  public drawMinimap(
    playerMech: CoreMech,
    enemies: readonly Enemy[],
    obstacles: readonly ObstacleEntity[],
    mapType: MapType,
    gameMode: GameMode,
    repairStations: readonly RepairStationEntity[] = [],
    pvpSubMode: PvpSubMode = 'tdm',
    dominationZones: readonly DominationZoneEntity[] = [],
    elapsedTime = 0,
    assaultSnapshot: AssaultMinimapSnapshot | null = null
  ): void {
    const ctx = this.minimapCtx;
    const size = MINIMAP_SIZE_PX;
    const half = size * 0.5;
    const scale = half / MINIMAP_WORLD_HALF_SPAN;

    const px = playerMech.rootGroup.position.x;
    const pz = playerMech.rootGroup.position.z;
    this.minimapTitleEl.textContent =
      mapType === 'desert'
        ? t('hud_minimap_title_desert')
        : t('hud_minimap_title_urban');
    this.minimapCoordsEl.textContent = `${px.toFixed(0)}, ${pz.toFixed(0)}`;

    // 1. Radar Background (high-contrast dark obsidian)
    ctx.fillStyle = mapType === 'desert' ? '#120e09' : '#05080f';
    ctx.fillRect(0, 0, size, size);

    // 2. Crisp Sector Grid Lines
    ctx.strokeStyle =
      mapType === 'desert'
        ? 'rgba(217, 119, 6, 0.28)'
        : 'rgba(56, 189, 248, 0.24)';
    ctx.lineWidth = 1.15;
    const stepPx = size / 4;
    for (let i = 1; i < 4; i++) {
      const pos = i * stepPx;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }

    // [Phase 56 Requirement 4] Localized 2D Canvas Sector Watermark via `t(key)`
    ctx.save();
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle =
      mapType === 'desert'
        ? 'rgba(251, 191, 36, 0.52)'
        : 'rgba(56, 189, 248, 0.52)';
    ctx.textAlign = 'center';
    ctx.fillText(
      gameMode === 'tdm'
        ? pvpSubMode === 'assault'
          ? t('hud_minimap_assault_tag')
          : pvpSubMode === 'domination'
          ? t('hud_minimap_canvas_domination')
          : t('hud_minimap_canvas_tdm')
        : t('hud_minimap_canvas_survival'),
      half,
      20
    );
    ctx.restore();

    // [Phase 32 & 44] Mode-specific tactical zone markers on the minimap
    if (gameMode === 'tdm') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < MINIMAP_TDM_SPAWN_ANCHORS.length; i++) {
        const sx = half + MINIMAP_TDM_SPAWN_ANCHORS[i][0] * scale;
        const sy = half + MINIMAP_TDM_SPAWN_ANCHORS[i][1] * scale;
        ctx.beginPath();
        ctx.arc(sx, sy, 9.0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      // Survival Mode: Subtle central combat arena ring around (0, 0)
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.26)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(half, half, 32 * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. [Phase 44 Requirement 3] Dynamically Draw Procedural Obstacles from `obstacles` array
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const cx = obs.mesh.position.x;
      const cz = obs.mesh.position.z;
      const worldW = obs.halfWidth * 2;
      const worldD = obs.halfDepth * 2;

      const rectX = half + (cx - obs.halfWidth) * scale;
      const rectY = half + (cz - obs.halfDepth) * scale;
      const rectW = Math.max(3.6, worldW * scale);
      const rectH = Math.max(3.6, worldD * scale);

      if (obs.isBoundaryWall) {
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2;
        ctx.fillRect(rectX, rectY, rectW, rectH);
        ctx.strokeRect(rectX, rectY, rectW, rectH);
        continue;
      }

      // Subtle black drop-shadow footprint for interior cover blocks
      ctx.fillStyle = '#020617';
      ctx.fillRect(rectX + 1.8, rectY + 1.8, rectW, rectH);

      // Grey / Dark-Slate obstacle body rectangle with crisp light-grey rim
      if (obs.terrainKind === 'dune') {
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#94a3b8';
      } else if (obs.terrainKind === 'rock') {
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#cbd5e1';
      } else {
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#cbd5e1';
      }
      ctx.lineWidth = 1.3;
      ctx.fillRect(rectX, rectY, rectW, rectH);
      ctx.strokeRect(rectX, rectY, rectW, rectH);
    }

    // 3.5. [Phase 72 Requirement 1 & 2] Active Field Repair Station Green Markers (`#00ff00`)
    for (let i = 0; i < repairStations.length; i++) {
      const station = repairStations[i];
      if (!station.isActive) continue;

      const sx = half + station.x * scale;
      const sy = half + station.z * scale;

      ctx.strokeStyle = 'rgba(0, 255, 0, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sx, sy, 9.6, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#00ff00';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, 5.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 3.6. [Phase 77 Requirement 3] Domination Control Points (A, B, C) with Owner Color, Progress Arc, Contested Flash & Lock Ring
    if (
      gameMode === 'tdm' &&
      pvpSubMode === 'domination' &&
      dominationZones.length > 0
    ) {
      const contestPulse = 0.5 + 0.5 * Math.sin(elapsedTime * 11.0);
      for (let i = 0; i < dominationZones.length; i++) {
        const zone = dominationZones[i];
        const zx = half + zone.x * scale;
        const zy = half + zone.z * scale;
        const zoneRadiusPx = Math.max(12.5, 8.5 * scale * 1.45);

        let strokeColor = '#cbd5e1';
        let fillColor = 'rgba(203, 213, 225, 0.2)';
        let badgeBg = 'rgba(15, 23, 42, 0.92)';

        if (zone.isLocked) {
          if (zone.owner === 'blue') {
            strokeColor = '#1d4ed8';
            fillColor = 'rgba(29, 78, 216, 0.32)';
            badgeBg = 'rgba(15, 32, 68, 0.95)';
          } else {
            strokeColor = '#991b1b';
            fillColor = 'rgba(153, 27, 27, 0.32)';
            badgeBg = 'rgba(69, 15, 24, 0.95)';
          }
        } else if (zone.isContested) {
          strokeColor = '#facc15';
          fillColor = `rgba(250, 204, 21, ${(0.18 + contestPulse * 0.28).toFixed(2)})`;
          badgeBg = 'rgba(66, 32, 6, 0.95)';
        } else if (zone.owner === 'blue') {
          strokeColor = '#38bdf8';
          fillColor = 'rgba(56, 189, 248, 0.24)';
          badgeBg = 'rgba(7, 42, 68, 0.94)';
        } else if (zone.owner === 'red') {
          strokeColor = '#ef4444';
          fillColor = 'rgba(239, 68, 68, 0.24)';
          badgeBg = 'rgba(69, 10, 10, 0.94)';
        }

        // Capture zone radius fill & ring
        ctx.fillStyle = fillColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = zone.isLocked ? 2.4 : 2.1;
        ctx.beginPath();
        ctx.arc(zx, zy, zoneRadiusPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Capture progress radial arc (when actively capturing or partially captured)
        const absProg = Math.abs(zone.progress) / 100;
        if (!zone.isLocked && absProg > 0.02 && absProg < 0.99) {
          ctx.strokeStyle = zone.isContested
            ? '#facc15'
            : zone.progress > 0
            ? '#38bdf8'
            : '#ef4444';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.arc(
            zx,
            zy,
            zoneRadiusPx + 3.2,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * absProg
          );
          ctx.stroke();
        }

        // Lockdown dashed outer ring
        if (zone.isLocked) {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(zx, zy, zoneRadiusPx + 3.8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Center badge disc + upright counter-rotated letter ('A' | 'B' | 'C')
        ctx.save();
        ctx.translate(zx, zy);
        ctx.rotate(-Math.PI / 4);

        ctx.fillStyle = badgeBg;
        ctx.strokeStyle = zone.isLocked ? '#fbbf24' : strokeColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, 10.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.font = '900 13px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = zone.isLocked ? '#fde68a' : '#ffffff';
        ctx.fillText(zone.id, 0, 0.5);
        ctx.restore();
      }
    }

    // 3.7. [Phase 100-B] Domination: Assault — Power Plants A/B/C, Command Bases, & 6 Defense Turrets
    if (
      gameMode === 'tdm' &&
      pvpSubMode === 'assault' &&
      assaultSnapshot
    ) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsedTime * 10.0);

      // A) Power Plants A / B / C
      for (let i = 0; i < assaultSnapshot.powerPlants.length; i++) {
        const plant = assaultSnapshot.powerPlants[i];
        const zx = half + plant.x * scale;
        const zy = half + plant.z * scale;
        const zoneRadiusPx = Math.max(13.0, 9.5 * scale * 1.38);

        let strokeColor = '#cbd5e1';
        let fillColor = 'rgba(203, 213, 225, 0.18)';
        let badgeBg = 'rgba(15, 23, 42, 0.94)';

        if (plant.isLocked) {
          strokeColor = '#ef4444';
          fillColor = `rgba(239, 68, 68, ${(0.22 + pulse * 0.16).toFixed(2)})`;
          badgeBg = 'rgba(69, 10, 10, 0.96)';
        } else if (plant.isContested) {
          strokeColor = '#facc15';
          fillColor = `rgba(250, 204, 21, ${(0.18 + pulse * 0.25).toFixed(2)})`;
          badgeBg = 'rgba(66, 32, 6, 0.95)';
        } else if (plant.owner === 'corporate') {
          strokeColor = '#38bdf8';
          fillColor = 'rgba(56, 189, 248, 0.25)';
          badgeBg = 'rgba(7, 42, 68, 0.94)';
        } else if (plant.owner === 'mercenary') {
          strokeColor = '#f97316';
          fillColor = 'rgba(249, 115, 22, 0.25)';
          badgeBg = 'rgba(67, 20, 7, 0.94)';
        }

        ctx.fillStyle = fillColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = plant.isLocked ? 2.4 : 2.0;
        ctx.beginPath();
        ctx.arc(zx, zy, zoneRadiusPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const absProg = Math.abs(plant.captureProgress) / 100;
        if (!plant.isLocked && absProg > 0.02 && absProg < 0.99) {
          ctx.strokeStyle = plant.isContested
            ? '#facc15'
            : plant.captureProgress > 0
            ? '#38bdf8'
            : '#f97316';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.arc(
            zx,
            zy,
            zoneRadiusPx + 3.0,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * absProg
          );
          ctx.stroke();
        }

        if (plant.isLocked) {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = '#fca5a5';
          ctx.lineWidth = 1.9;
          ctx.beginPath();
          ctx.arc(zx, zy, zoneRadiusPx + 3.8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.translate(zx, zy);
        ctx.rotate(-Math.PI / 4);
        ctx.fillStyle = badgeBg;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, 9.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.font = '900 12px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = plant.isLocked ? '#fecaca' : '#ffffff';
        ctx.fillText(plant.id, 0, 0.5);
        ctx.restore();
      }

      // B) Command Bases (2 Large Fortress Icons + Live HP Arcs) & Defense Turrets (6 Status Dots)
      const bases = [assaultSnapshot.corporateBase, assaultSnapshot.mercenaryBase];
      for (let b = 0; b < bases.length; b++) {
        const base = bases[b];
        const bx = half + base.x * scale;
        const by = half + base.z * scale;
        const isCorp = base.faction === 'corporate';
        const mainColor = isCorp ? '#38bdf8' : '#f97316';
        const fillCol = base.isDestroyed
          ? 'rgba(127, 29, 29, 0.7)'
          : isCorp
          ? 'rgba(14, 116, 144, 0.85)'
          : 'rgba(154, 52, 18, 0.85)';

        // Turret perimeter dots first
        for (let tIdx = 0; tIdx < base.turrets.length; tIdx++) {
          const tr = base.turrets[tIdx];
          const tx = half + tr.x * scale;
          const ty = half + tr.z * scale;

          if (tr.state === 'ACTIVE') {
            ctx.fillStyle = mainColor;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(tx, ty, 5.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          } else if (tr.state === 'DESTROYED_REPAIRING') {
            ctx.fillStyle = pulse > 0.5 ? '#f59e0b' : '#78350f';
            ctx.strokeStyle = '#fde68a';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(tx, ty, 4.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            // Mini repair progress ring
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(
              tx,
              ty,
              7.2,
              -Math.PI / 2,
              -Math.PI / 2 + Math.PI * 2 * tr.repairProgress
            );
            ctx.stroke();
          } else {
            // RETRACTED
            ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.75)';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.arc(tx, ty, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }

        // Command Base octagonal fortress icon
        const baseR = 12.2;
        ctx.save();
        ctx.translate(bx, by);
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + Math.PI / 8;
          const vx = Math.cos(ang) * baseR;
          const vy = Math.sin(ang) * baseR;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fillStyle = fillCol;
        ctx.fill();
        ctx.strokeStyle = base.isDestroyed ? '#ef4444' : '#ffffff';
        ctx.lineWidth = 2.1;
        ctx.stroke();

        // Live HP ring around fortress
        const hpRatio = Math.max(0, Math.min(1, base.hp / Math.max(1, base.maxHp)));
        if (!base.isDestroyed) {
          ctx.strokeStyle = hpRatio <= 0.25 ? '#ef4444' : mainColor;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.arc(
            0,
            0,
            baseR + 3.8,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * hpRatio
          );
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 4. [Phase 62 Req 2 & Phase 63 Req 2] Proportionally Enlarged Allied Dots (`#38bdf8`) & Hostile Dots (`#ef4444`)
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.isDead) continue;

      const ex = half + enemy.mesh.position.x * scale;
      const ey = half + enemy.mesh.position.z * scale;
      const isAlly = enemy.team === playerMech.team;

      const isBoss = enemy.survivalRole === 'boss';
      if (isBoss) {
        if (enemy.isAirborneUntargetable) {
          ctx.save();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.arc(ex, ey, 11.0 + Math.sin(elapsedTime * 7.0) * 2.0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          continue;
        }
        const pulseRadius = 12.5 + Math.sin(elapsedTime * 6.5) * 2.5;
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.92)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(ex, ey, pulseRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#dc2626';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(ex, ey, 10.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        if (enemy.aiState === 'ATTACK') {
          ctx.strokeStyle = isAlly
            ? 'rgba(56, 189, 248, 0.85)'
            : 'rgba(244, 63, 94, 0.85)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(ex, ey, 11.2, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = isAlly ? '#38bdf8' : '#ef4444';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(ex, ey, 7.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 5. [Phase 62 Requirement 2] Proportionally Enlarged Player Mech Icon (`#10b981`) & Heading Wedge
    const playerCanvasX = half + px * scale;
    const playerCanvasY = half + pz * scale;

    _forwardVec.set(0, 0, 1).applyQuaternion(playerMech.coreGroup.quaternion);
    const aimAngle = Math.atan2(_forwardVec.z, _forwardVec.x);

    ctx.fillStyle = 'rgba(16, 185, 129, 0.36)';
    ctx.beginPath();
    ctx.moveTo(playerCanvasX, playerCanvasY);
    ctx.arc(playerCanvasX, playerCanvasY, 31, aimAngle - 0.42, aimAngle + 0.42);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#10b981';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(playerCanvasX, playerCanvasY, 8.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  /**
   * [Phase 87 Requirement 2] Renders an enlarged, high-clarity upright 2D tactical battlefield radar
   * into the provided canvas for the Survival / Boss Battle TAB overlay (called at 0.25s throttle ONLY when open).
   */
  public drawExpandedTacticalRadar(
    targetCanvas: HTMLCanvasElement,
    playerMech: CoreMech,
    enemies: readonly Enemy[],
    obstacles: readonly ObstacleEntity[],
    mapType: MapType,
    isBossArena: boolean,
    elapsedTime = 0
  ): void {
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;

    const size = targetCanvas.width;
    const half = size * 0.5;
    const scale = half / MINIMAP_WORLD_HALF_SPAN;

    // 1. Tactical Dark Background
    ctx.fillStyle = isBossArena
      ? '#0b0a10'
      : mapType === 'desert'
      ? '#120e09'
      : '#060a12';
    ctx.fillRect(0, 0, size, size);

    // 2. Crisp 4x4 Tactical Sector Grid + Coordinate Labels (A1 ~ D4)
    const stepPx = size / 4;
    ctx.strokeStyle = isBossArena
      ? 'rgba(245, 158, 11, 0.22)'
      : mapType === 'desert'
      ? 'rgba(217, 119, 6, 0.24)'
      : 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const pos = i * stepPx;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }

    // Subtle concentric range rings centered at (0, 0)
    ctx.strokeStyle = isBossArena
      ? 'rgba(245, 158, 11, 0.14)'
      : 'rgba(16, 185, 129, 0.16)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(half, half, 40 * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(half, half, 85 * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Sector labels in top-left of each grid quadrant
    ctx.font = '700 10px monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.38)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        ctx.fillText(
          `${SECTOR_ROW_LABELS[row]}${col + 1}`,
          col * stepPx + 6,
          row * stepPx + 5
        );
      }
    }

    // 3. Boss Arena Perimeter Container Bay Markers
    if (isBossArena) {
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < MINIMAP_BOSS_CONTAINER_BAYS.length; i++) {
        const bx = half + MINIMAP_BOSS_CONTAINER_BAYS[i][0] * scale;
        const by = half + MINIMAP_BOSS_CONTAINER_BAYS[i][1] * scale;
        ctx.fillRect(bx - 11, by - 11, 22, 22);
        ctx.strokeRect(bx - 11, by - 11, 22, 22);
      }
    }

    // 4. Battlefield Obstacles & Perimeter Walls
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const cx = obs.mesh.position.x;
      const cz = obs.mesh.position.z;
      const rectX = half + (cx - obs.halfWidth) * scale;
      const rectY = half + (cz - obs.halfDepth) * scale;
      const rectW = Math.max(4, obs.halfWidth * 2 * scale);
      const rectH = Math.max(4, obs.halfDepth * 2 * scale);

      if (obs.isBoundaryWall) {
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2;
        ctx.fillRect(rectX, rectY, rectW, rectH);
        ctx.strokeRect(rectX, rectY, rectW, rectH);
        continue;
      }

      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(rectX + 2, rectY + 2, rectW, rectH);

      ctx.fillStyle = obs.terrainKind === 'rock' ? '#1e293b' : '#334155';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.fillRect(rectX, rectY, rectW, rectH);
      ctx.strokeRect(rectX, rectY, rectW, rectH);
    }

    // 5. Hostile Units (Role-Differentiated Tactical Glyphs + ANNIHILATOR Boss Marker)
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.isDead) continue;

      const ex = half + enemy.mesh.position.x * scale;
      const ey = half + enemy.mesh.position.z * scale;
      const role = enemy.survivalRole;

      if (role === 'boss') {
        if (enemy.isAirborneUntargetable) {
          ctx.save();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.88)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(ex, ey, 15 + Math.sin(elapsedTime * 6.0) * 3.0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          continue;
        }
        const pulseR = 16 + Math.sin(elapsedTime * 6.0) * 3.0;
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(ex, ey, pulseR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#dc2626';
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(ex, ey, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.font = '800 10px monospace';
        ctx.fillStyle = '#fde68a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('ANNIHILATOR', ex, ey - 17);
      } else if (role === 'artillery') {
        // Heavy Artillery: Amber/Violet Square Marker
        ctx.fillStyle = '#a855f7';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.fillRect(ex - 5.5, ey - 5.5, 11, 11);
        ctx.strokeRect(ex - 5.5, ey - 5.5, 11, 11);
      } else if (role === 'ranged') {
        // Sniper: Orange Diamond Marker
        ctx.fillStyle = '#f97316';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(ex, ey - 6.5);
        ctx.lineTo(ex + 6.5, ey);
        ctx.lineTo(ex, ey + 6.5);
        ctx.lineTo(ex - 6.5, ey);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // Melee Striker / Standard Hostile: Crimson Circle
        ctx.fillStyle = '#ef4444';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ex, ey, 5.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 6. Player Mech Heading Cone & Beacon
    const px = playerMech.rootGroup.position.x;
    const pz = playerMech.rootGroup.position.z;
    const playerCanvasX = half + px * scale;
    const playerCanvasY = half + pz * scale;

    _forwardVec.set(0, 0, 1).applyQuaternion(playerMech.coreGroup.quaternion);
    const aimAngle = Math.atan2(_forwardVec.z, _forwardVec.x);

    ctx.fillStyle = 'rgba(16, 185, 129, 0.3)';
    ctx.beginPath();
    ctx.moveTo(playerCanvasX, playerCanvasY);
    ctx.arc(playerCanvasX, playerCanvasY, 38, aimAngle - 0.44, aimAngle + 0.44);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(playerCanvasX, playerCanvasY, 13.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#10b981';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(playerCanvasX, playerCanvasY, 7.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  private updateMinimapCanvas(
    playerMech: CoreMech,
    enemies: readonly Enemy[],
    obstacles: readonly ObstacleEntity[],
    mapType: MapType,
    gameMode: GameMode,
    repairStations: readonly RepairStationEntity[] = [],
    pvpSubMode: PvpSubMode = 'tdm',
    dominationZones: readonly DominationZoneEntity[] = [],
    elapsedTime = 0,
    assaultSnapshot: AssaultMinimapSnapshot | null = null
  ): void {
    this.drawMinimap(
      playerMech,
      enemies,
      obstacles,
      mapType,
      gameMode,
      repairStations,
      pvpSubMode,
      dominationZones,
      elapsedTime,
      assaultSnapshot
    );
  }

  private createCompactPrecisionCrosshair() {
    const root = document.createElement('div');
    root.style.position = 'fixed';
    root.style.left = '0';
    root.style.top = '0';
    root.style.width = '44px';
    root.style.height = '44px';
    root.style.transform =
      'translate3d(-100px, -100px, 0) translate(-50%, -50%)';
    root.style.pointerEvents = 'none';
    root.style.zIndex = '50';
    root.style.willChange = 'transform';
    root.style.display = 'none';

    const outerRing = document.createElement('div');
    outerRing.className = 'reticle-spin';
    outerRing.style.position = 'absolute';
    outerRing.style.left = '50%';
    outerRing.style.top = '50%';
    outerRing.style.width = '42px';
    outerRing.style.height = '42px';
    outerRing.style.borderRadius = '50%';
    outerRing.style.border = '1.5px dashed rgba(34, 211, 238, 0.7)';
    outerRing.style.boxShadow = '0 0 10px rgba(6, 182, 212, 0.35)';

    const innerRing = document.createElement('div');
    innerRing.style.position = 'absolute';
    innerRing.style.inset = '9px';
    innerRing.style.borderRadius = '50%';
    innerRing.style.border = '1.75px solid rgba(56, 189, 248, 0.96)';
    innerRing.style.boxShadow = '0 0 8px rgba(56, 189, 248, 0.55)';
    innerRing.style.transition =
      'transform 70ms ease-out, border-color 70ms ease-out';

    const createTick = (styleObj: Partial<CSSStyleDeclaration>) => {
      const line = document.createElement('div');
      line.style.position = 'absolute';
      line.style.backgroundColor = 'rgba(56, 189, 248, 0.96)';
      line.style.boxShadow = '0 0 5px rgba(56, 189, 248, 0.8)';
      Object.assign(line.style, styleObj);
      return line;
    };

    const tickN = createTick({
      left: '50%',
      top: '0px',
      width: '2px',
      height: '8px',
      transform: 'translateX(-50%)',
    });
    const tickS = createTick({
      left: '50%',
      bottom: '0px',
      width: '2px',
      height: '8px',
      transform: 'translateX(-50%)',
    });
    const tickW = createTick({
      top: '50%',
      left: '0px',
      width: '8px',
      height: '2px',
      transform: 'translateY(-50%)',
    });
    const tickE = createTick({
      top: '50%',
      right: '0px',
      width: '8px',
      height: '2px',
      transform: 'translateY(-50%)',
    });

    const corePip = document.createElement('div');
    corePip.style.position = 'absolute';
    corePip.style.left = '50%';
    corePip.style.top = '50%';
    corePip.style.width = '4.5px';
    corePip.style.height = '4.5px';
    corePip.style.transform = 'translate(-50%, -50%)';
    corePip.style.borderRadius = '50%';
    corePip.style.backgroundColor = '#38bdf8';
    corePip.style.boxShadow = '0 0 8px #38bdf8';

    const statusLabel = document.createElement('span');
    statusLabel.className = 'font-mono-tabular';
    statusLabel.style.position = 'absolute';
    statusLabel.style.top = '47px';
    statusLabel.style.left = '50%';
    statusLabel.style.transform = 'translateX(-50%)';
    statusLabel.style.fontSize = '10px';
    statusLabel.style.fontWeight = '800';
    statusLabel.style.letterSpacing = '0.12em';
    statusLabel.style.color = '#38bdf8';
    statusLabel.style.whiteSpace = 'nowrap';
    statusLabel.style.textShadow = '0 0 8px rgba(0, 0, 0, 0.95)';
    statusLabel.textContent = t('hud_crosshair_lock');

    root.append(
      outerRing,
      innerRing,
      tickN,
      tickS,
      tickW,
      tickE,
      corePip,
      statusLabel
    );

    return { root, outerRing, innerRing, corePip, statusLabel };
  }

  /**
   * [Phase 26 Requirement 2] Creates an independent Left (LMB) or Right (RMB) Weapon Panel
   * with its own semi-transparent black background, distinct cyberpunk border, and max-width cap.
   */
  private createWeaponWingNode(
    slotKey: string,
    accent: 'emerald' | 'sky'
  ): WeaponHudRefs {
    const card = document.createElement('div');
    card.className =
      'sv-panel sv-panel-sm w-[clamp(206px,16vw,264px)] max-w-[264px] px-3 py-1.5 flex flex-col justify-between whitespace-nowrap overflow-hidden';
    card.style.height = 'var(--sv-bottom-hud-height)';

    const topRow = document.createElement('div');
    topRow.className =
      'flex items-center justify-between gap-1.5 text-[clamp(0.56rem,0.64vw,0.68rem)] leading-none whitespace-nowrap';

    const slotEl = document.createElement('span');
    slotEl.className =
      accent === 'emerald'
        ? 'text-slate-300 font-bold tracking-wider whitespace-nowrap'
        : 'text-slate-300 font-bold tracking-wider whitespace-nowrap';
    slotEl.textContent = t(slotKey);

    const badgeEl = document.createElement('span');
    badgeEl.className =
      'px-1.5 py-[1px] text-[clamp(0.54rem,0.6vw,0.66rem)] font-extrabold tracking-wider bg-slate-900/90 text-slate-200 border border-slate-700/80 whitespace-nowrap shrink-0';
    badgeEl.textContent = t('hud_weapon_ready');

    topRow.append(slotEl, badgeEl);

    const mainRow = document.createElement('div');
    mainRow.className = 'flex items-center justify-between gap-2 whitespace-nowrap';

    const leftInfo = document.createElement('div');
    leftInfo.className = 'flex items-center gap-1.5 min-w-0';

    const iconContainerEl = document.createElement('div');
    iconContainerEl.className =
      'w-[24px] h-[20px] bg-[#04070e] border border-slate-700/70 flex items-center justify-center shrink-0';
    iconContainerEl.innerHTML = WEAPON_SVG_ICONS.machineGun;

    const nameBlock = document.createElement('div');
    nameBlock.className = 'flex flex-col min-w-0 leading-tight';

    const nameEl = document.createElement('span');
    nameEl.className =
      'font-display text-[clamp(0.76rem,0.88vw,0.96rem)] leading-tight font-extrabold text-slate-100 tracking-wider whitespace-nowrap';
    nameEl.textContent = WEAPON_HUD_CODENAMES.machineGun;

    const reloadHintEl = document.createElement('span');
    reloadHintEl.className =
      'text-[clamp(0.5rem,0.56vw,0.62rem)] text-slate-400 font-semibold tracking-wider whitespace-nowrap';
    reloadHintEl.textContent = t('hud_reload_key_hint');

    nameBlock.append(nameEl, reloadHintEl);
    leftInfo.append(iconContainerEl, nameBlock);

    // Enlarged High-Contrast White Tabular Ammo Readout (0.2s instant combat readability)
    const ammoBox = document.createElement('div');
    ammoBox.className = 'flex items-baseline gap-0.5 shrink-0 whitespace-nowrap sv-tabular';

    const ammoCurrentEl = document.createElement('span');
    ammoCurrentEl.className =
      'font-display sv-tabular text-[clamp(1.25rem,1.65vw,1.8rem)] leading-none font-black text-white tracking-tight';
    ammoCurrentEl.textContent = '80';

    const ammoSep = document.createElement('span');
    ammoSep.className =
      'text-[clamp(0.66rem,0.74vw,0.82rem)] text-slate-500 font-bold';
    ammoSep.textContent = '/';

    const ammoMaxEl = document.createElement('span');
    ammoMaxEl.className =
      'text-[clamp(0.72rem,0.82vw,0.9rem)] text-slate-300 font-bold sv-tabular';
    ammoMaxEl.textContent = '80';

    ammoBox.append(ammoCurrentEl, ammoSep, ammoMaxEl);
    mainRow.append(leftInfo, ammoBox);

    const reloadAlertEl = document.createElement('div');
    reloadAlertEl.className =
      'hidden items-center justify-between text-[clamp(0.54rem,0.6vw,0.66rem)] leading-none font-extrabold text-amber-400 tracking-widest whitespace-nowrap';
    const reloadLabelEl = document.createElement('span');
    reloadLabelEl.textContent = t('hud_reloading_progress');
    const reloadPercentEl = document.createElement('span');
    reloadPercentEl.className = 'sv-tabular';
    reloadPercentEl.textContent = '0%';
    reloadAlertEl.append(reloadLabelEl, reloadPercentEl);

    // Dense 8px Segmented Ammo Gauge
    const barTrack = document.createElement('div');
    barTrack.className =
      'sv-bar-track sv-bar-segmented w-full h-[7px] p-[1px]';

    const barFillEl = document.createElement('div');
    barFillEl.className = 'h-full transition-none';
    barFillEl.style.width = '100%';
    barFillEl.style.backgroundColor = 'var(--sv-accent)';
    barTrack.appendChild(barFillEl);

    const chamberTrackEl = document.createElement('div');
    chamberTrackEl.className =
      'hidden w-full h-[3px] mt-0.5 bg-[#03050a] overflow-hidden border border-amber-500/50';
    const chamberFillEl = document.createElement('div');
    chamberFillEl.className =
      'h-full bg-amber-400 transition-none';
    chamberFillEl.style.width = '0%';
    chamberTrackEl.appendChild(chamberFillEl);

    card.append(topRow, mainRow, reloadAlertEl, barTrack, chamberTrackEl);

    return {
      card,
      slotEl,
      slotKey,
      badgeEl,
      iconContainerEl,
      nameEl,
      reloadHintEl,
      ammoCurrentEl,
      ammoMaxEl,
      reloadAlertEl,
      reloadLabelEl,
      reloadPercentEl,
      barFillEl,
      chamberTrackEl,
      chamberFillEl,
      lastWeaponId: '',
      lastLang: '',
    };
  }

  /**
   * Low-Profile Quarter-View Bottom 3-Split Combat Console (`78px` tall, `bottom: 10px`):
   * - Maximizes South battlefield visibility (>=85% open arena) while surfacing high-contrast
   *   segmented HP/Thruster bars and large tabular white ammo numerals.
   */
  private createCentralizedBottomStatusPanel() {
    const root = document.createElement('div');
    root.id = 'sv-bottom-hud';
    root.dataset.svBottomHud = 'true';
    root.className =
      'fixed left-1/2 -translate-x-1/2 flex items-end justify-center gap-[clamp(10px,1.2vw,18px)] max-w-[96vw] font-mono-tabular sv-tabular select-none';
    root.style.bottom = 'var(--sv-bottom-hud-gap)';

    // 1. Left Arm Weapon Wing (LMB)
    const leftRefs = this.createWeaponWingNode('hud_lmb_slot', 'emerald');

    // 2. Center Low-Profile Chassis Telemetry + Dense Segmented Thruster & Armor Gauges
    const centerPanel = document.createElement('div');
    centerPanel.className =
      'sv-panel sv-panel-sm w-[clamp(280px,23vw,372px)] max-w-[372px] px-3 py-1.5 flex flex-col justify-between gap-1 whitespace-nowrap overflow-hidden';
    centerPanel.style.height = 'var(--sv-bottom-hud-height)';

    // Compact 1-Line Micro-Telemetry Strip (Frame · Speed | Kills)
    const telemetryRow = document.createElement('div');
    telemetryRow.className =
      'flex items-center justify-between gap-2 text-[clamp(0.55rem,0.62vw,0.68rem)] leading-none text-slate-300 pb-0.5 whitespace-nowrap';
    telemetryRow.style.borderBottom = '1px solid var(--sv-hairline)';

    const leftStats = document.createElement('div');
    leftStats.className = 'flex items-center gap-1.5 whitespace-nowrap min-w-0';

    const chassisLegBadgeEl = document.createElement('span');
    chassisLegBadgeEl.className =
      'text-slate-100 font-extrabold tracking-wider whitespace-nowrap';
    chassisLegBadgeEl.textContent = 'VANGUARD-M2';

    const speedReadoutEl = document.createElement('span');
    speedReadoutEl.className = 'text-slate-400 font-bold whitespace-nowrap sv-tabular';
    speedReadoutEl.textContent = '0.0 m/s';

    leftStats.append(chassisLegBadgeEl, speedReadoutEl);

    const killsReadoutEl = document.createElement('span');
    killsReadoutEl.className =
      'text-cyan-300 font-extrabold tracking-wider whitespace-nowrap shrink-0 sv-tabular';
    killsReadoutEl.textContent = `${t('status_kills')}: 0`;

    telemetryRow.append(leftStats, killsReadoutEl);

    // Upper Segmented Gauge: Thruster Booster
    const thrusterBlock = document.createElement('div');
    thrusterBlock.className = 'flex flex-col gap-[2px] whitespace-nowrap';

    const thrusterHeaderRow = document.createElement('div');
    thrusterHeaderRow.className =
      'flex items-center justify-between gap-2 text-[clamp(0.55rem,0.62vw,0.68rem)] leading-none whitespace-nowrap';

    const thrusterLeftWrap = document.createElement('div');
    thrusterLeftWrap.className = 'flex items-center gap-1.5 whitespace-nowrap min-w-0';

    const thrusterTitleEl = document.createElement('span');
    thrusterTitleEl.className =
      'font-display font-extrabold tracking-wider text-cyan-300 whitespace-nowrap';
    thrusterTitleEl.textContent = t('hud_thruster_title');

    const thrusterStatusEl = document.createElement('span');
    thrusterStatusEl.className =
      'font-bold tracking-wider text-slate-300 whitespace-nowrap';
    thrusterStatusEl.textContent = t('hud_thruster_ready');

    thrusterLeftWrap.append(thrusterTitleEl, thrusterStatusEl);

    const thrusterValueEl = document.createElement('span');
    thrusterValueEl.className =
      'font-extrabold text-slate-100 whitespace-nowrap shrink-0 sv-tabular';
    thrusterValueEl.textContent = '100%';

    thrusterHeaderRow.append(thrusterLeftWrap, thrusterValueEl);

    const thrusterTrack = document.createElement('div');
    thrusterTrack.className =
      'sv-bar-track sv-bar-segmented w-full h-[6px] p-[1px]';

    const thrusterFillEl = document.createElement('div');
    thrusterFillEl.className = 'h-full transition-none';
    thrusterFillEl.style.width = '100%';
    thrusterFillEl.style.backgroundColor = 'var(--sv-accent)';
    thrusterTrack.appendChild(thrusterFillEl);

    thrusterBlock.append(thrusterHeaderRow, thrusterTrack);

    // Lower Segmented Gauge: Armor Integrity (HP)
    const hpBlock = document.createElement('div');
    hpBlock.className = 'flex flex-col gap-[2px] whitespace-nowrap';

    const hpHeaderRow = document.createElement('div');
    hpHeaderRow.className =
      'flex items-center justify-between gap-2 leading-none whitespace-nowrap';

    const hpTitleWrap = document.createElement('div');
    hpTitleWrap.className = 'flex items-center gap-1.5 whitespace-nowrap min-w-0';

    const hpTitleEl = document.createElement('span');
    hpTitleEl.className =
      'font-display text-[clamp(0.6rem,0.68vw,0.74rem)] font-extrabold tracking-wider text-slate-100 whitespace-nowrap';
    hpTitleEl.textContent = t('hud_armor_title');

    const hpBarStatusEl = document.createElement('span');
    hpBarStatusEl.className =
      'text-[clamp(0.55rem,0.62vw,0.68rem)] font-extrabold tracking-wider text-emerald-400 whitespace-nowrap';
    hpBarStatusEl.textContent = t('hud_hp_optimal');

    hpTitleWrap.append(hpTitleEl, hpBarStatusEl);

    const hpValueEl = document.createElement('span');
    hpValueEl.className =
      'font-display sv-tabular text-[clamp(0.82rem,0.96vw,1.06rem)] leading-none font-black text-white whitespace-nowrap shrink-0';
    hpValueEl.textContent = '1500 / 1500';

    hpHeaderRow.append(hpTitleWrap, hpValueEl);

    const hpTrack = document.createElement('div');
    hpTrack.className =
      'sv-bar-track sv-bar-segmented w-full h-[10px] p-[1px]';

    const hpFillEl = document.createElement('div');
    hpFillEl.className = 'h-full bg-emerald-500 transition-none';
    hpFillEl.style.width = '100%';
    hpTrack.appendChild(hpFillEl);

    hpBlock.append(hpHeaderRow, hpTrack);

    centerPanel.append(telemetryRow, thrusterBlock, hpBlock);

    // 3. Right Arm Weapon Wing (RMB)
    const rightRefs = this.createWeaponWingNode('hud_rmb_slot', 'sky');

    root.append(leftRefs.card, centerPanel, rightRefs.card);

    return {
      root,
      centerPanel,
      hpTitleEl,
      hpFillEl,
      hpValueEl,
      hpBarStatusEl,
      thrusterTitleEl,
      thrusterFillEl,
      thrusterStatusEl,
      thrusterValueEl,
      chassisLegBadgeEl,
      speedReadoutEl,
      killsReadoutEl,
      leftRefs,
      rightRefs,
    };
  }

  public update(
    playerMech: CoreMech,
    leftTriggerHeld: boolean,
    rightTriggerHeld: boolean,
    enemies: readonly Enemy[],
    obstacles: readonly ObstacleEntity[],
    camera: THREE.Camera,
    viewportWidth: number,
    viewportHeight: number,
    elapsedTime: number,
    pointerScreenX: number,
    pointerScreenY: number,
    destroyedCount = 0,
    mapType: MapType = 'urban',
    gameMode: GameMode = 'survival',
    currentWave = 1,
    repairStations: readonly RepairStationEntity[] = [],
    pvpSubMode: PvpSubMode = 'tdm',
    dominationZones: readonly DominationZoneEntity[] = [],
    assaultSnapshot: AssaultMinimapSnapshot | null = null
  ): void {
    const leftTelemetry = playerMech.getLeftWeapon().getTelemetry();
    const rightTelemetry = playerMech.getRightWeapon().getTelemetry();

    // 1. Update Cursor-Linked Precision Crosshair (`clientX`, `clientY`)
    this.updateCrosshair(
      pointerScreenX,
      pointerScreenY,
      leftTriggerHeld,
      rightTriggerHeld,
      leftTelemetry.status === 'RELOADING' ||
        rightTelemetry.status === 'RELOADING'
    );

    // 2. [Phase 73 Requirement 2] Update Top-Left Enlarged Isometric 2D Tactical Minimap at ~20fps (50ms interval)
    if (
      this.lastMinimapUpdateTime < 0 ||
      elapsedTime < this.lastMinimapUpdateTime ||
      elapsedTime - this.lastMinimapUpdateTime >= this.minimapUpdateInterval
    ) {
      this.lastMinimapUpdateTime = elapsedTime;
      this.updateMinimapCanvas(
        playerMech,
        enemies,
        obstacles,
        mapType,
        gameMode,
        repairStations,
        pvpSubMode,
        dominationZones,
        elapsedTime,
        assaultSnapshot
      );
    }

    // 3. Update Center Segmented Armor HP Bar (Calm white/emerald normal; crimson blink strictly at <= 30% CRITICAL)
    const hpRatio = Math.max(
      0,
      Math.min(100, (playerMech.hp / playerMech.maxHp) * 100)
    );
    this.hpFillEl.style.width = `${hpRatio}%`;
    this.hpValueEl.textContent = `${Math.ceil(playerMech.hp)} / ${playerMech.maxHp}`;

    if (playerMech.isInvincible) {
      this.hpFillEl.style.background = 'var(--sv-accent-sub)';
      this.hpFillEl.style.boxShadow = 'none';
      this.hpValueEl.className =
        'font-display sv-tabular text-[clamp(0.82rem,0.96vw,1.06rem)] leading-none font-black text-sky-300 whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.55rem,0.62vw,0.68rem)] font-extrabold tracking-wider text-sky-300 whitespace-nowrap';
      this.hpBarStatusEl.textContent = `${t('hud_hp_shield')} ${playerMech.invincibilityTimer.toFixed(
        1
      )}s`;
      this.centerPanelEl.style.borderColor = 'var(--sv-accent-border)';
    } else if (hpRatio > 55) {
      this.hpFillEl.style.background = '#10b981';
      this.hpFillEl.style.boxShadow = 'none';
      this.hpValueEl.className =
        'font-display sv-tabular text-[clamp(0.82rem,0.96vw,1.06rem)] leading-none font-black text-white whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.55rem,0.62vw,0.68rem)] font-bold tracking-wider text-emerald-400 whitespace-nowrap';
      this.hpBarStatusEl.textContent = t('hud_hp_optimal');
      this.centerPanelEl.style.borderColor = 'var(--sv-hairline)';
    } else if (hpRatio > 30) {
      this.hpFillEl.style.background = '#f59e0b';
      this.hpFillEl.style.boxShadow = 'none';
      this.hpValueEl.className =
        'font-display sv-tabular text-[clamp(0.82rem,0.96vw,1.06rem)] leading-none font-black text-amber-300 whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.55rem,0.62vw,0.68rem)] font-bold tracking-wider text-amber-400 whitespace-nowrap';
      this.hpBarStatusEl.textContent = t('hud_hp_caution');
      this.centerPanelEl.style.borderColor = 'rgba(245, 158, 11, 0.55)';
    } else {
      this.hpFillEl.style.background = '#ef4444';
      this.hpFillEl.style.boxShadow = 'none';
      this.hpValueEl.className =
        'font-display sv-tabular text-[clamp(0.82rem,0.96vw,1.06rem)] leading-none font-black text-rose-400 sv-alert-blink whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'px-1 bg-rose-600/90 text-[clamp(0.54rem,0.6vw,0.66rem)] font-extrabold tracking-wider text-white sv-alert-blink whitespace-nowrap';
      this.hpBarStatusEl.textContent = t('hud_hp_critical');
      this.centerPanelEl.style.borderColor = 'rgba(239, 68, 68, 0.88)';
    }

    // 4. Update Upper Segmented Thruster Booster Gauge Bar
    const maxThruster = Math.max(1, playerMech.maxThruster);
    const thrusterRatio = Math.max(
      0,
      Math.min(100, (playerMech.thrusterGauge / maxThruster) * 100)
    );
    this.thrusterFillEl.style.width = `${thrusterRatio}%`;
    this.thrusterValueEl.textContent = `${Math.round(thrusterRatio)}%`;

    if (playerMech.thrusterOverheated) {
      this.thrusterFillEl.style.backgroundColor = '#ef4444';
      this.thrusterFillEl.style.boxShadow = 'none';
      this.thrusterStatusEl.className =
        'font-extrabold tracking-wider text-rose-400 sv-alert-blink whitespace-nowrap';
      this.thrusterStatusEl.textContent = t('hud_thruster_overheat');
      this.thrusterValueEl.className =
        'font-extrabold text-rose-400 whitespace-nowrap shrink-0 sv-tabular';
    } else if (playerMech.isThrusting) {
      this.thrusterFillEl.style.backgroundColor = 'var(--sv-accent-sub)';
      this.thrusterFillEl.style.boxShadow = 'none';
      this.thrusterStatusEl.className =
        'font-bold tracking-wider text-white whitespace-nowrap';
      this.thrusterStatusEl.textContent = t('hud_thruster_boost');
      this.thrusterValueEl.className =
        'font-extrabold text-white whitespace-nowrap shrink-0 sv-tabular';
    } else {
      this.thrusterFillEl.style.backgroundColor = 'var(--sv-accent)';
      this.thrusterFillEl.style.boxShadow = 'none';
      this.thrusterStatusEl.className =
        'font-bold tracking-wider text-slate-400 whitespace-nowrap';
      this.thrusterStatusEl.textContent = t('hud_thruster_ready');
      this.thrusterValueEl.className =
        'font-bold text-slate-200 whitespace-nowrap shrink-0 sv-tabular';
    }

    const legs = playerMech.getLegs();
    const speed = Math.hypot(legs.velocity.x, legs.velocity.z);
    this.chassisLegBadgeEl.textContent = playerMech.frameSpec.codeName;
    this.speedReadoutEl.textContent = `${speed.toFixed(1)} m/s`;
    this.killsReadoutEl.textContent =
      gameMode === 'survival'
        ? `${t('status_wave')} ${currentWave} · ${t('status_kills')}: ${destroyedCount}`
        : `${t('status_kills')}: ${destroyedCount}`;

    // 5. Update Independent Left Panel (LMB) & Right Panel (RMB)
    const factionReadyColor =
      this.playerFaction === 'mercenary' ? '#f59e0b' : '#06b6d4';
    this.updateWeaponPanel(
      leftTelemetry,
      leftTriggerHeld,
      this.leftRefs,
      elapsedTime,
      factionReadyColor
    );
    this.updateWeaponPanel(
      rightTelemetry,
      rightTriggerHeld,
      this.rightRefs,
      elapsedTime,
      factionReadyColor
    );

    // 6. [Phase 63 Requirement 3] Update World-to-Screen Floating Fake Nickname & Health Bars
    this.updateEnemyHealthBars(
      enemies,
      playerMech.team,
      camera,
      viewportWidth,
      viewportHeight
    );

    // 7. [Phase 102] Update Projected In-View Assault Power Plant A/B/C World Markers
    this.updateAssaultPowerPlantMarkers(
      gameMode,
      pvpSubMode,
      assaultSnapshot,
      camera,
      viewportWidth,
      viewportHeight,
      elapsedTime
    );
  }

  private updateCrosshair(
    screenX: number,
    screenY: number,
    leftHeld: boolean,
    rightHeld: boolean,
    anyReloading: boolean
  ): void {
    this.crosshairRoot.style.transform = `translate3d(${screenX.toFixed(
      1
    )}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -50%)`;

    if (leftHeld || rightHeld) {
      this.crosshairInnerRing.style.transform = 'scale(1.22)';
      this.crosshairInnerRing.style.borderColor = '#fbbf24';
      this.crosshairCorePip.style.backgroundColor = '#ef4444';
      this.crosshairStatusLabel.textContent = t('hud_crosshair_fire');
      this.crosshairStatusLabel.style.color = '#fbbf24';
    } else if (anyReloading) {
      this.crosshairInnerRing.style.transform = 'scale(1.08)';
      this.crosshairInnerRing.style.borderColor = '#f59e0b';
      this.crosshairCorePip.style.backgroundColor = '#f59e0b';
      this.crosshairStatusLabel.textContent = t('hud_crosshair_reload');
      this.crosshairStatusLabel.style.color = '#f59e0b';
    } else {
      const isMerc = this.playerFaction === 'mercenary';
      const lockColor = isMerc ? '#f97316' : '#38bdf8';
      this.crosshairInnerRing.style.transform = 'scale(1.0)';
      this.crosshairInnerRing.style.borderColor = lockColor;
      this.crosshairCorePip.style.backgroundColor = lockColor;
      this.crosshairStatusLabel.textContent = t('hud_crosshair_lock');
      this.crosshairStatusLabel.style.color = lockColor;
    }
  }

  private updateWeaponPanel(
    telemetry: WeaponTelemetryState,
    _triggerHeld: boolean,
    refs: WeaponHudRefs,
    _elapsedTime: number,
    readyBarColor: string
  ): void {
    const weaponCodeName = WEAPON_HUD_CODENAMES[telemetry.id] || telemetry.id;
    if (
      refs.lastWeaponId !== telemetry.id ||
      refs.nameEl.textContent !== weaponCodeName
    ) {
      refs.lastWeaponId = telemetry.id;
      refs.nameEl.textContent = weaponCodeName;
      refs.iconContainerEl.innerHTML =
        WEAPON_SVG_ICONS[telemetry.id] || WEAPON_SVG_ICONS.machineGun;
    }

    refs.ammoCurrentEl.textContent = String(telemetry.currentAmmo).padStart(
      2,
      '0'
    );
    refs.ammoMaxEl.textContent = String(telemetry.maxAmmo).padStart(2, '0');

    // Calm white/faction tone in normal state; blink crimson/amber warning strictly on RELOADING or ammo <= 20%
    if (telemetry.status === 'RELOADING') {
      refs.reloadAlertEl.className =
        'flex items-center justify-between text-[clamp(0.54rem,0.6vw,0.66rem)] leading-none font-extrabold text-amber-400 sv-alert-blink tracking-widest whitespace-nowrap';
      refs.reloadLabelEl.textContent = t('hud_reloading_progress');
      refs.reloadPercentEl.textContent = `${Math.round(
        telemetry.reloadProgress
      )}%`;

      refs.badgeEl.textContent = t('hud_reload');
      refs.badgeEl.className =
        'px-1.5 py-[1px] text-[clamp(0.54rem,0.6vw,0.66rem)] font-extrabold tracking-wider bg-rose-600/90 text-white sv-alert-blink whitespace-nowrap shrink-0';

      refs.ammoCurrentEl.className =
        'font-display sv-tabular text-[clamp(1.25rem,1.65vw,1.8rem)] leading-none font-black text-rose-400 tracking-tight';

      refs.barFillEl.style.width = `${telemetry.reloadProgress}%`;
      refs.barFillEl.style.backgroundColor = '#f59e0b';
      refs.barFillEl.style.boxShadow = 'none';
      refs.chamberTrackEl.className = 'hidden';
      refs.card.style.borderColor = 'rgba(239, 68, 68, 0.82)';
    } else if (telemetry.status === 'CHAMBERING') {
      const ammoRatio =
        telemetry.maxAmmo > 0
          ? (telemetry.currentAmmo / telemetry.maxAmmo) * 100
          : 100;
      refs.barFillEl.style.width = `${ammoRatio}%`;
      refs.barFillEl.style.backgroundColor =
        ammoRatio <= 20 ? '#ef4444' : readyBarColor;
      refs.barFillEl.style.boxShadow = 'none';

      refs.reloadAlertEl.className =
        'flex items-center justify-between text-[clamp(0.54rem,0.6vw,0.66rem)] leading-none font-bold text-amber-300 tracking-widest whitespace-nowrap';
      refs.reloadLabelEl.textContent = t('hud_chambering_progress');
      refs.reloadPercentEl.textContent = `${Math.round(
        telemetry.chamberProgress
      )}%`;

      refs.badgeEl.textContent = t('hud_weapon_chamber');
      refs.badgeEl.className =
        'px-1.5 py-[1px] text-[clamp(0.54rem,0.6vw,0.66rem)] font-extrabold tracking-wider bg-amber-400 text-slate-950 whitespace-nowrap shrink-0';

      refs.ammoCurrentEl.className =
        ammoRatio <= 20
          ? 'font-display sv-tabular text-[clamp(1.25rem,1.65vw,1.8rem)] leading-none font-black text-rose-400 sv-alert-blink tracking-tight'
          : 'font-display sv-tabular text-[clamp(1.25rem,1.65vw,1.8rem)] leading-none font-black text-white tracking-tight';

      refs.chamberTrackEl.className =
        'w-full h-[3px] mt-0.5 bg-[#03050a] overflow-hidden border border-amber-500/60';
      refs.chamberFillEl.style.width = `${telemetry.chamberProgress}%`;
      refs.card.style.borderColor = 'rgba(245, 158, 11, 0.65)';
    } else {
      refs.reloadAlertEl.className = 'hidden';
      refs.chamberTrackEl.className = 'hidden';

      const ammoRatio =
        telemetry.maxAmmo > 0
          ? (telemetry.currentAmmo / telemetry.maxAmmo) * 100
          : 100;
      const isLowAmmo = ammoRatio <= 20;
      refs.barFillEl.style.width = `${ammoRatio}%`;

      if (isLowAmmo) {
        refs.badgeEl.textContent =
          telemetry.status === 'FIRING'
            ? t('hud_weapon_firing')
            : t('hud_weapon_ready');
        refs.badgeEl.className =
          'px-1.5 py-[1px] text-[clamp(0.54rem,0.6vw,0.66rem)] font-extrabold tracking-wider bg-rose-600/90 text-white sv-alert-blink whitespace-nowrap shrink-0';
        refs.ammoCurrentEl.className =
          'font-display sv-tabular text-[clamp(1.25rem,1.65vw,1.8rem)] leading-none font-black text-rose-400 sv-alert-blink tracking-tight';
        refs.barFillEl.style.backgroundColor = '#ef4444';
        refs.barFillEl.style.boxShadow = 'none';
        refs.card.style.borderColor = 'rgba(239, 68, 68, 0.82)';
      } else {
        if (telemetry.status === 'FIRING') {
          refs.badgeEl.textContent = t('hud_weapon_firing');
          refs.badgeEl.className =
            'px-1.5 py-[1px] text-[clamp(0.54rem,0.6vw,0.66rem)] font-extrabold tracking-wider bg-slate-100 text-slate-950 whitespace-nowrap shrink-0';
          refs.card.style.borderColor = 'var(--sv-accent-border)';
        } else {
          refs.badgeEl.textContent = t('hud_weapon_ready');
          refs.badgeEl.className =
            'px-1.5 py-[1px] text-[clamp(0.54rem,0.6vw,0.66rem)] font-bold tracking-wider bg-slate-900/90 text-slate-300 border border-slate-700/80 whitespace-nowrap shrink-0';
          refs.card.style.borderColor = 'var(--sv-hairline)';
        }
        refs.ammoCurrentEl.className =
          'font-display sv-tabular text-[clamp(1.25rem,1.65vw,1.8rem)] leading-none font-black text-white tracking-tight';
        refs.barFillEl.style.backgroundColor = readyBarColor;
        refs.barFillEl.style.boxShadow = 'none';
      }
    }
  }

  /**
   * [Phase 63 Requirement 3 — 머리 위 텍스트 '페이크 닉네임'으로 교체 (몰입감 극대화)]:
   * - 기존 `[전술 순찰]`, `[교전 사격]`, `[아군 · 기업]`, `[적군 · 용병]` 등의 상태 및 소속 태그를 전부 삭제합니다.
   * - 스폰 시 부여된 페이크 유저 닉네임(`enemy.callsign`, 예: "IronHawk", "Mecha_99", "Alpha_Wolf")과
   *   체력바(`[체력바]`) 딱 2개만 머리 위에 깔끔하게 렌더링합니다.
   */
  private updateEnemyHealthBars(
    enemies: readonly Enemy[],
    playerTeam: 'blue' | 'red',
    camera: THREE.Camera,
    viewportWidth: number,
    viewportHeight: number
  ): void {
    this.seenEnemyUids.clear();

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.isDead || enemy.isAirborneUntargetable || !enemy.mesh.visible) continue;

      this.seenEnemyUids.add(enemy.uid);
      let node = this.enemyNodes.get(enemy.uid);
      if (!node) {
        node = this.createEnemyHudNode();
        this.enemyNodes.set(enemy.uid, node);
        this.enemyBarsLayer.appendChild(node.root);
      }

      const topY = enemy.overheadBarHeight;
      _projectedPos.set(enemy.mesh.position.x, topY, enemy.mesh.position.z);
      _projectedPos.project(camera);

      if (_projectedPos.z > 1) {
        node.root.style.display = 'none';
        continue;
      }

      const screenX = (_projectedPos.x * 0.5 + 0.5) * viewportWidth;
      const screenY = (-_projectedPos.y * 0.5 + 0.5) * viewportHeight;

      node.root.style.display = 'flex';
      node.root.style.transform = `translate3d(${screenX.toFixed(
        1
      )}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -100%)`;

      const isAlly = enemy.team === playerTeam;

      // [Phase 66 Requirement 1 & Phase 84] TDM Bots show [Fake Nickname] + [Health Bar]; Boss shows [ANNIHILATOR Callsign]; General Survival Mobs show ONLY [Health Bar]
      if (enemy.survivalRole === 'boss') {
        node.iffBadge.textContent = t('floating_role_boss');
        node.iffBadge.style.display = 'block';
      } else if (enemy.survivalRole) {
        node.iffBadge.textContent = '';
        node.iffBadge.style.display = 'none';
      } else {
        node.iffBadge.textContent = enemy.callsign;
        node.iffBadge.style.display = 'block';
      }
      node.targetLabel.style.display = 'none';
      node.statusTag.style.display = 'none';

      if (isAlly) {
        node.iffBadge.className =
          'font-mono-tabular text-[clamp(0.7rem,0.82vw,0.92rem)] font-extrabold text-sky-400 tracking-wide drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] whitespace-nowrap';
        node.track.className =
          'hud-clip-cyber-gauge w-16 h-2 bg-black/90 border border-sky-400/90 p-[1px]';
      } else if (enemy.survivalRole === 'boss') {
        node.iffBadge.className =
          'font-mono-tabular text-[clamp(0.74rem,0.88vw,0.98rem)] font-extrabold text-amber-400 tracking-wider drop-shadow-[0_2px_6px_rgba(0,0,0,0.98)] whitespace-nowrap';
        node.track.className =
          'hud-clip-cyber-gauge w-36 h-3.5 bg-black/95 border-2 border-amber-400/95 p-[1.5px] shadow-[0_0_14px_rgba(245,158,11,0.55)]';
      } else {
        node.iffBadge.className =
          'font-mono-tabular text-[clamp(0.7rem,0.82vw,0.92rem)] font-extrabold text-rose-500 tracking-wide drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] whitespace-nowrap';
        node.track.className =
          enemy.survivalRole === 'artillery'
            ? 'hud-clip-cyber-gauge w-24 h-3 bg-black/90 border border-purple-500/90 p-[1px]'
            : 'hud-clip-cyber-gauge w-16 h-2 bg-black/90 border border-rose-500/85 p-[1px]';
      }

      const hpPercent = Math.max(
        0,
        Math.min(100, (enemy.hp / enemy.maxHp) * 100)
      );
      node.fillBar.style.width = `${hpPercent}%`;
      if (enemy.isOnFire) {
        node.fillBar.style.backgroundColor = '#f97316';
      } else if (isAlly) {
        node.fillBar.style.backgroundColor =
          hpPercent > 40 ? '#38bdf8' : '#0284c7';
      } else {
        node.fillBar.style.backgroundColor =
          hpPercent > 40 ? '#ef4444' : '#f43f5e';
      }
    }

    for (const [uid, node] of this.enemyNodes.entries()) {
      if (!this.seenEnemyUids.has(uid)) {
        node.root.remove();
        this.enemyNodes.delete(uid);
      }
    }
  }

  private createEnemyHudNode(): EnemyHudNode {
    const root = document.createElement('div');
    root.style.position = 'absolute';
    root.style.left = '0';
    root.style.top = '0';
    root.style.display = 'flex';
    root.style.flexDirection = 'column';
    root.style.alignItems = 'center';
    root.style.gap = '2px';
    root.style.willChange = 'transform';

    const iffBadge = document.createElement('span');
    iffBadge.className =
      'font-mono-tabular text-[clamp(0.7rem,0.82vw,0.92rem)] font-extrabold text-rose-500 tracking-wide whitespace-nowrap';
    iffBadge.textContent = 'Vanguard_X';

    const targetLabel = document.createElement('span');
    targetLabel.style.display = 'none';

    const statusTag = document.createElement('div');
    statusTag.style.display = 'none';

    const track = document.createElement('div');
    track.className =
      'hud-clip-cyber-gauge w-16 h-2 bg-black/90 border border-rose-500/85 p-[1px]';

    const fillBar = document.createElement('div');
    fillBar.style.width = '100%';
    fillBar.style.height = '100%';
    fillBar.style.backgroundColor = '#ef4444';
    track.appendChild(fillBar);

    root.append(iffBadge, targetLabel, statusTag, track);
    return { root, iffBadge, track, fillBar, statusTag, targetLabel };
  }

  /**
   * [Phase 102] Pre-allocates a lightweight pooled DOM/SVG Power Plant world marker
   * with high-contrast dark backing, clockwise 12-o'clock circular SVG progress ring,
   * bold A/B/C emblem, lock padlock badge, and compact contested status tag.
   */
  private createAssaultPlantMarkerNode(id: 'A' | 'B' | 'C'): AssaultPlantMarkerNode {
    const svgNs = 'http://www.w3.org/2000/svg';
    const radius = 18;
    const circumference = 2 * Math.PI * radius;

    const root = document.createElement('div');
    root.style.position = 'absolute';
    root.style.top = '0';
    root.style.left = '0';
    root.style.display = 'none';
    root.style.flexDirection = 'column';
    root.style.alignItems = 'center';
    root.style.pointerEvents = 'none';
    root.style.willChange = 'transform';

    const circleWrap = document.createElement('div');
    circleWrap.className = 'relative w-[44px] h-[44px] flex items-center justify-center';

    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '0 0 44 44');
    svg.setAttribute('class', 'w-[44px] h-[44px] block overflow-visible');

    const bgCircle = document.createElementNS(svgNs, 'circle');
    bgCircle.setAttribute('cx', '22');
    bgCircle.setAttribute('cy', '22');
    bgCircle.setAttribute('r', String(radius));
    bgCircle.setAttribute('fill', 'rgba(7, 12, 20, 0.90)');
    bgCircle.setAttribute('stroke', 'rgba(148, 163, 184, 0.52)');
    bgCircle.setAttribute('stroke-width', '2.4');

    const ringCircle = document.createElementNS(svgNs, 'circle');
    ringCircle.setAttribute('cx', '22');
    ringCircle.setAttribute('cy', '22');
    ringCircle.setAttribute('r', String(radius));
    ringCircle.setAttribute('fill', 'none');
    ringCircle.setAttribute('stroke', '#64748b');
    ringCircle.setAttribute('stroke-width', '3.4');
    ringCircle.setAttribute('stroke-linecap', 'butt');
    ringCircle.setAttribute('transform', 'rotate(-90 22 22)');
    ringCircle.setAttribute('stroke-dasharray', circumference.toFixed(2));
    ringCircle.setAttribute('stroke-dashoffset', circumference.toFixed(2));

    svg.append(bgCircle, ringCircle);

    const letterEl = document.createElement('span');
    letterEl.className =
      'absolute inset-0 flex items-center justify-center font-display text-[15px] font-black leading-none text-slate-100 drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] select-none';
    letterEl.textContent = id;

    const lockBadge = document.createElement('span');
    lockBadge.className =
      'absolute -bottom-0.5 -right-0.5 w-[15px] h-[15px] bg-rose-950 border border-rose-500 flex items-center justify-center';
    lockBadge.style.display = 'none';
    lockBadge.innerHTML =
      '<svg viewBox="0 0 16 16" class="w-2.5 h-2.5 text-rose-200" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.2" y="7.2" width="9.6" height="6.8" rx="1"/><path d="M5.4 7.2V5.3a2.6 2.6 0 0 1 5.2 0v1.9"/></svg>';

    circleWrap.append(svg, letterEl, lockBadge);

    const contestedTag = document.createElement('span');
    contestedTag.className =
      'mt-0.5 px-1.5 py-[1px] bg-[rgba(7,12,20,0.92)] border border-red-400 font-mono-tabular text-[10px] font-extrabold leading-tight tracking-[0.08em] text-red-100 whitespace-nowrap';
    contestedTag.textContent = t('hud_assault_contested_tag');
    contestedTag.style.display = 'none';

    root.append(circleWrap, contestedTag);
    return {
      id,
      root,
      bgCircle,
      ringCircle,
      letterEl,
      lockBadge,
      contestedTag,
      circumference,
    };
  }

  /**
   * [Phase 102] Projects Power Plant A/B/C core tops (y = 7.6m) to screen space for
   * in-view Power Plants only and syncs clockwise capture gauge, lock state, and contest pulse.
   */
  private updateAssaultPowerPlantMarkers(
    gameMode: GameMode,
    pvpSubMode: PvpSubMode,
    assaultSnapshot: AssaultMinimapSnapshot | null,
    camera: THREE.Camera,
    viewportWidth: number,
    viewportHeight: number,
    elapsedTime: number
  ): void {
    const isAssaultActive =
      gameMode === 'tdm' && pvpSubMode === 'assault' && assaultSnapshot !== null;
    if (!isAssaultActive) {
      for (let i = 0; i < this.assaultPlantMarkers.length; i++) {
        this.assaultPlantMarkers[i].root.style.display = 'none';
      }
      return;
    }

    const plants = assaultSnapshot.powerPlants;
    const contestWave = 0.5 + 0.5 * Math.sin(elapsedTime * 8.5);
    const contestIsWhite = contestWave >= 0.5;

    for (let i = 0; i < this.assaultPlantMarkers.length; i++) {
      const marker = this.assaultPlantMarkers[i];
      let matchedPlant: AssaultMinimapSnapshot['powerPlants'][number] | null = null;
      for (let j = 0; j < plants.length; j++) {
        if (plants[j].id === marker.id) {
          matchedPlant = plants[j];
          break;
        }
      }

      if (!matchedPlant) {
        marker.root.style.display = 'none';
        continue;
      }

      _projectedPos.set(matchedPlant.x, 7.6, matchedPlant.z);
      _projectedPos.project(camera);

      // Strictly render in-view Power Plants only (no edge-clamping off-screen)
      if (
        _projectedPos.z > 1 ||
        _projectedPos.z < -1 ||
        _projectedPos.x < -0.98 ||
        _projectedPos.x > 0.98 ||
        _projectedPos.y < -0.98 ||
        _projectedPos.y > 0.98
      ) {
        marker.root.style.display = 'none';
        continue;
      }

      const screenX = (_projectedPos.x * 0.5 + 0.5) * viewportWidth;
      const screenY = (-_projectedPos.y * 0.5 + 0.5) * viewportHeight;
      marker.root.style.display = 'flex';
      marker.root.style.transform = `translate3d(${screenX.toFixed(
        1
      )}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -50%)`;

      const absFrac = Math.max(
        0,
        Math.min(1, Math.abs(matchedPlant.captureProgress) / 100)
      );
      const dashOffset = marker.circumference * (1 - absFrac);
      marker.ringCircle.style.strokeDashoffset = dashOffset.toFixed(2);

      if (matchedPlant.isLocked) {
        marker.ringCircle.setAttribute('stroke', '#ef4444');
        marker.bgCircle.setAttribute('stroke', 'rgba(239, 68, 68, 0.85)');
        marker.letterEl.style.color = '#fecdd3';
        marker.lockBadge.style.display = 'flex';
        marker.contestedTag.style.display = 'none';
      } else if (matchedPlant.isContested) {
        const ringColor = contestIsWhite ? '#f8fafc' : '#ef4444';
        const borderColor = contestIsWhite ? '#ef4444' : '#f8fafc';
        marker.ringCircle.setAttribute('stroke', ringColor);
        marker.bgCircle.setAttribute('stroke', borderColor);
        marker.letterEl.style.color = '#ffffff';
        marker.lockBadge.style.display = 'none';
        marker.contestedTag.style.display = 'inline-block';
        marker.contestedTag.style.borderColor = borderColor;
        marker.contestedTag.style.color = contestIsWhite ? '#ffffff' : '#fecaca';
      } else if (
        matchedPlant.owner === 'corporate' ||
        matchedPlant.captureProgress > 1
      ) {
        marker.ringCircle.setAttribute('stroke', '#06b6d4');
        marker.bgCircle.setAttribute(
          'stroke',
          matchedPlant.owner === 'corporate'
            ? 'rgba(6, 182, 212, 0.80)'
            : 'rgba(148, 163, 184, 0.48)'
        );
        marker.letterEl.style.color =
          matchedPlant.owner === 'corporate' ? '#cffafe' : '#e2e8f0';
        marker.lockBadge.style.display = 'none';
        marker.contestedTag.style.display = 'none';
      } else if (
        matchedPlant.owner === 'mercenary' ||
        matchedPlant.captureProgress < -1
      ) {
        marker.ringCircle.setAttribute('stroke', '#f59e0b');
        marker.bgCircle.setAttribute(
          'stroke',
          matchedPlant.owner === 'mercenary'
            ? 'rgba(245, 158, 11, 0.80)'
            : 'rgba(148, 163, 184, 0.48)'
        );
        marker.letterEl.style.color =
          matchedPlant.owner === 'mercenary' ? '#fef3c7' : '#e2e8f0';
        marker.lockBadge.style.display = 'none';
        marker.contestedTag.style.display = 'none';
      } else {
        marker.ringCircle.setAttribute('stroke', '#64748b');
        marker.bgCircle.setAttribute('stroke', 'rgba(148, 163, 184, 0.55)');
        marker.letterEl.style.color = '#f1f5f9';
        marker.lockBadge.style.display = 'none';
        marker.contestedTag.style.display = 'none';
      }
    }
  }

  public dispose(): void {
    this.unsubscribeLangRefresh();
    document.body.style.cursor = 'default';
    this.parentContainer.style.cursor = 'default';
    this.enemyNodes.clear();
    this.assaultPlantMarkers.length = 0;
    this.overlayRoot.remove();
  }
}
