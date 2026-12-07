/**
 * @file DominationAssaultMode.ts
 * @description [Phase 100-B] Domination: Assault (도미네이션 - 어썰트) Dedicated Mode Controller:
 * - Extends `TdmMode` PvP foundation cleanly without modifying `TdmMode`, `DominationMode`,
 *   `CoreMech`, `Enemy`, or `WeaponConfig`.
 * - Deploys 2 Command Bases (`CommandBase`, 20,000 HP, 75% mech damage reduction),
 *   6 individually destructible Base Defense Turrets (`BaseDefenseTurret`, 1,200 HP, 40s repair,
 *   power-slot gated 0/1/2+ plants), and 3 Power Plants (`PowerPlantNode` A/B/C, 6.0s capture).
 * - Runs the 4-Tier Siege & Battlefield Support escalation:
 *   - Tier 0: Offline
 *   - Tier 1 (1 plant): Every 6.0s high-arc siege shell (250 DMG, 100% siege damage)
 *   - Tier 2 (2 plants): Every 5.0s twin heavy siege barrage (550 DMG) + every 16.0s 3 vertical
 *     artillery strikes (55 DMG, 4.2m radius, 1.0s warning ring, zero friendly fire)
 *   - Tier 3 (3 plants): Immediate 15.0s Overcharge (locks A/B/C, +25% attacker thruster recovery)
 *     -> colossal vertical orbital siege beam (4,500 DMG) -> 3.0s cooldown -> neutral reset & unlock.
 * - Reuses shared Geometry/Material pools for all siege/turret/orbital/artillery VFX and disposes
 *   every structure and pool cleanly on `cleanupScene()` and `dispose()`.
 */

import * as THREE from 'three';
import { PvpSubMode, TeamId } from '../config/SceneConfig';
import {
  AssaultHitscanResult,
  CollisionSystem,
} from '../core/CollisionSystem';
import type { Enemy } from '../entities/enemies/Enemy';
import type { ObstacleEntity } from '../world/ObstacleManager';
import {
  DominationZoneId,
  getDominationZoneCoordinates,
} from '../world/DominationManager';
import {
  AssaultFaction,
  AssaultPowerTier,
  BaseDefenseTurret,
  CommandBase,
  PowerPlantNode,
  PowerPlantNodeId,
  PowerPlantOwner,
  disposeAssaultSharedAssets,
} from '../entities/assault';
import type { GameState } from '../ui/CombatHudOverlay';
import {
  ActiveModeKey,
  AssaultBaseSnapshot,
  AssaultMinimapSnapshot,
  AssaultPowerPlantSnapshot,
  AssaultTelemetrySnapshot,
  AssaultTurretSnapshot,
  BotObjectiveResult,
  BotObjectiveStrategy,
  BotStructureTargetResult,
  EMPTY_DOMINATION_SNAPSHOTS,
  GameModeContext,
  ModeTelemetrySnapshot,
  PVP_MATCH_DURATION_SEC,
} from './BaseGameMode';
import { TdmMode } from './TdmMode';
import { AssaultIntroSequence } from './AssaultIntroSequence';

// ============================================================================
// Constants & Tuning Specs (Phase 100-B)
// ============================================================================
const COMMAND_BASE_MAX_HP = 20000;
const COMMAND_BASE_OFFSET_RATIO = 0.25; // ±75m on 300m map (ahead of ±92m rear spawns)
const PLAYER_SPAWN_OFFSET_RATIO = 0.3133; // ±94m safely behind CommandBase

const POWER_PLANT_CAPTURE_SOLO_SEC = 6.0;
const POWER_PLANT_CAPTURE_RATE_PER_SEC = 100 / POWER_PLANT_CAPTURE_SOLO_SEC;

const TURRET_FIRE_RATE = 3.5; // shots/sec
const TURRET_FIRE_INTERVAL = 1 / TURRET_FIRE_RATE;
const TURRET_SHOT_DAMAGE = 18;
const TURRET_SHOT_SPEED = 160.0;
const TURRET_SHOT_MAX_DIST = 34.0;

const SIEGE_TIER1_INTERVAL_SEC = 6.0;
const SIEGE_TIER1_DAMAGE = 250;

const SIEGE_TIER2_INTERVAL_SEC = 5.0;
const SIEGE_TIER2_DAMAGE = 550;

const ARTILLERY_INTERVAL_SEC = 16.0;
const ARTILLERY_STRIKE_COUNT = 3;
const ARTILLERY_WARNING_SEC = 1.0;
const ARTILLERY_BLAST_RADIUS = 4.2;
const ARTILLERY_BLAST_DAMAGE = 55;

const OVERCHARGE_DURATION_SEC = 15.0;
const OVERCHARGE_COOLDOWN_SEC = 3.0;
const OVERCHARGE_BEAM_DAMAGE = 4500;
const OVERCHARGE_THRUSTER_BONUS_PER_SEC = 7.0; // +25% of base 28/s thruster recovery

const BASE_ALERT_DURATION_SEC = 4.5;
const CAPTURE_PULSE_DURATION_SEC = 0.9;

const SQRT1_2 = Math.SQRT1_2;

// Pre-allocated scratch helpers (Zero GC inside 60fps loop)
const _scratchVecA = new THREE.Vector3();
const _scratchVecB = new THREE.Vector3();
const _scratchVecC = new THREE.Vector3();
const _scratchDir = new THREE.Vector3();
const _scratchRay = new THREE.Ray();
const _scratchBoxHit = new THREE.Vector3();
const _scratchMuzzle = new THREE.Vector3();
const _scratchTarget = new THREE.Vector3();
const _scratchSpawnPos = new THREE.Vector3();
const _capturerCallsignsScratch: string[] = [];

// ============================================================================
// Shared Combat VFX Geometries & Materials (Zero Leak, 60fps Reusable)
// ============================================================================
interface AssaultCombatVfxAssets {
  siegeShellGeo: THREE.SphereGeometry;
  siegeTrailGeo: THREE.ConeGeometry;
  turretTracerGeo: THREE.BoxGeometry;
  ringWarningOuterGeo: THREE.RingGeometry;
  ringWarningFillGeo: THREE.CircleGeometry;
  artilleryShellGeo: THREE.CylinderGeometry;
  orbitalCoreGeo: THREE.CylinderGeometry;
  orbitalSheathGeo: THREE.CylinderGeometry;
  shockwaveRingGeo: THREE.RingGeometry;
  captureOrbGeo: THREE.SphereGeometry;
  corpSiegeMat: THREE.MeshBasicMaterial;
  mercSiegeMat: THREE.MeshBasicMaterial;
  corpTurretMat: THREE.MeshBasicMaterial;
  mercTurretMat: THREE.MeshBasicMaterial;
  artilleryShellMat: THREE.MeshBasicMaterial;
}

let sharedCombatVfx: AssaultCombatVfxAssets | null = null;

function getAssaultCombatVfxAssets(): AssaultCombatVfxAssets {
  if (sharedCombatVfx) return sharedCombatVfx;

  const siegeShellGeo = new THREE.SphereGeometry(0.62, 10, 8);
  const siegeTrailGeo = new THREE.ConeGeometry(0.42, 3.2, 8);
  siegeTrailGeo.rotateX(Math.PI * 0.5);

  const turretTracerGeo = new THREE.BoxGeometry(0.14, 0.14, 1.55);

  const ringWarningOuterGeo = new THREE.RingGeometry(
    ARTILLERY_BLAST_RADIUS - 0.34,
    ARTILLERY_BLAST_RADIUS,
    36
  );
  ringWarningOuterGeo.rotateX(-Math.PI * 0.5);

  const ringWarningFillGeo = new THREE.CircleGeometry(
    ARTILLERY_BLAST_RADIUS,
    36
  );
  ringWarningFillGeo.rotateX(-Math.PI * 0.5);

  const artilleryShellGeo = new THREE.CylinderGeometry(0.18, 0.34, 4.6, 8);

  const orbitalCoreGeo = new THREE.CylinderGeometry(1.7, 2.1, 88, 18, 1, true);
  orbitalCoreGeo.translate(0, 44, 0);

  const orbitalSheathGeo = new THREE.CylinderGeometry(3.8, 4.6, 88, 18, 1, true);
  orbitalSheathGeo.translate(0, 44, 0);

  const shockwaveRingGeo = new THREE.RingGeometry(0.75, 1.0, 40);
  shockwaveRingGeo.rotateX(-Math.PI * 0.5);

  const captureOrbGeo = new THREE.SphereGeometry(0.85, 12, 10);

  const corpSiegeMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.96,
  });
  const mercSiegeMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.96,
  });
  const corpTurretMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
  });
  const mercTurretMat = new THREE.MeshBasicMaterial({
    color: 0xfdba74,
  });
  const artilleryShellMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.95,
  });

  sharedCombatVfx = {
    siegeShellGeo,
    siegeTrailGeo,
    turretTracerGeo,
    ringWarningOuterGeo,
    ringWarningFillGeo,
    artilleryShellGeo,
    orbitalCoreGeo,
    orbitalSheathGeo,
    shockwaveRingGeo,
    captureOrbGeo,
    corpSiegeMat,
    mercSiegeMat,
    corpTurretMat,
    mercTurretMat,
    artilleryShellMat,
  };
  return sharedCombatVfx;
}

function disposeAssaultCombatVfxAssets(): void {
  if (!sharedCombatVfx) return;
  sharedCombatVfx.siegeShellGeo.dispose();
  sharedCombatVfx.siegeTrailGeo.dispose();
  sharedCombatVfx.turretTracerGeo.dispose();
  sharedCombatVfx.ringWarningOuterGeo.dispose();
  sharedCombatVfx.ringWarningFillGeo.dispose();
  sharedCombatVfx.artilleryShellGeo.dispose();
  sharedCombatVfx.orbitalCoreGeo.dispose();
  sharedCombatVfx.orbitalSheathGeo.dispose();
  sharedCombatVfx.shockwaveRingGeo.dispose();
  sharedCombatVfx.captureOrbGeo.dispose();
  sharedCombatVfx.corpSiegeMat.dispose();
  sharedCombatVfx.mercSiegeMat.dispose();
  sharedCombatVfx.corpTurretMat.dispose();
  sharedCombatVfx.mercTurretMat.dispose();
  sharedCombatVfx.artilleryShellMat.dispose();
  sharedCombatVfx = null;
}

// ============================================================================
// Internal Runtime Entity Structures
// ============================================================================
interface PowerPlantRuntime {
  readonly id: PowerPlantNodeId;
  readonly x: number;
  readonly z: number;
  readonly node: PowerPlantNode;
  owner: PowerPlantOwner;
  captureProgress: number; // -100 (mercenary) .. 0 .. +100 (corporate)
  isContested: boolean;
  isLocked: boolean;
}

interface TurretRuntime {
  readonly slotIndex: 0 | 1 | 2;
  readonly faction: AssaultFaction;
  readonly team: TeamId;
  readonly x: number;
  readonly z: number;
  readonly turret: BaseDefenseTurret;
  fireCooldown: number;
}

interface PooledSiegeShell {
  active: boolean;
  attackerFaction: AssaultFaction;
  targetFaction: AssaultFaction;
  damage: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  elapsed: number;
  duration: number;
  arcHeight: number;
  group: THREE.Group;
  headMesh: THREE.Mesh;
  trailMesh: THREE.Mesh;
}

interface PooledTurretBolt {
  active: boolean;
  shooterTeam: TeamId;
  shooterCallsign: string;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  traveled: number;
  mesh: THREE.Mesh;
}

interface PooledArtilleryStrike {
  active: boolean;
  attackerTeam: TeamId;
  attackerFaction: AssaultFaction;
  targetX: number;
  targetZ: number;
  elapsed: number;
  impacted: boolean;
  group: THREE.Group;
  outerRing: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  fillDisk: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  shellMesh: THREE.Mesh;
  blastRing: THREE.Mesh;
  blastRingMat: THREE.MeshBasicMaterial;
}

interface ActiveOrbitalBeam {
  active: boolean;
  elapsed: number;
  duration: number;
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  sheathMesh: THREE.Mesh;
  sheathMat: THREE.MeshBasicMaterial;
  rings: THREE.Mesh[];
  ringMats: THREE.MeshBasicMaterial[];
}

interface PooledCapturePulse {
  readonly plantId: PowerPlantNodeId;
  readonly targetFaction: AssaultFaction;
  readonly curve: THREE.QuadraticBezierCurve3;
  readonly outerGeo: THREE.TubeGeometry;
  readonly innerGeo: THREE.TubeGeometry;
  readonly outerMat: THREE.MeshBasicMaterial;
  readonly innerMat: THREE.MeshBasicMaterial;
  readonly orbMat: THREE.MeshBasicMaterial;
  readonly outerTube: THREE.Mesh;
  readonly innerTube: THREE.Mesh;
  readonly orbMesh: THREE.Mesh;
  active: boolean;
  elapsed: number;
}

function teamToFaction(team: TeamId): AssaultFaction {
  return team === 'blue' ? 'corporate' : 'mercenary';
}

function factionToTeam(faction: AssaultFaction): TeamId {
  return faction === 'corporate' ? 'blue' : 'red';
}

// ============================================================================
// Phase 100-B Basic Bot Objective Strategy (Roam & Capture Power Plants A/B/C)
// ============================================================================
class AssaultObjectiveStrategy implements BotObjectiveStrategy {
  private readonly getPlants: () => readonly PowerPlantRuntime[];
  private readonly getTurrets: () => readonly TurretRuntime[];
  private readonly getEnemyBase: (team: TeamId) => CommandBase | null;

