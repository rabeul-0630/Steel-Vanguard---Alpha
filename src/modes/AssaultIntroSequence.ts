/**
 * @file AssaultIntroSequence.ts
 * @description [Phase 100-B2] Domination: Assault Dedicated 4.5s Hybrid Intro Controller:
 * - Phase 1 (0.0s ~ 1.5s): Low-angle oblique CatmullRomCurve3 sweep across the Enemy Command Base
 *   (~22m distance, ~14m height) with live world-to-screen target lock-on projection.
 * - Phase 2 (1.5s ~ 3.0s): High-altitude (Y = 26m) recon flyover across Power Plants A -> B -> C,
 *   triggering sequential plasma core flashes and 0.8s AdditiveBlending energy transmission pulse
 *   lines streaming toward the Friendly Command Base.
 * - Phase 3 (3.0s ~ 4.5s): Rapid dive zoom-in onto the Friendly Command Base front, synchronized
 *   Slot 0 Defense Turret vertical deployment (t = 3.0s), abreast squadron 6.5m booster launch
 *   (t = 3.8s ~ 4.5s) with safe obstacle/structure vector validation, and 3-2-1-ENGAGE countdown.
 * - Supports instant [SPACE] cockpit view switch (0.2s smooth snap) while fairly preserving the
 *   4.5s launch timer and [B] loadout swap availability.
 * - Strictly cleans up and disposes all temporary 3D VFX meshes at t = 4.5s or mode exit.
 */

import * as THREE from 'three';
import { SCENE_CONFIG, TeamId } from '../config/SceneConfig';
import type { CoreMech } from '../entities/CoreMech';
import { TdmBot, type Enemy } from '../entities/enemies/Enemy';
import type { ParticlePoolManager } from '../entities/effects/ParticlePoolManager';
import type { IsometricCameraRig } from '../core/IsometricCameraRig';
import type { ObstacleEntity } from '../world/ObstacleManager';
import type {
  AssaultFaction,
  BaseDefenseTurret,
  CommandBase,
  PowerPlantNode,
} from '../entities/assault';
import type { AssaultIntroTelemetrySnapshot } from './BaseGameMode';

export const ASSAULT_INTRO_DURATION_SEC = 4.5;
const PHASE1_END_SEC = 1.5;
const PHASE2_END_SEC = 3.0;
const SQUAD_LAUNCH_START_SEC = 3.8;
const SQUAD_LAUNCH_DISTANCE = 6.5;
const PULSE_LINE_DURATION_SEC = 0.8;
const CORE_FLASH_DURATION_SEC = 0.65;
const COCKPIT_SNAP_DURATION_SEC = 0.2;

const PLANT_SCAN_TRIGGER_TIMES: readonly number[] = [1.68, 2.12, 2.56];

// Pre-allocated scratch helpers (Zero GC in 60fps loop)
const _camPos = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _liveCombatPos = new THREE.Vector3();
const _liveCombatLook = new THREE.Vector3();
const _scratchDir = new THREE.Vector3();
const _scratchPt = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _upAxis = new THREE.Vector3(0, 1, 0);

function easeInOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

interface LaunchUnitTrack {
  readonly isPlayer: boolean;
  readonly playerMech?: CoreMech;
  readonly bot?: Enemy;
  readonly team: TeamId;
  readonly facingYaw: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly startPos: THREE.Vector3;
  readonly endPos: THREE.Vector3;
  wakeAccum: number;
}

interface TransmissionPulseVisual {
  readonly plantIndex: number;
  readonly curve: THREE.QuadraticBezierCurve3;
  readonly outerTube: THREE.Mesh;
  readonly outerMat: THREE.MeshBasicMaterial;
  readonly innerTube: THREE.Mesh;
  readonly innerMat: THREE.MeshBasicMaterial;
  readonly surgeOrb: THREE.Mesh;
  readonly surgeMat: THREE.MeshBasicMaterial;
  readonly flashHalo: THREE.Mesh;
  readonly flashHaloMat: THREE.MeshBasicMaterial;
  readonly flashBeacon: THREE.Mesh;
  readonly flashBeaconMat: THREE.MeshBasicMaterial;
  readonly flashRing: THREE.Mesh;
  readonly flashRingMat: THREE.MeshBasicMaterial;
  readonly geometries: THREE.BufferGeometry[];
  triggered: boolean;
  elapsed: number;
}

export interface AssaultIntroStartParams {
  readonly scene: THREE.Scene;
  readonly cameraRig: IsometricCameraRig;
  readonly playerMech: CoreMech;
  readonly enemies: readonly Enemy[];
  readonly friendlyBase: CommandBase;
  readonly enemyBase: CommandBase;
  readonly friendlyFaction: AssaultFaction;
  readonly powerPlants: readonly PowerPlantNode[];
  readonly turrets: readonly BaseDefenseTurret[];
  readonly obstacles: readonly ObstacleEntity[];
  readonly arenaLimit: number;
  readonly particlePool: ParticlePoolManager;
  readonly onCameraShake: (intensity: number, duration: number) => void;
  readonly onDeploySlot0Turrets: () => void;
}

export class AssaultIntroSequence {
  public active = false;
  public elapsed = 0;
  public cameraSkipped = false;

  private scene: THREE.Scene | null = null;
  private vfxRoot: THREE.Group | null = null;
  private sharedFlashHaloGeo: THREE.CylinderGeometry | null = null;
  private sharedSurgeOrbGeo: THREE.SphereGeometry | null = null;
  private sharedFlashRingGeo: THREE.RingGeometry | null = null;

  private posCurve: THREE.CatmullRomCurve3 | null = null;
  private lookCurve: THREE.CatmullRomCurve3 | null = null;
  private enemyBasePos = new THREE.Vector3();
  private friendlyBasePos = new THREE.Vector3();
  private friendlyBaseRef: CommandBase | null = null;
  private enemyBaseRef: CommandBase | null = null;

  private readonly pulseVisuals: TransmissionPulseVisual[] = [];
  private readonly launchUnits: LaunchUnitTrack[] = [];

