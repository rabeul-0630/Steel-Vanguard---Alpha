/**
 * @file SurvivalMode.ts
 * @description [Phase 77-2] Survival PVE Dedicated Mode Controller:
 * - Owns WaveManager progression, SurvivalDifficulty/Lives, 60s RESPAWN_WAIT & WAVE_CLEAR_WAIT,
 *   F5 wait-skip, Orbital Strike zone updates, and WAVE_CLEAR_WAIT swap-menu permission.
 * - NEVER instantiates or updates `RepairStationManager`, `DominationManager`, or PvP Bot backfill.
 */

import * as THREE from 'three';
import {
  GameMode,
  PvpSubMode,
  SURVIVAL_DIFFICULTY_CONFIG,
  SurvivalDifficulty,
  SurvivalPhaseState,
} from '../config/SceneConfig';
import { CollisionSystem } from '../core/CollisionSystem';
import type { ObstacleEntity } from '../world/ObstacleManager';
import type { GameState } from '../ui/CombatHudOverlay';
import {
  ActiveModeKey,
  BaseGameMode,
  BossStagingPhase,
  EMPTY_DOMINATION_SNAPSHOTS,
  GameModeContext,
  MatchResultCode,
  ModeTelemetrySnapshot,
  PVP_MATCH_DURATION_SEC,
  SURVIVAL_RESPAWN_WAIT_SEC,
} from './BaseGameMode';

const _survivalSpawnPos = new THREE.Vector3(0, 0, 0);
const _bossArenaPlayerSpawnPos = new THREE.Vector3(0, 0, 56);
const WAVE10_WARNING_POPUP_DURATION_SEC = 2.8;
const WAVE10_BOSS_STAGING_PREP_DURATION_SEC = 300.0; // 5 minutes (05:00)

export class SurvivalMode extends BaseGameMode {
  public readonly modeKey: ActiveModeKey = 'survival';
  public readonly legacyGameMode: GameMode = 'survival';
  public readonly pvpSubMode: PvpSubMode = 'tdm';

  protected difficulty: SurvivalDifficulty = 'normal';
  protected lives = SURVIVAL_DIFFICULTY_CONFIG.normal.initialLives;
  protected maxLives = SURVIVAL_DIFFICULTY_CONFIG.normal.initialLives;
  protected maxWaveSurvived = 1;
  protected matchWinner: MatchResultCode = null;
  protected isBossArena = false;
  protected isBossZoneTransitioning = false;
  protected bossStagingPhase: BossStagingPhase = 'NONE';
  protected bossWarningTimer = 0;
  protected bossPrepTimer = 0;
  protected bossPrepReadyCount = 0;
  protected isPlayerBossPrepReady = false;
  protected bossClearTimeSec = 0;
  private unsubscribeNetEvents: (() => void) | null = null;

  constructor(
    ctx: GameModeContext,
    initialDifficulty: SurvivalDifficulty = 'normal'
  ) {
    super(ctx);
    this.difficulty = initialDifficulty;
    this.maxLives = SURVIVAL_DIFFICULTY_CONFIG[initialDifficulty].initialLives;
    this.lives = this.maxLives;
  }

  /**
   * [Phase 99] Resolves active co-op squad player count from NetworkTransport & EnemyManager.
   * Offline (`LocalLoopbackTransport`) resolves identically to `1`.
   */
  protected getConnectedPlayerCount(): number {
    return Math.max(
      1,
      this.ctx.networkTransport.getConnectedPlayerCount(),
      this.ctx.enemyManager.blueHumanPlayersCount
    );
  }

  public init(): void {
    // Survival mode explicitly detaches all PvP-only managers & strategies
    this.ctx.enemyManager.gameMode = 'survival';
    this.ctx.enemyManager.pvpSubMode = 'tdm';
    this.ctx.enemyManager.repairStationManager = null;
    this.ctx.enemyManager.dominationManager = null;
    this.ctx.enemyManager.botObjectiveStrategy = null;
    this.ctx.onSetBossArenaGround(this.isBossArena);

    if (this.unsubscribeNetEvents) {
      this.unsubscribeNetEvents();
      this.unsubscribeNetEvents = null;
    }
    this.unsubscribeNetEvents = this.ctx.networkTransport.onEvent((event) => {
      if (event.type === 'PLAYER_READY' && this.bossStagingPhase === 'STAGING_PREP') {
        const totalPlayers = this.getConnectedPlayerCount();
        this.bossPrepReadyCount = this.ctx.networkTransport.getReadyPlayerCount();
        if (
          this.bossPrepReadyCount >= totalPlayers &&
          this.ctx.networkTransport.isHost()
        ) {
          this.launchWave10BossIntro();
        } else {
          this.ctx.onEmitTelemetry();
        }
      }
    });
  }

