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
  }

  private renderMinimapLegend(): void {
    this.minimapLegendRowEl.innerHTML = `
      <span class="flex items-center gap-1 text-emerald-300"><i class="inline-block w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_5px_#34d399]"></i>${t('hud_minimap_you')}</span>
      <span class="flex items-center gap-1 text-sky-300"><i class="inline-block w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_5px_#38bdf8]"></i>${t('hud_minimap_ally')}</span>
      <span class="flex items-center gap-1 text-rose-300"><i class="inline-block w-2 h-2 rounded-full bg-rose-500 shadow-[0_0_5px_#f43f5e]"></i>${t('hud_minimap_hostile')}</span>
      <span class="flex items-center gap-1 text-slate-300"><i class="inline-block w-2 h-2 bg-slate-400"></i>${t('hud_minimap_cover')}</span>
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
      ? 'font-display font-extrabold tracking-widest text-orange-400 hud-glow-amber'
      : 'font-display font-extrabold tracking-widest text-cyan-300 hud-glow-cyan';

    this.minimapIsoPlaneEl.style.border = isMerc
      ? '2.5px solid rgba(249, 115, 22, 0.94)'
      : '2.5px solid rgba(34, 211, 238, 0.92)';
    this.minimapIsoPlaneEl.style.boxShadow = isMerc
      ? '0 0 20px rgba(249, 115, 22, 0.42), inset 0 0 14px rgba(234, 88, 12, 0.28)'
      : '0 0 20px rgba(34, 211, 238, 0.42), inset 0 0 14px rgba(14, 165, 233, 0.25)';

    this.thrusterTitleEl.className = isMerc
      ? 'font-display font-extrabold tracking-wider text-orange-400 whitespace-nowrap'
      : 'font-display font-extrabold tracking-wider text-cyan-300 whitespace-nowrap';

    this.killsReadoutEl.className = isMerc
      ? 'text-orange-400 font-extrabold tracking-wider whitespace-nowrap shrink-0'
      : 'text-cyan-300 font-extrabold tracking-wider whitespace-nowrap shrink-0';

    this.crosshairOuterRing.style.border = isMerc
      ? '1.5px dashed rgba(249, 115, 22, 0.78)'
      : '1.5px dashed rgba(34, 211, 238, 0.7)';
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
      'hud-clip-cyber-card faction-themed-panel fixed top-[44px] left-[10px] w-[312px] max-w-[312px] overflow-hidden bg-black/88 border-2 border-cyan-400/90 px-2.5 py-1.5 font-mono-tabular select-none shadow-[0_0_22px_rgba(34,211,238,0.34)]';

    const headerRow = document.createElement('div');
    headerRow.className =
      'flex items-center justify-between text-[clamp(0.64rem,0.72vw,0.78rem)] mb-1 px-0.5 border-b border-slate-700/60 pb-0.5';

    const titleEl = document.createElement('span');
    titleEl.className =
      'font-display font-extrabold tracking-widest text-cyan-300 hud-glow-cyan';
    titleEl.textContent = t('hud_minimap_title_urban');

    const coordsEl = document.createElement('span');
    coordsEl.className = 'text-amber-300 font-bold';
    coordsEl.textContent = '0, 0';

    headerRow.append(titleEl, coordsEl);

    // Compact stage wrapper closely hugging the 283px x 141px projected diamond with zero wasted dark margin
    const stageWrap = document.createElement('div');
    stageWrap.className =
      'relative flex items-center justify-center mx-auto overflow-hidden';
    stageWrap.style.width = '100%';
    stageWrap.style.height = '148px';

    // Isometric transformed canvas wrapper (`rotateX(60deg) rotateZ(45deg)`):
    // 200px square rotated 45deg has 282.8px horizontal span and 141.4px vertical height -> fills 98% of the 288px x 148px stage!
    const isoPlane = document.createElement('div');
    isoPlane.style.width = '200px';
    isoPlane.style.height = '200px';
    isoPlane.style.flexShrink = '0';
    isoPlane.style.transform = 'rotateX(60deg) rotateZ(45deg)';
    isoPlane.style.transformOrigin = 'center center';
    isoPlane.style.border = '2px solid rgba(34, 211, 238, 0.92)';
    isoPlane.style.boxShadow =
      '0 0 14px rgba(34, 211, 238, 0.4), inset 0 0 12px rgba(14, 165, 233, 0.25)';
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
      'flex items-center justify-between text-[clamp(0.58rem,0.66vw,0.72rem)] font-bold text-slate-200 mt-1 px-0.5 pt-0.5 border-t border-slate-800';
    legendRow.innerHTML = `
      <span class="flex items-center gap-1 text-emerald-300"><i class="inline-block w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_5px_#34d399]"></i>${t('hud_minimap_you')}</span>
      <span class="flex items-center gap-1 text-sky-300"><i class="inline-block w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_5px_#38bdf8]"></i>${t('hud_minimap_ally')}</span>
      <span class="flex items-center gap-1 text-rose-300"><i class="inline-block w-2 h-2 rounded-full bg-rose-500 shadow-[0_0_5px_#f43f5e]"></i>${t('hud_minimap_hostile')}</span>
      <span class="flex items-center gap-1 text-slate-300"><i class="inline-block w-2 h-2 bg-slate-400"></i>${t('hud_minimap_cover')}</span>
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
      accent === 'emerald'
        ? 'hud-clip-cyber-card faction-themed-panel w-[clamp(200px,15.5vw,258px)] max-w-[258px] bg-black/88 border-2 border-emerald-500/75 px-3 py-2 flex flex-col justify-between shadow-[0_8px_26px_rgba(0,0,0,0.88)] whitespace-nowrap overflow-hidden'
        : 'hud-clip-cyber-card faction-themed-panel w-[clamp(200px,15.5vw,258px)] max-w-[258px] bg-black/88 border-2 border-sky-500/75 px-3 py-2 flex flex-col justify-between shadow-[0_8px_26px_rgba(0,0,0,0.88)] whitespace-nowrap overflow-hidden';

    const topRow = document.createElement('div');
    topRow.className =
      'flex items-center justify-between gap-1.5 text-[clamp(0.6rem,0.68vw,0.74rem)] mb-1 whitespace-nowrap';

    const slotEl = document.createElement('span');
    slotEl.className =
      accent === 'emerald'
        ? 'text-emerald-400 font-extrabold tracking-wider whitespace-nowrap'
        : 'text-sky-400 font-extrabold tracking-wider whitespace-nowrap';
    slotEl.textContent = t(slotKey);

    const badgeEl = document.createElement('span');
    badgeEl.className =
      'px-1.5 py-0.5 text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold tracking-wider bg-slate-800 text-emerald-400 rounded-sm whitespace-nowrap shrink-0';
    badgeEl.textContent = t('hud_weapon_ready');

    topRow.append(slotEl, badgeEl);

    const mainRow = document.createElement('div');
    mainRow.className = 'flex items-center justify-between gap-2 mb-1 whitespace-nowrap';

    const leftInfo = document.createElement('div');
    leftInfo.className = 'flex items-center gap-1.5 min-w-0';

    const iconContainerEl = document.createElement('div');
    iconContainerEl.className =
      'w-[26px] h-[22px] rounded bg-[#05080f] border border-slate-700 flex items-center justify-center shrink-0';
    iconContainerEl.innerHTML = WEAPON_SVG_ICONS.machineGun;

    const nameBlock = document.createElement('div');
    nameBlock.className = 'flex flex-col min-w-0';

    // [Phase 76 Requirement 3] Official Weapon Code Name Only (larger font, zero ellipsis truncation)
    const nameEl = document.createElement('span');
    nameEl.className =
      'font-display text-[clamp(0.84rem,0.96vw,1.06rem)] leading-tight font-extrabold text-slate-100 tracking-wider whitespace-nowrap';
    nameEl.textContent = WEAPON_HUD_CODENAMES.machineGun;

    const reloadHintEl = document.createElement('span');
    reloadHintEl.className =
      'text-[clamp(0.54rem,0.6vw,0.66rem)] text-slate-400 font-semibold tracking-wider whitespace-nowrap';
    reloadHintEl.textContent = t('hud_reload_key_hint');

    nameBlock.append(nameEl, reloadHintEl);
    leftInfo.append(iconContainerEl, nameBlock);

    const ammoBox = document.createElement('div');
    ammoBox.className = 'flex items-baseline gap-0.5 shrink-0 whitespace-nowrap';

    const ammoCurrentEl = document.createElement('span');
    ammoCurrentEl.className =
      'font-display text-[clamp(1.05rem,1.4vw,1.5rem)] leading-none font-extrabold text-white tracking-tight';
    ammoCurrentEl.textContent = '80';

    const ammoSep = document.createElement('span');
    ammoSep.className =
      'text-[clamp(0.66rem,0.74vw,0.82rem)] text-slate-500 font-bold';
    ammoSep.textContent = '/';

    const ammoMaxEl = document.createElement('span');
    ammoMaxEl.className =
      'text-[clamp(0.7rem,0.8vw,0.88rem)] text-slate-300 font-bold';
    ammoMaxEl.textContent = '80';

    ammoBox.append(ammoCurrentEl, ammoSep, ammoMaxEl);
    mainRow.append(leftInfo, ammoBox);

    const reloadAlertEl = document.createElement('div');
    reloadAlertEl.className =
      'hidden items-center justify-between text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold text-amber-400 mb-0.5 tracking-widest whitespace-nowrap';
    const reloadLabelEl = document.createElement('span');
    reloadLabelEl.textContent = t('hud_reloading_progress');
    const reloadPercentEl = document.createElement('span');
    reloadPercentEl.textContent = '0%';
    reloadAlertEl.append(reloadLabelEl, reloadPercentEl);

    const barTrack = document.createElement('div');
    barTrack.className =
      'hud-clip-cyber-gauge w-full h-[7px] bg-[#03050a] overflow-hidden border border-slate-700 p-[1px]';

    const barFillEl = document.createElement('div');
    barFillEl.className = 'h-full bg-emerald-500 transition-none';
    barFillEl.style.width = '100%';
    barTrack.appendChild(barFillEl);

    // [Phase 74 Requirement 2] Thin yellow chambering gauge bar at the bottom of the weapon slot
    const chamberTrackEl = document.createElement('div');
    chamberTrackEl.className =
      'hidden w-full h-[4px] mt-1 bg-[#03050a] overflow-hidden border border-amber-500/50 rounded-[1px]';
    const chamberFillEl = document.createElement('div');
    chamberFillEl.className =
      'h-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] transition-none';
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
   * [Phase 26 Requirement 2] Segmented 3-Panel Bottom-Center HUD Layout:
   * - Splits the bottom HUD into 3 visually distinct, independent `<div>` panels arranged via Flexbox
   *   at the bottom-center of the screen with `gap: 20px ~ 30px`:
   *   1. [Left Panel]: Left Arm Weapon (LMB) Name, Ammo Count, Reload Progress Bar
   *   2. [Center Panel]: Prominent Armor Integrity (HP) Gauge Bar + Thruster Gauge Bar
   *   3. [Right Panel]: Right Arm Weapon (RMB) Name, Ammo Count, Reload Progress Bar
   */
  private createCentralizedBottomStatusPanel() {
    const root = document.createElement('div');
    root.className =
      'fixed bottom-[1.5vh] left-1/2 -translate-x-1/2 flex items-end justify-center gap-[clamp(16px,1.8vw,26px)] max-w-[96vw] font-mono-tabular select-none';

    // 1. [좌측 독립 패널]: Left Arm Weapon (LMB)
    const leftRefs = this.createWeaponWingNode('hud_lmb_slot', 'emerald');

    // 2. [중앙 독립 패널]: Telemetry Strip + Thin Thruster Bar + Wide Prominent HP Bar
    const centerPanel = document.createElement('div');
    centerPanel.className =
      'hud-clip-cyber-card faction-themed-panel w-[clamp(285px,23vw,376px)] max-w-[376px] bg-black/88 border-2 border-cyan-400/85 px-3.5 py-2 flex flex-col justify-between gap-1.5 shadow-[0_8px_28px_rgba(0,0,0,0.9)] whitespace-nowrap overflow-hidden';

    // Top Telemetry Strip (Frame CodeName + Speed + Kills)
    const telemetryRow = document.createElement('div');
    telemetryRow.className =
      'flex items-center justify-between gap-2 text-[clamp(0.58rem,0.68vw,0.74rem)] text-slate-300 border-b border-slate-800 pb-0.5 whitespace-nowrap';

    const leftStats = document.createElement('div');
    leftStats.className = 'flex items-center gap-2 whitespace-nowrap min-w-0';

    const chassisLegBadgeEl = document.createElement('span');
    chassisLegBadgeEl.className =
      'text-amber-400 font-extrabold tracking-wider whitespace-nowrap';
    chassisLegBadgeEl.textContent = 'VANGUARD-M2';

    const speedReadoutEl = document.createElement('span');
    speedReadoutEl.className = 'text-slate-200 font-bold whitespace-nowrap';
    speedReadoutEl.textContent = '0.0 m/s';

    leftStats.append(chassisLegBadgeEl, speedReadoutEl);

    const killsReadoutEl = document.createElement('span');
    killsReadoutEl.className =
      'text-cyan-300 font-extrabold tracking-wider whitespace-nowrap shrink-0';
    killsReadoutEl.textContent = `${t('status_kills')}: 0`;

    telemetryRow.append(leftStats, killsReadoutEl);

    // Upper Bar: Thin, Long Thruster Gauge Bar (`스러스터 READY` / `THRUSTER READY` — Cyan/Blue)
    const thrusterBlock = document.createElement('div');
    thrusterBlock.className = 'flex flex-col gap-0.5 whitespace-nowrap';

    const thrusterHeaderRow = document.createElement('div');
    thrusterHeaderRow.className =
      'flex items-center justify-between gap-2 text-[clamp(0.6rem,0.68vw,0.74rem)] whitespace-nowrap';

    const thrusterLeftWrap = document.createElement('div');
    thrusterLeftWrap.className = 'flex items-center gap-1.5 whitespace-nowrap min-w-0';

    const thrusterTitleEl = document.createElement('span');
    thrusterTitleEl.className =
      'font-display font-extrabold tracking-wider text-cyan-300 whitespace-nowrap';
    thrusterTitleEl.textContent = t('hud_thruster_title');

    const thrusterStatusEl = document.createElement('span');
    thrusterStatusEl.className =
      'font-extrabold tracking-wider text-sky-400 whitespace-nowrap';
    thrusterStatusEl.textContent = t('hud_thruster_ready');

    thrusterLeftWrap.append(thrusterTitleEl, thrusterStatusEl);

    const thrusterValueEl = document.createElement('span');
    thrusterValueEl.className =
      'font-extrabold text-cyan-300 whitespace-nowrap shrink-0';
    thrusterValueEl.textContent = '100%';

    thrusterHeaderRow.append(thrusterLeftWrap, thrusterValueEl);

    const thrusterTrack = document.createElement('div');
    thrusterTrack.className =
      'hud-clip-cyber-gauge relative w-full h-[7px] bg-[#03050a] overflow-hidden border border-cyan-500/60 p-[1px]';

    const thrusterFillEl = document.createElement('div');
    thrusterFillEl.className =
      'h-full bg-sky-400 transition-none shadow-[0_0_10px_rgba(56,189,248,0.85)]';
    thrusterFillEl.style.width = '100%';
    thrusterTrack.appendChild(thrusterFillEl);

    thrusterBlock.append(thrusterHeaderRow, thrusterTrack);

    // Lower Bar (Bottom-most): Wide & Thick Armor Integrity (HP) Gauge Bar (`내구도 OPTIMAL` / `ARMOR OPTIMAL`)
    const hpBlock = document.createElement('div');
    hpBlock.className = 'flex flex-col gap-0.5 whitespace-nowrap';

    const hpHeaderRow = document.createElement('div');
    hpHeaderRow.className =
      'flex items-center justify-between gap-2 whitespace-nowrap';

    const hpTitleWrap = document.createElement('div');
    hpTitleWrap.className = 'flex items-center gap-1.5 whitespace-nowrap min-w-0';

    const hpTitleEl = document.createElement('span');
    hpTitleEl.className =
      'font-display text-[clamp(0.66rem,0.76vw,0.84rem)] font-extrabold tracking-wider text-white whitespace-nowrap';
    hpTitleEl.textContent = t('hud_armor_title');

    const hpBarStatusEl = document.createElement('span');
    hpBarStatusEl.className =
      'text-[clamp(0.6rem,0.68vw,0.74rem)] font-extrabold tracking-wider text-emerald-400 whitespace-nowrap';
    hpBarStatusEl.textContent = t('hud_hp_optimal');

    hpTitleWrap.append(hpTitleEl, hpBarStatusEl);

    const hpValueEl = document.createElement('span');
    hpValueEl.className =
      'font-display text-[clamp(0.82rem,0.98vw,1.1rem)] leading-none font-extrabold text-emerald-400 hud-glow-emerald whitespace-nowrap shrink-0';
    hpValueEl.textContent = '1500 / 1500';

    hpHeaderRow.append(hpTitleWrap, hpValueEl);

    const hpTrack = document.createElement('div');
    hpTrack.className =
      'hud-clip-cyber-gauge relative w-full h-[14px] bg-[#03050a] overflow-hidden border-2 border-slate-600 p-[1.5px]';

    const hpFillEl = document.createElement('div');
    hpFillEl.className =
      'h-full bg-emerald-500 transition-none shadow-[0_0_12px_rgba(16,185,129,0.8)]';
    hpFillEl.style.width = '100%';
    hpTrack.appendChild(hpFillEl);

    hpBlock.append(hpHeaderRow, hpTrack);

    centerPanel.append(telemetryRow, thrusterBlock, hpBlock);

    // 3. [우측 독립 패널]: Right Arm Weapon (RMB)
    const rightRefs = this.createWeaponWingNode('hud_rmb_slot', 'sky');

    // Append all 3 independent segmented panels directly to the Flexbox container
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

    // 3. Update Center Segmented Panel Armor HP Bar (Green -> Amber -> Red) & Telemetry
    const hpRatio = Math.max(
      0,
      Math.min(100, (playerMech.hp / playerMech.maxHp) * 100)
    );
    this.hpFillEl.style.width = `${hpRatio}%`;
    this.hpValueEl.textContent = `${Math.ceil(playerMech.hp)} / ${playerMech.maxHp}`;

    if (playerMech.isInvincible) {
      this.hpFillEl.style.background =
        'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)';
      this.hpFillEl.style.boxShadow = '0 0 14px rgba(56, 189, 248, 0.95)';
      this.hpValueEl.className =
        'font-display text-[clamp(0.82rem,0.98vw,1.1rem)] leading-none font-extrabold text-sky-300 hud-glow-cyan whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.6rem,0.68vw,0.74rem)] font-extrabold tracking-wider text-sky-300 whitespace-nowrap';
      this.hpBarStatusEl.textContent = `${t('hud_hp_shield')} ${playerMech.invincibilityTimer.toFixed(
        1
      )}s`;
    } else if (hpRatio > 50) {
      this.hpFillEl.style.background =
        'linear-gradient(90deg, #059669 0%, #10b981 100%)';
      this.hpFillEl.style.boxShadow = '0 0 10px rgba(16, 185, 129, 0.75)';
      this.hpValueEl.className =
        'font-display text-[clamp(0.82rem,0.98vw,1.1rem)] leading-none font-extrabold text-emerald-400 hud-glow-emerald whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.6rem,0.68vw,0.74rem)] font-extrabold tracking-wider text-emerald-400 whitespace-nowrap';
      this.hpBarStatusEl.textContent = t('hud_hp_optimal');
    } else if (hpRatio > 25) {
      this.hpFillEl.style.background =
        'linear-gradient(90deg, #d97706 0%, #f59e0b 100%)';
      this.hpFillEl.style.boxShadow = '0 0 10px rgba(245, 158, 11, 0.8)';
      this.hpValueEl.className =
        'font-display text-[clamp(0.82rem,0.98vw,1.1rem)] leading-none font-extrabold text-amber-400 hud-glow-amber whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.6rem,0.68vw,0.74rem)] font-extrabold tracking-wider text-amber-400 whitespace-nowrap';
      this.hpBarStatusEl.textContent = t('hud_hp_caution');
    } else {
      this.hpFillEl.style.background =
        'linear-gradient(90deg, #b91c1c 0%, #ef4444 100%)';
      this.hpFillEl.style.boxShadow = '0 0 14px rgba(239, 68, 68, 0.9)';
      this.hpValueEl.className =
        'font-display text-[clamp(0.82rem,0.98vw,1.1rem)] leading-none font-extrabold text-rose-400 hud-glow-crimson whitespace-nowrap shrink-0';
      this.hpBarStatusEl.className =
        'text-[clamp(0.6rem,0.68vw,0.74rem)] font-extrabold tracking-wider text-rose-400 whitespace-nowrap';
      this.hpBarStatusEl.textContent = t('hud_hp_critical');
    }

    // 4. [Phase 30 Req 3] Update Upper Thin Thruster Booster Gauge Bar & Overheat Status using frame-specific `maxThruster`
    const maxThruster = Math.max(1, playerMech.maxThruster);
    const thrusterRatio = Math.max(
      0,
      Math.min(100, (playerMech.thrusterGauge / maxThruster) * 100)
    );
    this.thrusterFillEl.style.width = `${thrusterRatio}%`;
    this.thrusterValueEl.textContent = `${Math.round(thrusterRatio)}%`;

    if (playerMech.thrusterOverheated) {
      const blink = Math.floor(elapsedTime * 10) % 2 === 0;
      this.thrusterFillEl.style.backgroundColor = blink ? '#ef4444' : '#f59e0b';
      this.thrusterFillEl.style.boxShadow = '0 0 10px rgba(239, 68, 68, 0.9)';
      this.thrusterStatusEl.className =
        'font-extrabold tracking-wider text-rose-400 whitespace-nowrap';
      this.thrusterStatusEl.textContent = t('hud_thruster_overheat');
      this.thrusterValueEl.className =
        'font-extrabold text-rose-400 whitespace-nowrap shrink-0';
    } else if (playerMech.isThrusting) {
      this.thrusterFillEl.style.backgroundColor = '#38bdf8';
      this.thrusterFillEl.style.boxShadow = '0 0 12px rgba(56, 189, 248, 0.95)';
      this.thrusterStatusEl.className =
        'font-extrabold tracking-wider text-cyan-300 whitespace-nowrap';
      this.thrusterStatusEl.textContent = t('hud_thruster_boost');
      this.thrusterValueEl.className =
        'font-extrabold text-cyan-300 whitespace-nowrap shrink-0';
    } else {
      this.thrusterFillEl.style.backgroundColor = '#0ea5e9';
      this.thrusterFillEl.style.boxShadow = '0 0 8px rgba(14, 165, 233, 0.7)';
      this.thrusterStatusEl.className =
        'font-extrabold tracking-wider text-sky-400 whitespace-nowrap';
      this.thrusterStatusEl.textContent = t('hud_thruster_ready');
      this.thrusterValueEl.className =
        'font-extrabold text-sky-300 whitespace-nowrap shrink-0';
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
    this.updateWeaponPanel(
      leftTelemetry,
      leftTriggerHeld,
      this.leftRefs,
      elapsedTime,
      '#10b981'
    );
    this.updateWeaponPanel(
      rightTelemetry,
      rightTriggerHeld,
      this.rightRefs,
      elapsedTime,
      '#38bdf8'
    );

    // 6. [Phase 63 Requirement 3] Update World-to-Screen Floating Fake Nickname & Health Bars
    this.updateEnemyHealthBars(
      enemies,
      playerMech.team,
      camera,
      viewportWidth,
      viewportHeight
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
    elapsedTime: number,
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

    // [Phase 74 Requirement 2] 4-State Weapon HUD Display:
    // 1. RELOADING ('RELOAD' / '재장전' — Red/Amber blinking + reload progress bar 0% -> 100%)
    // 2. CHAMBERING ('CHAMBER' / '차탄 장전' — Yellow/Amber badge + thin bottom yellow chamber gauge bar 0% -> 100%)
    // 3. FIRING ('FIRE' — Orange/Red badge ONLY during actual discharge flash window)
    // 4. READY ('READY' — Emerald/Cyan badge when ready to fire immediately)
    if (telemetry.status === 'RELOADING') {
      const blinkOn = Math.floor(elapsedTime * 8) % 2 === 0;
      refs.reloadAlertEl.className = `flex items-center justify-between text-[clamp(0.58rem,0.66vw,0.72rem)] font-extrabold mb-0.5 tracking-widest ${
        blinkOn ? 'text-rose-400 opacity-100' : 'text-rose-300 opacity-35'
      }`;
      refs.reloadLabelEl.textContent = t('hud_reloading_progress');
      refs.reloadPercentEl.textContent = `${Math.round(
        telemetry.reloadProgress
      )}%`;

      refs.badgeEl.textContent = t('hud_reload');
      refs.badgeEl.className =
        'px-1.5 py-0.5 text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold tracking-wider rounded-sm ' +
        (blinkOn
          ? 'bg-rose-600 text-white shadow-[0_0_10px_rgba(225,29,72,0.85)]'
          : 'bg-rose-950/90 text-rose-400 border border-rose-500/60');

      refs.ammoCurrentEl.className =
        'font-display text-[clamp(1.1rem,1.45vw,1.55rem)] leading-none font-extrabold text-rose-400 tracking-tight';

      refs.barFillEl.style.width = `${telemetry.reloadProgress}%`;
      refs.barFillEl.style.backgroundColor = '#f43f5e';
      refs.barFillEl.style.boxShadow = '0 0 10px rgba(244, 63, 94, 0.85)';
      refs.chamberTrackEl.className = 'hidden';
      refs.card.style.borderColor = 'rgba(244, 63, 94, 0.85)';
    } else if (telemetry.status === 'CHAMBERING') {
      const ammoRatio =
        telemetry.maxAmmo > 0
          ? (telemetry.currentAmmo / telemetry.maxAmmo) * 100
          : 100;
      refs.barFillEl.style.width = `${ammoRatio}%`;
      refs.barFillEl.style.backgroundColor = readyBarColor;
      refs.barFillEl.style.boxShadow = `0 0 8px ${readyBarColor}88`;

      refs.reloadAlertEl.className =
        'flex items-center justify-between text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold text-amber-400 mb-0.5 tracking-widest whitespace-nowrap';
      refs.reloadLabelEl.textContent = t('hud_chambering_progress');
      refs.reloadPercentEl.textContent = `${Math.round(
        telemetry.chamberProgress
      )}%`;

      refs.badgeEl.textContent = t('hud_weapon_chamber');
      refs.badgeEl.className =
        'px-1.5 py-0.5 text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold tracking-wider bg-amber-400 text-slate-950 rounded-sm shadow-[0_0_8px_rgba(251,191,36,0.75)]';

      refs.ammoCurrentEl.className =
        'font-display text-[clamp(1.1rem,1.45vw,1.55rem)] leading-none font-extrabold text-amber-300 tracking-tight';

      refs.chamberTrackEl.className =
        'w-full h-[4px] mt-1 bg-[#03050a] overflow-hidden border border-amber-500/60 rounded-[1px]';
      refs.chamberFillEl.style.width = `${telemetry.chamberProgress}%`;
      refs.card.style.borderColor = 'rgba(251, 191, 36, 0.82)';
    } else {
      refs.reloadAlertEl.className = 'hidden';
      refs.chamberTrackEl.className = 'hidden';

      const ammoRatio =
        telemetry.maxAmmo > 0
          ? (telemetry.currentAmmo / telemetry.maxAmmo) * 100
          : 100;
      refs.barFillEl.style.width = `${ammoRatio}%`;

      if (telemetry.status === 'FIRING') {
        refs.badgeEl.textContent = t('hud_weapon_firing');
        refs.badgeEl.className =
          'px-1.5 py-0.5 text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold tracking-wider bg-orange-500 text-slate-950 rounded-sm shadow-[0_0_10px_rgba(249,115,22,0.85)]';
        refs.card.style.borderColor = '#f97316';
      } else {
        refs.badgeEl.textContent = t('hud_weapon_ready');
        refs.badgeEl.className =
          'px-1.5 py-0.5 text-[clamp(0.56rem,0.64vw,0.7rem)] font-extrabold tracking-wider bg-slate-800 text-emerald-400 rounded-sm';
        refs.card.style.borderColor =
          readyBarColor === '#10b981'
            ? 'rgba(16, 185, 129, 0.7)'
            : 'rgba(56, 189, 248, 0.7)';
      }

      if (ammoRatio <= 25) {
        refs.ammoCurrentEl.className =
          'font-display text-[clamp(1.1rem,1.45vw,1.55rem)] leading-none font-extrabold text-rose-400 tracking-tight';
        refs.barFillEl.style.backgroundColor = '#ef4444';
        refs.barFillEl.style.boxShadow = '0 0 10px rgba(239, 68, 68, 0.85)';
      } else {
        refs.ammoCurrentEl.className =
          'font-display text-[clamp(1.1rem,1.45vw,1.55rem)] leading-none font-extrabold text-white tracking-tight';
        refs.barFillEl.style.backgroundColor = readyBarColor;
        refs.barFillEl.style.boxShadow = `0 0 10px ${readyBarColor}99`;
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

  public dispose(): void {
    this.unsubscribeLangRefresh();
    document.body.style.cursor = 'default';
    this.parentContainer.style.cursor = 'default';
    this.enemyNodes.clear();
    this.overlayRoot.remove();
  }
}
