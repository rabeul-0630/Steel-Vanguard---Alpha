/**
 * @file LegsPart.ts
 * @description Phase 13 Unified Bipedal Locomotion & Frame Physics Engine.
 * - HoverLegs and TankLegs have been completely removed per Phase 13 Requirement 1.
 * - All mechs (Player & Enemy Bots) use `BipedalFrameLegs` parameterized by `MainFrameSpec`
 *   (`balanced`, `lightweight`, `heavyweight`) and `CamoPalette`.
 */

import * as THREE from 'three';
import {
  MainFrameSpec,
  MAIN_FRAMES_CONFIG,
  MainFrameType,
  CamoPalette,
  CAMO_PALETTES,
} from '../config/MechConfig';
import type { FactionId } from '../config/SceneConfig';
import { ObstacleEntity } from '../world/ObstacleManager';
import { CollisionSystem } from '../core/CollisionSystem';
import { disposeObject3D } from '../core/ObjectPool';
import {
  buildMainFrameBipedalChassis,
  applyCamoPaletteToModel,
  applyDamageBlinkToModel,
  BipedalRigResult,
} from './models/MechProceduralModels';

// Module-scope scratch objects to avoid per-frame GC allocations
const _targetQuat = new THREE.Quaternion();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _lateralVel = new THREE.Vector3();
const _normInputDir = new THREE.Vector3();
const _legBoxCenter = new THREE.Vector3();
const _legBoxSize = new THREE.Vector3();

export class BipedalFrameLegs {
  public readonly spec: MainFrameSpec;
  public camo: CamoPalette;
  public readonly group = new THREE.Group();
  public readonly visualGroup = new THREE.Group();
  public readonly velocity = new THREE.Vector3();
  public readonly boundingBox = new THREE.Box3();

  public readonly rig: BipedalRigResult;

  /** Vertical displacement offset (m) and pitch/roll nod transmitted to the upper Core */
  public verticalBobOffset = 0;
  public chassisPitchOffset = 0;
  public chassisRollOffset = 0;
  /** Optional speed multiplier used by specialized SurvivalEnemy roles (Melee Rush vs Ranged Kite) */
  public speedScale = 1.0;
  /** [Phase 18 Req 1] Visual & collision scale multiplier (1.0 for Player/TDM, 1.5~2.0 for SurvivalEnemy) */
  public collisionScale = 1.0;
  /** [Phase 16 Requirement 1] Dynamic Thruster Booster multiplier (1.0 normal, 2.25 while Shift boost active) */
  public boostMultiplier = 1.0;
  /** [Phase 23 Requirement 1] True while Shift Thruster Boost is active -> stops walk cycle & locks into Gliding Pose */
  public isBoosting = false;

  private walkTime = 0;
  private lastStepHalfCycle = 0;
  private stompBounceTarget = 0;
  private stompBounceCurrent = 0;
  private stompPitchTarget = 0;
  private stompPitchCurrent = 0;

  /** Baseline Y height of hip joints and baseline X angle of foot soles when planted flat on the floor (Y = 0) */
  private readonly baseHipY: number;
  private readonly baseFootRotX: number;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(
    spec: MainFrameSpec,
    camo: CamoPalette = CAMO_PALETTES.desertTan,
    faction: FactionId = 'corporate'
  ) {
    this.spec = spec;
    this.camo = camo;
    this.group.name = `BipedalLegs_${spec.id}_${faction}`;
    this.group.add(this.visualGroup);

    this.rig = buildMainFrameBipedalChassis(spec, camo, faction);
    this.rig.group.scale.set(
      spec.legScale[0],
      spec.legScale[1],
      spec.legScale[2]
    );
    this.visualGroup.add(this.rig.group);

    this.baseHipY = this.rig.leftHip.position.y;
    this.baseFootRotX = this.rig.leftFoot.rotation.x;

    this.geometries.push(...this.rig.geometries);
    this.materials.push(...this.rig.materials);
  }