  public setDifficulty(difficulty: SurvivalDifficulty): void {
    this.difficulty = difficulty;
    this.maxLives = SURVIVAL_DIFFICULTY_CONFIG[difficulty].initialLives;
    this.lives = this.maxLives;
  }

  public getDifficulty(): SurvivalDifficulty {
    return this.difficulty;
  }

  public getSurvivalPhase(): SurvivalPhaseState {
    if (this.ctx.getGameState() === 'RESULT') return 'GAME_OVER';
    if (this.isRespawnWaiting) return 'RESPAWN_WAIT';
    if (this.bossStagingPhase === 'STAGING_PREP') return 'BOSS_STAGING_PREP';
    if (
      !this.isBossArena &&
      this.ctx.enemyManager.waveManager.waveState === 'WAVE_CLEAR_WAIT'
    ) {
      return 'WAVE_CLEAR_WAIT';
    }
    return 'WAVE_PLAYING';
  }

  public resetState(): void {
    this.clearRespawnFlags();
    this.maxWaveSurvived = 1;
    this.matchWinner = null;
    this.isBossArena = false;
    this.isBossZoneTransitioning = false;
    this.bossStagingPhase = 'NONE';
    this.bossWarningTimer = 0;
    this.bossPrepTimer = 0;
    this.bossPrepReadyCount = 0;
    this.isPlayerBossPrepReady = false;
    this.ctx.networkTransport.resetReadyStates();
    this.bossClearTimeSec = 0;
    this.maxLives = SURVIVAL_DIFFICULTY_CONFIG[this.difficulty].initialLives;
    this.lives = this.maxLives;
  }

  public cleanupScene(): void {
    this.resetState();
    this.ctx.onSetBossArenaGround(false);
    this.ctx.enemyManager.isBossArenaActive = false;
    this.ctx.enemyManager.bossReinforcementQueue.length = 0;
    this.ctx.enemyManager.waveManager.reset();
  }

  public prepareField(): void {
    this.resetState();
    this.ctx.onSetBossArenaGround(false);
  }

  public startMatch(): void {
    this.resetState();
    this.ctx.onSetBossArenaGround(false);
    if (this.ctx.obstacleManager.getIsBossArena()) {
      this.ctx.obstacleManager.generateObstacles(
        this.ctx.obstacleManager.getMapType(),
        'survival',
        false
      );
    }
    this.ctx.playerMech.setTeam('blue');
    this.ctx.enemyManager.setPlayerTeam('blue');
    this.ctx.enemyManager.setHumanPlayersCount(
      this.getConnectedPlayerCount(),
      0
    );
    this.ctx.enemyManager.resetAll(
      this.ctx.obstacleManager.obstacles,
      'survival',
      this.ctx.networkTransport.isHost(),
      this.ctx.playerMech
    );
  }

  /**
   * [Phase 90 Requirement 4 — Step 1] Triggered immediately upon clearing Wave 9:
   * Shows the intense red Wave 10 tactical warning popup (`2.8s` or manual confirm)
   * before relocating the player into the Mech Production Zone staging area.
   */
  protected beginWave10WarningPopup(): void {
    if (this.isBossArena || this.bossStagingPhase !== 'NONE') return;
    this.bossStagingPhase = 'WARNING_POPUP';
    this.isBossZoneTransitioning = true;
    this.bossWarningTimer = WAVE10_WARNING_POPUP_DURATION_SEC;
    this.maxWaveSurvived = 10;
    this.ctx.input.resetTriggersAndKeys();
    if (this.ctx.getGameState() === 'SWAP_MENU') {
      this.ctx.onRequestStateChange('PLAYING');
    }
    this.ctx.onEmitTelemetry();
  }

