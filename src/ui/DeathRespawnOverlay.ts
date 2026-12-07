/**
 * @file DeathRespawnOverlay.ts
 * @description Quarter-view optimized ultra-slim Death & Respawn Overlay for PVP (TDM / Domination / Assault)
 * and PVE Survival (`RESPAWN_WAIT`).
 *
 * Maintains 85%+ open battlefield visibility via 3 distinct stages:
 * 1. Soft full-screen desaturation (`saturate(0.45)`) + ultra-thin corner-only red vignette (<= 6% edge).
 * 2. Transient 1.2s borderless death impact title at `top: 21%` with killer callsign & weapon.
 * 3. Ultra-slim 1-row bottom respawn strip at `bottom: 112px` (height 58px, max-width 620px),
 *    temporarily hidden while the `[B]` Field Armory (`SWAP_MENU`, z-30) is open.
 *
 * All containers default to `pointer-events: none`; only clickable buttons receive `pointer-events: auto`.
 */

import { WeaponType } from '../config/WeaponConfig';
import { t } from '../config/i18n';

export interface DeathOverlaySyncState {
  active: boolean;
  isSwapMenuOpen: boolean;
  mode: 'pvp' | 'survival';
  respawnTimerSec: number;
  respawnTotalSec: number;
  isTdmRespawnReady: boolean;
  survivalLives: number;
  survivalMaxLives: number;
  killerCallsign: string;
  killerWeaponId: WeaponType | null;
  canSwapParts: boolean;
}

export interface DeathRespawnOverlayCallbacks {
  onOpenSwapMenu: () => void;
  onTriggerTdmRespawn: () => void;
  onSkipSurvivalRespawn: () => void;
}

export class DeathRespawnOverlay {
  private readonly callbacks: DeathRespawnOverlayCallbacks;

  private readonly rootEl: HTMLDivElement;
  private readonly backdropEl: HTMLDivElement;

  // Stage 2: 1.2s transient borderless death impact title (top: 21%)
  private readonly impactWrapEl: HTMLDivElement;
  private readonly impactTitleEl: HTMLDivElement;
  private readonly impactSubEl: HTMLDivElement;

  // Stage 3: Ultra-slim 1-row bottom respawn strip (bottom: 112px)
  private readonly stripWrapEl: HTMLDivElement;
  private readonly stripStatusEl: HTMLSpanElement;
  private readonly stripKillerEl: HTMLSpanElement;
  private readonly stripLivesWrapEl: HTMLSpanElement;
  private readonly stripCenterCountdownWrapEl: HTMLDivElement;
  private readonly stripRedeployLabelEl: HTMLSpanElement;
  private readonly stripTimerEl: HTMLSpanElement;
  private readonly stripF5BtnEl: HTMLButtonElement;
  private readonly stripReadyBtnEl: HTMLButtonElement;
  private readonly stripSwapBtnEl: HTMLButtonElement;
  private readonly stripProgressFillEl: HTMLDivElement;

  private wasActive = false;
  private isFadingOut = false;
  private impactVisible = false;
  private impactHoldTimer: number | null = null;
  private impactHideTimer: number | null = null;
  private fadeOutHideTimer: number | null = null;
  private lastState: DeathOverlaySyncState | null = null;
  private readonly onWindowResizeBound: () => void;