  constructor(
    getPlants: () => readonly PowerPlantRuntime[],
    getTurrets: () => readonly TurretRuntime[],
    getEnemyBase: (team: TeamId) => CommandBase | null
  ) {
    this.getPlants = getPlants;
    this.getTurrets = getTurrets;
    this.getEnemyBase = getEnemyBase;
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
    const plants = this.getPlants();
    if (plants.length === 0) {
      return { hasObjective: false, prioritizeEntry: false, zoneId: null };
    }

    const myFaction = teamToFaction(botTeam);
    let chosen: PowerPlantRuntime | null = null;
    let bestScore = -Infinity;
    const preferredIdx = botUid % plants.length;

    for (let i = 0; i < plants.length; i++) {
      const p = plants[i];
      if (p.isLocked) continue;

      const isOwnedByMe = p.owner === myFaction;
      const isNeutral = p.owner === 'neutral';
      let score = 0;

      if (p.isContested) {
        score += 78;
      } else if (isNeutral) {
        score += 68;
      } else if (!isOwnedByMe) {
        score += 62;
      } else {
        score += 14;
      }

      if (i === preferredIdx) {
        score += 14;
      }

      let alliesAssigned = 0;
      for (let b = 0; b < allBots.length; b++) {
        const ally = allBots[b];
        if (ally.isDead || ally.uid === botUid || ally.team !== botTeam) {
          continue;
        }
        if (
          'targetDominationZoneId' in ally &&
          ally.targetDominationZoneId === p.id
        ) {
          alliesAssigned++;
        }
      }
      score -= alliesAssigned * 22;

      const dist = Math.hypot(p.x - botX, p.z - botZ);
      score -= dist * 0.2;

      if (currentZoneId === p.id && (!isOwnedByMe || p.isContested)) {
        score += 12;
      }

      if (score > bestScore) {
        bestScore = score;
        chosen = p;
      }
    }

    // All 3 plants locked during Overcharge: rally forward toward enemy CommandBase perimeter
    if (!chosen) {
      const enemyBase = this.getEnemyBase(botTeam);
      if (enemyBase && !enemyBase.isDestroyed) {
        const enemyBasePos = enemyBase.group.position;
        const angle = ((botUid * 137.5) * Math.PI) / 180;
        const standoff = 18.0 + (botUid % 3) * 4.0;
        outTargetPos.set(
          enemyBasePos.x + Math.cos(angle) * standoff,
          0,
          enemyBasePos.z + Math.sin(angle) * standoff
        );
        return {
          hasObjective: true,
          prioritizeEntry: false,
          zoneId: 'B',
        };
      }
      return { hasObjective: false, prioritizeEntry: false, zoneId: null };
    }

    const prioritizeEntry =
      !chosen.isLocked && (chosen.owner !== myFaction || chosen.isContested);

    // Deterministic stand-off slot inside 9.5m capture ring, safely outside coreCollisionRadius (2.4m) + 1.6m margin
    const slotAngle = ((botUid * 137.5) * Math.PI) / 180;
    const slotRadius = 4.9 + (botUid % 4) * 1.05;
    outTargetPos.set(
      chosen.x + Math.cos(slotAngle) * slotRadius,
      0,
      chosen.z + Math.sin(slotAngle) * slotRadius
    );

    return {
      hasObjective: true,
      prioritizeEntry,
      zoneId: chosen.id,
    };
  }

  /**
   * Resolves opposing ACTIVE Base Defense Turrets or opposing Command Base as valid combat aim/fire targets
   * when no opposing mech is prioritized in view, ensuring upper-body aiming & firing track structures accurately.
   */
  public resolveStructureCombatTarget(
    botTeam: TeamId,
    botX: number,
    botZ: number,
    maxRange: number,
    outTargetPos: THREE.Vector3
  ): BotStructureTargetResult | null {
    let bestDist = Infinity;
    let bestX = 0;
    let bestZ = 0;
    let bestKind: 'turret' | 'base' = 'turret';
    let found = false;

    const turrets = this.getTurrets();
    for (let i = 0; i < turrets.length; i++) {
      const tr = turrets[i];
      if (tr.team === botTeam || tr.turret.state !== 'ACTIVE') continue;
      const centerDist = Math.hypot(tr.x - botX, tr.z - botZ);
      const effDist = Math.max(0.5, centerDist - tr.turret.hitRadius);
      if (effDist <= maxRange && effDist < bestDist) {
        bestDist = effDist;
        bestX = tr.x;
        bestZ = tr.z;
        bestKind = 'turret';
        found = true;
      }
    }

    const enemyBase = this.getEnemyBase(botTeam);
    if (enemyBase && !enemyBase.isDestroyed) {
      const bx = enemyBase.group.position.x;
      const bz = enemyBase.group.position.z;
      const centerDist = Math.hypot(bx - botX, bz - botZ);
      const effDist = Math.max(0.5, centerDist - enemyBase.baseRadius);
      // Prioritize closer active defense turret if both are in range; otherwise engage Command Base
      if (effDist <= maxRange && (!found || effDist + 3.5 < bestDist)) {
        bestDist = effDist;
        bestX = bx;
        bestZ = bz;
        bestKind = 'base';
        found = true;
      }
    }

    if (!found) return null;
    outTargetPos.set(bestX, 0, bestZ);
    return { distance: bestDist, kind: bestKind };
  }

  /**
   * Adds +1.6m steering avoidance margin around Power Plant cores (2.4m + 1.6m + unit radius)
   * so moving units curve cleanly around central pillars without snagging or wall-grinding.
   */
  public applyModeAvoidance(
    botX: number,
    botZ: number,
    moveDir: THREE.Vector3
  ): void {
    const plants = this.getPlants();
    for (let i = 0; i < plants.length; i++) {
      const p = plants[i];
      const dx = botX - p.x;
      const dz = botZ - p.z;
      const distSq = dx * dx + dz * dz;
      const hardAvoidRadius = p.node.coreCollisionRadius + 1.6 + 1.15; // 5.15m
      const softAvoidRadius = hardAvoidRadius + 1.35; // 6.50m smooth steering envelope
      if (distSq >= softAvoidRadius * softAvoidRadius) continue;

      const dist = Math.sqrt(Math.max(0.0001, distSq));
      const nx = dx / dist;
      const nz = dz / dist;

      const intoCore = moveDir.x * nx + moveDir.z * nz;
      if (intoCore < 0.25) {
        // Choose the tangent direction closest to current moveDir so units glide cleanly around the pillar
        const txA = -nz;
        const tzA = nx;
        const dotA = moveDir.x * txA + moveDir.z * tzA;
        const sign = dotA >= 0 ? 1 : -1;
        const tx = txA * sign;
        const tz = tzA * sign;

        const urgency = THREE.MathUtils.clamp(
          (softAvoidRadius - dist) / (softAvoidRadius - hardAvoidRadius * 0.72),
          0,
          1
        );
        const radialPush = dist < hardAvoidRadius ? 0.95 : 0.45 * urgency;
        const tangentWeight = 0.75 * urgency;

        moveDir.x = moveDir.x * (1 - 0.55 * urgency) + nx * radialPush + tx * tangentWeight;
        moveDir.z = moveDir.z * (1 - 0.55 * urgency) + nz * radialPush + tz * tangentWeight;
      }
    }
  }
}

// ============================================================================
// DominationAssaultMode Controller
// ============================================================================
export class DominationAssaultMode extends TdmMode {
  public override readonly modeKey: ActiveModeKey = 'assault';
  public override readonly pvpSubMode: PvpSubMode = 'assault';
  protected override readonly targetScore: number = 99999;

  private readonly assaultRoot = new THREE.Group();
  private structuresInitialized = false;

  private corporateBase: CommandBase | null = null;
  private mercenaryBase: CommandBase | null = null;
  private readonly turrets: TurretRuntime[] = [];
  private readonly powerPlants: PowerPlantRuntime[] = [];

  private readonly siegeShellPool: PooledSiegeShell[] = [];
  private readonly turretBoltPool: PooledTurretBolt[] = [];
  private readonly artilleryPool: PooledArtilleryStrike[] = [];
  private readonly capturePulsePool: PooledCapturePulse[] = [];
  private orbitalBeam: ActiveOrbitalBeam | null = null;

  private readonly assaultStrategy: AssaultObjectiveStrategy;

  // Siege & Support Timers
  private corpSiegeCooldown = SIEGE_TIER1_INTERVAL_SEC;
  private mercSiegeCooldown = SIEGE_TIER1_INTERVAL_SEC;
  private corpArtilleryCooldown = ARTILLERY_INTERVAL_SEC * 0.5;
  private mercArtilleryCooldown = ARTILLERY_INTERVAL_SEC * 0.5;

  // Tier 3 Overcharge State Machine
  private overchargePhase: 'IDLE' | 'CHARGING' | 'COOLDOWN' = 'IDLE';
  private overchargeFaction: AssaultFaction | null = null;
  private overchargeTimer = 0;

  // Hull Threshold Alerts (50% / 25%) & Tactical Banner
  private corpAlert50Triggered = false;
  private corpAlert25Triggered = false;
  private mercAlert50Triggered = false;
  private mercAlert25Triggered = false;
  private activeAlertKey: string | null = null;
  private activeAlertTone: 'info' | 'warning' | 'critical' = 'info';
  private activeAlertTimer = 0;

  private baseDestroyedVictory = false;
  private telemetrySyncAccum = 0;

  // [Phase 100-B2] Dedicated 4.5s Hybrid Intro Sequence Controller
  private readonly introSequence = new AssaultIntroSequence();
  private introTelemetryAccum = 0;

  constructor(ctx: GameModeContext) {
    super(ctx);
    this.assaultRoot.name = 'DominationAssaultLayer';
    this.assaultRoot.visible = false;
    this.assaultStrategy = new AssaultObjectiveStrategy(
      () => this.powerPlants,
      () => this.turrets,
      (team) => (team === 'blue' ? this.mercenaryBase : this.corporateBase)
    );
  }

  protected override ensureRepairStationsInitialized(): void {
    super.ensureRepairStationsInitialized();
    // Shift base-side R repair pads laterally ±8.5m off the Command Base launch corridor
    this.repairStationManager?.applyAssaultLaunchCorridorOffset(8.5);
  }

  // ==========================================================================
  // Lifecycle & Scene Construction / Teardown
  // ==========================================================================
  private ensureAssaultStructuresInitialized(): void {
    if (this.structuresInitialized) return;

    if (!this.assaultRoot.parent) {
      this.ctx.scene.add(this.assaultRoot);
    }

    const baseOffset = this.ctx.arenaSize * COMMAND_BASE_OFFSET_RATIO; // 75m on 300m map
    const corpPos = new THREE.Vector3(-baseOffset, 0, baseOffset);
    const mercPos = new THREE.Vector3(baseOffset, 0, -baseOffset);

    // 1. Two Symmetrical Command Bases
    this.corporateBase = new CommandBase({
      faction: 'corporate',
      position: corpPos,
      initialYaw: Math.atan2(1, -1), // Facing NE toward enemy base
      maxHp: COMMAND_BASE_MAX_HP,
      onDestroyed: () => {
        this.onCommandBaseDestroyed('corporate');
      },
    });
    this.mercenaryBase = new CommandBase({
      faction: 'mercenary',
      position: mercPos,
      initialYaw: Math.atan2(-1, 1), // Facing SW toward enemy base
      maxHp: COMMAND_BASE_MAX_HP,
      onDestroyed: () => {
        this.onCommandBaseDestroyed('mercenary');
      },
    });
    this.assaultRoot.add(this.corporateBase.group, this.mercenaryBase.group);

    // 2. Six Base Defense Turrets (3 per faction in triangular forward defense formation)
    this.spawnFactionTurrets('corporate', corpPos, SQRT1_2, -SQRT1_2);
    this.spawnFactionTurrets('mercenary', mercPos, -SQRT1_2, SQRT1_2);

    // 3. Three Centerline Power Plants (A, B, C)
    const coords = getDominationZoneCoordinates(this.ctx.arenaSize);
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      const node = new PowerPlantNode({
        nodeId: c.id,
        position: new THREE.Vector3(c.x, 0, c.z),
        initialOwner: 'neutral',
      });
      this.assaultRoot.add(node.group);
      this.powerPlants.push({
        id: c.id,
        x: c.x,
        z: c.z,
        node,
        owner: 'neutral',
        captureProgress: 0,
        isContested: false,
        isLocked: false,
      });
    }

    // 4. Pooled Combat VFX (Siege Shells, Turret Bolts, Vertical Artillery, Orbital Beam)
    this.initCombatVfxPools();

