/**
 * @file TdmMode.ts
 * @description [Phase 77-2] Team Deathmatch (팀 데스매치) Dedicated Mode Controller:
 * - Owns 40-kill target score, 10-minute match timer, 5s respawn countdown, 5v5~8v8 squad support,
 *   and lazily instantiates/disposes `RepairStationManager` exclusively for PvP combat.
 * - Injects lightweight O(1) `TdmObjectiveStrategy` so bots focus on 3-Lane combat & Smart Roaming.
 * - Runs ZERO Domination logic and ZERO Survival WaveManager / Orbital Strike logic.
 */

import * as THREE from 'three';
import {
  GameMode,
  PvpSubMode,
  SURVIVAL_DIFFICULTY_CONFIG,
  TeamId,
} from '../config/SceneConfig';
import { CollisionSystem } from '../core/CollisionSystem';
import type { ObstacleEntity } from '../world/ObstacleManager';
import {
  RepairStationEntity,
  RepairStationManager,
} from '../world/RepairStationManager';
import type { GameState } from '../ui/CombatHudOverlay';
import {
  ActiveModeKey,
  BaseGameMode,
  BotObjectiveResult,
  BotObjectiveStrategy,
  EMPTY_DOMINATION_SNAPSHOTS,
  GameModeContext,
  MatchResultCode,
  ModeTelemetrySnapshot,
  PVP_MATCH_DURATION_SEC,
  PVP_RESPAWN_WAIT_SEC,
} from './BaseGameMode';

export const TDM_TARGET_SCORE = 40;

const TDM_NO_OBJECTIVE_RESULT: BotObjectiveResult = {
  hasObjective: false,
  prioritizeEntry: false,
  zoneId: null,
};

// [Phase 87 Requirement 1] Pre-allocated scratch array for player death assist collection (zero GC)
const _playerAssistScratch: string[] = [];

/**
 * [Phase 77-2 Req 2] O(1) TDM Strategy: delegates bot patrol/combat to 3-Lane Smart Roaming
 * without any mode string comparisons or capture zone scans.
 */
class TdmObjectiveStrategy implements BotObjectiveStrategy {
  public resolveObjective(): BotObjectiveResult {
    return TDM_NO_OBJECTIVE_RESULT;
  }
}

export class TdmMode extends BaseGameMode {
  public readonly modeKey: ActiveModeKey = 'tdm';
  public readonly legacyGameMode: GameMode = 'tdm';
  public readonly pvpSubMode: PvpSubMode = 'tdm';

  protected repairStationManager: RepairStationManager | null = null;
  protected matchTimeRemaining = PVP_MATCH_DURATION_SEC;
  protected matchWinner: MatchResultCode = null;
  protected readonly targetScore: number = TDM_TARGET_SCORE;
  private readonly tdmStrategy = new TdmObjectiveStrategy();

  constructor(ctx: GameModeContext) {
    super(ctx);
  }

  private isFieldActiveState(state: GameState): boolean {
    return (
      state === 'FACTION_SELECT' ||
      state === 'PRE_MATCH' ||
      state === 'COUNTDOWN' ||
      state === 'PLAYING' ||
      state === 'PAUSED' ||
      state === 'RESULT'
    );
  }

  protected ensureRepairStationsInitialized(): void {
    if (!this.repairStationManager) {
      this.repairStationManager = new RepairStationManager(
        this.ctx.scene,
        this.ctx.arenaSize
      );
    }
    this.ctx.enemyManager.repairStationManager = this.repairStationManager;
  }

  public init(): void {
    // Only spawn 3D Field Repair Stations while inside an active battlefield state (never on Title Showcase)
    const state = this.ctx.getGameState();
    if (this.isFieldActiveState(state)) {
      this.ensureRepairStationsInitialized();
    } else {
      this.ctx.enemyManager.repairStationManager = this.repairStationManager;
    }
    this.ctx.enemyManager.gameMode = 'tdm';
    this.ctx.enemyManager.pvpSubMode = this.pvpSubMode;
    this.ctx.enemyManager.dominationManager = null;
    this.ctx.enemyManager.botObjectiveStrategy = this.tdmStrategy;
    this.syncVisibility(state);
  }

  public resetState(): void {
    this.clearRespawnFlags();
    this.matchTimeRemaining = PVP_MATCH_DURATION_SEC;
    this.matchWinner = null;
    this.repairStationManager?.resetAll();
  }

  public cleanupScene(): void {
    this.clearRespawnFlags();
    this.matchTimeRemaining = PVP_MATCH_DURATION_SEC;
    this.matchWinner = null;
    this.ctx.enemyManager.repairStationManager = null;
    if (this.repairStationManager) {
      this.repairStationManager.dispose();
      this.repairStationManager = null;
    }
  }