  private turretsDeployedTriggered = false;
  private squadIgnitionTriggered = false;

  // [SPACE] 0.2s smooth cockpit snap blend state
  private snapBlendActive = false;
  private snapBlendElapsed = 0;
  private readonly snapStartPos = new THREE.Vector3();
  private readonly snapStartLook = new THREE.Vector3();
  private snapStartFrustum = 24;

  // Live current rail camera snapshot (used for smooth [SPACE] snap & projection)
  private readonly currentRailPos = new THREE.Vector3();
  private readonly currentRailLook = new THREE.Vector3();
  private currentRailFrustum = 22;

  // Cached screen-space projection for Enemy Command Base Target Lock-On bracket
  private targetLockVisible = false;
  private targetScreenX = 0.5;
  private targetScreenY = 0.48;
  private targetLockProgress = 0;

  private onDeploySlot0TurretsCb: (() => void) | null = null;

  public start(params: AssaultIntroStartParams): void {
    this.cleanupVisuals();

    this.scene = params.scene;
    this.active = true;
    this.elapsed = 0;
    this.cameraSkipped = false;
    this.turretsDeployedTriggered = false;
    this.squadIgnitionTriggered = false;
    this.snapBlendActive = false;
    this.snapBlendElapsed = 0;
    this.targetLockVisible = true;
    this.targetLockProgress = 0;
    this.onDeploySlot0TurretsCb = params.onDeploySlot0Turrets;

    this.enemyBasePos.copy(params.enemyBase.group.position);
    this.friendlyBasePos.copy(params.friendlyBase.group.position);
    this.friendlyBaseRef = params.friendlyBase;
    this.enemyBaseRef = params.enemyBase;
    params.friendlyBase.setWorldHealthBarVisible(false);
    params.enemyBase.setWorldHealthBarVisible(false);

    // 1. Arrange both squads in 2x3 formation on safe launch runways ahead of their Command Bases
    this.arrangeSquadsForBoosterLaunch(params);

    // 2. Construct continuous 3-phase CatmullRomCurve3 camera rail (position + lookAt)
    this.buildCameraRail(params);

    // 3. Build additive power transmission pulse lines & plant core flash halos (zero leak)
    this.buildPowerScanVisuals(params);

    // 4. Snap initial Phase 1 camera frame immediately (zero 1-frame pop)
    this.applyCameraAtTime(0, params.cameraRig, params.playerMech, false);
    this.updateEnemyTargetProjection(params.cameraRig.camera);
  }

  /**
   * [SPACE] Interrupts the recon flyover camera and smoothly glides to the player's
   * combat cockpit camera over 0.2s while keeping the 4.5s countdown & launch fair and active.
   */
  public requestCockpitViewSnap(cameraRig: IsometricCameraRig): boolean {
    if (!this.active || this.cameraSkipped) return false;
    this.cameraSkipped = true;
    this.targetLockVisible = false;
    this.snapBlendActive = true;
    this.snapBlendElapsed = 0;
    this.snapStartPos.copy(this.currentRailPos);
    this.snapStartLook.copy(this.currentRailLook);
    this.snapStartFrustum = this.currentRailFrustum;
    cameraRig.clearCinematicOverride();
    return true;
  }

  /**
   * Returns true while the intro is actively driving the camera (either on the 3-phase rail
   * or during the 0.2s cockpit snap blend). Returns false once standard camera tracking resumes.
   */
  public isDrivingCamera(): boolean {
    if (!this.active) return false;
    return !this.cameraSkipped || this.snapBlendActive;
  }

  /**
   * Advances the 4.5s Assault intro timeline. Returns `true` on the exact frame the intro finishes.
   */
  public update(
    dt: number,
    cameraRig: IsometricCameraRig,
    playerMech: CoreMech,
    particlePool: ParticlePoolManager,
    onCameraShake: (intensity: number, duration: number) => void,
    isSwapMenuOpen: boolean
  ): boolean {
    if (!this.active) return false;

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.elapsed = Math.min(ASSAULT_INTRO_DURATION_SEC, this.elapsed + safeDt);

    // 1. Phase 2 (1.5s ~ 3.0s): Sequential Power Plant Core Flash & 0.8s Transmission Pulse Lines
    this.updatePowerScanVisuals(safeDt, particlePool);

    // 2. Phase 3 (t >= 3.0s): Synchronized Slot 0 Defense Turret vertical deployment
    if (!this.turretsDeployedTriggered && this.elapsed >= PHASE2_END_SEC) {
      this.turretsDeployedTriggered = true;
      this.onDeploySlot0TurretsCb?.();
    }

    // 3. Maintain unified forward alignment (0.0s ~ 3.8s) and execute 6.5m booster launch (3.8s ~ 4.5s)
    if (this.elapsed >= SQUAD_LAUNCH_START_SEC) {
      this.updateSquadBoosterLaunch(safeDt, particlePool, onCameraShake);
    } else {
      this.enforceSquadStagingAlignment();
    }

    // 4. Camera Control (Skipped during SWAP_MENU so Hangar Mech preview zoom works cleanly)
    if (!isSwapMenuOpen) {
      if (!this.cameraSkipped) {
        this.applyCameraAtTime(this.elapsed, cameraRig, playerMech, false);
      } else if (this.snapBlendActive) {
        this.updateCockpitSnapBlend(safeDt, cameraRig, playerMech);
      }
    }

    // 5. Phase 1 Enemy Command Base World-to-Screen Target Lock-On Projection
    if (!this.cameraSkipped && this.elapsed < PHASE1_END_SEC && !isSwapMenuOpen) {
      this.targetLockVisible = true;
      this.targetLockProgress = easeOutCubic(
        THREE.MathUtils.clamp((this.elapsed - 0.12) / 0.72, 0, 1)
      );
      this.updateEnemyTargetProjection(cameraRig.camera);
    } else {
      this.targetLockVisible = false;
    }

    // 6. Complete at exact 4.5s mark
    if (this.elapsed >= ASSAULT_INTRO_DURATION_SEC) {
      this.finalizeLaunchPositions();
      this.finishAndCleanup(cameraRig);
      return true;
    }

    return false;
  }

