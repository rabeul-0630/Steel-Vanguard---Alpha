/**
 * @file DominationMode.ts
 * @description [Phase 77-2] Domination (거점 점령전) Dedicated Mode Controller:
 * - Extends `TdmMode` PvP combat foundation while exclusively owning `DominationManager`
 *   (A/B/C control points, 3D beacons, 12s holding ticks, 5m/30pt Outer Sector Lockdown & 4s banner).
 * - Enforces strict `6v6` / `7v7` squad size restriction and `60`-point target score.
 * - Injects `DominationObjectiveStrategy` (Strategy pattern) so bots spread across A/B/C before lockdown
 *   and converge on Center Sector [B] after lockdown — without mode string branching inside `TdmBot`.
 * - Completely disposes `DominationManager` & `RepairStationManager` when leaving Domination mode.
 */

import * as THREE from 'three';
import { PvpSubMode, TeamId } from '../config/SceneConfig';
import type { Enemy } from '../entities/enemies/Enemy';
import type { ObstacleEntity } from '../world/ObstacleManager';
import {
  DominationManager,
  DominationScoreCallbacks,
  DominationZoneEntity,
  DominationZoneId,
  DOMINATION_TARGET_SCORE,
} from '../world/DominationManager';
import type { GameState } from '../ui/CombatHudOverlay';
import {
  ActiveModeKey,
  BotObjectiveResult,
  BotObjectiveStrategy,
  EMPTY_DOMINATION_SNAPSHOTS,
  EMPTY_DOMINATION_ZONES,
  GameModeContext,
  ModeTelemetrySnapshot,
  PVP_MATCH_DURATION_SEC,
} from './BaseGameMode';
import { TdmMode } from './TdmMode';

/**
 * [Phase 77-2 Req 2] Injected Domination AI Strategy:
 * - Pre-Lockdown: Distributes allied bots across neutral/hostile/contested points A, B, C.
 * - Post-Lockdown: Directs all bots to storm & hold Center Sector [B].
 * Uses caller-provided `outTargetPos` with zero per-tick allocations.
 */
class DominationObjectiveStrategy implements BotObjectiveStrategy {
  private readonly getDomManager: () => DominationManager | null;

  constructor(getDomManager: () => DominationManager | null) {
    this.getDomManager = getDomManager;
  }

  public resolveObjective(
    botUid: number,
    botTeam: TeamId,
    botX: number,
    botZ: number,
    currentZoneId: DominationZoneId | null,
    allBots: readonly Enemy[],
    outTargetPos: THREE.Vector3
  ): BotObjectiveResult {
    const domManager = this.getDomManager();
    if (!domManager || domManager.zones.length === 0) {
      return { hasObjective: false, prioritizeEntry: false, zoneId: null };
    }

    const zones = domManager.zones;
    let chosenZone = zones[0];

    if (domManager.isLockdownActive) {
      const zoneB = domManager.getZoneById('B');
      if (zoneB) {
        chosenZone = zoneB;
      }
    } else {
      const preferredIdx = botUid % zones.length;
      let bestScore = -Infinity;

      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (z.isLocked) continue;

        const isOwnedByMe = z.owner === botTeam;
        const isNeutral = z.owner === 'neutral';
        let score = 0;

        if (z.isContested) {
          score += 75;
        } else if (isNeutral) {
          score += 65;
        } else if (!isOwnedByMe) {
          score += 58;
        } else {
          score += 12;
        }

        if (i === preferredIdx) {
          score += 14;
        }

        // Distribute team across zones rather than clumping all units on a single point
        let alliesAssigned = 0;
        for (let b = 0; b < allBots.length; b++) {
          const ally = allBots[b];
          if (ally.isDead || ally.uid === botUid || ally.team !== botTeam) {
            continue;
          }
          if (
            'targetDominationZoneId' in ally &&
            ally.targetDominationZoneId === z.id
          ) {
            alliesAssigned++;
          }
        }
        score -= alliesAssigned * 24;

        const dist = Math.hypot(z.x - botX, z.z - botZ);
        score -= dist * 0.22;

        if (currentZoneId === z.id && (!isOwnedByMe || z.isContested)) {
          score += 12;
        }

        if (score > bestScore) {
          bestScore = score;
          chosenZone = z;
        }
      }
    }

    const prioritizeEntry =
      !chosenZone.isLocked &&
      (chosenZone.owner !== botTeam || chosenZone.isContested);

    // Deterministic stand-off slot inside the 8.5m capture ring (outside central 1.7m plinth)
    const slotAngle = ((botUid * 137.5) * Math.PI) / 180;
    const slotRadius = 2.6 + (botUid % 4) * 0.85;
    outTargetPos.set(
      chosenZone.x + Math.cos(slotAngle) * slotRadius,
      0,
      chosenZone.z + Math.sin(slotAngle) * slotRadius
    );

    return {
      hasObjective: true,
      prioritizeEntry,
      zoneId: chosenZone.id,
    };
  }
}

export class DominationMode extends TdmMode {
  public override readonly modeKey: ActiveModeKey = 'domination';
  public override readonly pvpSubMode: PvpSubMode = 'domination';
  protected override readonly targetScore: number = DOMINATION_TARGET_SCORE;

  private dominationManager: DominationManager | null = null;
  private readonly dominationStrategy: DominationObjectiveStrategy;

