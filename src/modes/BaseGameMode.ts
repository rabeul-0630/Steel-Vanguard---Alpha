/**
 * @file BaseGameMode.ts
 * @description [Phase 77-2] Modular Game Mode Controller Interface (`IGameMode` / `BaseGameMode`),
 * Strategy Pattern for AI Bot Objectives (`BotObjectiveStrategy`), and Core Dependency Injection (`GameModeContext`).
 *
 * Ensures strict runtime isolation:
 * - Only the currently active mode (`activeMode`) owns its mode-exclusive 3D scene layers and update loop.
 * - Inactive mode systems (e.g., Domination beacons in TDM, PvP Repair Docks in Survival, WaveManager in PvP)
 *   are neither instantiated nor ticked.
 * - Enforces Permanent Principle 2 (`canOpenSwapMenu`) uniformly across all modes.
 */

import * as THREE from 'three';
import {
  GameMode,
  PvpSubMode,
  SurvivalDifficulty,
  SurvivalPhaseState,
  TeamId,
} from '../config/SceneConfig';
import type { CoreMech } from '../entities/CoreMech';
import type { Enemy, EnemyManager } from '../entities/enemies/Enemy';
import type { ObstacleEntity, ObstacleManager } from '../world/ObstacleManager';
import type { BulletPoolManager } from '../entities/weapons/Bullet';
import type { ParticlePoolManager } from '../entities/effects/ParticlePoolManager';
import type { RepairStationEntity } from '../world/RepairStationManager';
import type {
  DominationZoneEntity,
  DominationZoneId,
  DominationZoneSnapshot,
} from '../world/DominationManager';
import type { InputController } from '../core/InputController';
import type { IsometricCameraRig } from '../core/IsometricCameraRig';
import type { CombatHudOverlay, GameState } from '../ui/CombatHudOverlay';
import type { INetworkTransport } from '../net/NetworkTransport';

export type ActiveModeKey = 'tdm' | 'domination' | 'assault' | 'survival' | 'boss';

export interface AssaultTurretSnapshot {
  readonly slotIndex: 0 | 1 | 2;
  readonly faction: 'corporate' | 'mercenary';
  readonly x: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: 'RETRACTED' | 'ACTIVE' | 'DESTROYED_REPAIRING';
  readonly repairProgress: number;
  readonly repairRemainingSec: number;
}

export interface AssaultBaseSnapshot {
  readonly faction: 'corporate' | 'mercenary';
  readonly x: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly powerTier: 0 | 1 | 2 | 3;
  readonly isDestroyed: boolean;
  readonly turrets: readonly AssaultTurretSnapshot[];
}

export interface AssaultPowerPlantSnapshot {
  readonly id: 'A' | 'B' | 'C';
  readonly x: number;
  readonly z: number;
  readonly owner: 'neutral' | 'corporate' | 'mercenary';
  readonly captureProgress: number; // -100 (mercenary) .. 0 .. +100 (corporate)
  readonly isContested: boolean;
  readonly isLocked: boolean;
}

export interface AssaultIntroTelemetrySnapshot {
  readonly active: boolean;
  readonly elapsed: number;
  readonly duration: number;
  readonly phase: 1 | 2 | 3;
  readonly cameraSkipped: boolean;
  readonly targetLockVisible: boolean;
  readonly targetScreenX: number;
  readonly targetScreenY: number;
  readonly targetLockProgress: number;
  readonly countdownStep: '3' | '2' | '1' | 'ENGAGE' | null;
  readonly remainingSec: number;
}

export interface AssaultTelemetrySnapshot {
  readonly corporateBase: AssaultBaseSnapshot;
  readonly mercenaryBase: AssaultBaseSnapshot;
  readonly powerPlants: readonly AssaultPowerPlantSnapshot[];
  readonly overchargeFaction: 'corporate' | 'mercenary' | null;
  readonly overchargePhase: 'IDLE' | 'CHARGING' | 'COOLDOWN';
  readonly overchargeTimeRemaining: number;
  readonly overchargeProgress: number;
  readonly activeAlertKey: string | null;
  readonly activeAlertTone: 'info' | 'warning' | 'critical';
  readonly baseDestroyedVictory: boolean;
  readonly intro: AssaultIntroTelemetrySnapshot | null;
}