  public finishAndCleanup(cameraRig?: IsometricCameraRig): void {
    this.active = false;
    this.snapBlendActive = false;
    this.targetLockVisible = false;
    this.launchUnits.length = 0;
    this.onDeploySlot0TurretsCb = null;
    this.friendlyBaseRef?.setWorldHealthBarVisible(true);
    this.enemyBaseRef?.setWorldHealthBarVisible(true);
    this.friendlyBaseRef = null;
    this.enemyBaseRef = null;
    if (cameraRig) {
      cameraRig.clearCinematicOverride();
      cameraRig.setZoomFrustum(SCENE_CONFIG.camera.frustumSize, false);
    }
    this.cleanupVisuals();
  }

  public dispose(): void {
    this.finishAndCleanup();
  }

  public getTelemetrySnapshot(): AssaultIntroTelemetrySnapshot | null {
    if (!this.active) return null;

    const phase: 1 | 2 | 3 =
      this.elapsed < PHASE1_END_SEC
        ? 1
        : this.elapsed < PHASE2_END_SEC
        ? 2
        : 3;

    // Single `remainingSec` source of truth synced 1:1 with top-right T-remaining timer:
    // 1.5s..2.5s (rem 3.0..2.0) -> '3' | 2.5s..3.5s (rem 2.0..1.0) -> '2' | 3.5s..4.5s (rem 1.0..0.0) -> '1'
    const remainingSec = Math.max(0, ASSAULT_INTRO_DURATION_SEC - this.elapsed);
    let countdownStep: '3' | '2' | '1' | 'ENGAGE' | null = null;
    if (remainingSec > 2.0 && remainingSec <= 3.0) {
      countdownStep = '3';
    } else if (remainingSec > 1.0 && remainingSec <= 2.0) {
      countdownStep = '2';
    } else if (remainingSec > 0.0 && remainingSec <= 1.0) {
      countdownStep = '1';
    }

    return {
      active: true,
      elapsed: Number(this.elapsed.toFixed(2)),
      duration: ASSAULT_INTRO_DURATION_SEC,
      phase,
      cameraSkipped: this.cameraSkipped,
      targetLockVisible: this.targetLockVisible,
      targetScreenX: this.targetScreenX,
      targetScreenY: this.targetScreenY,
      targetLockProgress: this.targetLockProgress,
      countdownStep,
      remainingSec,
    };
  }

  // ==========================================================================
  // Squad Abreast Alignment & Safe 6.5m Booster Launch Path Verification
  // ==========================================================================
  private arrangeSquadsForBoosterLaunch(params: AssaultIntroStartParams): void {
    this.launchUnits.length = 0;

    // Cancel any default orbital drop-in animations immediately so units launch from the ground
    params.playerMech.cancelDropInSequence();

    const corpBasePos =
      params.friendlyFaction === 'corporate'
        ? params.friendlyBase.group.position
        : params.enemyBase.group.position;
    const mercBasePos =
      params.friendlyFaction === 'mercenary'
        ? params.friendlyBase.group.position
        : params.enemyBase.group.position;

    const blueUnits: Array<{ isPlayer: boolean; playerMech?: CoreMech; bot?: Enemy }> = [];
    const redUnits: Array<{ isPlayer: boolean; playerMech?: CoreMech; bot?: Enemy }> = [];

    if (params.playerMech.team === 'blue') {
      blueUnits.push({ isPlayer: true, playerMech: params.playerMech });
    } else {
      redUnits.push({ isPlayer: true, playerMech: params.playerMech });
    }

    for (let i = 0; i < params.enemies.length; i++) {
      const bot = params.enemies[i];
      if (bot.isDead) continue;
      if (bot.team === 'blue') {
        blueUnits.push({ isPlayer: false, bot });
      } else {
        redUnits.push({ isPlayer: false, bot });
      }
    }

    const sq = Math.SQRT1_2;
    this.placeTeamLineup('blue', blueUnits, corpBasePos, sq, -sq, params);
    this.placeTeamLineup('red', redUnits, mercBasePos, -sq, sq, params);
  }

  /**
   * Aligns both upper core and lower legs strictly to `facingYaw` while keeping `rootGroup.rotation === (0,0,0)`.
   * Guarantees zero facing drift during staging and 1:1 firing/visual parity immediately upon combat start.
   */
  private applyUnitIntroPose(
    u: { isPlayer: boolean; playerMech?: CoreMech; bot?: Enemy },
    x: number,
    z: number,
    facingYaw: number
  ): void {
    if (u.isPlayer && u.playerMech) {
      u.playerMech.rootGroup.position.set(x, 0, z);
      u.playerMech.rootGroup.rotation.set(0, 0, 0);
      u.playerMech.coreGroup.rotation.set(0, facingYaw, 0);
      const legs = u.playerMech.getLegs();
      legs.group.rotation.set(0, facingYaw, 0);
      legs.velocity.set(0, 0, 0);
      u.playerMech.updateBoundingVolumes();
    } else if (u.bot) {
      u.bot.mesh.position.set(x, 0, z);
      if (u.bot instanceof TdmBot) {
        u.bot.syncIntroFacingPose(facingYaw);
      } else {
        u.bot.mesh.rotation.set(0, 0, 0);
        u.bot.updateBoundingVolumes();
      }
    }
  }

  private enforceSquadStagingAlignment(): void {
    for (let i = 0; i < this.launchUnits.length; i++) {
      const u = this.launchUnits[i];
      this.applyUnitIntroPose(u, u.startPos.x, u.startPos.z, u.facingYaw);
    }
  }