    this.structuresInitialized = true;
  }

  private spawnFactionTurrets(
    faction: AssaultFaction,
    basePos: THREE.Vector3,
    fwdX: number,
    fwdZ: number
  ): void {
    // Right perpendicular vector on XZ plane
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const facingYaw = Math.atan2(fwdX, fwdZ);
    const team = factionToTeam(faction);

    const offsets: readonly [number, number, 0 | 1 | 2][] = [
      [14.2, 0.0, 0], // Slot 0: Front-Center (base power, always active)
      [9.4, -12.8, 1], // Slot 1: Front-Left (unlocked at 1+ plant)
      [9.4, 12.8, 2], // Slot 2: Front-Right (unlocked at 2+ plants)
    ];

    for (let i = 0; i < offsets.length; i++) {
      const [fwdDist, sideDist, slotIndex] = offsets[i];
      const tx = basePos.x + fwdX * fwdDist + rightX * sideDist;
      const tz = basePos.z + fwdZ * fwdDist + rightZ * sideDist;

      const turret = new BaseDefenseTurret({
        faction,
        position: new THREE.Vector3(tx, 0, tz),
        initialYaw: facingYaw,
        initiallyPowered: slotIndex === 0,
      });
      this.assaultRoot.add(turret.group);
      this.turrets.push({
        slotIndex,
        faction,
        team,
        x: tx,
        z: tz,
        turret,
        fireCooldown: 0.25 + slotIndex * 0.08,
      });
    }
  }

  private initCombatVfxPools(): void {
    const vfx = getAssaultCombatVfxAssets();

    // Siege Shell Pool (8 simultaneous shells)
    for (let i = 0; i < 8; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const headMesh = new THREE.Mesh(vfx.siegeShellGeo, vfx.corpSiegeMat);
      const trailMesh = new THREE.Mesh(vfx.siegeTrailGeo, vfx.corpSiegeMat);
      trailMesh.position.set(0, 0, -1.7);
      group.add(headMesh, trailMesh);
      this.assaultRoot.add(group);
      this.siegeShellPool.push({
        active: false,
        attackerFaction: 'corporate',
        targetFaction: 'mercenary',
        damage: 0,
        startPos: new THREE.Vector3(),
        endPos: new THREE.Vector3(),
        elapsed: 0,
        duration: 1.5,
        arcHeight: 28,
        group,
        headMesh,
        trailMesh,
      });
    }

    // Turret Autocannon Bolt Pool (36 simultaneous rounds)
    for (let i = 0; i < 36; i++) {
      const mesh = new THREE.Mesh(vfx.turretTracerGeo, vfx.corpTurretMat);
      mesh.visible = false;
      this.assaultRoot.add(mesh);
      this.turretBoltPool.push({
        active: false,
        shooterTeam: 'blue',
        shooterCallsign: 'Defense Turret',
        position: new THREE.Vector3(),
        prevPosition: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        traveled: 0,
        mesh,
      });
    }

    // Vertical Artillery Strike Pool (6 simultaneous strikes — 3 per faction)
    for (let i = 0; i < 6; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const outerMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const outerRing = new THREE.Mesh(vfx.ringWarningOuterGeo, outerMat);
      outerRing.position.y = 0.08;

      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const fillDisk = new THREE.Mesh(vfx.ringWarningFillGeo, fillMat);
      fillDisk.position.y = 0.05;

      const shellMesh = new THREE.Mesh(
        vfx.artilleryShellGeo,
        vfx.artilleryShellMat
      );
      shellMesh.visible = false;

      const blastRingMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const blastRing = new THREE.Mesh(vfx.shockwaveRingGeo, blastRingMat);
      blastRing.position.y = 0.14;
      blastRing.visible = false;

      group.add(outerRing, fillDisk, shellMesh, blastRing);
      this.assaultRoot.add(group);

      this.artilleryPool.push({
        active: false,
        attackerTeam: 'blue',
        attackerFaction: 'corporate',
        targetX: 0,
        targetZ: 0,
        elapsed: 0,
        impacted: false,
        group,
        outerRing,
        outerMat,
        fillDisk,
        fillMat,
        shellMesh,
        blastRing,
        blastRingMat,
      });
    }

    // Colossal Vertical Orbital Siege Beam (Tier 3 Overcharge climax)
    const beamGroup = new THREE.Group();
    beamGroup.visible = false;

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const coreMesh = new THREE.Mesh(vfx.orbitalCoreGeo, coreMat);

    const sheathMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sheathMesh = new THREE.Mesh(vfx.orbitalSheathGeo, sheathMat);

    const rings: THREE.Mesh[] = [];
    const ringMats: THREE.MeshBasicMaterial[] = [];
    for (let r = 0; r < 3; r++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const rMesh = new THREE.Mesh(vfx.shockwaveRingGeo, rMat);
      rMesh.position.y = 0.25 + r * 0.12;
      beamGroup.add(rMesh);
      rings.push(rMesh);
      ringMats.push(rMat);
    }

    beamGroup.add(sheathMesh, coreMesh);
    this.assaultRoot.add(beamGroup);

    this.orbitalBeam = {
      active: false,
      elapsed: 0,
      duration: 2.35,
      group: beamGroup,
      coreMesh,
      coreMat,
      sheathMesh,
      sheathMat,
      rings,
      ringMats,
    };

    // Pre-built Capture-Complete Transmission Pulse Arcs (3 plants x 2 bases, zero runtime GC)
    const bases: ReadonlyArray<{ faction: AssaultFaction; base: CommandBase | null }> = [
      { faction: 'corporate', base: this.corporateBase },
      { faction: 'mercenary', base: this.mercenaryBase },
    ];
    for (let pIdx = 0; pIdx < this.powerPlants.length; pIdx++) {
      const plant = this.powerPlants[pIdx];
      const startPos = new THREE.Vector3(plant.x, 4.5, plant.z);
      for (let bIdx = 0; bIdx < bases.length; bIdx++) {
        const entry = bases[bIdx];
        if (!entry.base) continue;
        const endPos = new THREE.Vector3(
          entry.base.group.position.x,
          entry.base.group.position.y + 5.0,
          entry.base.group.position.z
        );
        const midPos = new THREE.Vector3()
          .addVectors(startPos, endPos)
          .multiplyScalar(0.5);
        midPos.y += 11.0;

        const curve = new THREE.QuadraticBezierCurve3(
          startPos.clone(),
          midPos,
          endPos
        );
        const outerGeo = new THREE.TubeGeometry(curve, 24, 0.34, 6, false);
        const innerGeo = new THREE.TubeGeometry(curve, 24, 0.12, 6, false);

        const isCorp = entry.faction === 'corporate';
        const outerHex = isCorp ? 0x06b6d4 : 0xf59e0b;
        const innerHex = isCorp ? 0x67e8f9 : 0xfde047;

        const outerMat = new THREE.MeshBasicMaterial({
          color: outerHex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const innerMat = new THREE.MeshBasicMaterial({
          color: innerHex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const orbMat = new THREE.MeshBasicMaterial({
          color: innerHex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });

        const outerTube = new THREE.Mesh(outerGeo, outerMat);
        outerTube.visible = false;
        outerTube.renderOrder = 20;

        const innerTube = new THREE.Mesh(innerGeo, innerMat);
        innerTube.visible = false;
        innerTube.renderOrder = 21;

        const orbMesh = new THREE.Mesh(vfx.captureOrbGeo, orbMat);
        orbMesh.visible = false;
        orbMesh.renderOrder = 22;

        this.assaultRoot.add(outerTube, innerTube, orbMesh);
        this.capturePulsePool.push({
          plantId: plant.id,
          targetFaction: entry.faction,
          curve,
          outerGeo,
          innerGeo,
          outerMat,
          innerMat,
          orbMat,
          outerTube,
          innerTube,
          orbMesh,
          active: false,
          elapsed: 0,
        });
      }
    }
  }

  /**
   * Removes any procedural non-boundary obstacles that overlap the 2 Command Bases,
   * 6 Defense Turrets, or 3 Power Plants so Urban Ruins & Desert Expanse stay cleanly navigable.
   */
  private clearOverlappingObstacles(): void {
    const obstacles = this.ctx.obstacleManager.obstacles;
    const obstacleLayer = this.ctx.obstacleManager.group;

    for (let i = obstacles.length - 1; i >= 0; i--) {
      const obs = obstacles[i];
      if (obs.isBoundaryWall) continue;

      const ox = obs.mesh.position.x;
      const oz = obs.mesh.position.z;
      const obsRad = Math.hypot(obs.halfWidth, obs.halfDepth);

      let overlaps = false;

      if (this.corporateBase) {
        const dx = ox - this.corporateBase.group.position.x;
        const dz = oz - this.corporateBase.group.position.z;
        if (Math.hypot(dx, dz) < this.corporateBase.baseRadius + obsRad + 4.5) {
          overlaps = true;
        }
      }
      if (!overlaps && this.mercenaryBase) {
        const dx = ox - this.mercenaryBase.group.position.x;
        const dz = oz - this.mercenaryBase.group.position.z;
        if (Math.hypot(dx, dz) < this.mercenaryBase.baseRadius + obsRad + 4.5) {
          overlaps = true;
        }
      }
      if (!overlaps) {
        for (let t = 0; t < this.turrets.length; t++) {
          const tr = this.turrets[t];
          if (Math.hypot(ox - tr.x, oz - tr.z) < tr.turret.hitRadius + obsRad + 4.0) {
            overlaps = true;
            break;
          }
        }
      }
      if (!overlaps) {
        for (let p = 0; p < this.powerPlants.length; p++) {
          const pl = this.powerPlants[p];
          if (Math.hypot(ox - pl.x, oz - pl.z) < pl.node.captureRadius + obsRad + 1.5) {
            overlaps = true;
            break;
          }
        }
      }

      if (!overlaps) {
        // Clear squadron forward launch runway in front of both Command Bases (fwd 12.5m..34m, side ±18m)
        const baseCheck = (bx: number, bz: number, fx: number, fz: number): boolean => {
          const rx = -fz;
          const rz = fx;
          const relX = ox - bx;
          const relZ = oz - bz;
          const fwdProj = relX * fx + relZ * fz;
          const sideProj = Math.abs(relX * rx + relZ * rz);
          return (
            fwdProj >= 12.5 - obsRad &&
            fwdProj <= 34.0 + obsRad &&
            sideProj <= 18.0 + obsRad
          );
        };
        if (
          this.corporateBase &&
          baseCheck(
            this.corporateBase.group.position.x,
            this.corporateBase.group.position.z,
            SQRT1_2,
            -SQRT1_2
          )
        ) {
          overlaps = true;
        } else if (
          this.mercenaryBase &&
          baseCheck(
            this.mercenaryBase.group.position.x,
            this.mercenaryBase.group.position.z,
            -SQRT1_2,
            SQRT1_2
          )
        ) {
          overlaps = true;
        }
      }

      if (!overlaps && this.repairStationManager) {
        const stations = this.repairStationManager.stations;
        for (let s = 0; s < stations.length; s++) {
          const st = stations[s];
          if (Math.hypot(ox - st.x, oz - st.z) < obsRad + 5.5) {
            overlaps = true;
            break;
          }
        }
      }

      if (overlaps) {
        obstacleLayer.remove(obs.mesh);
        obstacles.splice(i, 1);
      }
    }
  }

  private registerCombatHooks(): void {
    CollisionSystem.setAssaultCombatHooks(
      this.handleHitscanRayVsStructures,
      this.handleSplashVsStructures
    );
  }

  private unregisterCombatHooks(): void {
    CollisionSystem.setAssaultCombatHooks(null, null);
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
      this.ensureAssaultStructuresInitialized();
    }
    this.ctx.enemyManager.pvpSubMode = 'assault';
    this.ctx.enemyManager.dominationManager = null;
    this.ctx.enemyManager.botObjectiveStrategy = this.assaultStrategy;
    this.registerCombatHooks();
    this.syncVisibility(state);
  }

  public override prepareField(): void {
    this.ensureRepairStationsInitialized();
    this.ensureAssaultStructuresInitialized();
    this.clearOverlappingObstacles();
    super.prepareField();
    this.registerCombatHooks();
  }

  public override startMatch(): void {
    this.ensureRepairStationsInitialized();
    this.ensureAssaultStructuresInitialized();
    this.clearOverlappingObstacles();
    this.registerCombatHooks();
    super.startMatch();

    // Ensure initial bot & player spawns are cleanly outside CommandBase/Turret radii
    this.resolveStructureCollisions();
  }

  public override resetState(): void {
    this.introSequence.dispose();
    this.introTelemetryAccum = 0;
    super.resetState();

    this.corporateBase?.reset();
    this.mercenaryBase?.reset();

    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      tr.turret.reset();
      tr.turret.setPowerEnabled(tr.slotIndex === 0);
      tr.fireCooldown = 0.25 + tr.slotIndex * 0.08;
    }

    for (let i = 0; i < this.powerPlants.length; i++) {
      const p = this.powerPlants[i];
      p.owner = 'neutral';
      p.captureProgress = 0;
      p.isContested = false;
      p.isLocked = false;
      p.node.setOwnerState('neutral', false, 0, null, false);
    }

    this.resetAllPooledVfx();

    this.corpSiegeCooldown = SIEGE_TIER1_INTERVAL_SEC;
    this.mercSiegeCooldown = SIEGE_TIER1_INTERVAL_SEC;
    this.corpArtilleryCooldown = ARTILLERY_INTERVAL_SEC * 0.5;
    this.mercArtilleryCooldown = ARTILLERY_INTERVAL_SEC * 0.5;

    this.overchargePhase = 'IDLE';
    this.overchargeFaction = null;
    this.overchargeTimer = 0;

    this.corpAlert50Triggered = false;
    this.corpAlert25Triggered = false;
    this.mercAlert50Triggered = false;
    this.mercAlert25Triggered = false;
    this.activeAlertKey = null;
    this.activeAlertTone = 'info';
    this.activeAlertTimer = 0;
    this.baseDestroyedVictory = false;
    this.telemetrySyncAccum = 0;
  }

  private resetAllPooledVfx(): void {
    for (let i = 0; i < this.siegeShellPool.length; i++) {
      this.siegeShellPool[i].active = false;
      this.siegeShellPool[i].group.visible = false;
    }
    for (let i = 0; i < this.turretBoltPool.length; i++) {
      this.turretBoltPool[i].active = false;
      this.turretBoltPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.artilleryPool.length; i++) {
      const a = this.artilleryPool[i];
      a.active = false;
      a.group.visible = false;
      a.shellMesh.visible = false;
      a.blastRing.visible = false;
    }
    if (this.orbitalBeam) {
      this.orbitalBeam.active = false;
      this.orbitalBeam.group.visible = false;
    }
    for (let i = 0; i < this.capturePulsePool.length; i++) {
      const cp = this.capturePulsePool[i];
      cp.active = false;
      cp.elapsed = 0;
      cp.outerTube.visible = false;
      cp.innerTube.visible = false;
      cp.orbMesh.visible = false;
    }
  }

  private disposeAssaultEntities(): void {
    this.unregisterCombatHooks();

    if (this.corporateBase) {
      this.corporateBase.dispose();
      this.corporateBase = null;
    }
    if (this.mercenaryBase) {
      this.mercenaryBase.dispose();
      this.mercenaryBase = null;
    }

    for (let i = 0; i < this.turrets.length; i++) {
      this.turrets[i].turret.dispose();
    }
    this.turrets.length = 0;

    for (let i = 0; i < this.powerPlants.length; i++) {
      this.powerPlants[i].node.dispose();
    }
    this.powerPlants.length = 0;

    // Dispose per-instance dynamic materials of artillery strikes and orbital beam
    for (let i = 0; i < this.artilleryPool.length; i++) {
      const a = this.artilleryPool[i];
      a.outerMat.dispose();
      a.fillMat.dispose();
      a.blastRingMat.dispose();
      a.group.removeFromParent();
    }
    this.artilleryPool.length = 0;

    for (let i = 0; i < this.siegeShellPool.length; i++) {
      this.siegeShellPool[i].group.removeFromParent();
    }
    this.siegeShellPool.length = 0;

    for (let i = 0; i < this.turretBoltPool.length; i++) {
      this.turretBoltPool[i].mesh.removeFromParent();
    }
    this.turretBoltPool.length = 0;

    for (let i = 0; i < this.capturePulsePool.length; i++) {
      const cp = this.capturePulsePool[i];
      cp.outerGeo.dispose();
      cp.innerGeo.dispose();
      cp.outerMat.dispose();
      cp.innerMat.dispose();
      cp.orbMat.dispose();
      cp.outerTube.removeFromParent();
      cp.innerTube.removeFromParent();
      cp.orbMesh.removeFromParent();
    }
    this.capturePulsePool.length = 0;

    if (this.orbitalBeam) {
      this.orbitalBeam.coreMat.dispose();
      this.orbitalBeam.sheathMat.dispose();
      for (let r = 0; r < this.orbitalBeam.ringMats.length; r++) {
        this.orbitalBeam.ringMats[r].dispose();
      }
      this.orbitalBeam.group.removeFromParent();
      this.orbitalBeam = null;
    }

    while (this.assaultRoot.children.length > 0) {
      this.assaultRoot.remove(this.assaultRoot.children[0]);
    }
    this.assaultRoot.removeFromParent();
    this.structuresInitialized = false;
  }

  public override cleanupScene(): void {
    this.introSequence.dispose();
    this.disposeAssaultEntities();
    super.cleanupScene();
  }

  public override dispose(): void {
    this.introSequence.dispose();
    this.disposeAssaultEntities();
    disposeAssaultCombatVfxAssets();
    disposeAssaultSharedAssets();
    super.dispose();
  }

  public override syncVisibility(state: GameState): void {
    super.syncVisibility(state);
    this.assaultRoot.visible =
      state === 'PRE_MATCH' ||
      state === 'COUNTDOWN' ||
      state === 'SWAP_MENU' ||
      state === 'PLAYING' ||
      state === 'PAUSED' ||
      state === 'RESULT';
  }

  public override validateTeamSize(size: number): number {
    return Math.max(5, Math.min(8, Math.round(size)));
  }

  // ==========================================================================
  // [Phase 100-B2] Dedicated 4.5s Hybrid Intro Hooks & [B] Loadout Swap Gate
  // ==========================================================================
  public override usesCustomCountdownIntro(): boolean {
    return true;
  }

  public override isCustomIntroActive(): boolean {
    return this.introSequence.active;
  }

  public override isCustomIntroCameraOverrideActive(): boolean {
    return this.introSequence.isDrivingCamera();
  }

  public override canOpenSwapMenu(): boolean {
    if (this.introSequence.active) return true;
    return super.canOpenSwapMenu();
  }

  public override beginCustomCountdownIntro(): void {
    this.startMatch();

    if (!this.corporateBase || !this.mercenaryBase) {
      return;
    }

    // Cancel any default orbital drop-in animations: Assault launches from forward ground runways
    this.ctx.playerMech.cancelDropInSequence();
    this.ctx.enemyManager.finalizeAllDropSequences();

    // Hold all 6 turrets RETRACTED inside their silos until the 3.0s synchronized deployment reveal
    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      tr.turret.setPowerEnabled(false);
      tr.turret.reset();
    }

    const friendlyFaction: AssaultFaction = teamToFaction(
      this.ctx.getPlayerTeam()
    );
    const friendlyBase =
      friendlyFaction === 'corporate' ? this.corporateBase : this.mercenaryBase;
    const enemyBase =
      friendlyFaction === 'corporate' ? this.mercenaryBase : this.corporateBase;

    const plantNodes = this.powerPlants.map((p) => p.node);
    const turretEntities = this.turrets.map((t) => t.turret);

    this.introTelemetryAccum = 0;
    this.introSequence.start({
      scene: this.ctx.scene,
      cameraRig: this.ctx.cameraRig,
      playerMech: this.ctx.playerMech,
      enemies: this.ctx.enemyManager.enemies,
      friendlyBase,
      enemyBase,
      friendlyFaction,
      powerPlants: plantNodes,
      turrets: turretEntities,
      obstacles: this.ctx.obstacleManager.obstacles,
      arenaLimit: this.ctx.getArenaLimit(),
      particlePool: this.ctx.particlePool,
      onCameraShake: this.ctx.onCameraShake,
      onDeploySlot0Turrets: () => {
        for (let i = 0; i < this.turrets.length; i++) {
          const tr = this.turrets[i];
          if (tr.slotIndex === 0) {
            tr.turret.setPowerEnabled(true);
            this.ctx.particlePool.spawnLandingDustShockwave(
              _scratchVecA.set(tr.x, 0, tr.z),
              0.72
            );
          }
        }
      },
    });

    this.syncVisibility('COUNTDOWN');
    this.ctx.onEmitTelemetry();
  }

  public override skipCustomIntroCamera(): boolean {
    const snapped = this.introSequence.requestCockpitViewSnap(
      this.ctx.cameraRig
    );
    if (snapped) {
      this.ctx.onEmitTelemetry();
    }
    return snapped;
  }

  public override updatePreCombat(
    dt: number,
    gameState: GameState,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    if (this.introSequence.active) {
      if (gameState !== 'COUNTDOWN' && gameState !== 'SWAP_MENU') {
        this.introSequence.finishAndCleanup(this.ctx.cameraRig);
        return false;
      }

      const isSwapOpen = gameState === 'SWAP_MENU';
      const finished = this.introSequence.update(
        dt,
        this.ctx.cameraRig,
        this.ctx.playerMech,
        this.ctx.particlePool,
        this.ctx.onCameraShake,
        isSwapOpen
      );

      // Visual-only structure animations during 0.0s ~ 4.5s (ZERO combat firing, capture, siege, or match timer ticks)
      const cam = this.ctx.cameraRig.camera;
      this.corporateBase?.update(dt, this.ctx.particlePool, cam);
      this.mercenaryBase?.update(dt, this.ctx.particlePool, cam);
      for (let i = 0; i < this.turrets.length; i++) {
        this.turrets[i].turret.update(dt, this.ctx.particlePool);
      }
      for (let i = 0; i < this.powerPlants.length; i++) {
        this.powerPlants[i].node.update(dt);
      }

      if (finished) {
        // Ensure both teams' Slot 0 base defense turrets are online at combat engagement
        for (let i = 0; i < this.turrets.length; i++) {
          const tr = this.turrets[i];
          if (tr.slotIndex === 0) {
            tr.turret.setPowerEnabled(true);
          }
        }
        this.resolveStructureCollisions();
        this.ctx.onRequestStateChange('PLAYING');
        this.ctx.onEmitTelemetry();
        return false;
      }

      // Smooth ~40Hz telemetry updates during intro for silky Phase 1 target lock-on projection & countdown
      this.introTelemetryAccum += dt;
      if (this.introTelemetryAccum >= 0.025) {
        this.introTelemetryAccum = 0;
        this.ctx.onEmitTelemetry();
      }
      return false;
    }

    return super.updatePreCombat(dt, gameState, obstacles);
  }

  public override getPlayerSpawnPosition(): THREE.Vector3 {
    const offset = this.ctx.arenaSize * PLAYER_SPAWN_OFFSET_RATIO; // ±94m behind CommandBase
    if (this.ctx.getPlayerTeam() === 'red') {
      return _scratchSpawnPos.set(offset, 0, -offset);
    }
    return _scratchSpawnPos.set(-offset, 0, offset);
  }

  public override getPlayerRespawnPosition(): THREE.Vector3 {
    const pos = super.getPlayerRespawnPosition();
    this.pushPointOutOfStructures(pos, 2.2);
    return pos;
  }

  // ==========================================================================
  // Main Combat Loop (`updateCombat`)
  // ==========================================================================
  public override updateCombat(
    dt: number,
    isRespawnWaiting: boolean,
    obstacles: readonly ObstacleEntity[]
  ): void {
    // 1. Standard PvP bot updates, kill feed, repair stations, unit separation
    super.updateCombat(dt, isRespawnWaiting, obstacles);

    if (!this.structuresInitialized || !this.corporateBase || !this.mercenaryBase) {
      return;
    }

    // 2. Enforce solid circular collision push-out against Bases, PowerPlant cores, & Turrets
    this.resolveStructureCollisions();

    // 3. Check active weapon bullets vs CommandBases (25% dmg) & Active Turrets (100% dmg)
    this.checkBulletsVsAssaultStructures();

    // 4. Update Power Plant capture progress (A/B/C) & lock visuals
    this.updatePowerPlants(dt);

    // 5. Update Turret power gating, target tracking, autocannon firing, & 40s repair timers
    this.updateDefenseTurrets(dt, obstacles);

    // 6. Update 4-Tier Siege Firepower, Tier 2 Vertical Artillery, & Tier 3 Overcharge Beam
    this.updateSiegeAndOvercharge(dt);

    // 7. Update pooled projectiles & VFX (siege shells, turret bolts, artillery strikes, orbital beam, capture pulses)
    this.updateSiegeShells(dt);
    this.updateTurretBolts(dt, obstacles);
    this.updateArtilleryStrikes(dt);
    this.updateOrbitalBeam(dt);
    this.updateCapturePulses(dt);

    // 8. Update 3D structure animations & damage particle systems
    const cam = this.ctx.cameraRig.camera;
    this.corporateBase.update(dt, this.ctx.particlePool, cam);
    this.mercenaryBase.update(dt, this.ctx.particlePool, cam);

    // 9. Tick alert banner timer & emit throttled HUD sync for smooth HP/countdown updates
    if (this.activeAlertTimer > 0) {
      this.activeAlertTimer = Math.max(0, this.activeAlertTimer - dt);
      if (this.activeAlertTimer <= 0) {
        this.activeAlertKey = null;
      }
    }

    this.telemetrySyncAccum += dt;
    if (this.telemetrySyncAccum >= 0.12) {
      this.telemetrySyncAccum = 0;
      this.ctx.onEmitTelemetry();
    }
  }

  // ==========================================================================
  // Structure Collision Push-Out (Zero Stuck Units)
  // ==========================================================================
  private pushPointOutOfStructures(pos: THREE.Vector3, unitRadius: number): void {
    const limit = this.ctx.getArenaLimit() - 1.5;

    if (this.corporateBase) {
      this.pushOutCircle(
        pos,
        this.corporateBase.group.position.x,
        this.corporateBase.group.position.z,
        this.corporateBase.baseRadius + unitRadius
      );
    }
    if (this.mercenaryBase) {
      this.pushOutCircle(
        pos,
        this.mercenaryBase.group.position.x,
        this.mercenaryBase.group.position.z,
        this.mercenaryBase.baseRadius + unitRadius
      );
    }
    for (let i = 0; i < this.powerPlants.length; i++) {
      const p = this.powerPlants[i];
      this.pushOutCircle(
        pos,
        p.x,
        p.z,
        p.node.coreCollisionRadius + unitRadius
      );
    }
    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      this.pushOutCircle(pos, tr.x, tr.z, tr.turret.hitRadius + unitRadius * 0.85);
    }

    pos.x = THREE.MathUtils.clamp(pos.x, -limit, limit);
    pos.z = THREE.MathUtils.clamp(pos.z, -limit, limit);
  }

  private pushOutCircle(
    pos: THREE.Vector3,
    cx: number,
    cz: number,
    minDist: number
  ): void {
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) return;

    if (distSq < 0.0001) {
      pos.x = cx + minDist;
      return;
    }
    const dist = Math.sqrt(distSq);
    const inv = minDist / dist;
    pos.x = cx + dx * inv;
    pos.z = cz + dz * inv;
  }

  private resolveStructureCollisions(): void {
    const player = this.ctx.playerMech;
    if (player.hp > 0 && player.rootGroup.visible) {
      this.pushPointOutOfStructures(player.rootGroup.position, 1.15);
    }

    const enemies = this.ctx.enemyManager.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.isDead || enemy.isAirborneUntargetable) continue;
      this.pushPointOutOfStructures(enemy.mesh.position, 1.1);
    }
  }

  // ==========================================================================
  // Weapon Collisions (Bullets, Railgun Hitscan, Explosive Splash)
  // ==========================================================================
  private checkBulletsVsAssaultStructures(): void {
    const bulletPool = this.ctx.bulletPool;
    const activeBullets = bulletPool.getActiveBullets();
    const particles = this.ctx.particlePool;

    for (let i = activeBullets.length - 1; i >= 0; i--) {
      const bullet = activeBullets[i];
      if (!bullet.active) continue;

      const targetBase =
        bullet.team === 'blue' ? this.mercenaryBase : this.corporateBase;

      // 1. Check opposing CommandBase (cylinder: radius = 7.5m, height = 8.5m)
      const bulletPos = bullet.mesh.position;
      const bulletRadius = bullet.boundingSphere.radius;
      if (targetBase && !targetBase.isDestroyed) {
        const bx = targetBase.group.position.x;
        const bz = targetBase.group.position.z;
        const hitRad = targetBase.baseRadius + bulletRadius;
        if (
          this.segmentHitsCylinderXZ(
            bullet.prevPosition,
            bulletPos,
            bx,
            bz,
            hitRad,
            targetBase.baseHeight
          )
        ) {
          this.applyCommandBaseDamage(targetBase, bullet.damage, 'mech');
          particles.spawnImpactBurst(bulletPos, 0x38bdf8, 4, 1.25);

          if (bullet.splashRadius > 0) {
            CollisionSystem.applySplashDamage(
              bulletPos,
              bullet.splashRadius,
              bullet.damage,
              this.ctx.enemyManager,
              particles,
              this.ctx.onCameraShake,
              -1,
              bullet.team,
              this.ctx.playerMech,
              bullet.attackerName
            );
          }

          if (!bullet.penetrating) {
            bulletPool.releaseBullet(bullet);
          }
          continue;
        }
      }

      // 2. Check opposing ACTIVE Defense Turrets (100% mech damage)
      let hitTurret = false;
      for (let t = 0; t < this.turrets.length; t++) {
        const tr = this.turrets[t];
        if (tr.team === bullet.team || tr.turret.state !== 'ACTIVE') continue;

        const hitRad = tr.turret.hitRadius + bulletRadius;
        if (
          this.segmentHitsCylinderXZ(
            bullet.prevPosition,
            bulletPos,
            tr.x,
            tr.z,
            hitRad,
            3.6
          )
        ) {
          const prevState = tr.turret.state;
          tr.turret.applyDamage(bullet.damage);
          particles.spawnImpactBurst(bulletPos, 0xfbbf24, 4, 1.15);

          if (prevState === 'ACTIVE' && tr.turret.state !== 'ACTIVE') {
            particles.spawnMissileExplosion(
              _scratchVecA.set(tr.x, 1.8, tr.z),
              4.2
            );
            this.ctx.onEmitTelemetry();
          }

          if (bullet.splashRadius > 0) {
            CollisionSystem.applySplashDamage(
              bulletPos,
              bullet.splashRadius,
              bullet.damage,
              this.ctx.enemyManager,
              particles,
              this.ctx.onCameraShake,
              -1,
              bullet.team,
              this.ctx.playerMech,
              bullet.attackerName
            );
          }

          if (!bullet.penetrating) {
            bulletPool.releaseBullet(bullet);
          }
          hitTurret = true;
          break;
        }
      }

      if (hitTurret) continue;
    }
  }

  private segmentHitsCylinderXZ(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    cx: number,
    cz: number,
    radius: number,
    maxHeight: number
  ): boolean {
    if (p0.y > maxHeight + 1.0 && p1.y > maxHeight + 1.0) return false;
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const lenSq = dx * dx + dz * dz;

    let t = 0;
    if (lenSq > 0.00001) {
      t = ((cx - p0.x) * dx + (cz - p0.z) * dz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }

    const nearX = p0.x + dx * t;
    const nearZ = p0.z + dz * t;
    const distSq = (nearX - cx) * (nearX - cx) + (nearZ - cz) * (nearZ - cz);
    return distSq <= radius * radius;
  }

  private handleHitscanRayVsStructures = (
    ray: THREE.Ray,
    maxRange: number,
    damage: number,
    shooterTeam: TeamId
  ): AssaultHitscanResult | null => {
    let bestDist = maxRange + 1;
    let hitPoint: THREE.Vector3 | null = null;
    let applyHit: (() => void) | null = null;

    // 1. Check opposing CommandBase
    const targetBase =
      shooterTeam === 'blue' ? this.mercenaryBase : this.corporateBase;
    if (targetBase && !targetBase.isDestroyed) {
      const dist = this.intersectRayCylinderXZ(
        ray,
        targetBase.group.position.x,
        targetBase.group.position.z,
        targetBase.baseRadius
      );
      if (dist !== null && dist >= 0 && dist < bestDist) {
        bestDist = dist;
        hitPoint = _scratchVecB.copy(ray.origin).addScaledVector(ray.direction, dist);
        applyHit = () => {
          this.applyCommandBaseDamage(targetBase, damage, 'mech');
        };
      }
    }

    // 2. Check opposing ACTIVE Defense Turrets
    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      if (tr.team === shooterTeam || tr.turret.state !== 'ACTIVE') continue;

      const dist = this.intersectRayCylinderXZ(
        ray,
        tr.x,
        tr.z,
        tr.turret.hitRadius
      );
      if (dist !== null && dist >= 0 && dist < bestDist) {
        bestDist = dist;
        hitPoint = _scratchVecB.copy(ray.origin).addScaledVector(ray.direction, dist);
        applyHit = () => {
          const wasActive = tr.turret.state === 'ACTIVE';
          tr.turret.applyDamage(damage);
          if (wasActive && tr.turret.state !== 'ACTIVE') {
            this.ctx.particlePool.spawnMissileExplosion(
              _scratchVecA.set(tr.x, 1.8, tr.z),
              4.2
            );
            this.ctx.onEmitTelemetry();
          }
        };
      }
    }

    if (hitPoint && applyHit && bestDist <= maxRange) {
      return {
        distance: bestDist,
        point: hitPoint,
        applyHit,
      };
    }
    return null;
  };

  private intersectRayCylinderXZ(
    ray: THREE.Ray,
    cx: number,
    cz: number,
    radius: number
  ): number | null {
    const ox = ray.origin.x - cx;
    const oz = ray.origin.z - cz;
    const dx = ray.direction.x;
    const dz = ray.direction.z;
    const a = dx * dx + dz * dz;
    if (a < 0.00001) return null;
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sqrtDisc = Math.sqrt(disc);
    const t0 = (-b - sqrtDisc) / (2 * a);
    if (t0 >= 0) return t0;
    const t1 = (-b + sqrtDisc) / (2 * a);
    return t1 >= 0 ? t1 : null;
  }

  private handleSplashVsStructures = (
    center: THREE.Vector3,
    splashRadius: number,
    baseDamage: number,
    attackerTeam: TeamId
  ): void => {
    const targetBase =
      attackerTeam === 'blue' ? this.mercenaryBase : this.corporateBase;
    if (targetBase && !targetBase.isDestroyed) {
      const dist = Math.hypot(
        targetBase.group.position.x - center.x,
        targetBase.group.position.z - center.z
      );
      const effDist = Math.max(0, dist - targetBase.baseRadius);
      if (effDist <= splashRadius) {
        const falloff = Math.max(0.45, 1 - effDist / Math.max(0.1, splashRadius));
        this.applyCommandBaseDamage(
          targetBase,
          Math.max(1, Math.round(baseDamage * 0.75 * falloff)),
          'mech'
        );
      }
    }

    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      if (tr.team === attackerTeam || tr.turret.state !== 'ACTIVE') continue;
      const dist = Math.hypot(tr.x - center.x, tr.z - center.z);
      const effDist = Math.max(0, dist - tr.turret.hitRadius);
      if (effDist <= splashRadius) {
        const falloff = Math.max(0.45, 1 - effDist / Math.max(0.1, splashRadius));
        const wasActive = tr.turret.state === 'ACTIVE';
        tr.turret.applyDamage(
          Math.max(1, Math.round(baseDamage * 0.8 * falloff))
        );
        if (wasActive && tr.turret.state !== 'ACTIVE') {
          this.ctx.particlePool.spawnMissileExplosion(
            _scratchVecA.set(tr.x, 1.8, tr.z),
            4.2
          );
          this.ctx.onEmitTelemetry();
        }
      }
    }
  };

  private applyCommandBaseDamage(
    base: CommandBase,
    rawDamage: number,
    source: 'mech' | 'siege'
  ): void {
    const applied = base.applyDamage(rawDamage, source);
    if (applied <= 0) return;

    const ratio = base.getHpRatio();
    if (base.faction === 'corporate') {
      if (!this.corpAlert50Triggered && ratio <= 0.5) {
        this.corpAlert50Triggered = true;
        this.triggerTacticalAlert('hud_assault_base_half_corp', 'warning');
      }
      if (!this.corpAlert25Triggered && ratio <= 0.25) {
        this.corpAlert25Triggered = true;
        this.triggerTacticalAlert('hud_assault_base_crit_corp', 'critical');
      }
    } else {
      if (!this.mercAlert50Triggered && ratio <= 0.5) {
        this.mercAlert50Triggered = true;
        this.triggerTacticalAlert('hud_assault_base_half_merc', 'warning');
      }
      if (!this.mercAlert25Triggered && ratio <= 0.25) {
        this.mercAlert25Triggered = true;
        this.triggerTacticalAlert('hud_assault_base_crit_merc', 'critical');
      }
    }
  }

  private onCommandBaseDestroyed(destroyedFaction: AssaultFaction): void {
    const base =
      destroyedFaction === 'corporate'
        ? this.corporateBase
        : this.mercenaryBase;
    if (base) {
      this.ctx.particlePool.spawnOrbitalStrikeExplosion(
        _scratchVecA.set(
          base.group.position.x,
          1.0,
          base.group.position.z
        ),
        10.5
      );
      this.ctx.onCameraShake(1.0, 0.9);
    }
    this.baseDestroyedVictory = true;
    this.ctx.onEmitTelemetry();
  }

  private triggerTacticalAlert(
    key: string,
    tone: 'info' | 'warning' | 'critical'
  ): void {
    this.activeAlertKey = key;
    this.activeAlertTone = tone;
    this.activeAlertTimer = BASE_ALERT_DURATION_SEC;
    this.ctx.onEmitTelemetry();
  }

  // ==========================================================================
  // Power Plant Capture Logic (A / B / C — 6.0s solo, multi-unit boost, contest pause)
  // ==========================================================================
  private updatePowerPlants(dt: number): void {
    const player = this.ctx.playerMech;
    const playerAlive = player.hp > 0 && player.rootGroup.visible;
    const enemies = this.ctx.enemyManager.enemies;

    for (let i = 0; i < this.powerPlants.length; i++) {
      const plant = this.powerPlants[i];
      const capRadSq = plant.node.captureRadius * plant.node.captureRadius;

      if (!plant.isLocked) {
        let blueCount = 0;
        let redCount = 0;

        if (playerAlive) {
          const dx = player.rootGroup.position.x - plant.x;
          const dz = player.rootGroup.position.z - plant.z;
          if (dx * dx + dz * dz <= capRadSq) {
            if (player.team === 'blue') blueCount++;
            else redCount++;
          }
        }

        for (let e = 0; e < enemies.length; e++) {
          const bot = enemies[e];
          if (bot.isDead || bot.isAirborneUntargetable) continue;
          const dx = bot.mesh.position.x - plant.x;
          const dz = bot.mesh.position.z - plant.z;
          if (dx * dx + dz * dz <= capRadSq) {
            if (bot.team === 'blue') blueCount++;
            else redCount++;
          }
        }

        plant.isContested = blueCount > 0 && redCount > 0;

        if (!plant.isContested && (blueCount > 0 || redCount > 0)) {
          const isBlueCapturing = blueCount > 0;
          const count = isBlueCapturing ? blueCount : redCount;
          const speedMult = Math.min(2.05, 1.0 + (count - 1) * 0.35);
          const delta = POWER_PLANT_CAPTURE_RATE_PER_SEC * speedMult * dt;

          const prevOwner = plant.owner;
          if (isBlueCapturing) {
            plant.captureProgress = Math.min(100, plant.captureProgress + delta);
            if (plant.captureProgress >= 100 && prevOwner !== 'corporate') {
              plant.owner = 'corporate';
              this.onPowerPlantCaptured(plant, 'blue');
            } else if (plant.captureProgress >= 0 && prevOwner === 'mercenary') {
              plant.owner = 'neutral';
            }
          } else {
            plant.captureProgress = Math.max(-100, plant.captureProgress - delta);
            if (plant.captureProgress <= -100 && prevOwner !== 'mercenary') {
              plant.owner = 'mercenary';
              this.onPowerPlantCaptured(plant, 'red');
            } else if (plant.captureProgress <= 0 && prevOwner === 'corporate') {
              plant.owner = 'neutral';
            }
          }
        }
      } else {
        plant.isContested = false;
      }

      const capturingFaction: AssaultFaction | null =
        plant.captureProgress > 0.5
          ? 'corporate'
          : plant.captureProgress < -0.5
          ? 'mercenary'
          : null;

      plant.node.setOwnerState(
        plant.owner,
        plant.isLocked,
        Math.abs(plant.captureProgress) / 100,
        capturingFaction,
        plant.isContested
      );
      plant.node.update(dt);
    }
  }

  private onPowerPlantCaptured(plant: PowerPlantRuntime, team: TeamId): void {
    _capturerCallsignsScratch.length = 0;
    const capRadSq = plant.node.captureRadius * plant.node.captureRadius;

    const player = this.ctx.playerMech;
    if (player.hp > 0 && player.rootGroup.visible && player.team === team) {
      const dx = player.rootGroup.position.x - plant.x;
      const dz = player.rootGroup.position.z - plant.z;
      if (dx * dx + dz * dz <= capRadSq) {
        _capturerCallsignsScratch.push(player.callsign);
      }
    }

    const enemies = this.ctx.enemyManager.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const bot = enemies[i];
      if (bot.isDead || bot.team !== team) continue;
      const dx = bot.mesh.position.x - plant.x;
      const dz = bot.mesh.position.z - plant.z;
      if (dx * dx + dz * dz <= capRadSq) {
        _capturerCallsignsScratch.push(bot.callsign);
      }
    }

    this.ctx.enemyManager.combatStats.recordZoneCaptures(
      team,
      _capturerCallsignsScratch
    );
    this.ctx.particlePool.spawnImpactBurst(
      _scratchVecA.set(plant.x, 4.5, plant.z),
      team === 'blue' ? 0x06b6d4 : 0xf59e0b,
      10,
      1.6
    );
    this.triggerCaptureTransmissionPulse(plant.id, teamToFaction(team));
    this.ctx.onEmitTelemetry();
  }

  private triggerCaptureTransmissionPulse(
    plantId: PowerPlantNodeId,
    targetFaction: AssaultFaction
  ): void {
    for (let i = 0; i < this.capturePulsePool.length; i++) {
      const cp = this.capturePulsePool[i];
      if (cp.plantId === plantId && cp.targetFaction === targetFaction) {
        cp.active = true;
        cp.elapsed = 0;
        cp.outerTube.visible = true;
        cp.innerTube.visible = true;
        cp.orbMesh.visible = true;
        cp.outerMat.opacity = 0;
        cp.innerMat.opacity = 0;
        cp.orbMat.opacity = 0;
        cp.curve.getPoint(0, cp.orbMesh.position);
        break;
      }
    }
  }

  private updateCapturePulses(dt: number): void {
    for (let i = 0; i < this.capturePulsePool.length; i++) {
      const cp = this.capturePulsePool[i];
      if (!cp.active) continue;

      cp.elapsed += dt;
      if (cp.elapsed >= CAPTURE_PULSE_DURATION_SEC) {
        cp.active = false;
        cp.elapsed = 0;
        cp.outerTube.visible = false;
        cp.innerTube.visible = false;
        cp.orbMesh.visible = false;
        continue;
      }

      const t = cp.elapsed / CAPTURE_PULSE_DURATION_SEC;
      const envelope =
        t < 0.14
          ? t / 0.14
          : t < 0.68
          ? 1.0
          : Math.max(0, 1 - (t - 0.68) / 0.32);

      cp.outerMat.opacity = 0.62 * envelope;
      cp.innerMat.opacity = 0.96 * envelope;

      // Ease-out traveling energy orb racing from Power Plant core top to Command Base turret
      const easedU = 1 - Math.pow(1 - t, 3);
      cp.curve.getPoint(easedU, cp.orbMesh.position);
      const orbScale = 1.05 + Math.sin(t * Math.PI) * 0.85;
      cp.orbMesh.scale.setScalar(orbScale);
      cp.orbMat.opacity = Math.sin(t * Math.PI) * 0.96;
    }
  }

  private countOwnedPlants(faction: AssaultFaction): number {
    let count = 0;
    for (let i = 0; i < this.powerPlants.length; i++) {
      if (this.powerPlants[i].owner === faction) count++;
    }
    return count;
  }

  // ==========================================================================
  // Base Defense Turrets (Power Slot Gating, Targeting, Firing, 40s Repair)
  // ==========================================================================
  private updateDefenseTurrets(
    dt: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const corpOwned = this.countOwnedPlants('corporate');
    const mercOwned = this.countOwnedPlants('mercenary');
    const player = this.ctx.playerMech;
    const playerAlive = player.hp > 0 && player.rootGroup.visible;
    const enemies = this.ctx.enemyManager.enemies;

    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      const owned = tr.faction === 'corporate' ? corpOwned : mercOwned;

      // Slot 0: always powered; Slot 1: 1+ plant; Slot 2: 2+ plants
      const powered =
        tr.slotIndex === 0 ||
        (tr.slotIndex === 1 && owned >= 1) ||
        (tr.slotIndex === 2 && owned >= 2);
      tr.turret.setPowerEnabled(powered);

      // Update animation & continuous 40s repair timer
      tr.turret.update(dt, this.ctx.particlePool);

      if (tr.turret.state !== 'ACTIVE') continue;

      // Find nearest visible hostile unit within 28.0m
      const rangeSq = tr.turret.attackRange * tr.turret.attackRange;
      let bestDistSq = rangeSq;
      let foundTarget = false;

      if (playerAlive && player.team !== tr.team) {
        const dx = player.rootGroup.position.x - tr.x;
        const dz = player.rootGroup.position.z - tr.z;
        const dSq = dx * dx + dz * dz;
        if (
          dSq <= bestDistSq &&
          this.hasClearLineOfSight(
            tr.x,
            tr.z,
            player.rootGroup.position.x,
            player.rootGroup.position.z,
            obstacles
          )
        ) {
          bestDistSq = dSq;
          _scratchTarget.set(
            player.rootGroup.position.x,
            1.4,
            player.rootGroup.position.z
          );
          foundTarget = true;
        }
      }

      for (let e = 0; e < enemies.length; e++) {
        const bot = enemies[e];
        if (bot.isDead || bot.isAirborneUntargetable || bot.team === tr.team) {
          continue;
        }
        const dx = bot.mesh.position.x - tr.x;
        const dz = bot.mesh.position.z - tr.z;
        const dSq = dx * dx + dz * dz;
        if (
          dSq < bestDistSq &&
          this.hasClearLineOfSight(
            tr.x,
            tr.z,
            bot.mesh.position.x,
            bot.mesh.position.z,
            obstacles
          )
        ) {
          bestDistSq = dSq;
          _scratchTarget.set(bot.mesh.position.x, 1.4, bot.mesh.position.z);
          foundTarget = true;
        }
      }

      if (foundTarget) {
        tr.turret.aimAt(_scratchTarget);
        tr.fireCooldown -= dt;
        if (tr.fireCooldown <= 0) {
          tr.fireCooldown = TURRET_FIRE_INTERVAL;
          this.fireTurretAutocannon(tr, _scratchTarget);
        }
      } else {
        tr.fireCooldown = Math.max(0, tr.fireCooldown - dt);
      }
    }
  }

  private hasClearLineOfSight(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.01) return true;

    _scratchRay.origin.set(x0, 1.6, z0);
    _scratchRay.direction.set(dx / dist, 0, dz / dist);

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.isBoundaryWall) continue;
      const hit = _scratchRay.intersectBox(obs.boundingBox, _scratchBoxHit);
      if (hit) {
        const hitDist = _scratchRay.origin.distanceTo(hit);
        if (hitDist < dist - 0.5) {
          return false;
        }
      }
    }
    return true;
  }

  private fireTurretAutocannon(
    tr: TurretRuntime,
    targetPos: THREE.Vector3
  ): void {
    let bolt: PooledTurretBolt | null = null;
    for (let i = 0; i < this.turretBoltPool.length; i++) {
      if (!this.turretBoltPool[i].active) {
        bolt = this.turretBoltPool[i];
        break;
      }
    }
    if (!bolt) return;

    const muzzle = tr.turret.getMuzzleWorldPosition(_scratchMuzzle);
    tr.turret.triggerRecoil();

    _scratchDir.subVectors(targetPos, muzzle);
    _scratchDir.y = 0;
    if (_scratchDir.lengthSq() < 0.0001) {
      _scratchDir.set(0, 0, 1);
    } else {
      _scratchDir.normalize();
    }

    const vfx = getAssaultCombatVfxAssets();
    bolt.active = true;
    bolt.shooterTeam = tr.team;
    bolt.shooterCallsign =
      tr.faction === 'corporate' ? 'CORP TURRET' : 'MERC TURRET';
    bolt.position.copy(muzzle);
    bolt.prevPosition.copy(muzzle);
    bolt.velocity.copy(_scratchDir).multiplyScalar(TURRET_SHOT_SPEED);
    bolt.traveled = 0;
    bolt.mesh.material =
      tr.faction === 'corporate' ? vfx.corpTurretMat : vfx.mercTurretMat;
    bolt.mesh.position.copy(muzzle);
    bolt.mesh.rotation.set(0, Math.atan2(_scratchDir.x, _scratchDir.z), 0);
    bolt.mesh.visible = true;

    this.ctx.particlePool.spawnMuzzleFlash(
      muzzle,
      _scratchDir,
      tr.faction === 'corporate' ? 0x38bdf8 : 0xf97316,
      0.8
    );
  }

  private updateTurretBolts(
    dt: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const player = this.ctx.playerMech;
    const playerAlive = player.hp > 0 && player.rootGroup.visible;
    const enemies = this.ctx.enemyManager.enemies;
    const particles = this.ctx.particlePool;

    for (let i = 0; i < this.turretBoltPool.length; i++) {
      const b = this.turretBoltPool[i];
      if (!b.active) continue;

      b.prevPosition.copy(b.position);
      b.position.addScaledVector(b.velocity, dt);
      b.traveled += TURRET_SHOT_SPEED * dt;
      b.mesh.position.copy(b.position);

      if (b.traveled >= TURRET_SHOT_MAX_DIST) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      // 1. Blocked by obstacles
      let blocked = false;
      for (let o = 0; o < obstacles.length; o++) {
        if (obstacles[o].boundingBox.containsPoint(b.position)) {
          particles.spawnImpactBurst(b.position, 0xfbbf24, 2, 0.8);
          blocked = true;
          break;
        }
      }
      if (blocked) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      // 2. Hit opposing Player Mech
      if (playerAlive && b.shooterTeam !== player.team) {
        const dx = b.position.x - player.rootGroup.position.x;
        const dz = b.position.z - player.rootGroup.position.z;
        if (dx * dx + dz * dz <= 1.35 * 1.35) {
          const shouldShake = player.applyDamage(
            TURRET_SHOT_DAMAGE,
            false,
            b.shooterCallsign
          );
          if (shouldShake) {
            this.ctx.onCameraShake(0.14, 0.1);
          }
          particles.spawnImpactBurst(b.position, 0xf97316, 3, 0.9);
          b.active = false;
          b.mesh.visible = false;
          continue;
        }
      }

      // 3. Hit opposing Bots
      for (let e = enemies.length - 1; e >= 0; e--) {
        const bot = enemies[e];
        if (bot.isDead || bot.isAirborneUntargetable || bot.team === b.shooterTeam) {
          continue;
        }
        const dx = b.position.x - bot.mesh.position.x;
        const dz = b.position.z - bot.mesh.position.z;
        if (dx * dx + dz * dz <= 1.45 * 1.45) {
          _scratchDir.copy(b.velocity).normalize();
          bot.takeDamage(TURRET_SHOT_DAMAGE, _scratchDir, 1.2, b.shooterCallsign);
          particles.spawnImpactBurst(b.position, 0xf97316, 3, 0.9);
          if (bot.hp <= 0) {
            this.ctx.enemyManager.destroyEnemyAt(
              e,
              particles,
              this.ctx.onCameraShake,
              b.shooterCallsign
            );
          }
          b.active = false;
          b.mesh.visible = false;
          break;
        }
      }
    }
  }

  // ==========================================================================
  // 4-Tier Siege Firepower, Tier 2 Artillery & Tier 3 Overcharge Beam
  // ==========================================================================
  private updateSiegeAndOvercharge(dt: number): void {
    const corpBase = this.corporateBase;
    const mercBase = this.mercenaryBase;
    if (!corpBase || !mercBase) return;
    if (corpBase.isDestroyed || mercBase.isDestroyed) return;

    const corpOwned = this.countOwnedPlants('corporate');
    const mercOwned = this.countOwnedPlants('mercenary');

    // Keep siege turrets aimed at opposing Command Base
    corpBase.aimSiegeTurretAt(mercBase.group.position);
    mercBase.aimSiegeTurretAt(corpBase.group.position);

    // ------------------------------------------------------------------------
    // Tier 3 OVERCHARGE State Machine
    // ------------------------------------------------------------------------
    if (this.overchargePhase === 'IDLE') {
      if (corpOwned === 3 || mercOwned === 3) {
        const attacker: AssaultFaction =
          corpOwned === 3 ? 'corporate' : 'mercenary';
        this.overchargePhase = 'CHARGING';
        this.overchargeFaction = attacker;
        this.overchargeTimer = OVERCHARGE_DURATION_SEC;

        // Lock all 3 Power Plants immediately
        for (let i = 0; i < this.powerPlants.length; i++) {
          this.powerPlants[i].isLocked = true;
          this.powerPlants[i].isContested = false;
        }

        corpBase.setPowerTier(attacker === 'corporate' ? 3 : 0);
        mercBase.setPowerTier(attacker === 'mercenary' ? 3 : 0);
        corpBase.setOverchargeProgress(0);
        mercBase.setOverchargeProgress(0);

        this.ctx.onCameraShake(0.36, 0.35);
        this.ctx.onEmitTelemetry();
        return;
      }
    } else if (this.overchargePhase === 'CHARGING') {
      this.overchargeTimer = Math.max(0, this.overchargeTimer - dt);
      const progress = THREE.MathUtils.clamp(
        1.0 - this.overchargeTimer / OVERCHARGE_DURATION_SEC,
        0,
        1
      );

      const attacker = this.overchargeFaction ?? 'corporate';
      const attackerBase = attacker === 'corporate' ? corpBase : mercBase;
      const targetBase = attacker === 'corporate' ? mercBase : corpBase;

      attackerBase.setPowerTier(3);
      attackerBase.setOverchargeProgress(progress);
      targetBase.setPowerTier(0);
      targetBase.setOverchargeProgress(0);

      // +25% Thruster Recovery Bonus for attacking faction units
      this.applyOverchargeThrusterBonus(factionToTeam(attacker), dt);

      if (this.overchargeTimer <= 0) {
        // FIRE COLOSSAL ORBITAL SIEGE BEAM (4,500 DMG)
        attackerBase.triggerSiegeRecoil();
        attackerBase.setOverchargeProgress(0);
        this.fireOrbitalSiegeBeam(attacker, targetBase);
        this.overchargePhase = 'COOLDOWN';
        this.overchargeTimer = OVERCHARGE_COOLDOWN_SEC;
        this.ctx.onEmitTelemetry();
      }
      return;
    } else if (this.overchargePhase === 'COOLDOWN') {
      this.overchargeTimer = Math.max(0, this.overchargeTimer - dt);
      corpBase.setOverchargeProgress(0);
      mercBase.setOverchargeProgress(0);

      if (this.overchargeTimer <= 0) {
        // Neutralize & unlock all 3 Power Plants (A, B, C)
        for (let i = 0; i < this.powerPlants.length; i++) {
          const p = this.powerPlants[i];
          p.owner = 'neutral';
          p.captureProgress = 0;
          p.isContested = false;
          p.isLocked = false;
          p.node.setOwnerState('neutral', false, 0, null, false);
        }
        this.overchargePhase = 'IDLE';
        this.overchargeFaction = null;
        corpBase.setPowerTier(0);
        mercBase.setPowerTier(0);
        this.ctx.onEmitTelemetry();
      }
      return;
    }

    // ------------------------------------------------------------------------
    // Normal Tier 0 / Tier 1 / Tier 2 Siege & Artillery Progression
    // ------------------------------------------------------------------------
    const corpTier = Math.min(2, corpOwned) as AssaultPowerTier;
    const mercTier = Math.min(2, mercOwned) as AssaultPowerTier;
    corpBase.setPowerTier(corpTier);
    mercBase.setPowerTier(mercTier);
    corpBase.setOverchargeProgress(0);
    mercBase.setOverchargeProgress(0);

    // Corporate Siege Fire
    if (corpTier >= 1) {
      this.corpSiegeCooldown -= dt;
      if (this.corpSiegeCooldown <= 0) {
        if (corpTier === 1) {
          this.corpSiegeCooldown = SIEGE_TIER1_INTERVAL_SEC;
          this.launchSiegeShell(
            corpBase,
            mercBase,
            SIEGE_TIER1_DAMAGE,
            0
          );
        } else {
          this.corpSiegeCooldown = SIEGE_TIER2_INTERVAL_SEC;
          this.launchSiegeShell(
            corpBase,
            mercBase,
            Math.floor(SIEGE_TIER2_DAMAGE * 0.5),
            -1.4
          );
          this.launchSiegeShell(
            corpBase,
            mercBase,
            Math.ceil(SIEGE_TIER2_DAMAGE * 0.5),
            1.4
          );
        }
      }
    } else {
      this.corpSiegeCooldown = Math.min(
        this.corpSiegeCooldown,
        SIEGE_TIER1_INTERVAL_SEC * 0.5
      );
    }

    // Mercenary Siege Fire
    if (mercTier >= 1) {
      this.mercSiegeCooldown -= dt;
      if (this.mercSiegeCooldown <= 0) {
        if (mercTier === 1) {
          this.mercSiegeCooldown = SIEGE_TIER1_INTERVAL_SEC;
          this.launchSiegeShell(
            mercBase,
            corpBase,
            SIEGE_TIER1_DAMAGE,
            0
          );
        } else {
          this.mercSiegeCooldown = SIEGE_TIER2_INTERVAL_SEC;
          this.launchSiegeShell(
            mercBase,
            corpBase,
            Math.floor(SIEGE_TIER2_DAMAGE * 0.5),
            -1.4
          );
          this.launchSiegeShell(
            mercBase,
            corpBase,
            Math.ceil(SIEGE_TIER2_DAMAGE * 0.5),
            1.4
          );
        }
      }
    } else {
      this.mercSiegeCooldown = Math.min(
        this.mercSiegeCooldown,
        SIEGE_TIER1_INTERVAL_SEC * 0.5
      );
    }

    // Tier 2 Vertical Artillery Support (Every 16.0s -> 3 strikes, zero friendly fire)
    if (corpTier === 2) {
      this.corpArtilleryCooldown -= dt;
      if (this.corpArtilleryCooldown <= 0) {
        this.corpArtilleryCooldown = ARTILLERY_INTERVAL_SEC;
        this.launchTier2VerticalArtillery('corporate');
      }
    }
    if (mercTier === 2) {
      this.mercArtilleryCooldown -= dt;
      if (this.mercArtilleryCooldown <= 0) {
        this.mercArtilleryCooldown = ARTILLERY_INTERVAL_SEC;
        this.launchTier2VerticalArtillery('mercenary');
      }
    }
  }

  private applyOverchargeThrusterBonus(attackingTeam: TeamId, dt: number): void {
    const player = this.ctx.playerMech;
    if (
      player.hp > 0 &&
      player.team === attackingTeam &&
      !player.isThrusting &&
      player.thrusterGauge < player.maxThruster
    ) {
      player.thrusterGauge = Math.min(
        player.maxThruster,
        player.thrusterGauge + OVERCHARGE_THRUSTER_BONUS_PER_SEC * dt
      );
      if (
        player.thrusterOverheated &&
        player.thrusterGauge >= player.maxThruster * 0.8
      ) {
        player.thrusterOverheated = false;
      }
    }
  }

  private launchSiegeShell(
    attackerBase: CommandBase,
    targetBase: CommandBase,
    damage: number,
    lateralOffset: number
  ): void {
    let shell: PooledSiegeShell | null = null;
    for (let i = 0; i < this.siegeShellPool.length; i++) {
      if (!this.siegeShellPool[i].active) {
        shell = this.siegeShellPool[i];
        break;
      }
    }
    if (!shell) return;

    const muzzle = attackerBase.getSiegeMuzzleWorldPosition(_scratchMuzzle);
    attackerBase.triggerSiegeRecoil();

    const vfx = getAssaultCombatVfxAssets();
    const isCorp = attackerBase.faction === 'corporate';
    const mat = isCorp ? vfx.corpSiegeMat : vfx.mercSiegeMat;

    shell.active = true;
    shell.attackerFaction = attackerBase.faction;
    shell.targetFaction = targetBase.faction;
    shell.damage = damage;
    shell.startPos.copy(muzzle);
    shell.startPos.x += lateralOffset * 0.55;
    shell.startPos.z += lateralOffset * 0.55;

    shell.endPos.set(
      targetBase.group.position.x + lateralOffset * 1.15,
      4.2,
      targetBase.group.position.z - lateralOffset * 1.15
    );
    shell.elapsed = 0;
    shell.duration = lateralOffset === 0 ? 1.85 : 1.65;
    shell.arcHeight = lateralOffset === 0 ? 34.0 : 30.0;

    shell.headMesh.material = mat;
    shell.trailMesh.material = mat;
    shell.group.position.copy(shell.startPos);
    shell.group.visible = true;

    this.ctx.particlePool.spawnMuzzleFlash(
      muzzle,
      _scratchDir.subVectors(shell.endPos, muzzle).normalize(),
      isCorp ? 0x38bdf8 : 0xf97316,
      2.1
    );
  }

  private updateSiegeShells(dt: number): void {
    for (let i = 0; i < this.siegeShellPool.length; i++) {
      const s = this.siegeShellPool[i];
      if (!s.active) continue;

      s.elapsed += dt;
      const t = Math.min(1.0, s.elapsed / s.duration);
      const prevT = Math.max(0, t - 0.03);

      const x = THREE.MathUtils.lerp(s.startPos.x, s.endPos.x, t);
      const z = THREE.MathUtils.lerp(s.startPos.z, s.endPos.z, t);
      const y =
        THREE.MathUtils.lerp(s.startPos.y, s.endPos.y, t) +
        4.0 * s.arcHeight * t * (1.0 - t);

      const px = THREE.MathUtils.lerp(s.startPos.x, s.endPos.x, prevT);
      const pz = THREE.MathUtils.lerp(s.startPos.z, s.endPos.z, prevT);
      const py =
        THREE.MathUtils.lerp(s.startPos.y, s.endPos.y, prevT) +
        4.0 * s.arcHeight * prevT * (1.0 - prevT);

      s.group.position.set(x, y, z);
      _scratchVecC.set(x - px, y - py, z - pz);
      if (_scratchVecC.lengthSq() > 0.0001) {
        s.group.lookAt(x + _scratchVecC.x, y + _scratchVecC.y, z + _scratchVecC.z);
      }

      if (t >= 1.0) {
        s.active = false;
        s.group.visible = false;

        const targetBase =
          s.targetFaction === 'corporate'
            ? this.corporateBase
            : this.mercenaryBase;
        if (targetBase && !targetBase.isDestroyed) {
          this.applyCommandBaseDamage(targetBase, s.damage, 'siege');
          this.ctx.particlePool.spawnMissileExplosion(s.endPos, 6.4);
          const distToPlayer = Math.hypot(
            this.ctx.playerMech.rootGroup.position.x - s.endPos.x,
            this.ctx.playerMech.rootGroup.position.z - s.endPos.z
          );
          if (distToPlayer < 45) {
            this.ctx.onCameraShake(0.32, 0.24);
          }
        }
      }
    }
  }

  private launchTier2VerticalArtillery(attackerFaction: AssaultFaction): void {
    const attackerTeam = factionToTeam(attackerFaction);
    const enemyFaction: AssaultFaction =
      attackerFaction === 'corporate' ? 'mercenary' : 'corporate';
    const enemyTeam: TeamId = attackerTeam === 'blue' ? 'red' : 'blue';

    // Build prioritized frontline target coordinates (enemy-held plants & living enemy mechs)
    const candidates: [number, number][] = [];

    for (let i = 0; i < this.powerPlants.length; i++) {
      const p = this.powerPlants[i];
      if (p.owner === enemyFaction || p.isContested) {
        candidates.push([p.x, p.z]);
      }
    }

    const player = this.ctx.playerMech;
    if (player.hp > 0 && player.rootGroup.visible && player.team === enemyTeam) {
      candidates.push([player.rootGroup.position.x, player.rootGroup.position.z]);
    }

    const enemies = this.ctx.enemyManager.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const bot = enemies[i];
      if (!bot.isDead && !bot.isAirborneUntargetable && bot.team === enemyTeam) {
        candidates.push([bot.mesh.position.x, bot.mesh.position.z]);
      }
    }

    if (candidates.length === 0) {
      const enemyBase =
        enemyFaction === 'corporate' ? this.corporateBase : this.mercenaryBase;
      if (enemyBase) {
        candidates.push([
          enemyBase.group.position.x,
          enemyBase.group.position.z,
        ]);
      } else {
        candidates.push([0, 0]);
      }
    }

    let spawned = 0;
    for (let k = 0; k < ARTILLERY_STRIKE_COUNT; k++) {
      let slot: PooledArtilleryStrike | null = null;
      for (let i = 0; i < this.artilleryPool.length; i++) {
        if (!this.artilleryPool[i].active) {
          slot = this.artilleryPool[i];
          break;
        }
      }
      if (!slot) break;

      const baseTarget = candidates[k % candidates.length];
      const scatterAngle = (k * 2.1) + Math.random() * 0.9;
      const scatterDist = k === 0 ? 1.5 : 3.2 + Math.random() * 2.5;
      const limit = this.ctx.getArenaLimit() - 6;
      const tx = THREE.MathUtils.clamp(
        baseTarget[0] + Math.cos(scatterAngle) * scatterDist,
        -limit,
        limit
      );
      const tz = THREE.MathUtils.clamp(
        baseTarget[1] + Math.sin(scatterAngle) * scatterDist,
        -limit,
        limit
      );

      slot.active = true;
      slot.attackerTeam = attackerTeam;
      slot.attackerFaction = attackerFaction;
      slot.targetX = tx;
      slot.targetZ = tz;
      slot.elapsed = -k * 0.22; // Slight stagger across the 3 shells
      slot.impacted = false;

      const ringColor = attackerFaction === 'corporate' ? 0x38bdf8 : 0xef4444;
      slot.outerMat.color.setHex(ringColor);
      slot.fillMat.color.setHex(ringColor);
      slot.outerMat.opacity = 0.85;
      slot.fillMat.opacity = 0.16;
      slot.fillDisk.scale.setScalar(0.1);
      slot.outerRing.visible = true;
      slot.fillDisk.visible = true;
      slot.shellMesh.visible = false;
      slot.blastRing.visible = false;
      slot.group.position.set(tx, 0, tz);
      slot.group.visible = true;
      spawned++;
    }

    if (spawned > 0 && !this.activeAlertKey) {
      this.triggerTacticalAlert('hud_assault_artillery_alert', 'info');
    }
  }

  private updateArtilleryStrikes(dt: number): void {
    const player = this.ctx.playerMech;
    const playerAlive = player.hp > 0 && player.rootGroup.visible;
    const enemies = this.ctx.enemyManager.enemies;
    const particles = this.ctx.particlePool;

    for (let i = 0; i < this.artilleryPool.length; i++) {
      const a = this.artilleryPool[i];
      if (!a.active) continue;

      a.elapsed += dt;
      if (a.elapsed < 0) {
        a.group.visible = false;
        continue;
      }
      a.group.visible = true;

      if (!a.impacted) {
        const ratio = Math.min(1.0, a.elapsed / ARTILLERY_WARNING_SEC);
        a.fillDisk.scale.setScalar(0.15 + ratio * 0.85);
        a.fillMat.opacity = 0.14 + ratio * 0.32;
        a.outerMat.opacity = 0.65 + 0.35 * Math.sin(a.elapsed * 22.0);

        // High-speed vertical descending shell during final 0.3s
        if (ratio > 0.7) {
          const dropT = (ratio - 0.7) / 0.3;
          a.shellMesh.visible = true;
          a.shellMesh.position.set(0, THREE.MathUtils.lerp(42.0, 1.5, dropT), 0);
        }

        if (a.elapsed >= ARTILLERY_WARNING_SEC) {
          a.impacted = true;
          a.outerRing.visible = false;
          a.fillDisk.visible = false;
          a.shellMesh.visible = false;
          a.blastRing.visible = true;
          a.blastRing.scale.setScalar(1.0);
          a.blastRingMat.opacity = 0.92;

          // Zero Friendly Fire: damage ONLY opposing team units inside 4.2m blast radius
          const radSq = ARTILLERY_BLAST_RADIUS * ARTILLERY_BLAST_RADIUS;
          const callsign =
            a.attackerFaction === 'corporate'
              ? 'CORP ARTILLERY'
              : 'MERC ARTILLERY';

          if (playerAlive && player.team !== a.attackerTeam) {
            const dx = player.rootGroup.position.x - a.targetX;
            const dz = player.rootGroup.position.z - a.targetZ;
            if (dx * dx + dz * dz <= radSq) {
              const shouldShake = player.applyDamage(
                ARTILLERY_BLAST_DAMAGE,
                false,
                callsign
              );
              if (shouldShake) {
                this.ctx.onCameraShake(0.42, 0.24);
              }
            }
          }

          for (let e = enemies.length - 1; e >= 0; e--) {
            const bot = enemies[e];
            if (
              bot.isDead ||
              bot.isAirborneUntargetable ||
              bot.team === a.attackerTeam
            ) {
              continue;
            }
            const dx = bot.mesh.position.x - a.targetX;
            const dz = bot.mesh.position.z - a.targetZ;
            if (dx * dx + dz * dz <= radSq) {
              const dist = Math.max(0.01, Math.hypot(dx, dz));
              _scratchDir.set(dx / dist, 0, dz / dist);
              bot.takeDamage(ARTILLERY_BLAST_DAMAGE, _scratchDir, 3.2, callsign);
              if (bot.hp <= 0) {
                this.ctx.enemyManager.destroyEnemyAt(
                  e,
                  particles,
                  this.ctx.onCameraShake,
                  callsign
                );
              }
            }
          }

          particles.spawnMissileExplosion(
            _scratchVecA.set(a.targetX, 0.9, a.targetZ),
            ARTILLERY_BLAST_RADIUS
          );
        }
      } else {
        const postElapsed = a.elapsed - ARTILLERY_WARNING_SEC;
        const postRatio = postElapsed / 0.45;
        if (postRatio >= 1.0) {
          a.active = false;
          a.group.visible = false;
          a.blastRing.visible = false;
        } else {
          a.blastRing.scale.setScalar(1.0 + postRatio * (ARTILLERY_BLAST_RADIUS * 1.35));
          a.blastRingMat.opacity = (1.0 - postRatio) * 0.85;
        }
      }
    }
  }

  private fireOrbitalSiegeBeam(
    attackerFaction: AssaultFaction,
    targetBase: CommandBase
  ): void {
    const beam = this.orbitalBeam;
    const isCorp = attackerFaction === 'corporate';

    this.applyCommandBaseDamage(targetBase, OVERCHARGE_BEAM_DAMAGE, 'siege');
    this.ctx.onCameraShake(0.95, 0.85);

    this.ctx.particlePool.spawnOrbitalStrikeExplosion(
      _scratchVecA.set(
        targetBase.group.position.x,
        0.5,
        targetBase.group.position.z
      ),
      9.5
    );

    if (!beam) return;

    beam.active = true;
    beam.elapsed = 0;
    beam.group.position.set(
      targetBase.group.position.x,
      0,
      targetBase.group.position.z
    );
    beam.coreMat.color.setHex(isCorp ? 0xe0f2fe : 0xfef3c7);
    beam.sheathMat.color.setHex(isCorp ? 0x38bdf8 : 0xf97316);
    for (let r = 0; r < beam.ringMats.length; r++) {
      beam.ringMats[r].color.setHex(isCorp ? 0x7dd3fc : 0xfdba74);
      beam.ringMats[r].opacity = 0.95;
      beam.rings[r].scale.setScalar(2.0);
    }
    beam.group.visible = true;
  }

  private updateOrbitalBeam(dt: number): void {
    const beam = this.orbitalBeam;
    if (!beam || !beam.active) return;

    beam.elapsed += dt;
    const t = beam.elapsed / beam.duration;
    if (t >= 1.0) {
      beam.active = false;
      beam.group.visible = false;
      return;
    }

    // Punchy peak during first 0.55s then smooth fade
    const widthPulse =
      t < 0.25
        ? THREE.MathUtils.lerp(0.35, 1.45, t / 0.25)
        : THREE.MathUtils.lerp(1.45, 0.12, (t - 0.25) / 0.75);
    const flicker = 0.92 + 0.08 * Math.sin(beam.elapsed * 55.0);

    beam.coreMesh.scale.set(widthPulse * flicker, 1, widthPulse * flicker);
    beam.sheathMesh.scale.set(
      widthPulse * 1.15 * flicker,
      1,
      widthPulse * 1.15 * flicker
    );

    const alphaFade = t < 0.4 ? 1.0 : Math.max(0, 1.0 - (t - 0.4) / 0.6);
    beam.coreMat.opacity = 0.95 * alphaFade;
    beam.sheathMat.opacity = 0.55 * alphaFade;

    for (let r = 0; r < beam.rings.length; r++) {
      const ringT = Math.max(0, Math.min(1, (t - r * 0.12) / 0.72));
      const radiusScale = 2.0 + ringT * 26.0;
      beam.rings[r].scale.setScalar(radiusScale);
      beam.ringMats[r].opacity = (1.0 - ringT) * 0.88;
    }
  }

  // ==========================================================================
  // Victory Conditions (Base Destruction OR 10-Minute Remaining HP Decision)
  // ==========================================================================
  public override evaluatePostCombat(): boolean {
    const state = this.ctx.getGameState();
    if (state !== 'PLAYING' && state !== 'SWAP_MENU') {
      return false;
    }
    if (!this.corporateBase || !this.mercenaryBase) {
      return false;
    }

    // 1. Instant Victory on Command Base Destruction (0 HP)
    if (this.corporateBase.isDestroyed || this.mercenaryBase.isDestroyed) {
      this.baseDestroyedVictory = true;
      if (this.corporateBase.isDestroyed && this.mercenaryBase.isDestroyed) {
        this.matchWinner = 'DRAW';
      } else if (this.mercenaryBase.isDestroyed) {
        this.matchWinner = 'BLUE';
      } else {
        this.matchWinner = 'RED';
      }
      this.ctx.onRequestStateChange('RESULT');
      this.ctx.onEmitTelemetry();
      return true;
    }

    // 2. 10-Minute Match Timer Expiration -> Higher remaining Base HP wins (tie-breaker: total kills)
    if (this.matchTimeRemaining <= 0) {
      const corpHp = Math.ceil(this.corporateBase.hp);
      const mercHp = Math.ceil(this.mercenaryBase.hp);
      if (corpHp > mercHp) {
        this.matchWinner = 'BLUE';
      } else if (mercHp > corpHp) {
        this.matchWinner = 'RED';
      } else {
        const blueKills = this.ctx.enemyManager.blueTeamScore;
        const redKills = this.ctx.enemyManager.redTeamScore;
        this.matchWinner =
          blueKills > redKills ? 'BLUE' : redKills > blueKills ? 'RED' : 'DRAW';
      }
      this.ctx.onRequestStateChange('RESULT');
      this.ctx.onEmitTelemetry();
      return true;
    }

    return false;
  }

  // ==========================================================================
  // Telemetry & Minimap Snapshots
  // ==========================================================================
  private buildBaseSnapshot(faction: AssaultFaction): AssaultBaseSnapshot {
    const base =
      faction === 'corporate' ? this.corporateBase : this.mercenaryBase;
    const turretSnaps: AssaultTurretSnapshot[] = [];
    for (let i = 0; i < this.turrets.length; i++) {
      const tr = this.turrets[i];
      if (tr.faction !== faction) continue;
      turretSnaps.push({
        slotIndex: tr.slotIndex,
        faction: tr.faction,
        x: tr.x,
        z: tr.z,
        hp: Math.ceil(tr.turret.hp),
        maxHp: tr.turret.maxHp,
        state: tr.turret.state,
        repairProgress: tr.turret.repairProgress,
        repairRemainingSec:
          tr.turret.state === 'DESTROYED_REPAIRING'
            ? Math.max(
                0,
                tr.turret.repairDuration * (1 - tr.turret.repairProgress)
              )
            : 0,
      });
    }

    return {
      faction,
      x: base ? base.group.position.x : faction === 'corporate' ? -75 : 75,
      z: base ? base.group.position.z : faction === 'corporate' ? 75 : -75,
      hp: base ? Math.ceil(base.hp) : COMMAND_BASE_MAX_HP,
      maxHp: base ? base.maxHp : COMMAND_BASE_MAX_HP,
      powerTier: base ? base.powerTier : 0,
      isDestroyed: base ? base.isDestroyed : false,
      turrets: turretSnaps,
    };
  }

  private buildPowerPlantSnapshots(): AssaultPowerPlantSnapshot[] {
    const list: AssaultPowerPlantSnapshot[] = [];
    for (let i = 0; i < this.powerPlants.length; i++) {
      const p = this.powerPlants[i];
      list.push({
        id: p.id,
        x: p.x,
        z: p.z,
        owner: p.owner,
        captureProgress: p.captureProgress,
        isContested: p.isContested,
        isLocked: p.isLocked,
      });
    }
    return list;
  }

  public override getMinimapAssaultSnapshot(): AssaultMinimapSnapshot | null {
    if (!this.structuresInitialized) return null;
    return {
      corporateBase: this.buildBaseSnapshot('corporate'),
      mercenaryBase: this.buildBaseSnapshot('mercenary'),
      powerPlants: this.buildPowerPlantSnapshots(),
    };
  }

  public override getTelemetry(activeEnemyCount: number): ModeTelemetrySnapshot {
    const baseTelemetry = super.getTelemetry(activeEnemyCount);
    const assaultSnapshot: AssaultTelemetrySnapshot = {
      corporateBase: this.buildBaseSnapshot('corporate'),
      mercenaryBase: this.buildBaseSnapshot('mercenary'),
      powerPlants: this.buildPowerPlantSnapshots(),
      overchargeFaction: this.overchargeFaction,
      overchargePhase: this.overchargePhase,
      overchargeTimeRemaining: this.overchargeTimer,
      overchargeProgress:
        this.overchargePhase === 'CHARGING'
          ? THREE.MathUtils.clamp(
              1 - this.overchargeTimer / OVERCHARGE_DURATION_SEC,
              0,
              1
            )
          : 0,
      activeAlertKey: this.activeAlertKey,
      activeAlertTone: this.activeAlertTone,
      baseDestroyedVictory: this.baseDestroyedVictory,
      intro: this.introSequence.getTelemetrySnapshot(),
    };

    return {
      ...baseTelemetry,
      tdmTargetScore: COMMAND_BASE_MAX_HP,
      tdmTimeRemaining: this.matchTimeRemaining,
      dominationZones: EMPTY_DOMINATION_SNAPSHOTS,
      isDominationLockdown: false,
      dominationLockdownBannerTimer: 0,
      assault: assaultSnapshot,
    };
  }
}

export const ASSAULT_MATCH_DURATION_SEC = PVP_MATCH_DURATION_SEC;