  /**
   * [Phase 90 Requirement 4 — Step 2] Enters the Mech Production Zone (`isBossArena = true`)
   * WITHOUT spawning the boss yet, granting up to 5 minutes (`05:00`) of final staging prep
   * where `[B]` part swapping is explicitly enabled and the player can press READY at any time.
   */
  private enterBossArenaStaging(): void {
    this.isBossZoneTransitioning = false;
    this.bossWarningTimer = 0;
    this.isBossArena = true;
    this.bossStagingPhase = 'STAGING_PREP';
    this.bossPrepTimer = WAVE10_BOSS_STAGING_PREP_DURATION_SEC;
    this.bossPrepReadyCount = 0;
    this.isPlayerBossPrepReady = false;
    this.ctx.networkTransport.resetReadyStates();
    this.bossClearTimeSec = 0;

    this.ctx.onSetBossArenaGround(true);
    this.ctx.obstacleManager.generateObstacles(
      this.ctx.obstacleManager.getMapType(),
      'survival',
      true
    );

    // Clear projectiles & remaining Wave 9 entities without spawning the boss yet
    this.ctx.bulletPool.releaseAll();
    this.ctx.enemyManager.resetAll(
      this.ctx.obstacleManager.obstacles,
      'survival',
      false,
      this.ctx.playerMech
    );
    this.ctx.enemyManager.isBossArenaActive = true;
    this.ctx.enemyManager.waveManager.currentWave = 10;
    this.ctx.enemyManager.waveManager.waveState = 'WAVE_PLAYING';

    // Deploy player at South entrance of Mech Production Zone facing North
    this.ctx.playerMech.rootGroup.visible = true;
    this.ctx.playerMech.resetForDeployment(_bossArenaPlayerSpawnPos);
    this.ctx.playerMech.startDropInSequence(
      0.0,
      0.65,
      34.0,
      false,
      0,
      Math.PI
    );
    this.ctx.cameraRig.setTargetFocus(
      _bossArenaPlayerSpawnPos.x,
      0,
      _bossArenaPlayerSpawnPos.z
    );
    this.ctx.onEmitTelemetry();
  }

  /**
   * [Phase 90 Requirement 4 — Step 3] Ends the 5-minute staging window and triggers
   * the cinematic Boss Intro sequence followed by the `3-2-1-ENGAGE` countdown.
   */
  private launchWave10BossIntro(): void {
    if (this.bossStagingPhase !== 'STAGING_PREP') return;
    this.bossStagingPhase = 'NONE';
    this.bossPrepTimer = 0;
    this.ctx.input.resetTriggersAndKeys();
    this.ctx.onTriggerBossIntro('survival_wave10');
  }

  public override confirmWave10BossWarning(): boolean {
    if (this.bossStagingPhase !== 'WARNING_POPUP') return false;
    this.enterBossArenaStaging();
    return true;
  }

  public override togglePlayerBossPrepReady(): boolean {
    if (this.bossStagingPhase !== 'STAGING_PREP') return false;
    this.isPlayerBossPrepReady = !this.isPlayerBossPrepReady;
    this.ctx.networkTransport.sendEvent({
      type: 'PLAYER_READY',
      senderNetId: this.ctx.networkTransport.getLocalPlayerId(),
      isReady: this.isPlayerBossPrepReady,
      timestamp: performance.now(),
    });
    // Sync count directly in case transport does not echo locally synchronously
    const totalPlayers = this.getConnectedPlayerCount();
    this.bossPrepReadyCount = Math.max(
      this.ctx.networkTransport.getReadyPlayerCount(),
      this.isPlayerBossPrepReady ? 1 : 0
    );

    if (
      this.bossStagingPhase === 'STAGING_PREP' &&
      this.bossPrepReadyCount >= totalPlayers &&
      this.ctx.networkTransport.isHost()
    ) {
      this.launchWave10BossIntro();
    } else if (this.bossStagingPhase === 'STAGING_PREP') {
      this.ctx.onEmitTelemetry();
    }
    return true;
  }

  public override onBossIntroCompleted(): void {
    this.isBossArena = true;
    this.isBossZoneTransitioning = false;
    this.bossStagingPhase = 'ACTIVE_COMBAT';
    this.bossClearTimeSec = 0;
    this.ctx.enemyManager.clearBossShockwaveEffect();
  }