  private placeTeamLineup(
    team: TeamId,
    units: Array<{ isPlayer: boolean; playerMech?: CoreMech; bot?: Enemy }>,
    basePos: THREE.Vector3,
    fwdX: number,
    fwdZ: number,
    params: AssaultIntroStartParams
  ): void {
    if (units.length === 0) return;

    const rightX = -fwdZ;
    const rightZ = fwdX;
    const facingYaw = Math.atan2(fwdX, fwdZ);

    // 2-row x 3-column formation (scales cleanly up to 2x4 for 7~8 units):
    // Back row sits at fwd=18.2m (4.0m clear of Slot 0 turret at 14.2m); Front row sits 3.6m ahead at 21.8m.
    // Lateral spacing >= 4.0m (strictly >= 3.8m) prevents launch congestion & overlaps.
    const total = units.length;
    const frontRowCount =
      total <= 6 ? Math.min(3, total) : Math.ceil(total / 2);
    const backRowCount = Math.max(0, total - frontRowCount);
    const lateralSpacing = frontRowCount <= 3 ? 4.4 : 4.0;
    const rowSpacing = 3.6;
    const backRowFwd = 18.2;
    const frontRowFwd = backRowFwd + rowSpacing;

    // Place player in the center slot of the front row for clean hero framing
    const ordered: typeof units = [];
    const playerIdx = units.findIndex((u) => u.isPlayer);
    const botsOnly = units.filter((u) => !u.isPlayer);
    const playerSlot = Math.floor(frontRowCount / 2);
    let bCursor = 0;
    for (let i = 0; i < total; i++) {
      if (playerIdx >= 0 && i === playerSlot) {
        ordered.push(units[playerIdx]);
      } else if (bCursor < botsOnly.length) {
        ordered.push(botsOnly[bCursor++]);
      }
    }

    for (let i = 0; i < ordered.length; i++) {
      const u = ordered[i];
      const isFrontRow = i < frontRowCount;
      const colIdx = isFrontRow ? i : i - frontRowCount;
      const rowCols = isFrontRow ? frontRowCount : backRowCount;
      const lateralOffset = (colIdx - (rowCols - 1) * 0.5) * lateralSpacing;
      const rowFwd = isFrontRow ? frontRowFwd : backRowFwd;

      const rawStartX = basePos.x + fwdX * rowFwd + rightX * lateralOffset;
      const rawStartZ = basePos.z + fwdZ * rowFwd + rightZ * lateralOffset;

      const startPos = this.findSafePointNear(
        rawStartX,
        rawStartZ,
        fwdX,
        fwdZ,
        params
      );
      const endPos = this.computeSafeLaunchEndPoint(
        startPos,
        fwdX,
        fwdZ,
        SQUAD_LAUNCH_DISTANCE,
        params
      );

      this.applyUnitIntroPose(u, startPos.x, startPos.z, facingYaw);

      this.launchUnits.push({
        isPlayer: u.isPlayer,
        playerMech: u.playerMech,
        bot: u.bot,
        team,
        facingYaw,
        dirX: fwdX,
        dirZ: fwdZ,
        startPos,
        endPos,
        wakeAccum: (i % 3) * 0.025,
      });
    }
  }

  private isPositionBlocked(
    x: number,
    z: number,
    unitRadius: number,
    params: AssaultIntroStartParams
  ): boolean {
    const lim = params.arenaLimit - 2.0;
    if (Math.abs(x) > lim || Math.abs(z) > lim) return true;

    // 1. Both Command Bases
    const cbRad = params.friendlyBase.baseRadius + unitRadius + 0.6;
    const cbRadSq = cbRad * cbRad;
    const fdx = x - params.friendlyBase.group.position.x;
    const fdz = z - params.friendlyBase.group.position.z;
    if (fdx * fdx + fdz * fdz < cbRadSq) return true;

    const edx = x - params.enemyBase.group.position.x;
    const edz = z - params.enemyBase.group.position.z;
    if (edx * edx + edz * edz < cbRadSq) return true;

    // 2. All 6 Defense Turrets
    for (let i = 0; i < params.turrets.length; i++) {
      const tr = params.turrets[i];
      const r = tr.hitRadius + unitRadius + 0.45;
      const dx = x - tr.group.position.x;
      const dz = z - tr.group.position.z;
      if (dx * dx + dz * dz < r * r) return true;
    }

    // 3. All 3 Power Plants
    for (let i = 0; i < params.powerPlants.length; i++) {
      const pp = params.powerPlants[i];
      const r = pp.coreCollisionRadius + unitRadius + 0.45;
      const dx = x - pp.group.position.x;
      const dz = z - pp.group.position.z;
      if (dx * dx + dz * dz < r * r) return true;
    }

    // 4. Battlefield Obstacles (buildings, boulders, bunkers)
    for (let i = 0; i < params.obstacles.length; i++) {
      const obs = params.obstacles[i];
      const box = obs.boundingBox;
      if (
        x >= box.min.x - unitRadius &&
        x <= box.max.x + unitRadius &&
        z >= box.min.z - unitRadius &&
        z <= box.max.z + unitRadius
      ) {
        return true;
      }
    }

    return false;
  }

  private findSafePointNear(
    x: number,
    z: number,
    fwdX: number,
    fwdZ: number,
    params: AssaultIntroStartParams
  ): THREE.Vector3 {
    const unitRadius = 1.35;
    if (!this.isPositionBlocked(x, z, unitRadius, params)) {
      return new THREE.Vector3(x, 0, z);
    }

    // Try slight forward/lateral nudges if an unexpected obstacle edge touches the slot
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const nudges: readonly [number, number][] = [
      [2.0, 0],
      [-2.0, 0],
      [0, 2.2],
      [0, -2.2],
      [3.5, 2.0],
      [3.5, -2.0],
    ];
    for (let i = 0; i < nudges.length; i++) {
      const nx = x + fwdX * nudges[i][0] + rightX * nudges[i][1];
      const nz = z + fwdZ * nudges[i][0] + rightZ * nudges[i][1];
      if (!this.isPositionBlocked(nx, nz, unitRadius, params)) {
        return new THREE.Vector3(nx, 0, nz);
      }
    }
    return new THREE.Vector3(
      THREE.MathUtils.clamp(x, -params.arenaLimit + 3, params.arenaLimit - 3),
      0,
      THREE.MathUtils.clamp(z, -params.arenaLimit + 3, params.arenaLimit - 3)
    );
  }