export interface AssaultMinimapSnapshot {
  readonly corporateBase: AssaultBaseSnapshot;
  readonly mercenaryBase: AssaultBaseSnapshot;
  readonly powerPlants: readonly AssaultPowerPlantSnapshot[];
}
export type MatchResultCode = 'BLUE' | 'RED' | 'DRAW' | null;
export type BossStagingPhase =
  | 'NONE'
  | 'WARNING_POPUP'
  | 'STAGING_PREP'
  | 'ACTIVE_COMBAT';

export const PVP_MATCH_DURATION_SEC = 600; // 10 minutes
export const PVP_RESPAWN_WAIT_SEC = 5.0;
export const SURVIVAL_RESPAWN_WAIT_SEC = 60.0;

/**
 * [Phase 77-2 Requirement 2] Strategy Pattern result for AI Bot objective selection.
 * Written into caller-owned vectors to maintain zero per-tick GC allocations.
 */
export interface BotObjectiveResult {
  readonly hasObjective: boolean;
  readonly prioritizeEntry: boolean;
  readonly zoneId: DominationZoneId | null;
}

export interface BotStructureTargetResult {
  readonly distance: number;
  readonly kind: 'turret' | 'base';
}

/**
 * [Phase 77-2 Requirement 2] Mode-injected Strategy interface for `TdmBot`.
 * Eliminates mode string branching inside `TdmBot` hot paths.
 */
export interface BotObjectiveStrategy {
  resolveObjective(
    botUid: number,
    botTeam: TeamId,
    botX: number,
    botZ: number,
    currentZoneId: DominationZoneId | null,
    allBots: readonly Enemy[],
    outTargetPos: THREE.Vector3
  ): BotObjectiveResult;

  /** Optional Assault-only hook: resolves active hostile Defense Turret or Command Base target. */
  resolveStructureCombatTarget?(
    botTeam: TeamId,
    botX: number,
    botZ: number,
    maxRange: number,
    outTargetPos: THREE.Vector3
  ): BotStructureTargetResult | null;

  /** Optional Assault-only hook: steers movement cleanly around Power Plant cores (+1.6m margin). */
  applyModeAvoidance?(
    botX: number,
    botZ: number,
    moveDir: THREE.Vector3
  ): void;
}

/**
 * Standardized telemetry slice exposed by every mode controller to `GameEngine` & React HUD.
 */
export interface ModeTelemetrySnapshot {
  readonly tdmTimeRemaining: number;
  readonly tdmTargetScore: number;
  readonly tdmWinner: MatchResultCode;
  readonly isRespawnWaiting: boolean;
  readonly isTdmRespawnReady: boolean;
  readonly respawnWaitTimer: number;
  readonly currentWave: number;
  readonly maxWaveSurvived: number;
  readonly waveState: 'WAVE_PLAYING' | 'WAVE_CLEAR_WAIT';
  readonly survivalPhase: SurvivalPhaseState;
  readonly survivalDifficulty: SurvivalDifficulty;
  readonly survivalLives: number;
  readonly survivalMaxLives: number;
  readonly waveIntermissionTimer: number;
  readonly waveRemainingEnemies: number;
  readonly waveTotalQuota: number;
  readonly dominationZones: readonly DominationZoneSnapshot[];
  readonly isDominationLockdown: boolean;
  readonly dominationLockdownBannerTimer: number;
  readonly isBossArena: boolean;
  readonly isBossZoneTransitioning: boolean;
  readonly bossActive: boolean;
  readonly bossCallsign: string;
  readonly bossHp: number;
  readonly bossMaxHp: number;
  readonly bossAlertBannerType: 'entry' | 'reinforcement' | 'takeoff' | 'landing' | null;
  readonly bossClearTimeSec: number;
  readonly bossStagingPhase: BossStagingPhase;
  readonly bossWarningTimer: number;
  readonly bossPrepTimer: number;
  readonly bossPrepReadyCount: number;
  readonly bossPrepTotalPlayers: number;
  readonly isPlayerBossPrepReady: boolean;
  readonly assault?: AssaultTelemetrySnapshot | null;
}