  public syncVisibility(_state: GameState): void {
    // Survival spawns no PvP Repair Stations or Domination Control Points
  }

  public override canOpenSwapMenu(): boolean {
    // Permanent Principle 2:
    // Allowed strictly during Respawn Wait, Post-Respawn Invincibility,
    // Survival Wave Clear Intermission, and Wave 10 Boss 5-Minute Staging Prep.
    if (this.isBossZoneTransitioning || this.bossStagingPhase === 'WARNING_POPUP') {
      return false;
    }
    if (this.bossStagingPhase === 'STAGING_PREP') {
      return true;
    }
    if (super.canOpenSwapMenu()) return true;
    if (this.isBossArena) return false;
    return this.ctx.enemyManager.waveManager.waveState === 'WAVE_CLEAR_WAIT';
  }

  public updatePreCombat(
    dt: number,
    gameState: GameState,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    if (gameState !== 'PLAYING' && gameState !== 'SWAP_MENU') {
      return false;
    }

    // 1. Wave 10 Warning Popup countdown -> transitions to Mech Production Zone 5-minute Staging Prep
    if (this.bossStagingPhase === 'WARNING_POPUP') {
      this.bossWarningTimer = Math.max(0, this.bossWarningTimer - dt);
      if (this.bossWarningTimer <= 0) {
        this.enterBossArenaStaging();
      }
      return false;
    }

    // 2. Wave 10 5-minute Staging Prep timer (ticks during both PLAYING and SWAP_MENU)
    if (this.bossStagingPhase === 'STAGING_PREP') {
      this.bossPrepTimer = Math.max(0, this.bossPrepTimer - dt);
      const totalPlayers = this.getConnectedPlayerCount();
      if (
        this.ctx.networkTransport.isHost() &&
        (this.bossPrepTimer <= 0 || this.bossPrepReadyCount >= totalPlayers)
      ) {
        this.launchWave10BossIntro();
      }
      return false;
    }

    const waveManager = this.ctx.enemyManager.waveManager;
    this.maxWaveSurvived = Math.max(
      this.maxWaveSurvived,
      waveManager.currentWave
    );

    // Intercept Wave 9 completion (or Wave 10 transition) -> trigger Wave 10 Warning Popup immediately
    if (
      !this.isBossArena &&
      this.bossStagingPhase === 'NONE' &&
      ((waveManager.currentWave === 9 &&
        waveManager.waveState === 'WAVE_CLEAR_WAIT') ||
        waveManager.currentWave >= 10)
    ) {
      this.beginWave10WarningPopup();
      return false;
    }

    if (this.isRespawnWaiting) {
      this.respawnWaitTimer = Math.max(0, this.respawnWaitTimer - dt);
      if (this.respawnWaitTimer <= 0) {
        this.clearRespawnFlags();
        this.ctx.onCompletePlayerRespawn(this.getPlayerRespawnPosition());
        if (gameState === 'SWAP_MENU') {
          this.ctx.onRequestStateChange('PLAYING');
        }
      }
    } else if (
      !this.isBossArena &&
      gameState === 'SWAP_MENU' &&
      waveManager.waveState === 'WAVE_CLEAR_WAIT'
    ) {
      waveManager.update(
        dt,
        this.ctx.enemyManager,
        obstacles,
        this.ctx.playerMech.rootGroup.position
      );
      if (waveManager.currentWave >= 10) {
        this.beginWave10WarningPopup();
        return false;
      }
      if (this.getSurvivalPhase() === 'WAVE_PLAYING') {
        this.ctx.onRequestStateChange('PLAYING');
      }
    }

    return false;
  }