  constructor(callbacks: DeathRespawnOverlayCallbacks) {
    this.callbacks = callbacks;
    this.onWindowResizeBound = () => {
      if (this.wasActive) {
        this.syncSafeBottomOffset();
      }
    };

    // Root fixed overlay below SWAP_MENU (z-30) and strictly pointer-events: none
    this.rootEl = document.createElement('div');
    this.rootEl.style.position = 'fixed';
    this.rootEl.style.inset = '0';
    this.rootEl.style.zIndex = '20';
    this.rootEl.style.pointerEvents = 'none';
    this.rootEl.style.overflow = 'hidden';
    this.rootEl.style.display = 'none';

    // Stage 1: Full-screen soft desaturation + <=6% corner-only red vignette
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'qv-death-desat';
    this.backdropEl.style.position = 'absolute';
    this.backdropEl.style.inset = '0';
    this.backdropEl.style.pointerEvents = 'none';
    this.backdropEl.style.opacity = '0';
    this.rootEl.appendChild(this.backdropEl);

    // Stage 2: Borderless death impact title at top: 21% (auto-hides after 1.2s)
    this.impactWrapEl = document.createElement('div');
    this.impactWrapEl.className = 'qv-death-impact';
    this.impactWrapEl.style.position = 'absolute';
    this.impactWrapEl.style.top = '21%';
    this.impactWrapEl.style.left = '50%';
    this.impactWrapEl.style.width = 'min(560px, 90vw)';
    this.impactWrapEl.style.padding = '12px 24px';
    this.impactWrapEl.style.display = 'none';
    this.impactWrapEl.style.flexDirection = 'column';
    this.impactWrapEl.style.alignItems = 'center';
    this.impactWrapEl.style.justifyContent = 'center';
    this.impactWrapEl.style.gap = '4px';
    this.impactWrapEl.style.pointerEvents = 'none';
    this.impactWrapEl.style.opacity = '0';
    this.impactWrapEl.style.transform = 'translate(-50%, -6px)';

    const topRule = document.createElement('div');
    topRule.style.position = 'absolute';
    topRule.style.top = '0';
    topRule.style.left = '0';
    topRule.style.right = '0';
    topRule.style.height = '1px';
    topRule.style.background =
      'linear-gradient(90deg, transparent 0%, rgba(239, 68, 68, 0.85) 30%, rgba(248, 113, 113, 0.95) 50%, rgba(239, 68, 68, 0.85) 70%, transparent 100%)';
    this.impactWrapEl.appendChild(topRule);

    const bottomRule = document.createElement('div');
    bottomRule.style.position = 'absolute';
    bottomRule.style.bottom = '0';
    bottomRule.style.left = '0';
    bottomRule.style.right = '0';
    bottomRule.style.height = '1px';
    bottomRule.style.background =
      'linear-gradient(90deg, transparent 0%, rgba(239, 68, 68, 0.7) 30%, rgba(248, 113, 113, 0.85) 50%, rgba(239, 68, 68, 0.7) 70%, transparent 100%)';
    this.impactWrapEl.appendChild(bottomRule);

    this.impactTitleEl = document.createElement('div');
    this.impactTitleEl.className = 'font-display';
    this.impactTitleEl.style.fontSize = 'clamp(1.3rem, 2.15vw, 1.85rem)';
    this.impactTitleEl.style.fontWeight = '800';
    this.impactTitleEl.style.letterSpacing = '0.16em';
    this.impactTitleEl.style.color = '#f8fafc';
    this.impactTitleEl.style.textShadow =
      '0 0 16px rgba(239, 68, 68, 0.85), 0 2px 6px rgba(0, 0, 0, 0.9)';
    this.impactTitleEl.style.lineHeight = '1.15';
    this.impactWrapEl.appendChild(this.impactTitleEl);

    this.impactSubEl = document.createElement('div');
    this.impactSubEl.className = 'font-mono-tabular';
    this.impactSubEl.style.fontSize = 'clamp(0.68rem, 0.84vw, 0.84rem)';
    this.impactSubEl.style.fontWeight = '700';
    this.impactSubEl.style.letterSpacing = '0.08em';
    this.impactSubEl.style.color = '#fecaca';
    this.impactSubEl.style.textShadow = '0 1px 4px rgba(0, 0, 0, 0.95)';
    this.impactWrapEl.appendChild(this.impactSubEl);

    this.rootEl.appendChild(this.impactWrapEl);

    // Stage 3: Ultra-slim 1-row bottom respawn strip dynamically coupled above bottom HUD (>=24px clearance)
    this.stripWrapEl = document.createElement('div');
    this.stripWrapEl.className = 'qv-respawn-strip sv-panel sv-panel-sm sv-tabular';
    this.stripWrapEl.style.position = 'absolute';
    this.stripWrapEl.style.bottom = 'var(--sv-death-strip-bottom)';
    this.stripWrapEl.style.left = '50%';
    this.stripWrapEl.style.width = 'min(620px, 94vw)';
    this.stripWrapEl.style.height = '56px';
    this.stripWrapEl.style.display = 'flex';
    this.stripWrapEl.style.alignItems = 'center';
    this.stripWrapEl.style.justifyContent = 'space-between';
    this.stripWrapEl.style.gap = '12px';
    this.stripWrapEl.style.padding = '0 16px';
    this.stripWrapEl.style.backgroundColor = 'var(--sv-bg-hud)';
    this.stripWrapEl.style.borderTop = '1px solid rgba(239, 68, 68, 0.48)';
    this.stripWrapEl.style.borderBottom = '1px solid var(--sv-hairline)';
    this.stripWrapEl.style.borderLeft = '2px solid var(--sv-critical)';
    this.stripWrapEl.style.borderRight = '2px solid var(--sv-accent)';
    this.stripWrapEl.style.boxShadow =
      '0 -2px 10px rgba(0, 0, 0, 0.34), 0 2px 6px rgba(0, 0, 0, 0.44)';
    this.stripWrapEl.style.pointerEvents = 'none';
    this.stripWrapEl.style.opacity = '0';
    this.stripWrapEl.style.transform = 'translate(-50%, 8px)';

    // Left block: Red status strip + status label + concise killer / reserve lives
    const leftBlock = document.createElement('div');
    leftBlock.style.display = 'flex';
    leftBlock.style.alignItems = 'center';
    leftBlock.style.gap = '9px';
    leftBlock.style.minWidth = '0';
    leftBlock.style.flex = '1 1 0';

    const statusBar = document.createElement('span');
    statusBar.className = 'sv-alert-blink';
    statusBar.style.width = '3px';
    statusBar.style.height = '26px';
    statusBar.style.backgroundColor = 'var(--sv-critical)';
    statusBar.style.flexShrink = '0';
    leftBlock.appendChild(statusBar);

    const leftTextCol = document.createElement('div');
    leftTextCol.style.display = 'flex';
    leftTextCol.style.flexDirection = 'column';
    leftTextCol.style.minWidth = '0';
    leftTextCol.style.gap = '1px';

    const topMetaRow = document.createElement('div');
    topMetaRow.style.display = 'flex';
    topMetaRow.style.alignItems = 'center';
    topMetaRow.style.gap = '6px';

    this.stripStatusEl = document.createElement('span');
    this.stripStatusEl.className = 'font-display';
    this.stripStatusEl.style.fontSize = '11px';
    this.stripStatusEl.style.fontWeight = '800';
    this.stripStatusEl.style.letterSpacing = '0.1em';
    this.stripStatusEl.style.color = '#f87171';
    this.stripStatusEl.style.whiteSpace = 'nowrap';
    topMetaRow.appendChild(this.stripStatusEl);

    this.stripLivesWrapEl = document.createElement('span');
    this.stripLivesWrapEl.className = 'font-mono-tabular sv-tabular';
    this.stripLivesWrapEl.style.fontSize = '10px';
    this.stripLivesWrapEl.style.fontWeight = '700';
    this.stripLivesWrapEl.style.color = '#6ee7b7';
    this.stripLivesWrapEl.style.whiteSpace = 'nowrap';
    this.stripLivesWrapEl.style.display = 'none';
    topMetaRow.appendChild(this.stripLivesWrapEl);

    leftTextCol.appendChild(topMetaRow);

    this.stripKillerEl = document.createElement('span');
    this.stripKillerEl.className = 'font-mono-tabular sv-tabular';
    this.stripKillerEl.style.fontSize = '12px';
    this.stripKillerEl.style.fontWeight = '700';
    this.stripKillerEl.style.color = 'var(--sv-text-primary)';
    this.stripKillerEl.style.whiteSpace = 'nowrap';
    this.stripKillerEl.style.overflow = 'hidden';
    this.stripKillerEl.style.textOverflow = 'ellipsis';
    this.stripKillerEl.style.maxWidth = '165px';
    leftTextCol.appendChild(this.stripKillerEl);

    leftBlock.appendChild(leftTextCol);
    this.stripWrapEl.appendChild(leftBlock);

    // Center block: Redeploy label + tabular-nums countdown (or Ready button / Survival F5 button)
    const centerBlock = document.createElement('div');
    centerBlock.style.display = 'flex';
    centerBlock.style.alignItems = 'center';
    centerBlock.style.justifyContent = 'center';
    centerBlock.style.gap = '10px';
    centerBlock.style.flexShrink = '0';

    this.stripCenterCountdownWrapEl = document.createElement('div');
    this.stripCenterCountdownWrapEl.style.display = 'flex';
    this.stripCenterCountdownWrapEl.style.alignItems = 'baseline';
    this.stripCenterCountdownWrapEl.style.gap = '7px';

    this.stripRedeployLabelEl = document.createElement('span');
    this.stripRedeployLabelEl.className = 'font-display';
    this.stripRedeployLabelEl.style.fontSize = '11px';
    this.stripRedeployLabelEl.style.fontWeight = '700';
    this.stripRedeployLabelEl.style.letterSpacing = '0.12em';
    this.stripRedeployLabelEl.style.color = 'var(--sv-text-muted)';
    this.stripCenterCountdownWrapEl.appendChild(this.stripRedeployLabelEl);

    this.stripTimerEl = document.createElement('span');
    this.stripTimerEl.className = 'font-mono-tabular sv-tabular';
    this.stripTimerEl.style.fontSize = '22px';
    this.stripTimerEl.style.fontWeight = '800';
    this.stripTimerEl.style.lineHeight = '1';
    this.stripTimerEl.style.color = '#ffffff';
    this.stripTimerEl.style.minWidth = '64px';
    this.stripTimerEl.style.textAlign = 'right';
    this.stripCenterCountdownWrapEl.appendChild(this.stripTimerEl);

    centerBlock.appendChild(this.stripCenterCountdownWrapEl);

    // Survival [F5] Immediate Respawn Button (pointer-events: auto)
    this.stripF5BtnEl = document.createElement('button');
    this.stripF5BtnEl.type = 'button';
    this.stripF5BtnEl.className =
      'sv-btn font-mono-tabular sv-tabular cursor-pointer';
    this.stripF5BtnEl.style.display = 'none';
    this.stripF5BtnEl.style.pointerEvents = 'auto';
    this.stripF5BtnEl.style.padding = '5px 10px';
    this.stripF5BtnEl.style.fontSize = '11px';
    this.stripF5BtnEl.style.fontWeight = '800';
    this.stripF5BtnEl.style.letterSpacing = '0.06em';
    this.stripF5BtnEl.style.borderLeftColor = 'var(--sv-critical)';
    this.stripF5BtnEl.style.color = '#fecdd3';
    this.stripF5BtnEl.style.whiteSpace = 'nowrap';
    this.stripF5BtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onSkipSurvivalRespawn();
    });
    centerBlock.appendChild(this.stripF5BtnEl);

    // PVP Respawn Ready Button (pointer-events: auto)
    this.stripReadyBtnEl = document.createElement('button');
    this.stripReadyBtnEl.type = 'button';
    this.stripReadyBtnEl.className =
      'sv-btn-primary font-display cursor-pointer';
    this.stripReadyBtnEl.style.display = 'none';
    this.stripReadyBtnEl.style.pointerEvents = 'auto';
    this.stripReadyBtnEl.style.padding = '6px 14px';
    this.stripReadyBtnEl.style.fontSize = '12px';
    this.stripReadyBtnEl.style.fontWeight = '800';
    this.stripReadyBtnEl.style.letterSpacing = '0.1em';
    this.stripReadyBtnEl.style.whiteSpace = 'nowrap';
    this.stripReadyBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTriggerTdmRespawn();
    });
    centerBlock.appendChild(this.stripReadyBtnEl);

    this.stripWrapEl.appendChild(centerBlock);

    // Right block: Faction-accented [B] Field Armory badge (pointer-events: auto)
    const rightBlock = document.createElement('div');
    rightBlock.style.display = 'flex';
    rightBlock.style.alignItems = 'center';
    rightBlock.style.justifyContent = 'flex-end';
    rightBlock.style.flex = '1 1 0';

    this.stripSwapBtnEl = document.createElement('button');
    this.stripSwapBtnEl.type = 'button';
    this.stripSwapBtnEl.className =
      'sv-btn font-mono-tabular sv-tabular cursor-pointer';
    this.stripSwapBtnEl.style.pointerEvents = 'auto';
    this.stripSwapBtnEl.style.padding = '5px 11px';
    this.stripSwapBtnEl.style.fontSize = '11px';
    this.stripSwapBtnEl.style.fontWeight = '800';
    this.stripSwapBtnEl.style.letterSpacing = '0.06em';
    this.stripSwapBtnEl.style.color = 'var(--sv-accent-text)';
    this.stripSwapBtnEl.style.whiteSpace = 'nowrap';
    this.stripSwapBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onOpenSwapMenu();
    });
    rightBlock.appendChild(this.stripSwapBtnEl);

    this.stripWrapEl.appendChild(rightBlock);

    // 3px shrinking bottom progress bar (GPU scaleX, zero reflow)
    const progressTrack = document.createElement('div');
    progressTrack.style.position = 'absolute';
    progressTrack.style.left = '0';
    progressTrack.style.right = '0';
    progressTrack.style.bottom = '0';
    progressTrack.style.height = '3px';
    progressTrack.style.backgroundColor = 'rgba(3, 6, 12, 0.9)';
    progressTrack.style.pointerEvents = 'none';

    this.stripProgressFillEl = document.createElement('div');
    this.stripProgressFillEl.style.width = '100%';
    this.stripProgressFillEl.style.height = '100%';
    this.stripProgressFillEl.style.transformOrigin = 'left center';
    this.stripProgressFillEl.style.background =
      'linear-gradient(90deg, var(--sv-critical) 0%, var(--sv-warn) 55%, var(--sv-accent) 100%)';
    this.stripProgressFillEl.style.transform = 'scaleX(1)';
    progressTrack.appendChild(this.stripProgressFillEl);

    this.stripWrapEl.appendChild(progressTrack);
    this.rootEl.appendChild(this.stripWrapEl);

    document.body.appendChild(this.rootEl);
    window.addEventListener('resize', this.onWindowResizeBound);
  }

  public sync(state: DeathOverlaySyncState): void {
    this.lastState = state;

    // Rising edge: unit just destroyed -> fade in desaturation + 1.2s death impact title + respawn strip
    if (state.active && !this.wasActive) {
      this.wasActive = true;
      this.isFadingOut = false;
      this.clearFadeOutTimer();
      this.rootEl.style.display = 'block';

      // Trigger 1.2s impact title if Field Armory is not immediately open
      if (!state.isSwapMenuOpen) {
        this.showImpactTitle(state.killerCallsign, state.killerWeaponId);
      }

      this.updateStripContent(state);
      this.syncSafeBottomOffset();
      this.applyStripVisibility(state.isSwapMenuOpen, true);

      window.requestAnimationFrame(() => {
        if (!this.wasActive) return;
        this.syncSafeBottomOffset();
        this.backdropEl.style.opacity = '1';
      });
      return;
    }

    // Active steady state: update countdown, progress bar, and [B] Armory open/close visibility
    if (state.active && this.wasActive) {
      this.updateStripContent(state);

      if (state.isSwapMenuOpen) {
        if (this.impactVisible) {
          this.hideImpactTitleImmediate();
        }
        this.applyStripVisibility(true, false);
      } else {
        this.applyStripVisibility(false, false);
      }
      return;
    }

    // Falling edge: respawn completed -> smooth 180ms fadeout, then full hide & timer clear
    if (!state.active && this.wasActive) {
      this.wasActive = false;
      this.isFadingOut = true;
      this.hideImpactTitleImmediate();
      this.backdropEl.style.opacity = '0';
      this.stripWrapEl.style.opacity = '0';
      this.stripWrapEl.style.transform = 'translate(-50%, 8px)';
      this.setButtonsInteractive(false);

      this.clearFadeOutTimer();
      this.fadeOutHideTimer = window.setTimeout(() => {
        this.fadeOutHideTimer = null;
        if (!this.wasActive) {
          this.isFadingOut = false;
          this.rootEl.style.display = 'none';
        }
      }, 190);
    }
  }

  /**
   * Refreshes localized copy immediately when language toggles.
   */
  public refreshTexts(): void {
    if (this.lastState && this.wasActive) {
      this.updateStripContent(this.lastState);
      if (this.impactVisible) {
        this.updateImpactText(
          this.lastState.killerCallsign,
          this.lastState.killerWeaponId
        );
      }
    }
  }

  /**
   * Immediately halts all timers and hides all overlay DOM with zero residue
   * (invoked on mode exit, non-combat transitions, and `cleanupBattleScene()`).
   */
  public resetImmediate(): void {
    this.clearAllTimers();
    this.wasActive = false;
    this.isFadingOut = false;
    this.impactVisible = false;
    this.lastState = null;

    this.rootEl.style.display = 'none';
    this.backdropEl.style.opacity = '0';
    this.impactWrapEl.style.display = 'none';
    this.impactWrapEl.style.opacity = '0';
    this.impactWrapEl.style.transform = 'translate(-50%, -6px)';
    this.stripWrapEl.style.opacity = '0';
    this.stripWrapEl.style.transform = 'translate(-50%, 8px)';
    this.setButtonsInteractive(false);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onWindowResizeBound);
    this.resetImmediate();
    if (this.rootEl.parentNode) {
      this.rootEl.parentNode.removeChild(this.rootEl);
    }
  }

  /**
   * Computes a guaranteed >=24px vertical gap above the live bottom combat HUD
   * across all desktop/laptop resolutions and browser zoom levels.
   */
  private syncSafeBottomOffset(): void {
    const bottomHudEl = document.querySelector<HTMLElement>(
      '[data-sv-bottom-hud="true"]'
    );
    if (bottomHudEl) {
      const rect = bottomHudEl.getBoundingClientRect();
      if (rect.height > 0) {
        const occupiedFromBottom = Math.max(0, window.innerHeight - rect.top);
        const safeBottomPx = Math.ceil(occupiedFromBottom + 24);
        document.documentElement.style.setProperty(
          '--sv-death-strip-bottom',
          `${safeBottomPx}px`
        );
        this.stripWrapEl.style.bottom = `${safeBottomPx}px`;
        return;
      }
    }
    this.stripWrapEl.style.bottom = 'var(--sv-death-strip-bottom)';
  }

  private showImpactTitle(
    killerCallsign: string,
    killerWeaponId: WeaponType | null
  ): void {
    this.clearImpactTimers();
    this.impactVisible = true;
    this.updateImpactText(killerCallsign, killerWeaponId);

    this.impactWrapEl.style.display = 'flex';
    this.impactWrapEl.style.opacity = '0';
    this.impactWrapEl.style.transform = 'translate(-50%, -6px)';

    window.requestAnimationFrame(() => {
      if (!this.impactVisible) return;
      this.impactWrapEl.style.opacity = '1';
      this.impactWrapEl.style.transform = 'translate(-50%, 0px)';
    });

    // Hold strictly 1.2s, then fade out cleanly to keep central battlefield unobstructed
    this.impactHoldTimer = window.setTimeout(() => {
      this.impactHoldTimer = null;
      this.impactWrapEl.style.opacity = '0';
      this.impactWrapEl.style.transform = 'translate(-50%, -4px)';

      this.impactHideTimer = window.setTimeout(() => {
        this.impactHideTimer = null;
        this.impactVisible = false;
        this.impactWrapEl.style.display = 'none';
      }, 200);
    }, 1200);
  }

  private updateImpactText(
    killerCallsign: string,
    killerWeaponId: WeaponType | null
  ): void {
    this.impactTitleEl.textContent = t('death_impact_title');
    const trimmedCallsign = killerCallsign.trim();
    if (trimmedCallsign) {
      const weaponLabel = killerWeaponId
        ? ` [${t(`weapon_short_${killerWeaponId}`)}]`
        : '';
      this.impactSubEl.textContent = `${t(
        'death_impact_killer_prefix'
      )} · ${trimmedCallsign}${weaponLabel}`;
    } else {
      this.impactSubEl.textContent = t('death_impact_unknown_cause');
    }
  }

  private hideImpactTitleImmediate(): void {
    this.clearImpactTimers();
    this.impactVisible = false;
    this.impactWrapEl.style.display = 'none';
    this.impactWrapEl.style.opacity = '0';
    this.impactWrapEl.style.transform = 'translate(-50%, -6px)';
  }

  private updateStripContent(state: DeathOverlaySyncState): void {
    this.stripStatusEl.textContent = t('death_strip_status');

    // Left block: killer callsign + Survival reserve lives if in Survival mode
    if (state.mode === 'survival') {
      this.stripLivesWrapEl.style.display = 'inline';
      this.stripLivesWrapEl.textContent = `· ${t('death_strip_lives_label')} ${
        state.survivalLives
      }/${state.survivalMaxLives}`;
    } else {
      this.stripLivesWrapEl.style.display = 'none';
    }

    const trimmedCallsign = state.killerCallsign.trim();
    this.stripKillerEl.textContent = trimmedCallsign
      ? trimmedCallsign
      : t('death_impact_title');

    // Center block: PVP ready prompt vs countdown (+ Survival [F5] immediate respawn)
    const clampedTimer = Math.max(0, state.respawnTimerSec);
    const total = Math.max(0.1, state.respawnTotalSec);
    const ratio = Math.max(0, Math.min(1, clampedTimer / total));

    if (state.mode === 'pvp' && state.isTdmRespawnReady) {
      this.stripCenterCountdownWrapEl.style.display = 'none';
      this.stripF5BtnEl.style.display = 'none';
      this.stripReadyBtnEl.style.display = 'inline-flex';
      this.stripReadyBtnEl.textContent = t('death_strip_ready_btn');
      this.stripProgressFillEl.style.transform = 'scaleX(0)';
    } else {
      this.stripReadyBtnEl.style.display = 'none';
      this.stripCenterCountdownWrapEl.style.display = 'flex';
      this.stripRedeployLabelEl.textContent = t('death_strip_redeploy_label');
      this.stripTimerEl.textContent = `${clampedTimer.toFixed(1)}s`;
      this.stripProgressFillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;

      if (state.mode === 'survival') {
        this.stripF5BtnEl.style.display = 'inline-flex';
        this.stripF5BtnEl.textContent = t('death_strip_f5_respawn');
      } else {
        this.stripF5BtnEl.style.display = 'none';
      }
    }

    // Right block: [B] Field Armory badge
    this.stripSwapBtnEl.textContent = t('death_strip_swap_badge');
    this.stripSwapBtnEl.style.display = state.canSwapParts
      ? 'inline-flex'
      : 'none';
  }

  private applyStripVisibility(isSwapMenuOpen: boolean, animateIn: boolean): void {
    if (isSwapMenuOpen || this.isFadingOut) {
      this.stripWrapEl.style.opacity = '0';
      this.stripWrapEl.style.transform = 'translate(-50%, 10px)';
      this.setButtonsInteractive(false);
      return;
    }

    this.syncSafeBottomOffset();

    if (animateIn) {
      this.stripWrapEl.style.opacity = '0';
      this.stripWrapEl.style.transform = 'translate(-50%, 10px)';
      window.requestAnimationFrame(() => {
        if (!this.wasActive || this.lastState?.isSwapMenuOpen) return;
        this.syncSafeBottomOffset();
        this.stripWrapEl.style.opacity = '1';
        this.stripWrapEl.style.transform = 'translate(-50%, 0px)';
        this.setButtonsInteractive(true);
      });
    } else {
      this.stripWrapEl.style.opacity = '1';
      this.stripWrapEl.style.transform = 'translate(-50%, 0px)';
      this.setButtonsInteractive(true);
    }
  }

  private setButtonsInteractive(enabled: boolean): void {
    const val = enabled ? 'auto' : 'none';
    this.stripSwapBtnEl.style.pointerEvents = val;
    this.stripReadyBtnEl.style.pointerEvents = val;
    this.stripF5BtnEl.style.pointerEvents = val;
  }

  private clearImpactTimers(): void {
    if (this.impactHoldTimer !== null) {
      window.clearTimeout(this.impactHoldTimer);
      this.impactHoldTimer = null;
    }
    if (this.impactHideTimer !== null) {
      window.clearTimeout(this.impactHideTimer);
      this.impactHideTimer = null;
    }
  }

  private clearFadeOutTimer(): void {
    if (this.fadeOutHideTimer !== null) {
      window.clearTimeout(this.fadeOutHideTimer);
      this.fadeOutHideTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearImpactTimers();
    this.clearFadeOutTimer();
  }
}