  public prepareField(): void {
    this.ensureRepairStationsInitialized();
    this.resetState();
    this.syncVisibility('PRE_MATCH');
  }

  public startMatch(): void {
    this.ensureRepairStationsInitialized();
    this.resetState();
    this.syncVisibility('PLAYING');
    const playerTeam = this.ctx.getPlayerTeam();
    this.ctx.playerMech.setTeam(playerTeam);
    this.ctx.enemyManager.setPlayerTeam(playerTeam);
    this.ctx.enemyManager.resetAll(
      this.ctx.obstacleManager.obstacles,
      'tdm',
      true,
      this.ctx.playerMech
    );
  }

  public syncVisibility(state: GameState): void {
    if (!this.repairStationManager) return;
    this.repairStationManager.group.visible =
      state === 'PRE_MATCH' ||
      state === 'COUNTDOWN' ||
      state === 'PLAYING' ||
      state === 'PAUSED' ||
      state === 'RESULT';
  }

  public updatePreCombat(
    dt: number,
    gameState: GameState,
    _obstacles: readonly ObstacleEntity[]
  ): boolean {
    if (gameState !== 'PLAYING' && gameState !== 'SWAP_MENU') {
      return false;
    }

    // 1. Tick 10-minute PvP match clock
    this.matchTimeRemaining = Math.max(0, this.matchTimeRemaining - dt);
    if (this.evaluatePostCombat()) {
      return true;
    }

    // 2. Tick 5-second PvP respawn countdown (continues even while SWAP_MENU is open)
    if (this.isRespawnWaiting) {
      if (this.respawnWaitTimer > 0) {
        this.respawnWaitTimer = Math.max(0, this.respawnWaitTimer - dt);
        if (this.respawnWaitTimer <= 0) {
          this.isTdmRespawnReady = true;
        }
      } else {
        this.isTdmRespawnReady = true;
      }

      if (
        gameState === 'PLAYING' &&
        this.isTdmRespawnReady &&
        (this.ctx.input.leftMouseHeld || this.ctx.input.rightMouseHeld)
      ) {
        this.triggerManualRespawnIfReady();
      }
    }

    return false;
  }

  public updateCombat(
    dt: number,
    isRespawnWaiting: boolean,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const arenaLimit = this.ctx.getArenaLimit();

    // Update PvP Kill Feed, AI Bot Backfill Respawns, and active TdmBot units ONLY (zero WaveManager / OrbitalZones)
    this.ctx.enemyManager.updateKillFeed(dt);
    this.ctx.enemyManager.updatePvpBotBackfill(
      dt,
      this.ctx.playerMech,
      obstacles
    );
    this.ctx.enemyManager.updateActiveUnits(
      dt,
      this.ctx.playerMech,
      arenaLimit,
      obstacles,
      this.ctx.particlePool,
      this.ctx.onCameraShake
    );

    CollisionSystem.resolveUnitSeparation(
      this.ctx.playerMech,
      this.ctx.enemyManager.enemies,
      arenaLimit,
      obstacles
    );

    if (isRespawnWaiting) {
      CollisionSystem.checkBulletEnemyCollisions(
        this.ctx.bulletPool,
        this.ctx.enemyManager,
        this.ctx.particlePool,
        this.ctx.onCameraShake,
        this.ctx.playerMech
      );
    }

    // Update PvP Field Repair Stations (30% Instant + 20% HoT, 20~30s cooldown)
    this.repairStationManager?.update(
      dt,
      this.ctx.playerMech,
      this.ctx.enemyManager.enemies,
      this.ctx.particlePool
    );
  }

  public evaluatePostCombat(): boolean {
    const state = this.ctx.getGameState();
    if (state !== 'PLAYING' && state !== 'SWAP_MENU') {
      return false;
    }

    const blueScore = this.ctx.enemyManager.blueTeamScore;
    const redScore = this.ctx.enemyManager.redTeamScore;

    if (blueScore >= this.targetScore) {
      this.matchWinner = 'BLUE';
    } else if (redScore >= this.targetScore) {
      this.matchWinner = 'RED';
    } else if (this.matchTimeRemaining <= 0) {
      if (blueScore > redScore) {
        this.matchWinner = 'BLUE';
      } else if (redScore > blueScore) {
        this.matchWinner = 'RED';
      } else {
        this.matchWinner = 'DRAW';
      }
    } else {
      return false;
    }

    this.ctx.input.resetTriggersAndKeys();
    this.ctx.onRequestStateChange('RESULT');
    this.ctx.onEmitTelemetry();
    return true;
  }