/**
 * Shared Core Engine systems injected into every mode controller.
 */
export interface GameModeContext {
  readonly scene: THREE.Scene;
  readonly playerMech: CoreMech;
  readonly enemyManager: EnemyManager;
  readonly obstacleManager: ObstacleManager;
  readonly bulletPool: BulletPoolManager;
  readonly particlePool: ParticlePoolManager;
  readonly hudOverlay: CombatHudOverlay;
  readonly input: InputController;
  readonly cameraRig: IsometricCameraRig;
  readonly arenaSize: number;
  readonly getArenaLimit: () => number;
  readonly getGameState: () => GameState;
  readonly getPlayerTeam: () => TeamId;
  readonly onCameraShake: (intensity: number, duration: number) => void;
  readonly onRequestStateChange: (nextState: GameState) => void;
  readonly onEmitTelemetry: () => void;
  readonly onCompletePlayerRespawn: (respawnPos: THREE.Vector3) => void;
  readonly onSetBossArenaGround: (isBossArena: boolean) => void;
  readonly onTriggerBossIntro: (origin: 'survival_wave10' | 'boss_battle') => void;
  /** [Phase 99] Multiplayer transport & host authority hook */
  readonly networkTransport: INetworkTransport;
}

export interface IGameMode {
  readonly modeKey: ActiveModeKey;
  readonly legacyGameMode: GameMode;
  readonly pvpSubMode: PvpSubMode;

  init(): void;
  prepareField(): void;
  startMatch(): void;
  resetState(): void;
  cleanupScene(): void;
  syncVisibility(state: GameState): void;

  /** Runs mode timers active across PLAYING & SWAP_MENU. Returns true if match transitioned to RESULT. */
  updatePreCombat(
    dt: number,
    gameState: GameState,
    obstacles: readonly ObstacleEntity[]
  ): boolean;

  /** Runs active combat tick ONLY for this mode's entities and mechanics. */
  updateCombat(
    dt: number,
    isRespawnWaiting: boolean,
    obstacles: readonly ObstacleEntity[]
  ): void;

  /** Re-evaluates victory/match-end conditions after all frame damage/scoring settles. */
  evaluatePostCombat(): boolean;

  /** Handles player destruction (`playerMech.hp <= 0`). */
  onPlayerDestroyed(): void;

  /** Permanent Principle 2: Strict swap-menu gate. */
  canOpenSwapMenu(): boolean;

  /** Mode-specific player spawn & respawn positions. */
  getPlayerSpawnPosition(): THREE.Vector3;
  getPlayerRespawnPosition(): THREE.Vector3;

  /** PvP 5s manual Space/Click respawn trigger (no-op in Survival). */
  triggerManualRespawnIfReady(): boolean;

  /** Survival F5 wait-timer skip (no-op in PvP). */
  skipWaitTimer(): boolean;

  /** [Phase 90] Wave 10 Boss Warning Popup immediate confirm (no-op outside Survival Wave 10). */
  confirmWave10BossWarning(): boolean;

  /** [Phase 90] Wave 10 5-minute Boss Staging Ready toggle (no-op outside Survival Wave 10 staging). */
  togglePlayerBossPrepReady(): boolean;

  /** [Phase 90] Called when Boss Intro sequence completes to arm Active Boss Combat state. */
  onBossIntroCompleted(): void;

  /** [Phase 100-B2] Mode-exclusive hybrid intro sequence hooks (no-op outside Assault). */
  usesCustomCountdownIntro(): boolean;
  isCustomIntroActive(): boolean;
  isCustomIntroCameraOverrideActive(): boolean;
  beginCustomCountdownIntro(): void;
  skipCustomIntroCamera(): boolean;

  /** Enforces mode-specific team size constraints (e.g., 6v6/7v7 only in Domination). */
  validateTeamSize(size: number): number;

  /** Minimap data providers (return empty arrays for inactive systems). */
  getMinimapRepairStations(): readonly RepairStationEntity[];
  getMinimapDominationZones(): readonly DominationZoneEntity[];
  getMinimapAssaultSnapshot(): AssaultMinimapSnapshot | null;

