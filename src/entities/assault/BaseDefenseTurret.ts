/**
 * @file BaseDefenseTurret.ts
 * @description Phase 100-A Individually Destructible Base Defense Turret for Domination: Assault.
 *
 * Features:
 * - Individual HP (`maxHp = 1200`), attack range (`28.0m`), hit radius (`1.65m`),
 *   and 40.0s automatic repair duration (`repairDuration = 40.0`).
 * - 3-state machine: `'RETRACTED'` (unpowered & invulnerable) | `'ACTIVE'` (deployed & targetable)
 *   | `'DESTROYED_REPAIRING'` (charred, tilted, smoking/sparking with 40s floor ring progress gauge).
 * - Smooth vertical silo deployment, twin-barrel autocannon with alternating recoil,
 *   smooth `aimAt(targetPos)` tracking, and `getMuzzleWorldPosition()`.
 * - Shared geometry/material reuse + strict instance-only `dispose()`.
 */

import * as THREE from 'three';
import type { ParticlePoolManager } from '../effects/ParticlePoolManager';
import {
  ASSAULT_FACTION_PALETTES,
  AssaultFaction,
  StructureDamageVfxPool,
  enableShadowsRecursive,
  getAssaultSharedAssets,
  getFactionArmorMaterials,
  shortestAngleDelta,
} from './AssaultStructureShared';

export type TurretState = 'RETRACTED' | 'ACTIVE' | 'DESTROYED_REPAIRING';

export interface BaseDefenseTurretOptions {
  faction: AssaultFaction;
  position?: THREE.Vector3;
  initialYaw?: number;
  initiallyPowered?: boolean;
  maxHp?: number;
  attackRange?: number;
  repairDuration?: number;
  onDestroyed?: (turret: BaseDefenseTurret) => void;
  onRepaired?: (turret: BaseDefenseTurret) => void;
}

const REPAIR_RING_SEGMENTS = 20;

// Pre-allocated scratch helpers (Zero GC in update loops)
const _scratchAimDir = new THREE.Vector3();
const _scratchWorldPos = new THREE.Vector3();
const _colorHealthyArmor = new THREE.Color();
const _colorCharredArmor = new THREE.Color(0x14171c);

export class BaseDefenseTurret {
  public readonly faction: AssaultFaction;
  public readonly maxHp: number;
  public readonly attackRange: number;
  public readonly hitRadius = 1.65;
  public readonly repairDuration: number;
  public readonly group = new THREE.Group();

  public hp: number;
  public state: TurretState;
  public isPowerEnabled: boolean;
  public repairProgress = 0;

  private readonly onDestroyedCallback?: (turret: BaseDefenseTurret) => void;
  private readonly onRepairedCallback?: (turret: BaseDefenseTurret) => void;
  private readonly damageVfx = new StructureDamageVfxPool(22);
  private readonly ownedMaterials: THREE.Material[] = [];

  // Instance-specific dynamic materials (so charring/optic glow/repair gauge stay isolated)
  private readonly turretHullMat: THREE.MeshStandardMaterial;
  private readonly opticMat: THREE.MeshStandardMaterial;
  private readonly repairTrackMat: THREE.MeshBasicMaterial;
  private readonly repairSegActiveMat: THREE.MeshBasicMaterial;
  private readonly repairSegInactiveMat: THREE.MeshBasicMaterial;

  // Animated 3D hierarchies
  private readonly leftHatchDoor: THREE.Mesh;
  private readonly rightHatchDoor: THREE.Mesh;
  private readonly elevatorGroup = new THREE.Group();
  private readonly turretYawGroup = new THREE.Group();
  private readonly turretTiltGroup = new THREE.Group();
  private readonly leftBarrelGroup = new THREE.Group();
  private readonly rightBarrelGroup = new THREE.Group();
  private readonly leftMuzzleAnchor = new THREE.Object3D();
  private readonly rightMuzzleAnchor = new THREE.Object3D();

  // Floor repair circular progress ring (20 segments, zero text)
  private readonly repairRingGroup = new THREE.Group();
  private readonly repairSegMeshes: THREE.Mesh[] = [];