  public onPlayerDestroyed(): void {
    const playerTeam = this.ctx.playerMech.team;
    const killerTeam: TeamId = playerTeam === 'blue' ? 'red' : 'blue';
    const killerName = this.ctx.playerMech.lastAttackerName || 'Vanguard_X';
    if (killerTeam === 'red') {
      this.ctx.enemyManager.redTeamScore += 1;
    } else {
      this.ctx.enemyManager.blueTeamScore += 1;
    }

    // [Phase 87 Requirement 1] Credit Kill, Death, and 7-second Assists in CombatStatsTracker
    this.ctx.playerMech.collectRecentAssists(
      killerName,
      7.0,
      _playerAssistScratch
    );
    this.ctx.enemyManager.combatStats.recordElimination(
      killerName,
      killerTeam,
      this.ctx.playerMech.callsign,
      playerTeam,
      _playerAssistScratch
    );
    this.ctx.playerMech.clearRecentAttackers();

    this.ctx.enemyManager.recordKillFeed(
      killerName,
      killerTeam,
      this.ctx.playerMech.callsign,
      playerTeam
    );

    this.isRespawnWaiting = true;
    this.isTdmRespawnReady = false;
    this.respawnWaitTimer = PVP_RESPAWN_WAIT_SEC;
    this.ctx.playerMech.clearInvincibility();
    this.ctx.playerMech.rootGroup.visible = false;
    this.ctx.input.resetTriggersAndKeys();
    this.ctx.onEmitTelemetry();
  }

  public triggerManualRespawnIfReady(): boolean {
    if (!this.isRespawnWaiting || !this.isTdmRespawnReady) {
      return false;
    }
    this.ctx.input.resetTriggersAndKeys();
    this.clearRespawnFlags();
    this.ctx.onCompletePlayerRespawn(this.getPlayerRespawnPosition());
    this.ctx.onEmitTelemetry();
    return true;
  }

  public getPlayerSpawnPosition(): THREE.Vector3 {
    const playerTeam = this.ctx.getPlayerTeam();
    return this.ctx.enemyManager
      .getSafeSpawnPoint(
        playerTeam,
        this.ctx.playerMech,
        this.ctx.obstacleManager.obstacles,
        0
      )
      .clone();
  }

  public getPlayerRespawnPosition(): THREE.Vector3 {
    return this.getPlayerSpawnPosition();
  }

  public getMinimapRepairStations(): readonly RepairStationEntity[] {
    return this.repairStationManager ? this.repairStationManager.stations : [];
  }

  public getTelemetry(_activeEnemyCount: number): ModeTelemetrySnapshot {
    const defaultLives = SURVIVAL_DIFFICULTY_CONFIG.normal.initialLives;
    return {
      tdmTimeRemaining: Math.max(0, Math.ceil(this.matchTimeRemaining)),
      tdmTargetScore: this.targetScore,
      tdmWinner: this.matchWinner,
      isRespawnWaiting: this.isRespawnWaiting,
      isTdmRespawnReady: this.isTdmRespawnReady,
      respawnWaitTimer: Number(this.respawnWaitTimer.toFixed(1)),
      currentWave: 1,
      maxWaveSurvived: 1,
      waveState: 'WAVE_PLAYING',
      survivalPhase: 'WAVE_PLAYING',
      survivalDifficulty: 'normal',
      survivalLives: defaultLives,
      survivalMaxLives: defaultLives,
      waveIntermissionTimer: 0,
      waveRemainingEnemies: 0,
      waveTotalQuota: 0,
      dominationZones: EMPTY_DOMINATION_SNAPSHOTS,
      isDominationLockdown: false,
      dominationLockdownBannerTimer: 0,
      isBossArena: false,
      isBossZoneTransitioning: false,
      bossActive: false,
      bossCallsign: '',
      bossHp: 0,
      bossMaxHp: 0,
      bossAlertBannerType: null,
      bossClearTimeSec: 0,
      bossStagingPhase: 'NONE',
      bossWarningTimer: 0,
      bossPrepTimer: 0,
      bossPrepReadyCount: 0,
      bossPrepTotalPlayers: 1,
      isPlayerBossPrepReady: false,
    };
  }

  public dispose(): void {
    this.ctx.enemyManager.repairStationManager = null;
    this.ctx.enemyManager.botObjectiveStrategy = null;
    if (this.repairStationManager) {
      this.repairStationManager.dispose();
      this.repairStationManager = null;
    }
  }
}