  /** Telemetry snapshot for React HUD. */
  getTelemetry(activeEnemyCount: number): ModeTelemetrySnapshot;

  /** Cleans up all mode-exclusive 3D scene layers, materials, geometries, and references. */
  dispose(): void;
}

export abstract class BaseGameMode implements IGameMode {
  public abstract readonly modeKey: ActiveModeKey;
  public abstract readonly legacyGameMode: GameMode;
  public abstract readonly pvpSubMode: PvpSubMode;

  protected readonly ctx: GameModeContext;
  public isRespawnWaiting = false;
  public isTdmRespawnReady = false;
  public respawnWaitTimer = 0;

  constructor(ctx: GameModeContext) {
    this.ctx = ctx;
  }

  public abstract init(): void;
  public abstract prepareField(): void;
  public abstract startMatch(): void;
  public abstract resetState(): void;
  public abstract cleanupScene(): void;
  public abstract syncVisibility(state: GameState): void;
  public abstract updatePreCombat(
    dt: number,
    gameState: GameState,
    obstacles: readonly ObstacleEntity[]
  ): boolean;
  public abstract updateCombat(
    dt: number,
    isRespawnWaiting: boolean,
    obstacles: readonly ObstacleEntity[]
  ): void;
  public abstract evaluatePostCombat(): boolean;
  public abstract onPlayerDestroyed(): void;
  public abstract getPlayerSpawnPosition(): THREE.Vector3;
  public abstract getPlayerRespawnPosition(): THREE.Vector3;
  public abstract getTelemetry(activeEnemyCount: number): ModeTelemetrySnapshot;
  public abstract dispose(): void;

  /**
   * [Permanent Principle 2 — 파츠 교체(`[B]` 키) 접근 엄격 제한]:
   * Base allowance covers:
   * 1. Respawn Wait (`isRespawnWaiting === true`)
   * 2. Post-Respawn Invincibility (`playerMech.isInvincible && invincibilityTimer > 0`)
   * `SurvivalMode` overrides to additionally allow `WAVE_CLEAR_WAIT`.
   * Active combat ALWAYS returns `false`.
   */
  public canOpenSwapMenu(): boolean {
    if (this.isRespawnWaiting) return true;
    const mech = this.ctx.playerMech;
    if (mech.isInvincible && mech.invincibilityTimer > 0) {
      return true;
    }
    return false;
  }

  public triggerManualRespawnIfReady(): boolean {
    return false;
  }

  public skipWaitTimer(): boolean {
    return false;
  }

  public confirmWave10BossWarning(): boolean {
    return false;
  }

  public togglePlayerBossPrepReady(): boolean {
    return false;
  }

  public onBossIntroCompleted(): void {
    // Default no-op for non-boss modes
  }

  public usesCustomCountdownIntro(): boolean {
    return false;
  }

  public isCustomIntroActive(): boolean {
    return false;
  }

  public isCustomIntroCameraOverrideActive(): boolean {
    return false;
  }

  public beginCustomCountdownIntro(): void {
    // Default no-op for modes using standard orbital drop countdown
  }

  public skipCustomIntroCamera(): boolean {
    return false;
  }

  public validateTeamSize(size: number): number {
    return Math.max(5, Math.min(8, Math.round(size)));
  }

  public getMinimapRepairStations(): readonly RepairStationEntity[] {
    return EMPTY_REPAIR_STATIONS;
  }

  public getMinimapDominationZones(): readonly DominationZoneEntity[] {
    return EMPTY_DOMINATION_ZONES;
  }

  public getMinimapAssaultSnapshot(): AssaultMinimapSnapshot | null {
    return null;
  }

  protected clearRespawnFlags(): void {
    this.isRespawnWaiting = false;
    this.isTdmRespawnReady = false;
    this.respawnWaitTimer = 0;
  }
}

export const EMPTY_REPAIR_STATIONS: readonly RepairStationEntity[] = [];
export const EMPTY_DOMINATION_ZONES: readonly DominationZoneEntity[] = [];
export const EMPTY_DOMINATION_SNAPSHOTS: readonly DominationZoneSnapshot[] = [];
