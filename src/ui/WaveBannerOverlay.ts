/**
 * @file WaveBannerOverlay.ts
 * @description Quarter-view optimized PVE Wave Clear / Wave Start / Boss Approach
 * Borderless Dual-Wing Banner (`top: 21%`, z-18) and Tier 2 Ultra-Slim Intermission /
 * Wave 10 Boss Prep Gold-Amber Bar (`top: 98px`, height `38px`).
 *
 * Features symmetrical dual parallel slanted wing lines with soft luminous gradients
 * expanding outward (220ms cubic-bezier(0.16, 1, 0.3, 1)) and smooth transition from
 * the 2.4s Wave Clear banner into the Tier 2 intermission countdown bar.
 *
 * All containers default to `pointer-events: none`; only interactive buttons
 * (`[B]` Armory, `[F5]` Immediate Start, `READY`) receive `pointer-events: auto`.
 */

import { SurvivalPhaseState } from '../config/SceneConfig';
import { BossStagingPhase } from '../modes';
import { t } from '../config/i18n';

export interface WaveBannerSyncState {
  inBattle: boolean;
  isSwapMenuOpen: boolean;
  isSurvivalMode: boolean;
  currentWave: number;
  survivalPhase: SurvivalPhaseState;
  waveIntermissionTimer: number;
  bossStagingPhase: BossStagingPhase;
  bossPrepTimer: number;
  bossPrepReadyCount: number;
  bossPrepTotalPlayers: number;
  isPlayerBossPrepReady: boolean;
  bossAlertBannerType: 'entry' | 'reinforcement' | 'takeoff' | 'landing' | null;
  canSwapParts: boolean;
}

export interface WaveBannerOverlayCallbacks {
  onSkipIntermission: () => void;
  onOpenSwapMenu: () => void;
  onToggleBossPrepReady: () => void;
}

type WingThemeKey = 'clear' | 'start' | 'boss';

interface WingThemePalette {
  outerStroke: string;
  innerStroke: string;
  glow: string;
  titleShadow: string;
  subColor: string;
  backdropTint: string;
}