  // Runtime animation & state timers
  private repairElapsed = 0;
  private currentDeployFactor = 0; // 0 = retracted inside silo, 1 = fully deployed
  private currentCharFactor = 0; // 0 = healthy, 1 = destroyed/charred/tilted
  private currentYaw = 0;
  private targetYaw = 0;
  private leftBarrelRecoil = 0;
  private rightBarrelRecoil = 0;
  private nextBarrelIndex: 0 | 1 = 0;
  private hitFlashTimer = 0;
  private smokeTimer = 0;
  private sparkTimer = 0;
  private elapsedTime = 0;
  private pendingDestroyVfx = false;

  constructor(options: BaseDefenseTurretOptions) {
    this.faction = options.faction;
    this.maxHp = options.maxHp ?? 1200;
    this.hp = this.maxHp;
    this.attackRange = options.attackRange ?? 28.0;
    this.repairDuration = options.repairDuration ?? 40.0;
    this.isPowerEnabled = options.initiallyPowered ?? true;
    this.state = this.isPowerEnabled ? 'ACTIVE' : 'RETRACTED';
    this.currentDeployFactor = this.isPowerEnabled ? 1 : 0;
    this.currentYaw = options.initialYaw ?? 0;
    this.targetYaw = this.currentYaw;
    this.onDestroyedCallback = options.onDestroyed;
    this.onRepairedCallback = options.onRepaired;

    this.group.name = `BaseDefenseTurret_${this.faction}`;
    if (options.position) {
      this.group.position.copy(options.position);
    }

    const assets = getAssaultSharedAssets();
    const palette = ASSAULT_FACTION_PALETTES[this.faction];
    const armorMats = getFactionArmorMaterials(this.faction);

    // Instance dynamic materials
    this.turretHullMat = new THREE.MeshStandardMaterial({
      color: palette.armorSecondary,
      roughness: 0.56,
      metalness: 0.42,
    });
    this.opticMat = new THREE.MeshStandardMaterial({
      color: palette.emissiveCore,
      emissive: palette.emissiveCore,
      emissiveIntensity: this.isPowerEnabled ? 1.8 : 0.0,
      roughness: 0.2,
      metalness: 0.25,
    });
    this.repairTrackMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.repairSegActiveMat = new THREE.MeshBasicMaterial({
      color: palette.emissiveBright,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.repairSegInactiveMat = new THREE.MeshBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.ownedMaterials.push(
      this.turretHullMat,
      this.opticMat,
      this.repairTrackMat,
      this.repairSegActiveMat,
      this.repairSegInactiveMat
    );

    // ------------------------------------------------------------------
    // 1. Armored Circular/Octagonal Silo Base (Bottom flush at Y = 0)
    // ------------------------------------------------------------------
    const siloGroup = new THREE.Group();
    siloGroup.name = 'TurretSiloBase';

    const siloOuter = new THREE.Mesh(assets.turretSiloOuterGeo, armorMats.primary);
    siloOuter.position.y = 0.38;
    siloOuter.rotation.y = Math.PI / 8;
    siloGroup.add(siloOuter);

    const siloPit = new THREE.Mesh(assets.turretSiloPitGeo, assets.matVentGrill);
    siloPit.position.y = 0.46;
    siloGroup.add(siloPit);

    // 4 heavy concrete/steel anchor clamps around silo perimeter
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const clamp = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      clamp.scale.set(0.62, 0.56, 0.78);
      clamp.position.set(Math.cos(angle) * 1.65, 0.28, Math.sin(angle) * 1.65);
      clamp.rotation.y = -angle;
      siloGroup.add(clamp);
    }

    // Dual sliding armored blast hatch petals on top of silo pit
    this.leftHatchDoor = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
    this.leftHatchDoor.scale.set(1.26, 0.14, 2.38);
    this.leftHatchDoor.position.set(-0.64, 0.78, 0);
    siloGroup.add(this.leftHatchDoor);

    this.rightHatchDoor = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
    this.rightHatchDoor.scale.set(1.26, 0.14, 2.38);
    this.rightHatchDoor.position.set(0.64, 0.78, 0);
    siloGroup.add(this.rightHatchDoor);

    enableShadowsRecursive(siloGroup, true, true);
    this.group.add(siloGroup);

    // ------------------------------------------------------------------
    // 2. Elevating Pedestal + Rotating Twin-Autocannon Turret Head
    // ------------------------------------------------------------------
    this.elevatorGroup.name = 'TurretElevator';
    this.turretYawGroup.name = 'TurretYaw';
    this.turretYawGroup.rotation.y = this.currentYaw;
    this.turretTiltGroup.name = 'TurretDamageTilt';

    // Hydraulic elevation column
    const pedestal = new THREE.Mesh(assets.turretPedestalGeo, assets.matDarkFrame);
    pedestal.position.y = 0.55;
    this.elevatorGroup.add(pedestal);

    const collarRing = new THREE.Mesh(assets.unitCylinderGeo, assets.matGunmetal);
    collarRing.scale.set(0.84, 0.22, 0.84);
    collarRing.position.y = 1.24;
    this.elevatorGroup.add(collarRing);

    // Main turret armored receiver head
    const headBody = new THREE.Mesh(assets.unitBoxGeo, this.turretHullMat);
    headBody.scale.set(1.42, 0.96, 1.72);
    headBody.position.set(0, 1.8, -0.08);
    this.turretTiltGroup.add(headBody);

    // Sloped turret roof cap
    const roofCap = new THREE.Mesh(assets.unitBoxGeo, this.turretHullMat);
    roofCap.scale.set(1.16, 0.34, 1.38);
    roofCap.position.set(0, 2.42, -0.15);
    this.turretTiltGroup.add(roofCap);

    // Rear ammunition counter-weight bustle
    const rearBustle = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
    rearBustle.scale.set(1.12, 0.72, 0.62);
    rearBustle.position.set(0, 1.84, -1.16);
    this.turretTiltGroup.add(rearBustle);

    // Left & Right Drum-Magazine Cheek Armor Pods
    for (const side of [-1, 1]) {
      const drum = new THREE.Mesh(assets.turretDrumCheekGeo, this.turretHullMat);
      drum.position.set(side * 0.88, 1.82, -0.12);
      this.turretTiltGroup.add(drum);

      const drumCap = new THREE.Mesh(assets.turretDrumCheekGeo, assets.matGunmetal);
      drumCap.scale.set(0.55, 0.72, 0.72);
      drumCap.position.set(side * 1.06, 1.82, -0.12);
      this.turretTiltGroup.add(drumCap);
    }

    // Faction-colored optical targeting sensor housing on upper brow
    const sensorHousing = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
    sensorHousing.scale.set(0.76, 0.36, 0.44);
    sensorHousing.position.set(0, 2.38, 0.62);
    this.turretTiltGroup.add(sensorHousing);

    const opticLens = new THREE.Mesh(assets.unitBoxGeo, this.opticMat);
    opticLens.scale.set(0.62, 0.2, 0.14);
    opticLens.position.set(0, 2.38, 0.82);
    this.turretTiltGroup.add(opticLens);

    // Twin Parallel High-Speed Autocannon Barrels (Left / Right)
    const buildBarrel = (
      barrelGroup: THREE.Group,
      muzzleAnchor: THREE.Object3D,
      offsetX: number
    ): void => {
      barrelGroup.position.set(offsetX, 1.78, 0.74);

      const barrelTube = new THREE.Mesh(assets.turretBarrelGeo, assets.matGunmetal);
      barrelGroup.add(barrelTube);

      const coolingSleeve = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      coolingSleeve.scale.set(0.32, 0.32, 0.82);
      coolingSleeve.position.set(0, 0, 0.38);
      barrelGroup.add(coolingSleeve);

      const muzzleBrake = new THREE.Mesh(assets.turretMuzzleBrakeGeo, assets.matDarkFrame);
      barrelGroup.add(muzzleBrake);

      muzzleAnchor.position.set(0, 0, 2.15);
      barrelGroup.add(muzzleAnchor);

      this.turretTiltGroup.add(barrelGroup);
    };

    buildBarrel(this.leftBarrelGroup, this.leftMuzzleAnchor, -0.4);
    buildBarrel(this.rightBarrelGroup, this.rightMuzzleAnchor, 0.4);

    this.turretYawGroup.add(this.turretTiltGroup);
    this.elevatorGroup.add(this.turretYawGroup);
    enableShadowsRecursive(this.elevatorGroup, true, true);
    this.group.add(this.elevatorGroup);

    // ------------------------------------------------------------------
    // 3. Floor Segmented Circular Repair Progress Ring (Zero Text)
    // ------------------------------------------------------------------
    this.repairRingGroup.name = 'TurretRepairRing';
    this.repairRingGroup.position.y = 0.05;
    this.repairRingGroup.visible = false;

    const repairTrack = new THREE.Mesh(assets.turretRepairTrackGeo, this.repairTrackMat);
    repairTrack.castShadow = false;
    repairTrack.receiveShadow = false;
    this.repairRingGroup.add(repairTrack);

    const segStep = (Math.PI * 2) / REPAIR_RING_SEGMENTS;
    for (let i = 0; i < REPAIR_RING_SEGMENTS; i++) {
      const seg = new THREE.Mesh(assets.turretRepairSegGeo, this.repairSegInactiveMat);
      seg.rotation.y = i * segStep;
      seg.position.y = 0.01;
      seg.castShadow = false;
      seg.receiveShadow = false;
      this.repairRingGroup.add(seg);
      this.repairSegMeshes.push(seg);
    }

    this.group.add(this.repairRingGroup);

    // 4. Local Zero-GC Damage Smoke & Sparks Pool
    this.group.add(this.damageVfx.group);

    this.syncTransforms();
  }

  public setPosition(x: number, y: number, z: number): void {
    this.group.position.set(x, y, z);
  }

  public getHpRatio(): number {
    return this.maxHp > 0 ? THREE.MathUtils.clamp(this.hp / this.maxHp, 0, 1) : 0;
  }

  public isTargetable(): boolean {
    return this.state === 'ACTIVE';
  }

  /**
   * Controls base power availability:
   * - When not destroyed, smoothly transitions between `'ACTIVE'` (deployed) and `'RETRACTED'` (invulnerable).
   * - When currently repairing, records desired power state so post-repair transitions cleanly.
   */
  public setPowerEnabled(enabled: boolean): void {
    this.isPowerEnabled = enabled;
    if (this.state === 'DESTROYED_REPAIRING') return;
    this.state = enabled ? 'ACTIVE' : 'RETRACTED';
  }

  /**
   * Applies damage to this individual turret.
   * Invulnerable (`returns 0`) when `'RETRACTED'` or `'DESTROYED_REPAIRING'`.
   */
  public applyDamage(rawDamage: number): number {
    if (this.state !== 'ACTIVE' || rawDamage <= 0) return 0;

    const applied = Math.min(this.hp, rawDamage);
    this.hp = Math.max(0, this.hp - applied);
    this.hitFlashTimer = 0.14;

    if (this.hp <= 0) {
      this.enterDestroyedRepairing();
    }

    return applied;
  }

  /**
   * Smoothly aims the twin-autocannon turret yaw toward `targetPos`.
   */
  public aimAt(targetPos: THREE.Vector3, dt?: number): void {
    if (this.state !== 'ACTIVE') return;
    _scratchAimDir.subVectors(targetPos, this.group.position);
    if (_scratchAimDir.x * _scratchAimDir.x + _scratchAimDir.z * _scratchAimDir.z < 0.0004) {
      return;
    }
    this.targetYaw = Math.atan2(_scratchAimDir.x, _scratchAimDir.z);

    if (dt !== undefined && dt > 0) {
      const delta = shortestAngleDelta(this.currentYaw, this.targetYaw);
      const maxStep = 5.4 * dt;
      this.currentYaw += THREE.MathUtils.clamp(delta, -maxStep, maxStep);
      this.turretYawGroup.rotation.y = this.currentYaw;
    }
  }

  /**
   * Kicks alternating left/right autocannon barrel rearward for firing feedback.
   */
  public triggerRecoil(): void {
    if (this.nextBarrelIndex === 0) {
      this.leftBarrelRecoil = 0.34;
      this.nextBarrelIndex = 1;
    } else {
      this.rightBarrelRecoil = 0.34;
      this.nextBarrelIndex = 0;
    }
  }

  /**
   * Returns world-space muzzle position of the currently active autocannon barrel.
   */
  public getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateWorldMatrix(true, true);
    const anchor =
      this.nextBarrelIndex === 0 ? this.leftMuzzleAnchor : this.rightMuzzleAnchor;
    return anchor.getWorldPosition(out);
  }