  private isDamageBlinkActive = false;

  public setCamoPalette(camo: CamoPalette): void {
    this.camo = camo;
    this.isDamageBlinkActive = false;
    applyCamoPaletteToModel(this.rig, camo);
  }

  public setDamageBlink(active: boolean): void {
    if (this.isDamageBlinkActive === active) return;
    this.isDamageBlinkActive = active;
    applyDamageBlinkToModel(this.rig, active, this.camo, true);
  }

  public updateMovement(
    dt: number,
    inputDir: THREE.Vector3,
    rootPosition: THREE.Vector3,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    const inputLenSq = inputDir.x * inputDir.x + inputDir.z * inputDir.z;
    const hasInput = inputLenSq > 0.0001;
    const isBoostActive = this.isBoosting && this.boostMultiplier > 1.0;
    const currentMaxSpeed =
      this.spec.maxSpeed *
      this.speedScale *
      (isBoostActive ? this.boostMultiplier : 1.0);
    const effectiveAccel =
      this.spec.acceleration *
      this.speedScale *
      (isBoostActive ? Math.max(2.2, this.boostMultiplier * 1.25) : 1.0);

    if (hasInput) {
      const invLen = 1.0 / Math.sqrt(inputLenSq);
      _normInputDir.set(inputDir.x * invLen, 0, inputDir.z * invLen);

      const forwardProj =
        this.velocity.x * _normInputDir.x + this.velocity.z * _normInputDir.z;
      _lateralVel.set(
        this.velocity.x - _normInputDir.x * forwardProj,
        0,
        this.velocity.z - _normInputDir.z * forwardProj
      );

      const gripRate = isBoostActive
        ? this.spec.lateralGrip * 1.45
        : this.spec.lateralGrip;
      const lateralDamp = Math.exp(-gripRate * dt);
      _lateralVel.multiplyScalar(lateralDamp);

      this.velocity.x = _normInputDir.x * forwardProj + _lateralVel.x;
      this.velocity.z = _normInputDir.z * forwardProj + _lateralVel.z;

      this.velocity.x += _normInputDir.x * effectiveAccel * dt;
      this.velocity.z += _normInputDir.z * effectiveAccel * dt;

      const speedSq =
        this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z;
      if (speedSq > currentMaxSpeed * currentMaxSpeed) {
        const scale = currentMaxSpeed / Math.sqrt(speedSq);
        this.velocity.x *= scale;
        this.velocity.z *= scale;
      }
    } else {
      const damping = Math.exp(-this.spec.friction * dt);
      this.velocity.x *= damping;
      this.velocity.z *= damping;

      if (this.velocity.lengthSq() < 0.0015) {
        this.velocity.set(0, 0, 0);
      }
    }

    // Predictive Swept-AABB Obstacle Collision & Wall-Sliding (scaled by collisionScale)
    const halfExtent = this.spec.radiusBottom * 0.92 * this.collisionScale;
    const hitObstacle = CollisionSystem.resolvePredictiveObstacleMovement(
      rootPosition,
      this.velocity,
      halfExtent,
      dt,
      obstacles
    );

    // Keep inside urban perimeter boundary
    const clampedX = THREE.MathUtils.clamp(
      rootPosition.x,
      -arenaLimit,
      arenaLimit
    );
    const clampedZ = THREE.MathUtils.clamp(
      rootPosition.z,
      -arenaLimit,
      arenaLimit
    );
    if (clampedX !== rootPosition.x || clampedZ !== rootPosition.z) {
      rootPosition.x = clampedX;
      rootPosition.z = clampedZ;
      this.velocity.multiplyScalar(0.5);
    }

    const scaledLegH = this.spec.legHeight * this.collisionScale;
    _legBoxCenter.set(rootPosition.x, scaledLegH * 0.5, rootPosition.z);
    _legBoxSize.set(halfExtent * 2, scaledLegH, halfExtent * 2);
    this.boundingBox.setFromCenterAndSize(_legBoxCenter, _legBoxSize);

    // Lower-Body Rotation via Shortest-Angle Quaternion Slerp (8~10 rad/s)
    // Whenever horizontal speed >= 0.15 m/s, align legs smoothly to actual velocity heading;
    // when starting from standstill, orient toward move input direction.
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const legTurnRate = THREE.MathUtils.clamp(this.spec.turnSpeed, 8.0, 10.0);
    if (speed >= 0.15) {
      const targetAngle = Math.atan2(this.velocity.x, this.velocity.z);
      _targetQuat.setFromAxisAngle(_upAxis, targetAngle);
      const slerpFactor = 1 - Math.exp(-legTurnRate * dt);
      this.group.quaternion.slerp(_targetQuat, slerpFactor);
    } else if (hasInput) {
      const targetAngle = Math.atan2(inputDir.x, inputDir.z);
      _targetQuat.setFromAxisAngle(_upAxis, targetAngle);
      const slerpFactor = 1 - Math.exp(-legTurnRate * dt);
      this.group.quaternion.slerp(_targetQuat, slerpFactor);
    }

    this.updateWalkKinematics(dt, speed);
    return hitObstacle;
  }