const WING_THEMES: Record<WingThemeKey, WingThemePalette> = {
  clear: {
    outerStroke: '#34d399',
    innerStroke: '#22d3ee',
    glow: 'drop-shadow(0 0 8px rgba(52, 211, 153, 0.72))',
    titleShadow:
      '0 0 18px rgba(16, 185, 129, 0.8), 0 0 32px rgba(6, 182, 212, 0.45), 0 2px 5px rgba(0, 0, 0, 0.92)',
    subColor: '#a7f3d0',
    backdropTint:
      'linear-gradient(90deg, transparent 0%, rgba(6, 12, 22, 0.72) 22%, rgba(6, 12, 22, 0.72) 78%, transparent 100%)',
  },
  start: {
    outerStroke: '#22d3ee',
    innerStroke: '#f59e0b',
    glow: 'drop-shadow(0 0 8px rgba(34, 211, 238, 0.7))',
    titleShadow:
      '0 0 16px rgba(34, 211, 238, 0.8), 0 0 28px rgba(245, 158, 11, 0.35), 0 2px 5px rgba(0, 0, 0, 0.92)',
    subColor: '#bae6fd',
    backdropTint:
      'linear-gradient(90deg, transparent 0%, rgba(6, 12, 22, 0.72) 22%, rgba(6, 12, 22, 0.72) 78%, transparent 100%)',
  },
  boss: {
    outerStroke: '#ef4444',
    innerStroke: '#f59e0b',
    glow: 'drop-shadow(0 0 10px rgba(239, 68, 68, 0.85))',
    titleShadow:
      '0 0 20px rgba(239, 68, 68, 0.88), 0 0 34px rgba(185, 28, 28, 0.55), 0 2px 6px rgba(0, 0, 0, 0.95)',
    subColor: '#fecaca',
    backdropTint:
      'linear-gradient(90deg, transparent 0%, rgba(22, 6, 10, 0.78) 22%, rgba(22, 6, 10, 0.78) 78%, transparent 100%)',
  },
};

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function createDualSlantedWingSvg(side: 'left' | 'right'): {
  svg: SVGSVGElement;
  outerStops: SVGStopElement[];
  innerStops: SVGStopElement[];
} {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 92 44');
  svg.setAttribute('width', '92');
  svg.setAttribute('height', '44');
  svg.style.overflow = 'visible';
  svg.style.flexShrink = '0';

  const gradOuterId = `qv-wing-outer-${side}`;
  const gradInnerId = `qv-wing-inner-${side}`;

  const defs = document.createElementNS(ns, 'defs');
  const outerGrad = document.createElementNS(ns, 'linearGradient');
  outerGrad.setAttribute('id', gradOuterId);
  outerGrad.setAttribute('x1', side === 'left' ? '0%' : '100%');
  outerGrad.setAttribute('y1', '0%');
  outerGrad.setAttribute('x2', side === 'left' ? '100%' : '0%');
  outerGrad.setAttribute('y2', '0%');

  const oStop1 = document.createElementNS(ns, 'stop');
  oStop1.setAttribute('offset', '0%');
  oStop1.setAttribute('stop-color', '#34d399');
  oStop1.setAttribute('stop-opacity', '0');

  const oStop2 = document.createElementNS(ns, 'stop');
  oStop2.setAttribute('offset', '65%');
  oStop2.setAttribute('stop-color', '#34d399');
  oStop2.setAttribute('stop-opacity', '0.88');

  const oStop3 = document.createElementNS(ns, 'stop');
  oStop3.setAttribute('offset', '100%');
  oStop3.setAttribute('stop-color', '#34d399');
  oStop3.setAttribute('stop-opacity', '1');

  outerGrad.appendChild(oStop1);
  outerGrad.appendChild(oStop2);
  outerGrad.appendChild(oStop3);
  defs.appendChild(outerGrad);

  const innerGrad = document.createElementNS(ns, 'linearGradient');
  innerGrad.setAttribute('id', gradInnerId);
  innerGrad.setAttribute('x1', side === 'left' ? '0%' : '100%');
  innerGrad.setAttribute('y1', '0%');
  innerGrad.setAttribute('x2', side === 'left' ? '100%' : '0%');
  innerGrad.setAttribute('y2', '0%');

  const iStop1 = document.createElementNS(ns, 'stop');
  iStop1.setAttribute('offset', '0%');
  iStop1.setAttribute('stop-color', '#22d3ee');
  iStop1.setAttribute('stop-opacity', '0');

  const iStop2 = document.createElementNS(ns, 'stop');
  iStop2.setAttribute('offset', '100%');
  iStop2.setAttribute('stop-color', '#22d3ee');
  iStop2.setAttribute('stop-opacity', '0.85');

  innerGrad.appendChild(iStop1);
  innerGrad.appendChild(iStop2);
  defs.appendChild(innerGrad);
  svg.appendChild(defs);

  // Dual parallel slanted wing lines (outer main wing + inner parallel accent)
  const outerPath = document.createElementNS(ns, 'path');
  const innerPath = document.createElementNS(ns, 'path');

  if (side === 'left') {
    outerPath.setAttribute('d', 'M 2 14 L 74 14 L 88 26');
    innerPath.setAttribute('d', 'M 18 22 L 70 22 L 82 33');
  } else {
    outerPath.setAttribute('d', 'M 90 14 L 18 14 L 4 26');
    innerPath.setAttribute('d', 'M 74 22 L 22 22 L 10 33');
  }

  outerPath.setAttribute('fill', 'none');
  outerPath.setAttribute('stroke', `url(#${gradOuterId})`);
  outerPath.setAttribute('stroke-width', '2.4');
  outerPath.setAttribute('stroke-linecap', 'square');

  innerPath.setAttribute('fill', 'none');
  innerPath.setAttribute('stroke', `url(#${gradInnerId})`);
  innerPath.setAttribute('stroke-width', '1.4');
  innerPath.setAttribute('stroke-linecap', 'square');

  svg.appendChild(outerPath);
  svg.appendChild(innerPath);

  return {
    svg,
    outerStops: [oStop1, oStop2, oStop3],
    innerStops: [iStop1, iStop2],
  };
}

export class WaveBannerOverlay {
  private readonly callbacks: WaveBannerOverlayCallbacks;

  private readonly rootEl: HTMLDivElement;

  // Tier 3: Borderless Dual-Wing Banner (top: 21%, height 68px, width 520~600px)
  private readonly wingWrapEl: HTMLDivElement;
  private readonly wingLeftArmEl: HTMLDivElement;
  private readonly wingRightArmEl: HTMLDivElement;
  private readonly wingLeftSvg: SVGSVGElement;
  private readonly wingLeftOuterStops: SVGStopElement[];
  private readonly wingLeftInnerStops: SVGStopElement[];
  private readonly wingRightSvg: SVGSVGElement;
  private readonly wingRightOuterStops: SVGStopElement[];
  private readonly wingRightInnerStops: SVGStopElement[];
  private readonly wingTitleEl: HTMLDivElement;
  private readonly wingSubEl: HTMLDivElement;

  // Tier 2: Ultra-Slim Intermission Bar (top: 98px, height 38px)
  private readonly intermissionBarEl: HTMLDivElement;
  private readonly intermissionLabelEl: HTMLSpanElement;
  private readonly intermissionTimerEl: HTMLSpanElement;
  private readonly intermissionSwapBtnEl: HTMLButtonElement;
  private readonly intermissionF5BtnEl: HTMLButtonElement;
  private readonly intermissionProgressFillEl: HTMLDivElement;

  // Tier 2: Wave 10 Boss Staging Prep Gold/Amber Wing Bar (top: 98px, height 40px)
  private readonly bossPrepBarEl: HTMLDivElement;
  private readonly bossPrepTitleEl: HTMLSpanElement;
  private readonly bossPrepTimerEl: HTMLSpanElement;
  private readonly bossPrepSwapBtnEl: HTMLButtonElement;
  private readonly bossPrepReadyCountEl: HTMLSpanElement;
  private readonly bossPrepReadyBtnEl: HTMLButtonElement;