  private computeSafeLaunchEndPoint(
    startPos: THREE.Vector3,
    fwdX: number,
    fwdZ: number,
    maxDistance: number,
    params: AssaultIntroStartParams
  ): THREE.Vector3 {
    const unitRadius = 1.35;
    const steps = 13; // 0.5m increments across 6.5m
    let safeDist = 0;

    for (let s = 1; s <= steps; s++) {
      const dist = (s / steps) * maxDistance;
      const tx = startPos.x + fwdX * dist;
      const tz = startPos.z + fwdZ * dist;
      if (this.isPositionBlocked(tx, tz, unitRadius, params)) {
        break;
      }
      safeDist = dist;
    }

    return new THREE.Vector3(
      startPos.x + fwdX * safeDist,
      0,
      startPos.z + fwdZ * safeDist
    );
  }

  private updateSquadBoosterLaunch(
    dt: number,
    particlePool: ParticlePoolManager,
    onCameraShake: (intensity: number, duration: number) => void
  ): void {
    const launchDuration = ASSAULT_INTRO_DURATION_SEC - SQUAD_LAUNCH_START_SEC; // 0.7s
    const rawT = THREE.MathUtils.clamp(
      (this.elapsed - SQUAD_LAUNCH_START_SEC) / Math.max(0.01, launchDuration),
      0,
      1
    );
    const easedT = easeOutCubic(rawT);

    // Ignition ground exhaust dust shockwave & subtle booster kick at t = 3.8s
    if (!this.squadIgnitionTriggered) {
      this.squadIgnitionTriggered = true;
      onCameraShake(0.22, 0.28);
      for (let i = 0; i < this.launchUnits.length; i++) {
        const u = this.launchUnits[i];
        particlePool.spawnLandingDustShockwave(u.startPos, u.isPlayer ? 1.15 : 0.75);
      }
    }

    for (let i = 0; i < this.launchUnits.length; i++) {
      const u = this.launchUnits[i];
      const curX = THREE.MathUtils.lerp(u.startPos.x, u.endPos.x, easedT);
      const curZ = THREE.MathUtils.lerp(u.startPos.z, u.endPos.z, easedT);

      this.applyUnitIntroPose(u, curX, curZ, u.facingYaw);

      // Continuous thruster flame wakes + ground exhaust smoke puffs during slide
      u.wakeAccum += dt;
      if (u.wakeAccum >= 0.042 && rawT < 0.94) {
        u.wakeAccum = 0;
        _scratchPt.set(curX, 0.15, curZ);
        _scratchDir.set(u.dirX * 14.0, 0, u.dirZ * 14.0);
        _scratchQuat.setFromAxisAngle(_upAxis, u.facingYaw);

        particlePool.spawnThrusterBoostExhaust(
          _scratchPt,
          _scratchQuat,
          _scratchDir
        );

        // Ground exhaust burst behind heels
        _scratchPt.set(
          curX - u.dirX * 1.15,
          0.22,
          curZ - u.dirZ * 1.15
        );
        particlePool.spawnImpactBurst(
          _scratchPt,
          u.team === 'blue' ? 0x38bdf8 : 0xf97316,
          u.isPlayer ? 3 : 2,
          0.95
        );
      }
    }
  }

  private finalizeLaunchPositions(): void {
    for (let i = 0; i < this.launchUnits.length; i++) {
      const u = this.launchUnits[i];
      this.applyUnitIntroPose(u, u.endPos.x, u.endPos.z, u.facingYaw);
    }
  }