  /**
   * [Phase 23 & Phase 47 Requirement 2 — 다리 걷기 애니메이션 Y축 바닥 클리핑(바닥 뚫림) 완벽 방지]:
   * - 걷기 모션의 모든 Y축(높이) 오프셋 계산식에 `Math.abs(Math.sin(...))` 및 `Math.max(기본Y값, 계산된Y값)`을 적용하여,
   *   발과 다리가 위로 들어 올려졌다가 바닥 기준점(`Y = 0` / `baseHipY`)을 쿵쿵 박차고 디딜 뿐,
   *   절대 바닥 기준점 아래(음수)로 파묻히지 않도록 보장합니다.
   * - 발목(`leftFoot`, `rightFoot`)의 피치 각도를 고관절·무릎 회전각에 맞춰 역보정하여 발바닥이 지면과 수평을 유지하며 지면을 딛도록 합니다.
   */
  private updateWalkKinematics(dt: number, speed: number): void {
    if (this.isBoosting && speed > 0.15) {
      // 1. Stop walk cycle accumulation & reset foot-stomp oscillators
      this.stompBounceTarget = 0;
      this.stompPitchTarget = 0;
      this.stompBounceCurrent = THREE.MathUtils.damp(
        this.stompBounceCurrent,
        0,
        10.0,
        dt
      );
      this.stompPitchCurrent = THREE.MathUtils.damp(
        this.stompPitchCurrent,
        0,
        10.0,
        dt
      );

      // 2. Smoothly Lerp leg joints into a Thruster Gliding / Dash stance while keeping feet >= ground level (Y >= 0)
      const glideLerpSpeed = 12.0;
      this.rig.leftHip.rotation.x = THREE.MathUtils.damp(
        this.rig.leftHip.rotation.x,
        -0.28,
        glideLerpSpeed,
        dt
      );
      this.rig.leftKnee.rotation.x = THREE.MathUtils.damp(
        this.rig.leftKnee.rotation.x,
        0.48,
        glideLerpSpeed,
        dt
      );
      this.rig.rightHip.rotation.x = THREE.MathUtils.damp(
        this.rig.rightHip.rotation.x,
        0.22,
        glideLerpSpeed,
        dt
      );
      this.rig.rightKnee.rotation.x = THREE.MathUtils.damp(
        this.rig.rightKnee.rotation.x,
        0.52,
        glideLerpSpeed,
        dt
      );

      // Keep both hips slightly lifted above baseHipY during boost glide so feet never clip the floor
      const glideHipY = Math.max(this.baseHipY, this.baseHipY + 0.06);
      this.rig.leftHip.position.y = THREE.MathUtils.damp(
        this.rig.leftHip.position.y,
        glideHipY,
        glideLerpSpeed,
        dt
      );
      this.rig.rightHip.position.y = THREE.MathUtils.damp(
        this.rig.rightHip.position.y,
        glideHipY,
        glideLerpSpeed,
        dt
      );

      this.rig.leftFoot.rotation.x = THREE.MathUtils.damp(
        this.rig.leftFoot.rotation.x,
        this.baseFootRotX -
          (this.rig.leftHip.rotation.x + this.rig.leftKnee.rotation.x) * 0.65,
        glideLerpSpeed,
        dt
      );
      this.rig.rightFoot.rotation.x = THREE.MathUtils.damp(
        this.rig.rightFoot.rotation.x,
        this.baseFootRotX -
          (this.rig.rightHip.rotation.x + this.rig.rightKnee.rotation.x) * 0.65,
        glideLerpSpeed,
        dt
      );

      // 3. Tilt upper torso forward into boost direction; clamp vertical offsets >= 0 (no ground clipping!)
      this.verticalBobOffset = Math.max(
        0,
        THREE.MathUtils.damp(this.verticalBobOffset, 0.04, glideLerpSpeed, dt)
      );
      this.chassisPitchOffset = THREE.MathUtils.damp(
        this.chassisPitchOffset,
        0.18,
        glideLerpSpeed,
        dt
      );
      this.chassisRollOffset = THREE.MathUtils.damp(
        this.chassisRollOffset,
        0,
        glideLerpSpeed,
        dt
      );

      this.visualGroup.position.y = Math.max(
        0,
        THREE.MathUtils.damp(
          this.visualGroup.position.y,
          0.03,
          glideLerpSpeed,
          dt
        )
      );
      this.visualGroup.rotation.z = this.chassisRollOffset;
      return;
    }

    if (speed > 0.15) {
      const speedRatio = Math.min(1.0, speed / this.spec.maxSpeed);
      const stepFrequency =
        this.spec.walkFrequencyBase + speedRatio * this.spec.walkFrequencyScale;
      this.walkTime += dt * stepFrequency;

      const leftSin = Math.sin(this.walkTime);
      const rightSin = -leftSin; // Math.sin(this.walkTime + Math.PI)

      // Half-wave rectified upward step lift for each leg:
      // When a leg is in its swing phase, liftPhase > 0 raises the leg UP;
      // When the leg is in its stance phase on the ground, liftPhase === 0 keeps the foot planted on the floor (never < 0).
      const leftLiftPhase = Math.max(0, leftSin);
      const rightLiftPhase = Math.max(0, rightSin);
      // Full-wave rectified upward stride bounce (`Math.abs(Math.sin(...)) >= 0`)
      const absSinBounce = Math.abs(leftSin);

      let targetLeftHip = 0;
      let targetLeftKnee = 0;
      let targetRightHip = 0;
      let targetRightKnee = 0;
      let leftHipLiftY = 0;
      let rightHipLiftY = 0;
      let midStrideLift = 0;
      let rollAmplitude = 0.05;
      let walkBlend = 18.0;

      // =======================================================================
      // [Phase 33 & Phase 47 Requirement 2] Frame-Specific Non-Clipping Walk Cycle Kinematics:
      // - All Y-axis offsets use `Math.abs(Math.sin(...))` and `Math.max(baseY, calculatedY)`
      //   so feet strictly lift upward during swing and plant solidly on Y = 0 without sinking underground.
      // =======================================================================
      if (this.spec.id === 'lightweight') {
        const strideAmp = 0.28 * (0.5 + 0.5 * speedRatio);
        const kneeLiftAmp = 0.48 * (0.5 + 0.5 * speedRatio);
        const legVerticalLiftAmp = 0.18 * (0.5 + 0.5 * speedRatio);

        targetLeftHip =
          leftSin * strideAmp - leftLiftPhase * 0.22;
        targetLeftKnee =
          leftLiftPhase * kneeLiftAmp + Math.abs(leftSin) * 0.1;

        targetRightHip =
          rightSin * strideAmp - rightLiftPhase * 0.22;
        targetRightKnee =
          rightLiftPhase * kneeLiftAmp + Math.abs(rightSin) * 0.1;

        leftHipLiftY = leftLiftPhase * legVerticalLiftAmp;
        rightHipLiftY = rightLiftPhase * legVerticalLiftAmp;
        midStrideLift = absSinBounce * 0.045 * speedRatio;
        rollAmplitude = 0.025;
        walkBlend = 24.0;
      } else if (this.spec.id === 'heavyweight') {
        const strideAmp = 0.46 * (0.52 + 0.48 * speedRatio);
        const kneeLiftAmp = 0.78 * (0.52 + 0.48 * speedRatio);
        const legVerticalLiftAmp = 0.34 * (0.55 + 0.45 * speedRatio);

        // Non-linear high-lift / heavy-drop stomp curve (raises knee & foot high, slams down onto floor Y = 0)
        const leftHeavyLift = Math.pow(leftLiftPhase, 0.75);
        const rightHeavyLift = Math.pow(rightLiftPhase, 0.75);
        const leftSwing =
          Math.sign(leftSin) * Math.pow(Math.abs(leftSin), 0.85);
        const rightSwing = -leftSwing;

        targetLeftHip =
          leftSwing * strideAmp - leftHeavyLift * 0.36;
        targetLeftKnee =
          leftHeavyLift * kneeLiftAmp + Math.abs(leftSwing) * 0.14;

        targetRightHip =
          rightSwing * strideAmp - rightHeavyLift * 0.36;
        targetRightKnee =
          rightHeavyLift * kneeLiftAmp + Math.abs(rightSwing) * 0.14;

        leftHipLiftY = leftHeavyLift * legVerticalLiftAmp;
        rightHipLiftY = rightHeavyLift * legVerticalLiftAmp;
        midStrideLift = Math.pow(absSinBounce, 0.8) * 0.14 * speedRatio;
        rollAmplitude = 0.085;
        walkBlend = 15.0;
      } else {
        // Balanced ('balanced'): Crisp, disciplined military bipedal stride
        const strideAmp = 0.38 * (0.48 + 0.52 * speedRatio);
        const kneeLiftAmp = 0.62 * (0.48 + 0.52 * speedRatio);
        const legVerticalLiftAmp = 0.24 * (0.5 + 0.5 * speedRatio);

        const crispSin =
          Math.sign(leftSin) * Math.pow(Math.abs(leftSin), 0.9);
        const leftBalLift = Math.pow(leftLiftPhase, 0.85);
        const rightBalLift = Math.pow(rightLiftPhase, 0.85);

        targetLeftHip =
          crispSin * strideAmp - leftBalLift * 0.28;
        targetLeftKnee =
          leftBalLift * kneeLiftAmp + Math.abs(crispSin) * 0.12;

        targetRightHip =
          -crispSin * strideAmp - rightBalLift * 0.28;
        targetRightKnee =
          rightBalLift * kneeLiftAmp + Math.abs(crispSin) * 0.12;

        leftHipLiftY = leftBalLift * legVerticalLiftAmp;
        rightHipLiftY = rightBalLift * legVerticalLiftAmp;
        midStrideLift = absSinBounce * 0.085 * speedRatio;
        rollAmplitude = 0.05;
        walkBlend = 19.0;
      }

      this.rig.leftHip.rotation.x = THREE.MathUtils.damp(
        this.rig.leftHip.rotation.x,
        targetLeftHip,
        walkBlend,
        dt
      );
      this.rig.leftKnee.rotation.x = THREE.MathUtils.damp(
        this.rig.leftKnee.rotation.x,
        targetLeftKnee,
        walkBlend,
        dt
      );
      this.rig.rightHip.rotation.x = THREE.MathUtils.damp(
        this.rig.rightHip.rotation.x,
        targetRightHip,
        walkBlend,
        dt
      );
      this.rig.rightKnee.rotation.x = THREE.MathUtils.damp(
        this.rig.rightKnee.rotation.x,
        targetRightKnee,
        walkBlend,
        dt
      );

      // [Phase 47 Requirement 2] Strictly clamp hip Y position >= baseHipY so feet only lift UP and never sink below ground!
      const targetLeftHipY = Math.max(
        this.baseHipY,
        this.baseHipY + leftHipLiftY
      );
      const targetRightHipY = Math.max(
        this.baseHipY,
        this.baseHipY + rightHipLiftY
      );
      this.rig.leftHip.position.y = Math.max(
        this.baseHipY,
        THREE.MathUtils.damp(
          this.rig.leftHip.position.y,
          targetLeftHipY,
          walkBlend,
          dt
        )
      );
      this.rig.rightHip.position.y = Math.max(
        this.baseHipY,
        THREE.MathUtils.damp(
          this.rig.rightHip.position.y,
          targetRightHipY,
          walkBlend,
          dt
        )
      );

      // Counter-rotate ankles so foot soles remain flat & parallel to the ground during stride and stomp
      const targetLeftFootRotX =
        this.baseFootRotX -
        (this.rig.leftHip.rotation.x + this.rig.leftKnee.rotation.x) * 0.85;
      const targetRightFootRotX =
        this.baseFootRotX -
        (this.rig.rightHip.rotation.x + this.rig.rightKnee.rotation.x) * 0.85;
      this.rig.leftFoot.rotation.x = THREE.MathUtils.damp(
        this.rig.leftFoot.rotation.x,
        targetLeftFootRotX,
        walkBlend,
        dt
      );
      this.rig.rightFoot.rotation.x = THREE.MathUtils.damp(
        this.rig.rightFoot.rotation.x,
        targetRightFootRotX,
        walkBlend,
        dt
      );

      // Detect foot-plant impact per half-cycle (when abs(sin) crosses 0) for heavy upward/pitch shock response
      const currentHalfCycle = Math.floor(this.walkTime / Math.PI);
      if (currentHalfCycle !== this.lastStepHalfCycle) {
        this.lastStepHalfCycle = currentHalfCycle;
        const impactStrength = 0.5 + 0.5 * speedRatio;
        // Positive upward rebound impulse on foot-plant (never negative!)
        this.stompBounceTarget = this.spec.stompSinkDepth * 0.55 * impactStrength;
        const pitchShock =
          this.spec.id === 'heavyweight'
            ? 0.11
            : this.spec.id === 'lightweight'
            ? 0.025
            : 0.06;
        this.stompPitchTarget = pitchShock * impactStrength;
      }

      const bounceRecoveryDamp =
        this.spec.id === 'heavyweight'
          ? 4.0
          : this.spec.id === 'lightweight'
          ? 7.0
          : 5.2;
      this.stompBounceTarget = THREE.MathUtils.damp(
        this.stompBounceTarget,
        0,
        bounceRecoveryDamp,
        dt
      );
      this.stompBounceCurrent = THREE.MathUtils.damp(
        this.stompBounceCurrent,
        this.stompBounceTarget,
        18.0,
        dt
      );

      this.stompPitchTarget = THREE.MathUtils.damp(
        this.stompPitchTarget,
        0,
        bounceRecoveryDamp + 0.4,
        dt
      );
      const pitchRate =
        this.stompPitchTarget > this.stompPitchCurrent
          ? 24.0
          : bounceRecoveryDamp + 0.4;
      this.stompPitchCurrent = THREE.MathUtils.damp(
        this.stompPitchCurrent,
        this.stompPitchTarget,
        pitchRate,
        dt
      );

      // [Phase 47 Requirement 2] Clamp verticalBobOffset & visualGroup.position.y >= 0 so legs NEVER sink below floor!
      const rawVerticalBob = THREE.MathUtils.damp(
        this.verticalBobOffset,
        Math.max(0, midStrideLift + this.stompBounceCurrent),
        16.0,
        dt
      );
      this.verticalBobOffset = Math.max(0, rawVerticalBob);

      this.chassisPitchOffset = THREE.MathUtils.damp(
        this.chassisPitchOffset,
        this.stompPitchCurrent,
        15.0,
        dt
      );
      this.chassisRollOffset = THREE.MathUtils.damp(
        this.chassisRollOffset,
        leftSin * rollAmplitude * speedRatio,
        15.0,
        dt
      );

      this.visualGroup.position.y = Math.max(
        0,
        this.verticalBobOffset * 0.65
      );
      this.visualGroup.rotation.z = this.chassisRollOffset;
    } else {
      this.stompBounceTarget = 0;
      this.stompPitchTarget = 0;
      this.stompBounceCurrent = THREE.MathUtils.damp(
        this.stompBounceCurrent,
        0,
        5.0,
        dt
      );
      this.stompPitchCurrent = THREE.MathUtils.damp(
        this.stompPitchCurrent,
        0,
        5.0,
        dt
      );

      this.rig.leftHip.rotation.x = THREE.MathUtils.damp(
        this.rig.leftHip.rotation.x,
        0,
        6.5,
        dt
      );
      this.rig.leftKnee.rotation.x = THREE.MathUtils.damp(
        this.rig.leftKnee.rotation.x,
        0,
        6.5,
        dt
      );
      this.rig.rightHip.rotation.x = THREE.MathUtils.damp(
        this.rig.rightHip.rotation.x,
        0,
        6.5,
        dt
      );
      this.rig.rightKnee.rotation.x = THREE.MathUtils.damp(
        this.rig.rightKnee.rotation.x,
        0,
        6.5,
        dt
      );

      this.rig.leftHip.position.y = Math.max(
        this.baseHipY,
        THREE.MathUtils.damp(
          this.rig.leftHip.position.y,
          this.baseHipY,
          7.5,
          dt
        )
      );
      this.rig.rightHip.position.y = Math.max(
        this.baseHipY,
        THREE.MathUtils.damp(
          this.rig.rightHip.position.y,
          this.baseHipY,
          7.5,
          dt
        )
      );

      this.rig.leftFoot.rotation.x = THREE.MathUtils.damp(
        this.rig.leftFoot.rotation.x,
        this.baseFootRotX,
        6.5,
        dt
      );
      this.rig.rightFoot.rotation.x = THREE.MathUtils.damp(
        this.rig.rightFoot.rotation.x,
        this.baseFootRotX,
        6.5,
        dt
      );

      this.verticalBobOffset = Math.max(
        0,
        THREE.MathUtils.damp(
          this.verticalBobOffset,
          Math.max(0, this.stompBounceCurrent),
          6.5,
          dt
        )
      );
      this.chassisPitchOffset = THREE.MathUtils.damp(
        this.chassisPitchOffset,
        this.stompPitchCurrent,
        6.5,
        dt
      );
      this.chassisRollOffset = THREE.MathUtils.damp(
        this.chassisRollOffset,
        0,
        6.5,
        dt
      );

      this.visualGroup.position.y = Math.max(
        0,
        THREE.MathUtils.damp(this.visualGroup.position.y, 0, 6.5, dt)
      );
      this.visualGroup.rotation.z = this.chassisRollOffset;
    }
  }