  // Edge detection & transition timers
  private prevPhase: SurvivalPhaseState | null = null;
  private prevWave: number | null = null;
  private prevBossAlert: WaveBannerSyncState['bossAlertBannerType'] = null;
  private activeBannerKind: WingThemeKey | null = null;
  private activeBannerWave = 1;
  private clearBannerFinishedForWave: number | null = null;
  private bannerHoldTimer: number | null = null;
  private bannerExitTimer: number | null = null;
  private lastState: WaveBannerSyncState | null = null;

  constructor(callbacks: WaveBannerOverlayCallbacks) {
    this.callbacks = callbacks;

    // Root container at z-18 (strictly below DeathRespawnOverlay z-20 and SWAP_MENU z-30)
    this.rootEl = document.createElement('div');
    this.rootEl.style.position = 'fixed';
    this.rootEl.style.inset = '0';
    this.rootEl.style.zIndex = '18';
    this.rootEl.style.pointerEvents = 'none';
    this.rootEl.style.overflow = 'hidden';

    // -------------------------------------------------------------------------
    // Tier 3: Borderless Dual Parallel Slanted Wing Banner (top: 21%)
    // -------------------------------------------------------------------------
    this.wingWrapEl = document.createElement('div');
    this.wingWrapEl.className = 'qv-wing-backdrop';
    this.wingWrapEl.style.position = 'absolute';
    this.wingWrapEl.style.top = '21%';
    this.wingWrapEl.style.left = '50%';
    this.wingWrapEl.style.width = 'min(580px, 92vw)';
    this.wingWrapEl.style.minHeight = '68px';
    this.wingWrapEl.style.padding = '8px 18px';
    this.wingWrapEl.style.display = 'none';
    this.wingWrapEl.style.alignItems = 'center';
    this.wingWrapEl.style.justifyContent = 'center';
    this.wingWrapEl.style.gap = '12px';
    this.wingWrapEl.style.pointerEvents = 'none';
    this.wingWrapEl.style.opacity = '0';
    this.wingWrapEl.style.transform = 'translate(-50%, -6px)';

    // Left Dual Parallel Slanted Wing Arm
    this.wingLeftArmEl = document.createElement('div');
    this.wingLeftArmEl.className = 'qv-wing-arm-left';
    this.wingLeftArmEl.style.display = 'flex';
    this.wingLeftArmEl.style.alignItems = 'center';
    this.wingLeftArmEl.style.transform = 'scaleX(0.22)';
    this.wingLeftArmEl.style.opacity = '0';
    const leftWing = createDualSlantedWingSvg('left');
    this.wingLeftSvg = leftWing.svg;
    this.wingLeftOuterStops = leftWing.outerStops;
    this.wingLeftInnerStops = leftWing.innerStops;
    this.wingLeftArmEl.appendChild(this.wingLeftSvg);
    this.wingWrapEl.appendChild(this.wingLeftArmEl);

    // Center High-Contrast Typography Block
    const centerTextBlock = document.createElement('div');
    centerTextBlock.style.display = 'flex';
    centerTextBlock.style.flexDirection = 'column';
    centerTextBlock.style.alignItems = 'center';
    centerTextBlock.style.justifyContent = 'center';
    centerTextBlock.style.textAlign = 'center';
    centerTextBlock.style.gap = '3px';
    centerTextBlock.style.flexShrink = '0';

    this.wingTitleEl = document.createElement('div');
    this.wingTitleEl.className = 'font-display font-mono-tabular';
    this.wingTitleEl.style.fontSize = 'clamp(1.22rem, 2.05vw, 1.72rem)';
    this.wingTitleEl.style.fontWeight = '800';
    this.wingTitleEl.style.letterSpacing = '0.12em';
    this.wingTitleEl.style.color = '#ffffff';
    this.wingTitleEl.style.lineHeight = '1.1';
    this.wingTitleEl.style.whiteSpace = 'nowrap';
    centerTextBlock.appendChild(this.wingTitleEl);

    this.wingSubEl = document.createElement('div');
    this.wingSubEl.className = 'font-mono-tabular';
    this.wingSubEl.style.fontSize = 'clamp(0.64rem, 0.78vw, 0.78rem)';
    this.wingSubEl.style.fontWeight = '700';
    this.wingSubEl.style.letterSpacing = '0.06em';
    this.wingSubEl.style.textShadow = '0 1px 4px rgba(0, 0, 0, 0.95)';
    this.wingSubEl.style.whiteSpace = 'nowrap';
    centerTextBlock.appendChild(this.wingSubEl);

    this.wingWrapEl.appendChild(centerTextBlock);

    // Right Dual Parallel Slanted Wing Arm
    this.wingRightArmEl = document.createElement('div');
    this.wingRightArmEl.className = 'qv-wing-arm-right';
    this.wingRightArmEl.style.display = 'flex';
    this.wingRightArmEl.style.alignItems = 'center';
    this.wingRightArmEl.style.transform = 'scaleX(0.22)';
    this.wingRightArmEl.style.opacity = '0';
    const rightWing = createDualSlantedWingSvg('right');
    this.wingRightSvg = rightWing.svg;
    this.wingRightOuterStops = rightWing.outerStops;
    this.wingRightInnerStops = rightWing.innerStops;
    this.wingRightArmEl.appendChild(this.wingRightSvg);
    this.wingWrapEl.appendChild(this.wingRightArmEl);

    this.rootEl.appendChild(this.wingWrapEl);

    // -------------------------------------------------------------------------
    // Tier 2: Ultra-Slim Intermission Countdown Bar (top: 98px, height: 38px)
    // -------------------------------------------------------------------------
    this.intermissionBarEl = document.createElement('div');
    this.intermissionBarEl.className = 'qv-intermission-bar';
    this.intermissionBarEl.style.position = 'absolute';
    this.intermissionBarEl.style.top = '98px';
    this.intermissionBarEl.style.left = '50%';
    this.intermissionBarEl.style.height = '38px';
    this.intermissionBarEl.style.padding = '0 22px';
    this.intermissionBarEl.style.display = 'none';
    this.intermissionBarEl.style.alignItems = 'center';
    this.intermissionBarEl.style.justifyContent = 'center';
    this.intermissionBarEl.style.gap = '14px';
    this.intermissionBarEl.style.borderTop =
      '1px solid rgba(52, 211, 153, 0.32)';
    this.intermissionBarEl.style.borderBottom =
      '1px solid rgba(34, 211, 238, 0.25)';
    this.intermissionBarEl.style.pointerEvents = 'none';
    this.intermissionBarEl.style.opacity = '0';
    this.intermissionBarEl.style.transform = 'translate(-50%, -6px)';

    const countdownGroup = document.createElement('div');
    countdownGroup.style.display = 'flex';
    countdownGroup.style.alignItems = 'center';
    countdownGroup.style.gap = '7px';
    countdownGroup.style.whiteSpace = 'nowrap';

    const statusDot = document.createElement('span');
    statusDot.style.width = '6px';
    statusDot.style.height = '6px';
    statusDot.style.borderRadius = '9999px';
    statusDot.style.backgroundColor = '#34d399';
    statusDot.style.boxShadow = '0 0 8px rgba(52, 211, 153, 0.85)';
    countdownGroup.appendChild(statusDot);

    this.intermissionLabelEl = document.createElement('span');
    this.intermissionLabelEl.className = 'font-mono-tabular';
    this.intermissionLabelEl.style.fontSize = '12px';
    this.intermissionLabelEl.style.fontWeight = '700';
    this.intermissionLabelEl.style.color = '#cbd5e1';
    countdownGroup.appendChild(this.intermissionLabelEl);

    this.intermissionTimerEl = document.createElement('span');
    this.intermissionTimerEl.className = 'font-mono-tabular';
    this.intermissionTimerEl.style.fontSize = '14px';
    this.intermissionTimerEl.style.fontWeight = '800';
    this.intermissionTimerEl.style.color = '#6ee7b7';
    this.intermissionTimerEl.style.minWidth = '44px';
    countdownGroup.appendChild(this.intermissionTimerEl);

    this.intermissionBarEl.appendChild(countdownGroup);

    const div1 = document.createElement('span');
    div1.textContent = '|';
    div1.style.color = 'rgba(148, 163, 184, 0.35)';
    div1.style.fontSize = '11px';
    this.intermissionBarEl.appendChild(div1);

    this.intermissionSwapBtnEl = document.createElement('button');
    this.intermissionSwapBtnEl.type = 'button';
    this.intermissionSwapBtnEl.className =
      'font-mono-tabular cursor-pointer transition-colors';
    this.intermissionSwapBtnEl.style.pointerEvents = 'auto';
    this.intermissionSwapBtnEl.style.padding = '3px 9px';
    this.intermissionSwapBtnEl.style.fontSize = '11px';
    this.intermissionSwapBtnEl.style.fontWeight = '800';
    this.intermissionSwapBtnEl.style.color = '#67e8f9';
    this.intermissionSwapBtnEl.style.backgroundColor = 'rgba(6, 182, 212, 0.14)';
    this.intermissionSwapBtnEl.style.border = '1px solid rgba(6, 182, 212, 0.7)';
    this.intermissionSwapBtnEl.style.whiteSpace = 'nowrap';
    this.intermissionSwapBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenSwapMenu();
    });
    this.intermissionBarEl.appendChild(this.intermissionSwapBtnEl);

    this.intermissionF5BtnEl = document.createElement('button');
    this.intermissionF5BtnEl.type = 'button';
    this.intermissionF5BtnEl.className =
      'font-mono-tabular cursor-pointer transition-colors';
    this.intermissionF5BtnEl.style.pointerEvents = 'auto';
    this.intermissionF5BtnEl.style.padding = '3px 10px';
    this.intermissionF5BtnEl.style.fontSize = '11px';
    this.intermissionF5BtnEl.style.fontWeight = '800';
    this.intermissionF5BtnEl.style.color = '#020617';
    this.intermissionF5BtnEl.style.backgroundColor = '#fbbf24';
    this.intermissionF5BtnEl.style.border = '1px solid #fde68a';
    this.intermissionF5BtnEl.style.whiteSpace = 'nowrap';
    this.intermissionF5BtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onSkipIntermission();
    });
    this.intermissionBarEl.appendChild(this.intermissionF5BtnEl);

    // Thin bottom shrinking progress track
    const interProgressTrack = document.createElement('div');
    interProgressTrack.style.position = 'absolute';
    interProgressTrack.style.left = '12%';
    interProgressTrack.style.right = '12%';
    interProgressTrack.style.bottom = '0';
    interProgressTrack.style.height = '2px';
    interProgressTrack.style.backgroundColor = 'rgba(15, 23, 42, 0.7)';
    interProgressTrack.style.pointerEvents = 'none';

    this.intermissionProgressFillEl = document.createElement('div');
    this.intermissionProgressFillEl.style.width = '100%';
    this.intermissionProgressFillEl.style.height = '100%';
    this.intermissionProgressFillEl.style.transformOrigin = 'left center';
    this.intermissionProgressFillEl.style.background =
      'linear-gradient(90deg, #10b981 0%, #22d3ee 100%)';
    this.intermissionProgressFillEl.style.transform = 'scaleX(1)';
    interProgressTrack.appendChild(this.intermissionProgressFillEl);
    this.intermissionBarEl.appendChild(interProgressTrack);

    this.rootEl.appendChild(this.intermissionBarEl);

    // -------------------------------------------------------------------------
    // Tier 2: Wave 10 Boss Prep Gold/Amber Wing Bar (top: 98px, height: 40px)
    // -------------------------------------------------------------------------
    this.bossPrepBarEl = document.createElement('div');
    this.bossPrepBarEl.className = 'qv-intermission-bar';
    this.bossPrepBarEl.style.position = 'absolute';
    this.bossPrepBarEl.style.top = '98px';
    this.bossPrepBarEl.style.left = '50%';
    this.bossPrepBarEl.style.height = '40px';
    this.bossPrepBarEl.style.padding = '0 22px';
    this.bossPrepBarEl.style.display = 'none';
    this.bossPrepBarEl.style.alignItems = 'center';
    this.bossPrepBarEl.style.justifyContent = 'center';
    this.bossPrepBarEl.style.gap = '12px';
    this.bossPrepBarEl.style.borderTop = '1px solid rgba(245, 158, 11, 0.72)';
    this.bossPrepBarEl.style.borderBottom =
      '1px solid rgba(245, 158, 11, 0.52)';
    this.bossPrepBarEl.style.boxShadow = '0 0 22px rgba(245, 158, 11, 0.25)';
    this.bossPrepBarEl.style.pointerEvents = 'none';
    this.bossPrepBarEl.style.transform = 'translate(-50%, 0)';

    const leftAmberAccent = document.createElement('span');
    leftAmberAccent.style.width = '18px';
    leftAmberAccent.style.height = '2px';
    leftAmberAccent.style.background =
      'linear-gradient(90deg, transparent, #f59e0b)';
    this.bossPrepBarEl.appendChild(leftAmberAccent);

    this.bossPrepTitleEl = document.createElement('span');
    this.bossPrepTitleEl.className = 'font-display';
    this.bossPrepTitleEl.style.fontSize = '12px';
    this.bossPrepTitleEl.style.fontWeight = '800';
    this.bossPrepTitleEl.style.letterSpacing = '0.08em';
    this.bossPrepTitleEl.style.color = '#fbbf24';
    this.bossPrepTitleEl.style.whiteSpace = 'nowrap';
    this.bossPrepBarEl.appendChild(this.bossPrepTitleEl);

    this.bossPrepTimerEl = document.createElement('span');
    this.bossPrepTimerEl.className = 'font-mono-tabular';
    this.bossPrepTimerEl.style.fontSize = '14px';
    this.bossPrepTimerEl.style.fontWeight = '800';
    this.bossPrepTimerEl.style.color = '#fef3c7';
    this.bossPrepTimerEl.style.padding = '1px 7px';
    this.bossPrepTimerEl.style.backgroundColor = 'rgba(245, 158, 11, 0.16)';
    this.bossPrepTimerEl.style.border = '1px solid rgba(245, 158, 11, 0.55)';
    this.bossPrepTimerEl.style.whiteSpace = 'nowrap';
    this.bossPrepBarEl.appendChild(this.bossPrepTimerEl);

    this.bossPrepSwapBtnEl = document.createElement('button');
    this.bossPrepSwapBtnEl.type = 'button';
    this.bossPrepSwapBtnEl.className =
      'font-mono-tabular cursor-pointer transition-colors';
    this.bossPrepSwapBtnEl.style.pointerEvents = 'auto';
    this.bossPrepSwapBtnEl.style.padding = '3px 9px';
    this.bossPrepSwapBtnEl.style.fontSize = '11px';
    this.bossPrepSwapBtnEl.style.fontWeight = '800';
    this.bossPrepSwapBtnEl.style.color = '#6ee7b7';
    this.bossPrepSwapBtnEl.style.backgroundColor = 'rgba(16, 185, 129, 0.14)';
    this.bossPrepSwapBtnEl.style.border = '1px solid rgba(16, 185, 129, 0.65)';
    this.bossPrepSwapBtnEl.style.whiteSpace = 'nowrap';
    this.bossPrepSwapBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenSwapMenu();
    });
    this.bossPrepBarEl.appendChild(this.bossPrepSwapBtnEl);

    this.bossPrepReadyCountEl = document.createElement('span');
    this.bossPrepReadyCountEl.className = 'font-mono-tabular';
    this.bossPrepReadyCountEl.style.fontSize = '11px';
    this.bossPrepReadyCountEl.style.fontWeight = '800';
    this.bossPrepReadyCountEl.style.color = '#7dd3fc';
    this.bossPrepReadyCountEl.style.whiteSpace = 'nowrap';
    this.bossPrepBarEl.appendChild(this.bossPrepReadyCountEl);

    this.bossPrepReadyBtnEl = document.createElement('button');
    this.bossPrepReadyBtnEl.type = 'button';
    this.bossPrepReadyBtnEl.className =
      'font-display cursor-pointer transition-colors';
    this.bossPrepReadyBtnEl.style.pointerEvents = 'auto';
    this.bossPrepReadyBtnEl.style.padding = '3px 11px';
    this.bossPrepReadyBtnEl.style.fontSize = '11px';
    this.bossPrepReadyBtnEl.style.fontWeight = '800';
    this.bossPrepReadyBtnEl.style.letterSpacing = '0.08em';
    this.bossPrepReadyBtnEl.style.whiteSpace = 'nowrap';
    this.bossPrepReadyBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleBossPrepReady();
    });
    this.bossPrepBarEl.appendChild(this.bossPrepReadyBtnEl);

    const rightAmberAccent = document.createElement('span');
    rightAmberAccent.style.width = '18px';
    rightAmberAccent.style.height = '2px';
    rightAmberAccent.style.background =
      'linear-gradient(270deg, transparent, #f59e0b)';
    this.bossPrepBarEl.appendChild(rightAmberAccent);

    this.rootEl.appendChild(this.bossPrepBarEl);

    document.body.appendChild(this.rootEl);
  }

  public sync(state: WaveBannerSyncState): void {
    this.lastState = state;

    if (!state.inBattle || !state.isSurvivalMode) {
      if (this.prevPhase !== null || this.activeBannerKind !== null) {
        this.resetImmediate();
      }
      return;
    }

    // 1. Edge Detection: Boss Approach ('entry' rising edge -> 2.2s crimson dual-wing banner)
    if (
      state.bossAlertBannerType === 'entry' &&
      this.prevBossAlert !== 'entry'
    ) {
      this.triggerWingBanner('boss', state.currentWave, 2200);
    }
    this.prevBossAlert = state.bossAlertBannerType;

    // 2. Edge Detection: Wave Clear (entering WAVE_CLEAR_WAIT -> 2.4s emerald/cyan dual-wing banner)
    if (
      state.survivalPhase === 'WAVE_CLEAR_WAIT' &&
      this.prevPhase !== 'WAVE_CLEAR_WAIT'
    ) {
      this.clearBannerFinishedForWave = null;
      this.triggerWingBanner('clear', state.currentWave, 2400);
    }

    // 3. Edge Detection: New Wave Start (transitioning from WAVE_CLEAR_WAIT -> WAVE_PLAYING or wave increment)
    if (
      state.survivalPhase === 'WAVE_PLAYING' &&
      state.bossStagingPhase !== 'STAGING_PREP' &&
      state.bossStagingPhase !== 'WARNING_POPUP' &&
      ((this.prevPhase === 'WAVE_CLEAR_WAIT' && this.prevWave !== null) ||
        (this.prevWave !== null && state.currentWave > this.prevWave))
    ) {
      this.clearBannerFinishedForWave = null;
      if (state.bossAlertBannerType !== 'entry') {
        this.triggerWingBanner('start', state.currentWave, 1600);
      }
    }

    this.prevPhase = state.survivalPhase;
    this.prevWave = state.currentWave;

    // Hide wing banner smoothly if player opens Field Armory
    if (state.isSwapMenuOpen && this.activeBannerKind !== null) {
      this.wingWrapEl.style.opacity = '0';
    } else if (!state.isSwapMenuOpen && this.activeBannerKind !== null) {
      this.wingWrapEl.style.opacity = '1';
    }

    // 4. Tier 2 Ultra-Slim Intermission Bar (appears smoothly after 2.4s Wave Clear banner ends)
    const showIntermissionBar =
      !state.isSwapMenuOpen &&
      state.survivalPhase === 'WAVE_CLEAR_WAIT' &&
      state.bossStagingPhase !== 'STAGING_PREP' &&
      this.clearBannerFinishedForWave === state.currentWave;

    if (showIntermissionBar) {
      this.updateIntermissionBar(state);
      if (this.intermissionBarEl.style.display === 'none') {
        this.intermissionBarEl.style.display = 'flex';
        this.intermissionBarEl.style.opacity = '0';
        this.intermissionBarEl.style.transform = 'translate(-50%, -6px)';
        window.requestAnimationFrame(() => {
          if (this.intermissionBarEl.style.display === 'none') return;
          this.intermissionBarEl.style.opacity = '1';
          this.intermissionBarEl.style.transform = 'translate(-50%, 0px)';
        });
      }
      this.intermissionSwapBtnEl.style.pointerEvents = 'auto';
      this.intermissionF5BtnEl.style.pointerEvents = 'auto';
    } else {
      this.intermissionBarEl.style.display = 'none';
      this.intermissionBarEl.style.opacity = '0';
      this.intermissionSwapBtnEl.style.pointerEvents = 'none';
      this.intermissionF5BtnEl.style.pointerEvents = 'none';
    }

    // 5. Tier 2 Wave 10 Boss Prep Gold/Amber Wing Bar
    const showBossPrepBar =
      !state.isSwapMenuOpen && state.bossStagingPhase === 'STAGING_PREP';

    if (showBossPrepBar) {
      this.updateBossPrepBar(state);
      this.bossPrepBarEl.style.display = 'flex';
      this.bossPrepSwapBtnEl.style.pointerEvents = 'auto';
      this.bossPrepReadyBtnEl.style.pointerEvents = 'auto';
    } else {
      this.bossPrepBarEl.style.display = 'none';
      this.bossPrepSwapBtnEl.style.pointerEvents = 'none';
      this.bossPrepReadyBtnEl.style.pointerEvents = 'none';
    }
  }

  public refreshTexts(): void {
    if (!this.lastState) return;
    if (this.activeBannerKind !== null) {
      this.applyWingText(this.activeBannerKind, this.activeBannerWave);
    }
    if (this.intermissionBarEl.style.display !== 'none') {
      this.updateIntermissionBar(this.lastState);
    }
    if (this.bossPrepBarEl.style.display !== 'none') {
      this.updateBossPrepBar(this.lastState);
    }
  }

  /**
   * Immediately cancels all pending timers and resets all DOM state with zero residue.
   */
  public resetImmediate(): void {
    this.clearTimers();
    this.prevPhase = null;
    this.prevWave = null;
    this.prevBossAlert = null;
    this.activeBannerKind = null;
    this.clearBannerFinishedForWave = null;
    this.lastState = null;

    this.wingWrapEl.style.display = 'none';
    this.wingWrapEl.style.opacity = '0';
    this.wingWrapEl.style.transform = 'translate(-50%, -6px)';
    this.wingLeftArmEl.style.transform = 'scaleX(0.22)';
    this.wingLeftArmEl.style.opacity = '0';
    this.wingRightArmEl.style.transform = 'scaleX(0.22)';
    this.wingRightArmEl.style.opacity = '0';

    this.intermissionBarEl.style.display = 'none';
    this.intermissionBarEl.style.opacity = '0';
    this.intermissionSwapBtnEl.style.pointerEvents = 'none';
    this.intermissionF5BtnEl.style.pointerEvents = 'none';

    this.bossPrepBarEl.style.display = 'none';
    this.bossPrepSwapBtnEl.style.pointerEvents = 'none';
    this.bossPrepReadyBtnEl.style.pointerEvents = 'none';
  }

  public dispose(): void {
    this.resetImmediate();
    if (this.rootEl.parentNode) {
      this.rootEl.parentNode.removeChild(this.rootEl);
    }
  }

  private triggerWingBanner(
    kind: WingThemeKey,
    waveNum: number,
    holdDurationMs: number
  ): void {
    this.clearTimers();
    this.activeBannerKind = kind;
    this.activeBannerWave = waveNum;

    const theme = WING_THEMES[kind];
    this.wingWrapEl.style.background = theme.backdropTint;
    this.wingLeftSvg.style.filter = theme.glow;
    this.wingRightSvg.style.filter = theme.glow;
    for (const s of this.wingLeftOuterStops) {
      s.setAttribute('stop-color', theme.outerStroke);
    }
    for (const s of this.wingRightOuterStops) {
      s.setAttribute('stop-color', theme.outerStroke);
    }
    for (const s of this.wingLeftInnerStops) {
      s.setAttribute('stop-color', theme.innerStroke);
    }
    for (const s of this.wingRightInnerStops) {
      s.setAttribute('stop-color', theme.innerStroke);
    }
    this.wingTitleEl.style.textShadow = theme.titleShadow;
    this.wingSubEl.style.color = theme.subColor;

    this.applyWingText(kind, waveNum);

    // Prepare entry state
    this.wingWrapEl.style.display = 'flex';
    this.wingWrapEl.style.opacity = '0';
    this.wingWrapEl.style.transform = 'translate(-50%, -6px)';
    this.wingLeftArmEl.style.transform = 'scaleX(0.22)';
    this.wingLeftArmEl.style.opacity = '0';
    this.wingRightArmEl.style.transform = 'scaleX(0.22)';
    this.wingRightArmEl.style.opacity = '0';

    // Expand outward smoothly (220ms cubic-bezier(0.16, 1, 0.3, 1))
    window.requestAnimationFrame(() => {
      if (this.activeBannerKind !== kind) return;
      this.wingWrapEl.style.opacity = this.lastState?.isSwapMenuOpen
        ? '0'
        : '1';
      this.wingWrapEl.style.transform = 'translate(-50%, 0px)';
      this.wingLeftArmEl.style.transform = 'scaleX(1)';
      this.wingLeftArmEl.style.opacity = '1';
      this.wingRightArmEl.style.transform = 'scaleX(1)';
      this.wingRightArmEl.style.opacity = '1';
    });

    // Hold duration -> shrink & fade out cleanly (220ms)
    this.bannerHoldTimer = window.setTimeout(() => {
      this.bannerHoldTimer = null;
      this.wingWrapEl.style.opacity = '0';
      this.wingWrapEl.style.transform = 'translate(-50%, -4px)';
      this.wingLeftArmEl.style.transform = 'scaleX(0.25)';
      this.wingLeftArmEl.style.opacity = '0';
      this.wingRightArmEl.style.transform = 'scaleX(0.25)';
      this.wingRightArmEl.style.opacity = '0';

      this.bannerExitTimer = window.setTimeout(() => {
        this.bannerExitTimer = null;
        this.wingWrapEl.style.display = 'none';
        const finishedKind = this.activeBannerKind;
        const finishedWave = this.activeBannerWave;
        this.activeBannerKind = null;

        // Immediately reveal Tier 2 ultra-slim intermission bar after Wave Clear banner exits
        if (finishedKind === 'clear') {
          this.clearBannerFinishedForWave = finishedWave;
          if (this.lastState) {
            this.sync(this.lastState);
          }
        }
      }, 220);
    }, holdDurationMs);
  }

  private applyWingText(kind: WingThemeKey, waveNum: number): void {
    if (kind === 'clear') {
      this.wingTitleEl.textContent = `WAVE ${waveNum} ${t(
        'wave_clear_banner_title'
      )}`;
      this.wingSubEl.textContent = t('wave_clear_banner_sub');
      return;
    }
    if (kind === 'start') {
      this.wingTitleEl.textContent = `WAVE ${waveNum} ${t(
        'wave_start_banner_title'
      )}`;
      this.wingSubEl.textContent = t('wave_start_banner_sub');
      return;
    }
    this.wingTitleEl.textContent = t('boss_approach_banner_title');
    this.wingSubEl.textContent = t('boss_approach_banner_sub');
  }

  private updateIntermissionBar(state: WaveBannerSyncState): void {
    const remaining = Math.max(0, state.waveIntermissionTimer);
    const ratio = Math.max(0, Math.min(1, remaining / 60.0));
    this.intermissionLabelEl.textContent = t('wave_intermission_next');
    this.intermissionTimerEl.textContent = `${remaining.toFixed(1)}s`;
    this.intermissionSwapBtnEl.textContent = t('wave_intermission_swap_tag');
    this.intermissionSwapBtnEl.style.display = state.canSwapParts
      ? 'inline-flex'
      : 'none';
    this.intermissionF5BtnEl.textContent = t('wave_intermission_f5_btn');
    this.intermissionProgressFillEl.style.transform = `scaleX(${ratio.toFixed(
      4
    )})`;
  }

  private updateBossPrepBar(state: WaveBannerSyncState): void {
    this.bossPrepTitleEl.textContent = t('boss_prep_wing_title');
    this.bossPrepTimerEl.textContent = formatClock(state.bossPrepTimer);
    this.bossPrepSwapBtnEl.textContent = t('boss_prep_wing_swap');
    this.bossPrepSwapBtnEl.style.display = state.canSwapParts
      ? 'inline-flex'
      : 'none';
    this.bossPrepReadyCountEl.textContent = `READY (${state.bossPrepReadyCount}/${state.bossPrepTotalPlayers})`;

    if (state.isPlayerBossPrepReady) {
      this.bossPrepReadyBtnEl.textContent = t('boss_prep_wing_ready_done');
      this.bossPrepReadyBtnEl.style.backgroundColor = '#10b981';
      this.bossPrepReadyBtnEl.style.color = '#020617';
      this.bossPrepReadyBtnEl.style.border = '1px solid #6ee7b7';
    } else {
      this.bossPrepReadyBtnEl.textContent = t('boss_prep_wing_ready_btn');
      this.bossPrepReadyBtnEl.style.backgroundColor = '#f59e0b';
      this.bossPrepReadyBtnEl.style.color = '#020617';
      this.bossPrepReadyBtnEl.style.border = '1px solid #fde68a';
    }
  }

  private clearTimers(): void {
    if (this.bannerHoldTimer !== null) {
      window.clearTimeout(this.bannerHoldTimer);
      this.bannerHoldTimer = null;
    }
    if (this.bannerExitTimer !== null) {
      window.clearTimeout(this.bannerExitTimer);
      this.bannerExitTimer = null;
    }
  }
}
