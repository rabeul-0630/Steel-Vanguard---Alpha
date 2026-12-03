/**
 * @file BossBattleMode.ts
 * @description [Phase 84 Requirement 3] Dedicated PVE Boss Battle Mode Controller (`BossBattleMode`):
 * - Extends `SurvivalMode` under the Phase 77-2 modular architecture (`modeKey = 'boss'`).
 * - Skips normal waves 1~9 and immediately deploys the player into the dedicated Boss Arena
 *   '메카 생산지대 (MECH PRODUCTION ZONE)' (`isBossArena = true`).
 * - Spawns `AnnihilatorBoss` (`ANNIHILATOR`) with 75% / 50% / 25% HP perimeter Deployment Container reinforcements.
 * - Uses Dynamic Safe-Zone Spawn (`findSafeSpawnPoint`) on player respawn.
 * - Tracks Clear Time (`bossClearTimeSec`) and transitions to `RESULT` (`작전 완료`) upon defeating `ANNIHILATOR` and all reinforcements.
 */

import * as THREE from 'three';
import type { SurvivalDifficulty } from '../config/SceneConfig';
import { ActiveModeKey, GameModeContext } from './BaseGameMode';
import { SurvivalMode } from './SurvivalMode';

const _bossBattlePlayerSpawn = new THREE.Vector3(0, 0, 56);

export class BossBattleMode extends SurvivalMode {
  public override readonly modeKey: ActiveModeKey = 'boss';

  constructor(
    ctx: GameModeContext,
    initialDifficulty: SurvivalDifficulty = 'normal'
  ) {
    super(ctx, initialDifficulty);
    this.isBossArena = true;
    this.maxWaveSurvived = 10;
  }

  public override init(): void {
    this.isBossArena = true;
    super.init();
    this.ctx.onSetBossArenaGround(true);
  }

  public override resetState(): void {
    super.resetState();
    this.isBossArena = true;
    this.isBossZoneTransitioning = false;
    this.bossStagingPhase = 'ACTIVE_COMBAT';
    this.maxWaveSurvived = 10;
    this.bossClearTimeSec = 0;
  }

  public override prepareField(): void {
    this.resetState();
    this.ctx.onSetBossArenaGround(true);
    if (!this.ctx.obstacleManager.getIsBossArena()) {
      this.ctx.obstacleManager.generateObstacles(
        this.ctx.obstacleManager.getMapType(),
        'survival',
        true
      );
    }
  }

  public override startMatch(): void {
    this.resetState();
    this.ctx.onSetBossArenaGround(true);
    if (!this.ctx.obstacleManager.getIsBossArena()) {
      this.ctx.obstacleManager.generateObstacles(
        this.ctx.obstacleManager.getMapType(),
        'survival',
        true
      );
    }

    this.ctx.playerMech.setTeam('blue');
    this.ctx.enemyManager.setPlayerTeam('blue');
    const connectedPlayers = this.getConnectedPlayerCount();
    this.ctx.enemyManager.setHumanPlayersCount(connectedPlayers, 0);
    this.ctx.enemyManager.resetAll(
      this.ctx.obstacleManager.obstacles,
      'survival',
      false,
      this.ctx.playerMech
    );
    if (this.ctx.networkTransport.isHost()) {
      this.ctx.enemyManager.spawnAnnihilatorBoss(
        this.ctx.obstacleManager.obstacles,
        connectedPlayers
      );
    }
  }

  public override getPlayerSpawnPosition(): THREE.Vector3 {
    return _bossBattlePlayerSpawn;
  }
}