  /**
   * [Phase 65 Requirement 1 — 파츠 교체(정비소) 화면 진입 시 하체(다리) 정자세(Idle) 강제 초기화]:
   * 인게임 기동/사격/피격 도중 파츠 교체 창 진입 시, 틀어진 하체 회전각(`group.rotation`)과
   * 걷기 관절 애니메이션(Hip/Knee/Foot), 상하 바운스 및 기울기 오프셋을 즉시 정자세(0, 0, 0)로 리셋합니다.
   */
  public resetToIdlePose(): void {
    this.velocity.set(0, 0, 0);
    this.walkTime = 0;
    this.lastStepHalfCycle = 0;
    this.stompBounceTarget = 0;
    this.stompBounceCurrent = 0;
    this.stompPitchTarget = 0;
    this.stompPitchCurrent = 0;
    this.verticalBobOffset = 0;
    this.chassisPitchOffset = 0;
    this.chassisRollOffset = 0;
    this.isBoosting = false;
    this.boostMultiplier = 1.0;

    this.group.rotation.set(0, 0, 0);
    this.visualGroup.position.set(0, 0, 0);
    this.visualGroup.rotation.set(0, 0, 0);

    this.rig.leftHip.position.y = this.baseHipY;
    this.rig.rightHip.position.y = this.baseHipY;
    this.rig.leftHip.rotation.set(0, 0, 0);
    this.rig.rightHip.rotation.set(0, 0, 0);
    this.rig.leftKnee.rotation.set(0, 0, 0);
    this.rig.rightKnee.rotation.set(0, 0, 0);
    this.rig.leftFoot.rotation.set(this.baseFootRotX, 0, 0);
    this.rig.rightFoot.rotation.set(this.baseFootRotX, 0, 0);

    this.setDamageBlink(false);
  }