  public updateCombat(
    dt: number,
    isRespawnWaiting: boolean,
    obstacles: readonly ObstacleEntity[]
  ): void {
    if (
      this.isBossZoneTransitioning ||
      this.bossStagingPhase === 'WARNING_POPUP'
    ) {
      return;
    }

    // During Wave 10 5-minute Staging Prep, player can freely maneuver in the Mech Production Zone
    // while no boss or hostile reinforcements are spawned yet.
    if (this.bossStagingPhase === 'STAGING_PREP') {
      this.ctx.obstacleManager.updateContainerBeacons(dt, false);
      return;
    }

    if (this.isBossArena && this.bossStagingPhase === 'ACTIVE_COMBAT') {
      this.bossClearTimeSec += dt;
      this.ctx.enemyManager.updateBossArenaSystems(dt, obstacles);
      this.ctx.obstacleManager.updateContainerBeacons(
        dt,
        this.ctx.enemyManager.containerBeaconAlertTimer > 0
      );
    }

    const arenaLimit = this.ctx.getArenaLimit();

    // [Phase 97 Req 2] Pause new wave spawning while player is waiting to respawn,
    // but keep active PVE units updating so they transition into tactical PATROL instead of freezing!
    if (
      !isRespawnWaiting &&
      !this.isBossArena &&
      this.ctx.networkTransport.isHost()
    ) {
      this.ctx.enemyManager.updateSurvivalWave(
        dt,
        this.ctx.playerMech,
        obstacles
      );
      const waveManager = this.ctx.enemyManager.waveManager;
      if (
        (waveManager.currentWave === 9 &&
          waveManager.waveState === 'WAVE_CLEAR_WAIT') ||
        waveManager.currentWave >= 10
      ) {
        this.beginWave10WarningPopup();
        return;
      }
    }

    this.ctx.enemyManager.updateActiveUnits(
      dt,
      this.ctx.playerMech,
      arenaLimit,
      obstacles,
      this.ctx.particlePool,
      this.ctx.onCameraShake
    );
    this.ctx.enemyManager.updateOrbitalZones(
      dt,
      this.ctx.playerMech,
      this.ctx.particlePool,
      this.ctx.onCameraShake
    );

    CollisionSystem.resolveUnitSeparation(
      this.ctx.playerMech,
      this.ctx.enemyManager.enemies,
      arenaLimit,
      obstacles
    );
  }

  public evaluatePostCombat(): boolean {
    if (
      !this.isBossArena ||
      this.isBossZoneTransitioning ||
      this.bossStagingPhase !== 'ACTIVE_COMBAT'
    ) {
      return false;
    }

    const state = this.ctx.getGameState();
    if (state !== 'PLAYING' && state !== 'SWAP_MENU') {
      return false;
    }

    // Victory when AnnihilatorBoss and all container reinforcements are eliminated!
    if (
      this.ctx.enemyManager.enemies.length === 0 &&
      this.ctx.enemyManager.bossReinforcementQueue.length === 0
    ) {
      this.matchWinner = 'BLUE';
      this.ctx.input.resetTriggersAndKeys();
      this.ctx.onRequestStateChange('RESULT');
      this.ctx.onEmitTelemetry();
      return true;
    }

    return false;
  }

  public onPlayerDestroyed(): void {
    this.maxWaveSurvived = Math.max(
      this.maxWaveSurvived,
      this.ctx.enemyManager.waveManager.currentWave
    );

    if (this.lives <= 0) {
      this.matchWinner = 'RED';
      this.ctx.playerMech.rootGroup.visible = false;
      this.ctx.onRequestStateChange('RESULT');
    } else {
      this.lives -= 1;
      this.isRespawnWaiting = true;
      this.isTdmRespawnReady = false;
      this.respawnWaitTimer = SURVIVAL_RESPAWN_WAIT_SEC;
      this.ctx.playerMech.rootGroup.visible = false;
      this.ctx.input.resetTriggersAndKeys();
      this.ctx.onEmitTelemetry();
    }
  }

  public override skipWaitTimer(): boolean {
    if (this.bossStagingPhase === 'WARNING_POPUP') {
      return this.confirmWave10BossWarning();
    }

    if (this.bossStagingPhase === 'STAGING_PREP') {
      return this.togglePlayerBossPrepReady();
    }

    if (this.isBossZoneTransitioning) return false;

    if (this.isRespawnWaiting) {
      this.clearRespawnFlags();
      this.ctx.onCompletePlayerRespawn(this.getPlayerRespawnPosition());
      this.ctx.onEmitTelemetry();
      return true;
    }

    const waveManager = this.ctx.enemyManager.waveManager;
    if (!this.isBossArena && waveManager.waveState === 'WAVE_CLEAR_WAIT') {
      if (waveManager.currentWave + 1 >= 10) {
        this.beginWave10WarningPopup();
        return true;
      }

      waveManager.skipClearWaitTimer(
        this.ctx.enemyManager,
        this.ctx.obstacleManager.obstacles,
        this.ctx.playerMech.rootGroup.position
      );
      this.maxWaveSurvived = Math.max(
        this.maxWaveSurvived,
        waveManager.currentWave
      );
      this.ctx.onEmitTelemetry();
      return true;
    }

    return false;
  }