  public update(dt: number, particles?: ParticlePoolManager): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsedTime += safeDt;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - safeDt);
    }

    // 1. State Machine & 40-second Repair Countdown
    if (this.state === 'DESTROYED_REPAIRING') {
      this.repairElapsed += safeDt;
      this.repairProgress = THREE.MathUtils.clamp(
        this.repairElapsed / this.repairDuration,
        0,
        1
      );
      this.syncRepairRingVisual();

      if (this.pendingDestroyVfx && particles) {
        this.pendingDestroyVfx = false;
        _scratchWorldPos.copy(this.group.position);
        _scratchWorldPos.y += 1.6;
        particles.spawnMissileExplosion(_scratchWorldPos, 3.6);
      }

      this.updateDestroyedVfx(safeDt);

      if (this.repairElapsed >= this.repairDuration) {
        this.completeRepair();
      }
    }

    // 2. Smooth Yaw Tracking & Twin Barrel Recoil Recovery
    if (this.state === 'ACTIVE') {
      const yawDelta = shortestAngleDelta(this.currentYaw, this.targetYaw);
      const maxYawStep = 5.4 * safeDt;
      this.currentYaw += THREE.MathUtils.clamp(yawDelta, -maxYawStep, maxYawStep);
      this.turretYawGroup.rotation.y = this.currentYaw;
    }

    this.leftBarrelRecoil = THREE.MathUtils.damp(this.leftBarrelRecoil, 0, 16.0, safeDt);
    this.rightBarrelRecoil = THREE.MathUtils.damp(this.rightBarrelRecoil, 0, 16.0, safeDt);

    // 3. Smooth Deployment & Destroyed Tilt/Char Kinematics
    const targetDeploy = this.state === 'RETRACTED' ? 0 : 1;
    const targetChar = this.state === 'DESTROYED_REPAIRING' ? 1 : 0;
    this.currentDeployFactor = THREE.MathUtils.damp(
      this.currentDeployFactor,
      targetDeploy,
      6.0,
      safeDt
    );
    this.currentCharFactor = THREE.MathUtils.damp(
      this.currentCharFactor,
      targetChar,
      5.2,
      safeDt
    );

    this.syncTransforms();
    this.syncMaterials();
    this.damageVfx.update(safeDt);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.repairElapsed = 0;
    this.repairProgress = 0;
    this.state = this.isPowerEnabled ? 'ACTIVE' : 'RETRACTED';
    this.currentDeployFactor = this.isPowerEnabled ? 1 : 0;
    this.currentCharFactor = 0;
    this.leftBarrelRecoil = 0;
    this.rightBarrelRecoil = 0;
    this.hitFlashTimer = 0;
    this.smokeTimer = 0;
    this.sparkTimer = 0;
    this.pendingDestroyVfx = false;

    this.repairRingGroup.visible = false;
    this.damageVfx.clear();
    this.syncTransforms();
    this.syncMaterials();
  }

  public dispose(): void {
    this.damageVfx.dispose();
    for (let i = 0; i < this.ownedMaterials.length; i++) {
      this.ownedMaterials[i].dispose();
    }
    this.ownedMaterials.length = 0;
    this.repairSegMeshes.length = 0;
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
    this.group.clear();
  }

  private enterDestroyedRepairing(): void {
    this.state = 'DESTROYED_REPAIRING';
    this.repairElapsed = 0;
    this.repairProgress = 0;
    this.pendingDestroyVfx = true;
    this.repairRingGroup.visible = true;
    this.syncRepairRingVisual();

    // Immediate local turret destruction burst (smoke + sparks)
    for (let i = 0; i < 6; i++) {
      const theta = (i / 6) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.0 + Math.random() * 3.2;
      this.damageVfx.spawn(
        i % 2 === 0 ? 'flame' : 'smoke',
        0,
        1.9,
        0,
        Math.cos(theta) * spd,
        2.6 + Math.random() * 2.8,
        Math.sin(theta) * spd,
        i % 2 === 0 ? 0xf97316 : 0x1f242c,
        0.75,
        1.75,
        0.8 + Math.random() * 0.35,
        0.88
      );
    }
    for (let i = 0; i < 6; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 5.0;
      this.damageVfx.spawn(
        'spark',
        0,
        2.0,
        0,
        Math.cos(theta) * spd,
        4.2 + Math.random() * 4.0,
        Math.sin(theta) * spd,
        0xfef08a,
        0.95,
        0.3,
        0.5 + Math.random() * 0.25,
        1.0
      );
    }

    this.onDestroyedCallback?.(this);
  }

  private completeRepair(): void {
    this.hp = this.maxHp;
    this.repairElapsed = 0;
    this.repairProgress = 0;
    this.repairRingGroup.visible = false;
    this.state = this.isPowerEnabled ? 'ACTIVE' : 'RETRACTED';
    this.onRepairedCallback?.(this);
  }

  private updateDestroyedVfx(dt: number): void {
    this.smokeTimer += dt;
    if (this.smokeTimer >= 0.26) {
      this.smokeTimer = 0;
      this.damageVfx.spawn(
        'smoke',
        (Math.random() - 0.5) * 0.55,
        1.75,
        (Math.random() - 0.5) * 0.55,
        (Math.random() - 0.5) * 0.6,
        1.5 + Math.random() * 1.1,
        (Math.random() - 0.5) * 0.6,
        0x222730,
        0.48,
        1.35,
        1.15 + Math.random() * 0.4,
        0.64
      );
    }

    this.sparkTimer += dt;
    if (this.sparkTimer >= 0.48) {
      this.sparkTimer = 0;
      this.damageVfx.spawn(
        'spark',
        (Math.random() - 0.5) * 0.45,
        1.9,
        (Math.random() - 0.5) * 0.45,
        (Math.random() - 0.5) * 4.2,
        2.4 + Math.random() * 3.0,
        (Math.random() - 0.5) * 4.2,
        0xfef08a,
        0.75,
        0.25,
        0.35 + Math.random() * 0.15,
        0.98
      );
    }
  }

  private syncTransforms(): void {
    const d = this.currentDeployFactor;

    // Silo blast hatch doors slide outward and tilt down slightly when deployed
    const hatchOffset = THREE.MathUtils.lerp(0.64, 1.48, d);
    this.leftHatchDoor.position.x = -hatchOffset;
    this.leftHatchDoor.rotation.z = d * 0.32;
    this.rightHatchDoor.position.x = hatchOffset;
    this.rightHatchDoor.rotation.z = -d * 0.32;

    // Elevator lifts turret out of silo; sinks fully beneath hatch doors when retracted
    this.elevatorGroup.position.y = THREE.MathUtils.lerp(-1.95, 0.0, d);
    this.elevatorGroup.visible = d > 0.03;

    // Destroyed sideways slump/tilt
    const c = this.currentCharFactor;
    this.turretTiltGroup.rotation.z = c * 0.54;
    this.turretTiltGroup.rotation.x = c * 0.24;
    this.turretTiltGroup.position.y = -c * 0.28;

    // Alternating barrel recoil
    this.leftBarrelGroup.position.z = 0.74 - this.leftBarrelRecoil;
    this.rightBarrelGroup.position.z = 0.74 - this.rightBarrelRecoil;
  }

  private syncMaterials(): void {
    const palette = ASSAULT_FACTION_PALETTES[this.faction];
    _colorHealthyArmor.setHex(palette.armorSecondary);
    this.turretHullMat.color.lerpColors(
      _colorHealthyArmor,
      _colorCharredArmor,
      this.currentCharFactor
    );
    this.turretHullMat.roughness = THREE.MathUtils.lerp(0.56, 0.88, this.currentCharFactor);
    this.turretHullMat.metalness = THREE.MathUtils.lerp(0.42, 0.14, this.currentCharFactor);

    if (this.state === 'ACTIVE') {
      const pulse = 1.65 + Math.sin(this.elapsedTime * 4.5) * 0.22;
      const hitBoost = this.hitFlashTimer > 0 ? 1.5 : 0;
      this.opticMat.emissiveIntensity = pulse + hitBoost;
    } else {
      this.opticMat.emissiveIntensity = 0.0;
    }
  }

  private syncRepairRingVisual(): void {
    const litCount = Math.floor(this.repairProgress * REPAIR_RING_SEGMENTS);
    for (let i = 0; i < this.repairSegMeshes.length; i++) {
      this.repairSegMeshes[i].material =
        i < litCount ? this.repairSegActiveMat : this.repairSegInactiveMat;
    }
  }
}