  /**
   * [Phase 85 Requirement 3 & 4] Applies mid-air drop brace posture and heavy
   * hydraulic knee/hip shock-absorber compression upon touchdown (`Y = 0`).
   * @param compressionFactor 0..1 hydraulic squat depth on landing impact
   * @param airBraceFactor 0..1 mid-air descent leg brace posture
   */
  public applyLandingCompression(
    compressionFactor: number,
    airBraceFactor = 0
  ): void {
    const c = THREE.MathUtils.clamp(compressionFactor, 0, 1);
    const a = THREE.MathUtils.clamp(airBraceFactor, 0, 1);

    const frameWeightScale =
      this.spec.id === 'heavyweight'
        ? 1.18
        : this.spec.id === 'lightweight'
        ? 0.88
        : 1.0;

    const hipFlex = (-0.42 * c - 0.16 * a) * frameWeightScale;
    const kneeFlex = (0.82 * c + 0.34 * a) * frameWeightScale;
    const footCounterRot = this.baseFootRotX - (hipFlex + kneeFlex) * 0.78;

    this.rig.leftHip.rotation.set(hipFlex, 0, 0);
    this.rig.rightHip.rotation.set(hipFlex, 0, 0);
    this.rig.leftKnee.rotation.set(kneeFlex, 0, 0);
    this.rig.rightKnee.rotation.set(kneeFlex, 0, 0);
    this.rig.leftFoot.rotation.set(footCounterRot, 0, 0);
    this.rig.rightFoot.rotation.set(footCounterRot, 0, 0);

    // Keep feet planted while pelvis/visual group absorbs the hydraulic shock
    this.visualGroup.position.y = -0.34 * c * frameWeightScale;
    this.chassisPitchOffset = 0.11 * c * frameWeightScale;
  }

  public dispose(): void {
    disposeObject3D(this.group);
    this.geometries.forEach((g) => {
      if (g.userData?.shared !== true) g.dispose();
    });
    this.materials.forEach((m) => {
      if (m.userData?.shared !== true) m.dispose();
    });
  }
}

export type BaseLegs = BipedalFrameLegs;

export function createLegsByFrame(
  type: MainFrameType,
  camo: CamoPalette = CAMO_PALETTES.desertTan,
  faction: FactionId = 'corporate'
): BipedalFrameLegs {
  return new BipedalFrameLegs(MAIN_FRAMES_CONFIG[type], camo, faction);
}