  private readonly dominationCallbacks: DominationScoreCallbacks = {
    onZoneCaptured: (_zoneId, team, capturerCallsigns) => {
      if (team === 'blue') {
        this.ctx.enemyManager.blueTeamScore += 1;
      } else {
        this.ctx.enemyManager.redTeamScore += 1;
      }
      this.ctx.enemyManager.combatStats.recordZoneCaptures(
        team,
        capturerCallsigns
      );
      this.ctx.onEmitTelemetry();
    },
    onHoldingScoreTick: (bluePoints, redPoints) => {
      this.ctx.enemyManager.blueTeamScore += bluePoints;
      this.ctx.enemyManager.redTeamScore += redPoints;
      this.ctx.onEmitTelemetry();
    },
    onLockdownTriggered: () => {
      this.ctx.cameraRig.triggerShake(0.32, 0.35);
      this.ctx.onEmitTelemetry();
    },
  };

  constructor(ctx: GameModeContext) {
    super(ctx);
    this.dominationStrategy = new DominationObjectiveStrategy(
      () => this.dominationManager
    );
  }

  private ensureDominationZonesInitialized(): void {
    if (!this.dominationManager) {
      this.dominationManager = new DominationManager(
        this.ctx.scene,
        this.ctx.arenaSize
      );
    }
    this.ctx.enemyManager.dominationManager = this.dominationManager;
  }

  public override init(): void {
    super.init();
    const state = this.ctx.getGameState();
    if (
      state === 'FACTION_SELECT' ||
      state === 'PRE_MATCH' ||
      state === 'COUNTDOWN' ||
      state === 'PLAYING' ||
      state === 'PAUSED' ||
      state === 'RESULT'
    ) {
      this.ensureDominationZonesInitialized();
    } else {
      this.ctx.enemyManager.dominationManager = this.dominationManager;
    }
    this.ctx.enemyManager.pvpSubMode = 'domination';
    this.ctx.enemyManager.botObjectiveStrategy = this.dominationStrategy;

    // Enforce 6v6 / 7v7 restriction immediately when entering Domination
    const validatedSize = this.validateTeamSize(this.ctx.enemyManager.tdmTeamSize);
    if (this.ctx.enemyManager.tdmTeamSize !== validatedSize) {
      this.ctx.enemyManager.setTdmTeamSize(validatedSize);
      this.ctx.enemyManager.setPlayerTeam(this.ctx.getPlayerTeam());
    }

    this.syncVisibility(state);
  }

  public override prepareField(): void {
    this.ensureDominationZonesInitialized();
    super.prepareField();
  }

  public override startMatch(): void {
    this.ensureDominationZonesInitialized();
    super.startMatch();
  }

  public override resetState(): void {
    super.resetState();
    this.dominationManager?.resetAll();
  }

  public override cleanupScene(): void {
    this.ctx.enemyManager.dominationManager = null;
    if (this.dominationManager) {
      this.dominationManager.dispose();
      this.dominationManager = null;
    }
    super.cleanupScene();
  }

  public override syncVisibility(state: GameState): void {
    super.syncVisibility(state);
    if (!this.dominationManager) return;
    const isFieldVisibleState =
      state === 'PRE_MATCH' ||
      state === 'COUNTDOWN' ||
      state === 'PLAYING' ||
      state === 'PAUSED' ||
      state === 'RESULT';
    this.dominationManager.setVisible(isFieldVisibleState);
  }

  public override updateCombat(
    dt: number,
    isRespawnWaiting: boolean,
    obstacles: readonly ObstacleEntity[]
  ): void {
    super.updateCombat(dt, isRespawnWaiting, obstacles);

    if (!this.dominationManager) return;
    const playerAliveAndVisible =
      !isRespawnWaiting &&
      this.ctx.playerMech.hp > 0 &&
      this.ctx.playerMech.rootGroup.visible;

    this.dominationManager.update(
      dt,
      this.ctx.playerMech,
      playerAliveAndVisible,
      this.ctx.enemyManager.enemies,
      PVP_MATCH_DURATION_SEC - this.matchTimeRemaining,
      this.ctx.enemyManager.blueTeamScore,
      this.ctx.enemyManager.redTeamScore,
      this.dominationCallbacks,
      this.ctx.particlePool
    );
  }

  public override validateTeamSize(size: number): number {
    // [Phase 77 Requirement 1] Domination strictly allows 6v6 or 7v7 only
    return size === 7 ? 7 : 6;
  }

  public override getMinimapDominationZones(): readonly DominationZoneEntity[] {
    return this.dominationManager
      ? this.dominationManager.zones
      : EMPTY_DOMINATION_ZONES;
  }

  public override getTelemetry(activeEnemyCount: number): ModeTelemetrySnapshot {
    const base = super.getTelemetry(activeEnemyCount);
    return {
      ...base,
      tdmTargetScore: DOMINATION_TARGET_SCORE,
      dominationZones: this.dominationManager
        ? this.dominationManager.getZoneSnapshots()
        : EMPTY_DOMINATION_SNAPSHOTS,
      isDominationLockdown: this.dominationManager
        ? this.dominationManager.isLockdownActive
        : false,
      dominationLockdownBannerTimer: this.dominationManager
        ? Number(this.dominationManager.lockdownBannerTimer.toFixed(1))
        : 0,
    };
  }

  public override dispose(): void {
    this.ctx.enemyManager.dominationManager = null;
    if (this.dominationManager) {
      this.dominationManager.dispose();
      this.dominationManager = null;
    }
    super.dispose();
  }
}