  public getPlayerSpawnPosition(): THREE.Vector3 {
    return this.isBossArena ? _bossArenaPlayerSpawnPos : _survivalSpawnPos;
  }

  /**
   * [Phase 84 Requirement 5] Uses Dynamic Safe-Zone Spawn (`findSafeSpawnPoint`) instead of in-place respawn.
   */
  public getPlayerRespawnPosition(): THREE.Vector3 {
    return this.ctx.enemyManager
      .findSafeSpawnPoint(
        'blue',
        this.ctx.playerMech,
        this.ctx.obstacleManager.obstacles,
        0
      )
      .clone();
  }

  public getTelemetry(activeEnemyCount: number): ModeTelemetrySnapshot {
    const waveManager = this.ctx.enemyManager.waveManager;
    const boss = this.ctx.enemyManager.getActiveBoss();
    const remainingEnemies =
      this.bossStagingPhase === 'STAGING_PREP'
        ? 0
        : this.isBossArena
        ? activeEnemyCount + this.ctx.enemyManager.bossReinforcementQueue.length
        : waveManager.getRemainingWaveEnemies(activeEnemyCount);
    const totalPlayers = this.getConnectedPlayerCount();

    return {
      tdmTimeRemaining: PVP_MATCH_DURATION_SEC,
      tdmTargetScore: 40,
      tdmWinner: this.matchWinner,
      isRespawnWaiting: this.isRespawnWaiting,
      isTdmRespawnReady: false,
      respawnWaitTimer: Number(this.respawnWaitTimer.toFixed(1)),
      currentWave: this.isBossArena ? 10 : waveManager.currentWave,
      maxWaveSurvived: this.maxWaveSurvived,
      waveState: this.isBossArena ? 'WAVE_PLAYING' : waveManager.waveState,
      survivalPhase: this.getSurvivalPhase(),
      survivalDifficulty: this.difficulty,
      survivalLives: this.lives,
      survivalMaxLives: this.maxLives,
      waveIntermissionTimer: Number(waveManager.intermissionTimer.toFixed(1)),
      waveRemainingEnemies: remainingEnemies,
      waveTotalQuota:
        this.bossStagingPhase === 'STAGING_PREP'
          ? 0
          : this.isBossArena
          ? Math.max(1, remainingEnemies)
          : waveManager.totalWaveQuota,
      dominationZones: EMPTY_DOMINATION_SNAPSHOTS,
      isDominationLockdown: false,
      dominationLockdownBannerTimer: 0,
      isBossArena: this.isBossArena,
      isBossZoneTransitioning: this.isBossZoneTransitioning,
      bossActive: boss !== null,
      bossCallsign: boss ? boss.callsign : 'ANNIHILATOR',
      bossHp: boss ? Math.max(0, Math.ceil(boss.hp)) : 0,
      bossMaxHp: boss ? boss.maxHp : 0,
      bossAlertBannerType: this.ctx.enemyManager.bossAlertBannerType,
      bossClearTimeSec: Number(this.bossClearTimeSec.toFixed(1)),
      bossStagingPhase: this.bossStagingPhase,
      bossWarningTimer: Number(this.bossWarningTimer.toFixed(1)),
      bossPrepTimer: Math.max(0, Math.ceil(this.bossPrepTimer)),
      bossPrepReadyCount: this.bossPrepReadyCount,
      bossPrepTotalPlayers: totalPlayers,
      isPlayerBossPrepReady: this.isPlayerBossPrepReady,
    };
  }

  public dispose(): void {
    if (this.unsubscribeNetEvents) {
      this.unsubscribeNetEvents();
      this.unsubscribeNetEvents = null;
    }
    this.ctx.networkTransport.resetReadyStates();
    this.ctx.onSetBossArenaGround(false);
    this.ctx.enemyManager.isBossArenaActive = false;
    this.ctx.enemyManager.bossReinforcementQueue.length = 0;
    this.ctx.enemyManager.waveManager.reset();
    this.ctx.enemyManager.botObjectiveStrategy = null;
  }
}