  // ==========================================================================
  // 3-Phase Continuous CatmullRomCurve3 Camera Rail
  // ==========================================================================
  private buildCameraRail(params: AssaultIntroStartParams): void {
    const enemyPos = params.enemyBase.group.position;
    const friendlyPos = params.friendlyBase.group.position;

    // Direction from enemy base toward battlefield center / friendly base
    const enemyFwd = new THREE.Vector3()
      .subVectors(friendlyPos, enemyPos)
      .setY(0)
      .normalize();
    const enemyRight = new THREE.Vector3(-enemyFwd.z, 0, enemyFwd.x);

    const friendlyFwd = enemyFwd.clone().negate();
    const [isoX, isoY, isoZ] = SCENE_CONFIG.camera.isoOffset;

    // Locate Power Plants A, B, C explicitly by nodeId so Phase 2 scans actual A -> B -> C cores
    const nodeA =
      params.powerPlants.find((p) => p.nodeId === 'A') ?? params.powerPlants[0];
    const nodeB =
      params.powerPlants.find((p) => p.nodeId === 'B') ?? params.powerPlants[1];
    const nodeC =
      params.powerPlants.find((p) => p.nodeId === 'C') ?? params.powerPlants[2];
    const plantA = nodeA?.group.position ?? new THREE.Vector3(-63, 0, -63);
    const plantB = nodeB?.group.position ?? new THREE.Vector3(0, 0, 0);
    const plantC = nodeC?.group.position ?? new THREE.Vector3(63, 0, 63);

    // Player's final post-launch position for seamless combat handoff at t = 4.5s
    const playerTrack = this.launchUnits.find((u) => u.isPlayer);
    const playerLaunchStart = playerTrack
      ? playerTrack.startPos
      : params.playerMech.rootGroup.position;
    const playerLaunchEnd = playerTrack
      ? playerTrack.endPos
      : params.playerMech.rootGroup.position;

    // Control Points for Camera Position Curve:
    // P0 -> P1 (Phase 1: Enemy Command Base low-angle oblique ~22m dist, Y=14m)
    const p0 = new THREE.Vector3(
      enemyPos.x + enemyFwd.x * 19.0 - enemyRight.x * 13.5,
      14.0,
      enemyPos.z + enemyFwd.z * 19.0 - enemyRight.z * 13.5
    );
    const p1 = new THREE.Vector3(
      enemyPos.x + enemyFwd.x * 20.5 + enemyRight.x * 11.5,
      14.6,
      enemyPos.z + enemyFwd.z * 20.5 + enemyRight.z * 11.5
    );

    // P2 -> P3 -> P4 (Phase 2: Recon sweep directly over Power Plants A -> B -> C cores)
    const scanOffX = 14.5;
    const scanOffZ = 14.5;
    const p2 = new THREE.Vector3(plantA.x + scanOffX, 23.5, plantA.z + scanOffZ);
    const p3 = new THREE.Vector3(plantB.x + scanOffX, 24.0, plantB.z + scanOffZ);
    const p4 = new THREE.Vector3(plantC.x + scanOffX, 23.5, plantC.z + scanOffZ);

    // P5 -> P6 (Phase 3: Fast dive zoom-in onto Friendly Command Base & Squadron -> exact combat camera)
    const p5 = new THREE.Vector3(
      friendlyPos.x + friendlyFwd.x * 24.0 + isoX * 0.56,
      28.5,
      friendlyPos.z + friendlyFwd.z * 24.0 + isoZ * 0.56
    );
    const p6 = new THREE.Vector3(
      playerLaunchEnd.x + isoX,
      isoY,
      playerLaunchEnd.z + isoZ
    );

    this.posCurve = new THREE.CatmullRomCurve3(
      [p0, p1, p2, p3, p4, p5, p6],
      false,
      'centripetal',
      0.5
    );

    // Control Points for LookAt Focal Curve
    const l0 = new THREE.Vector3(enemyPos.x, 3.8, enemyPos.z);
    const l1 = new THREE.Vector3(enemyPos.x, 3.6, enemyPos.z);
    const l2 = new THREE.Vector3(plantA.x, 4.2, plantA.z);
    const l3 = new THREE.Vector3(plantB.x, 4.2, plantB.z);
    const l4 = new THREE.Vector3(plantC.x, 4.2, plantC.z);
    const l5 = new THREE.Vector3(
      THREE.MathUtils.lerp(friendlyPos.x, playerLaunchStart.x, 0.55),
      2.2,
      THREE.MathUtils.lerp(friendlyPos.z, playerLaunchStart.z, 0.55)
    );
    const l6 = new THREE.Vector3(playerLaunchEnd.x, 0.0, playerLaunchEnd.z);

    this.lookCurve = new THREE.CatmullRomCurve3(
      [l0, l1, l2, l3, l4, l5, l6],
      false,
      'centripetal',
      0.5
    );
  }

  private applyCameraAtTime(
    tSec: number,
    cameraRig: IsometricCameraRig,
    playerMech: CoreMech,
    _useDamping: boolean
  ): void {
    if (!this.posCurve || !this.lookCurve) return;

    // Map 3 distinct timeline phases onto the 6-segment CatmullRomCurve3 (0..1):
    // Seg 0..1 (u: 0.000..0.167): Phase 1 Enemy Command Base (0.0s ~ 1.5s)
    // Seg 1..4 (u: 0.167..0.667): Phase 2 Power Plants A -> B -> C (1.5s ~ 3.0s)
    // Seg 4..6 (u: 0.667..1.000): Phase 3 Friendly Base Zoom-In & Squad Launch (3.0s ~ 4.5s)
    let curveU = 0;
    let frustum = 22.0;

    if (tSec <= PHASE1_END_SEC) {
      const localT = easeInOutCubic(tSec / PHASE1_END_SEC);
      curveU = THREE.MathUtils.lerp(0.0, 1 / 6, localT);
      frustum = THREE.MathUtils.lerp(20.5, 22.8, localT);
    } else if (tSec <= PHASE2_END_SEC) {
      const localT = easeInOutCubic((tSec - PHASE1_END_SEC) / (PHASE2_END_SEC - PHASE1_END_SEC));
      curveU = THREE.MathUtils.lerp(1 / 6, 4 / 6, localT);
      frustum = THREE.MathUtils.lerp(24.5, 29.5, Math.sin(localT * Math.PI * 0.5));
    } else {
      const localT = easeInOutCubic(
        (tSec - PHASE2_END_SEC) / (ASSAULT_INTRO_DURATION_SEC - PHASE2_END_SEC)
      );
      curveU = THREE.MathUtils.lerp(4 / 6, 1.0, localT);
      // Dive in tightly over Friendly Base + Turrets then open cleanly to combat frustum (36)
      if (localT < 0.48) {
        frustum = THREE.MathUtils.lerp(29.5, 25.0, localT / 0.48);
      } else {
        frustum = THREE.MathUtils.lerp(
          25.0,
          SCENE_CONFIG.camera.frustumSize,
          (localT - 0.48) / 0.52
        );
      }
    }

    this.posCurve.getPoint(THREE.MathUtils.clamp(curveU, 0, 1), _camPos);
    this.lookCurve.getPoint(THREE.MathUtils.clamp(curveU, 0, 1), _camLook);

    // During final 0.7s squad booster slide (3.8s ~ 4.5s), blend smoothly onto live playerMech combat framing
    if (tSec >= SQUAD_LAUNCH_START_SEC) {
      const [isoX, isoY, isoZ] = SCENE_CONFIG.camera.isoOffset;
      const mechPos = playerMech.rootGroup.position;
      const blend = easeInOutCubic(
        (tSec - SQUAD_LAUNCH_START_SEC) /
          (ASSAULT_INTRO_DURATION_SEC - SQUAD_LAUNCH_START_SEC)
      );
      _liveCombatLook.set(mechPos.x, 0, mechPos.z);
      _liveCombatPos.set(mechPos.x + isoX, isoY, mechPos.z + isoZ);
      _camPos.lerp(_liveCombatPos, blend);
      _camLook.lerp(_liveCombatLook, blend);
      frustum = THREE.MathUtils.lerp(frustum, SCENE_CONFIG.camera.frustumSize, blend);
    }

    this.currentRailPos.copy(_camPos);
    this.currentRailLook.copy(_camLook);
    this.currentRailFrustum = frustum;

    cameraRig.setCinematicTarget(
      _camLook.x,
      _camLook.y,
      _camLook.z,
      _camPos.x - _camLook.x,
      _camPos.y - _camLook.y,
      _camPos.z - _camLook.z,
      frustum,
      true
    );
  }

  private updateCockpitSnapBlend(
    dt: number,
    cameraRig: IsometricCameraRig,
    playerMech: CoreMech
  ): void {
    this.snapBlendElapsed += dt;
    const rawT = THREE.MathUtils.clamp(
      this.snapBlendElapsed / COCKPIT_SNAP_DURATION_SEC,
      0,
      1
    );
    const eased = easeOutCubic(rawT);

    const [isoX, isoY, isoZ] = SCENE_CONFIG.camera.isoOffset;
    const mechPos = playerMech.rootGroup.position;
    _liveCombatLook.set(mechPos.x, 0, mechPos.z);
    _liveCombatPos.set(mechPos.x + isoX, isoY, mechPos.z + isoZ);

    _camPos.lerpVectors(this.snapStartPos, _liveCombatPos, eased);
    _camLook.lerpVectors(this.snapStartLook, _liveCombatLook, eased);
    const frustum = THREE.MathUtils.lerp(
      this.snapStartFrustum,
      SCENE_CONFIG.camera.frustumSize,
      eased
    );

    if (rawT >= 1.0) {
      this.snapBlendActive = false;
      cameraRig.clearCinematicOverride();
      cameraRig.setZoomFrustum(SCENE_CONFIG.camera.frustumSize, false);
      cameraRig.setTargetFocus(mechPos.x, 0, mechPos.z);
    } else {
      cameraRig.setCinematicTarget(
        _camLook.x,
        _camLook.y,
        _camLook.z,
        _camPos.x - _camLook.x,
        _camPos.y - _camLook.y,
        _camPos.z - _camLook.z,
        frustum,
        true
      );
    }
  }

  private updateEnemyTargetProjection(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    _projVec.set(this.enemyBasePos.x, 4.2, this.enemyBasePos.z);
    _projVec.project(camera);
    this.targetScreenX = THREE.MathUtils.clamp((_projVec.x + 1) * 0.5, 0.14, 0.86);
    this.targetScreenY = THREE.MathUtils.clamp((-_projVec.y + 1) * 0.5, 0.18, 0.82);
  }

  // ==========================================================================
  // Phase 2 Power Plant Core Flash & 0.8s Additive Energy Pulse Lines
  // ==========================================================================
  private buildPowerScanVisuals(params: AssaultIntroStartParams): void {
    if (!this.scene) return;

    this.vfxRoot = new THREE.Group();
    this.vfxRoot.name = 'AssaultIntroVfxRoot';
    this.scene.add(this.vfxRoot);

    this.sharedFlashHaloGeo = new THREE.CylinderGeometry(1.65, 1.9, 7.6, 18, 1, true);
    this.sharedSurgeOrbGeo = new THREE.SphereGeometry(0.95, 12, 10);
    this.sharedFlashRingGeo = new THREE.RingGeometry(2.6, 3.25, 36);
    this.sharedFlashRingGeo.rotateX(-Math.PI * 0.5);

    const isCorp = params.friendlyFaction === 'corporate';
    const outerColorHex = isCorp ? 0x06b6d4 : 0xf59e0b;
    const innerColorHex = isCorp ? 0x67e8f9 : 0xfde047;

    // Terminate transmission pulse lines accurately at Friendly Command Base central turret (position.y + 5.0m)
    const baseReceiverPos = new THREE.Vector3(
      this.friendlyBasePos.x,
      this.friendlyBasePos.y + 5.0,
      this.friendlyBasePos.z
    );

    // Order plants strictly A -> B -> C to match Phase 2 flyover sequence
    const orderedPlants: PowerPlantNode[] = [];
    const orderIds: readonly ('A' | 'B' | 'C')[] = ['A', 'B', 'C'];
    for (let o = 0; o < orderIds.length; o++) {
      const found = params.powerPlants.find((p) => p.nodeId === orderIds[o]);
      if (found) orderedPlants.push(found);
    }
    if (orderedPlants.length === 0) {
      for (let i = 0; i < params.powerPlants.length; i++) {
        orderedPlants.push(params.powerPlants[i]);
      }
    }

    for (let i = 0; i < orderedPlants.length; i++) {
      const plant = orderedPlants[i];
      const beaconPos = new THREE.Vector3(
        plant.group.position.x,
        plant.group.position.y + 4.5,
        plant.group.position.z
      );
      const midPos = new THREE.Vector3()
        .addVectors(beaconPos, baseReceiverPos)
        .multiplyScalar(0.5);
      midPos.y += 10.5;

      const curve = new THREE.QuadraticBezierCurve3(
        beaconPos.clone(),
        midPos,
        baseReceiverPos.clone()
      );

      const outerGeo = new THREE.TubeGeometry(curve, 26, 0.34, 6, false);
      const innerGeo = new THREE.TubeGeometry(curve, 26, 0.12, 6, false);

      const outerMat = new THREE.MeshBasicMaterial({
        color: outerColorHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const innerMat = new THREE.MeshBasicMaterial({
        color: innerColorHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const surgeMat = new THREE.MeshBasicMaterial({
        color: innerColorHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashHaloMat = new THREE.MeshBasicMaterial({
        color: outerColorHex,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashBeaconMat = new THREE.MeshBasicMaterial({
        color: innerColorHex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashRingMat = new THREE.MeshBasicMaterial({
        color: outerColorHex,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const outerTube = new THREE.Mesh(outerGeo, outerMat);
      outerTube.visible = false;
      outerTube.renderOrder = 20;

      const innerTube = new THREE.Mesh(innerGeo, innerMat);
      innerTube.visible = false;
      innerTube.renderOrder = 21;

      const surgeOrb = new THREE.Mesh(this.sharedSurgeOrbGeo, surgeMat);
      surgeOrb.visible = false;
      surgeOrb.renderOrder = 22;

      const flashHalo = new THREE.Mesh(this.sharedFlashHaloGeo, flashHaloMat);
      flashHalo.position.set(plant.group.position.x, 4.1, plant.group.position.z);
      flashHalo.visible = false;
      flashHalo.renderOrder = 18;

      const flashBeacon = new THREE.Mesh(this.sharedSurgeOrbGeo, flashBeaconMat);
      flashBeacon.position.copy(beaconPos);
      flashBeacon.scale.setScalar(1.8);
      flashBeacon.visible = false;
      flashBeacon.renderOrder = 19;

      const flashRing = new THREE.Mesh(this.sharedFlashRingGeo, flashRingMat);
      flashRing.position.set(plant.group.position.x, 0.14, plant.group.position.z);
      flashRing.visible = false;
      flashRing.renderOrder = 17;

      this.vfxRoot.add(
        outerTube,
        innerTube,
        surgeOrb,
        flashHalo,
        flashBeacon,
        flashRing
      );

      this.pulseVisuals.push({
        plantIndex: i,
        curve,
        outerTube,
        outerMat,
        innerTube,
        innerMat,
        surgeOrb,
        surgeMat,
        flashHalo,
        flashHaloMat,
        flashBeacon,
        flashBeaconMat,
        flashRing,
        flashRingMat,
        geometries: [outerGeo, innerGeo],
        triggered: false,
        elapsed: 0,
      });
    }
  }

  private updatePowerScanVisuals(
    dt: number,
    particlePool: ParticlePoolManager
  ): void {
    for (let i = 0; i < this.pulseVisuals.length; i++) {
      const pv = this.pulseVisuals[i];
      const triggerAt = PLANT_SCAN_TRIGGER_TIMES[i] ?? 1.65 + i * 0.4;

      if (!pv.triggered && this.elapsed >= triggerAt) {
        pv.triggered = true;
        pv.elapsed = 0;
        pv.outerTube.visible = true;
        pv.innerTube.visible = true;
        pv.surgeOrb.visible = true;
        pv.flashHalo.visible = true;
        pv.flashBeacon.visible = true;
        pv.flashRing.visible = true;

        particlePool.spawnImpactBurst(
          pv.flashBeacon.position,
          pv.outerMat.color.getHex(),
          8,
          1.75
        );
      }

      if (!pv.triggered) continue;

      pv.elapsed += dt;

      // 1. 0.8s Energy Transmission Pulse Line & Traveling Surge Orb
      if (pv.elapsed <= PULSE_LINE_DURATION_SEC) {
        const lineT = pv.elapsed / PULSE_LINE_DURATION_SEC;
        // Fast punch-in (0..0.15), crisp hold, smooth fade-out (0.65..1.0)
        const envelope =
          lineT < 0.15
            ? lineT / 0.15
            : lineT < 0.65
            ? 1.0
            : Math.max(0, 1 - (lineT - 0.65) / 0.35);

        pv.outerMat.opacity = 0.56 * envelope;
        pv.innerMat.opacity = 0.92 * envelope;

        // Traveling plasma energy orb racing from Power Plant -> Friendly Command Base
        const orbU = easeOutCubic(lineT);
        pv.curve.getPoint(orbU, pv.surgeOrb.position);
        const orbScale = 1.15 + Math.sin(lineT * Math.PI) * 0.9;
        pv.surgeOrb.scale.setScalar(orbScale);
        pv.surgeMat.opacity = Math.sin(lineT * Math.PI) * 0.95;
      } else {
        pv.outerTube.visible = false;
        pv.innerTube.visible = false;
        pv.surgeOrb.visible = false;
      }

      // 2. Single Intense Power Plant Core Flash (0.65s decay)
      if (pv.elapsed <= CORE_FLASH_DURATION_SEC) {
        const flashT = pv.elapsed / CORE_FLASH_DURATION_SEC;
        const fade = (1 - flashT) * (1 - flashT);
        pv.flashHaloMat.opacity = 0.78 * fade;
        pv.flashHalo.scale.set(1 + flashT * 0.45, 1, 1 + flashT * 0.45);

        pv.flashBeaconMat.opacity = 0.95 * fade;
        pv.flashBeacon.scale.setScalar(1.5 + (1 - flashT) * 1.9);

        pv.flashRingMat.opacity = 0.82 * fade;
        pv.flashRing.scale.setScalar(1.0 + flashT * 2.7);
      } else {
        pv.flashHalo.visible = false;
        pv.flashBeacon.visible = false;
        pv.flashRing.visible = false;
      }
    }
  }

  private cleanupVisuals(): void {
    for (let i = 0; i < this.pulseVisuals.length; i++) {
      const pv = this.pulseVisuals[i];
      for (let g = 0; g < pv.geometries.length; g++) {
        pv.geometries[g].dispose();
      }
      pv.outerMat.dispose();
      pv.innerMat.dispose();
      pv.surgeMat.dispose();
      pv.flashHaloMat.dispose();
      pv.flashBeaconMat.dispose();
      pv.flashRingMat.dispose();
    }
    this.pulseVisuals.length = 0;

    if (this.sharedFlashHaloGeo) {
      this.sharedFlashHaloGeo.dispose();
      this.sharedFlashHaloGeo = null;
    }
    if (this.sharedSurgeOrbGeo) {
      this.sharedSurgeOrbGeo.dispose();
      this.sharedSurgeOrbGeo = null;
    }
    if (this.sharedFlashRingGeo) {
      this.sharedFlashRingGeo.dispose();
      this.sharedFlashRingGeo = null;
    }

    if (this.vfxRoot) {
      this.vfxRoot.clear();
      this.vfxRoot.removeFromParent();
      this.vfxRoot = null;
    }

    this.posCurve = null;
    this.lookCurve = null;
    this.scene = null;
  }
}
