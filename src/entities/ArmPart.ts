/**
 * @file ArmPart.ts
 * @description Modular Arm component (LeftArm / RightArm) featuring procedural weapon geometry:
 * - Machine Gun: 6-barrel Gatling cluster + side ammo drum
 * - Railgun: Twin magnetic accelerator rails + glowing linear plasma beam channel + heat sinks
 * - Flamethrower: Dual fuel canisters + wide flared flame cowl + igniter pilot light
 * - Missile Pod: Armored 6-tube rocket launcher pod with visible warhead tips
 *
 * Supports weapon recoil kickback, dynamic thermal heating glow, and semi-transparent
 * muzzle flash planes.
 */

import * as THREE from 'three';
import { ArmSpec, MainFrameType } from '../config/MechConfig';
import { WeaponType } from '../config/WeaponConfig';
import { disposeObject3D } from '../core/ObjectPool';
import {
  buildProceduralWeapon,
  buildSniperRifleAttachment,
  buildOrbitalStrikePodAttachment,
  ProceduralModelResult,
} from './models/MechProceduralModels';

const _overheatColor = new THREE.Color(0xff3b1f);

export class ArmPart {
  public readonly spec: ArmSpec;
  public readonly group = new THREE.Group();
  public readonly recoilGroup = new THREE.Group();
  public readonly muzzlePoint = new THREE.Object3D();
  /** [Phase 85] Exact 3D shell casing ejection port anchor synchronized to each weapon model */
  public readonly ejectionPoint = new THREE.Object3D();

  /** Current procedural weapon mesh container */
  private currentWeaponGroup?: THREE.Group;
  private currentWeaponResult?: ProceduralModelResult;
  private currentWeaponType: WeaponType = 'machineGun';
  private currentFrameType: MainFrameType = 'balanced';
  private isSpecialAttachment = false;

  // [Phase 17 Req 2] Muzzle Flash via pure MeshBasicMaterial planes (Zero PointLight overhead)
  private readonly muzzleFlashGroup = new THREE.Group();
  private readonly outerFlashMat: THREE.MeshBasicMaterial;
  private readonly innerCoreFlashMat: THREE.MeshBasicMaterial;
  private flashTimer = 0;
  private flashDuration = 0.055;
  private proceduralRecoilOffset = 0;
  /** [Phase 21 Req 2] Independent Upper & Lower barrel recoil offsets for Twin Cannon asymmetric recoil */
  private twinUpperRecoilOffset = 0;
  private twinLowerRecoilOffset = 0;
  /** [Phase 21 Req 2] Deep hydraulic barrel slide offset for Smoothbore Cannon */
  private smoothboreSlideOffset = 0;
  /** [Phase 12] Current angular velocity (rad/s) for Gatling rotary barrel cluster */
  private gatlingSpinSpeed = 0;
  private pilotFlickerClock = 0;

  private currentCamoPrimaryHex = 0x525b44;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  /**
   * [Phase 85-Fix] Base Weapon Scale & Frame-Tier Auto-Scaling:
   * - Enlarges all 6 shared Player/AI weapons by ~1.43x ~ 1.45x over Phase 85 compact scale
   *   (`BASE_WEAPON_SCALE = 1.10`) for a heavy, authoritative ordnance silhouette.
   * - Frame-tier multipliers strictly match:
   *   * Lightweight (`STRIDER-X9`): 1.00x -> effective 1.10
   *   * Balanced (`VANGUARD-M2`):   1.15x -> effective 1.265
   *   * Heavyweight (`COLOSSUS-G0`): 1.30x -> effective 1.43
   */
  public static readonly BASE_WEAPON_SCALE = 1.1;

  public static getFrameScaleMultiplier(frameType: MainFrameType): number {
    switch (frameType) {
      case 'lightweight':
        return 1.0;
      case 'balanced':
        return 1.15;
      case 'heavyweight':
        return 1.3;
    }
  }

  public static getWeaponScaleForFrame(frameType: MainFrameType): number {
    return (
      ArmPart.BASE_WEAPON_SCALE * ArmPart.getFrameScaleMultiplier(frameType)
    );
  }

  /**
   * [Phase 85-Fix] Additional Z-axis barrel elongation (`1.2x`) for long-barrel ordnance
   * (`TITAN-120` smoothbore cannon & `DCDD-5` dual railgun).
   */
  public static getWeaponLengthMultiplierZ(weaponType: WeaponType): number {
    return weaponType === 'smoothboreCannon' || weaponType === 'railgun'
      ? 1.2
      : 1.0;
  }

  constructor(
    spec: ArmSpec,
    initialWeaponType: WeaponType = 'machineGun',
    initialFrameType: MainFrameType = 'balanced'
  ) {
    this.spec = spec;
    this.currentFrameType = initialFrameType;
    this.group.name = `Arm_${spec.side}`;

    const sign = spec.side === 'left' ? -1 : 1;
    const gunmetalMountMat = new THREE.MeshStandardMaterial({
      color: 0x22272e, // Dark Gunmetal Joint Steel
      roughness: 0.48,
      metalness: 0.88,
    });
    const bracketAccentMat = new THREE.MeshStandardMaterial({
      color: 0x333b45, // Heavy Industrial Bracket Grey
      roughness: 0.52,
      metalness: 0.84,
    });

    // (1) Inboard Horizontal Coupling Shaft (Strictly inboard of weapon housing, zero overlap)
    const couplingShaftGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.34, 8);
    couplingShaftGeo.rotateZ(Math.PI / 2);
    couplingShaftGeo.translate(-sign * 0.14, 0.06, 0.0);
    const couplingShaft = new THREE.Mesh(couplingShaftGeo, gunmetalMountMat);
    couplingShaft.castShadow = true;
    couplingShaft.receiveShadow = true;
    this.group.add(couplingShaft);

    // (2) Rotary Elevation Gear Drum (Offset inboard so it never clips weapon receiver)
    const rotaryDrumGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.16, 8);
    rotaryDrumGeo.rotateZ(Math.PI / 2);
    rotaryDrumGeo.translate(-sign * 0.02, 0.06, 0.0);
    const rotaryDrum = new THREE.Mesh(rotaryDrumGeo, bracketAccentMat);
    rotaryDrum.castShadow = true;
    rotaryDrum.receiveShadow = true;
    this.group.add(rotaryDrum);

    // (3) Compact Inboard Weapon Cradle Bracket (Sits cleanly between arm socket and enlarged weapon housing)
    const mountGeo = new THREE.BoxGeometry(0.26, 0.3, 0.42);
    mountGeo.translate(sign * 0.1, 0.06, 0.0);
    const mountMesh = new THREE.Mesh(mountGeo, gunmetalMountMat);
    mountMesh.castShadow = true;
    mountMesh.receiveShadow = true;
    this.group.add(mountMesh);

    this.geometries.push(couplingShaftGeo, rotaryDrumGeo, mountGeo);
    this.materials.push(gunmetalMountMat, bracketAccentMat);

    // 2. Add Recoil Group (Translates on Z during firing)
    this.group.add(this.recoilGroup);

    // 3. Assemble Procedural Weapon Model
    this.setWeaponType(initialWeaponType);

    // 4. Muzzle Flash crossed planes (pure emissive MeshBasicMaterial, no PointLight)
    const planeGeoH = new THREE.PlaneGeometry(0.82, 0.98);
    planeGeoH.rotateX(-Math.PI / 2);
    planeGeoH.translate(0, 0, 0.36);

    const planeGeoV = new THREE.PlaneGeometry(0.82, 0.98);
    planeGeoV.rotateY(Math.PI / 2);
    planeGeoV.translate(0, 0, 0.36);

    const discGeo = new THREE.PlaneGeometry(0.64, 0.64);
    discGeo.translate(0, 0, 0.08);

    this.outerFlashMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.innerCoreFlashMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const flashPlaneH = new THREE.Mesh(planeGeoH, this.outerFlashMat);
    const flashPlaneV = new THREE.Mesh(planeGeoV, this.innerCoreFlashMat);
    const flashDisc = new THREE.Mesh(discGeo, this.innerCoreFlashMat);
    flashPlaneH.castShadow = false;
    flashPlaneH.receiveShadow = false;
    flashPlaneV.castShadow = false;
    flashPlaneV.receiveShadow = false;
    flashDisc.castShadow = false;
    flashDisc.receiveShadow = false;

    this.muzzleFlashGroup.add(flashPlaneH, flashPlaneV, flashDisc);
    this.muzzleFlashGroup.visible = false;
    this.muzzlePoint.add(this.muzzleFlashGroup);

    this.recoilGroup.add(this.muzzlePoint);
    this.recoilGroup.add(this.ejectionPoint);

    this.geometries.push(planeGeoH, planeGeoV, discGeo);
    this.materials.push(this.outerFlashMat, this.innerCoreFlashMat);
  }

  /**
   * [Phase 85 Requirement 1] Updates the tactical armor shroud color on the weapon to harmonize
   * with the Mech's active Camo palette while retaining a matte military finish.
   */
  public setCamoColor(primaryHex: number): void {
    this.currentCamoPrimaryHex = primaryHex;
    if (!this.currentWeaponResult) return;
    for (let i = 0; i < this.currentWeaponResult.secondaryMaterials.length; i++) {
      this.currentWeaponResult.secondaryMaterials[i].color.setHex(primaryHex);
    }
  }

  /**
   * [Phase 25 / 27 & Phase 85 Principle 3] Dynamically updates weapon scale (`0.76`, `0.88`, `1.0`)
   * and outboard X-axis mounting offset whenever the Mech's Main Frame changes.
   */
  public setFrameType(frameType: MainFrameType): void {
    this.currentFrameType = frameType;
    if (!this.isSpecialAttachment) {
      const S = ArmPart.getWeaponScaleForFrame(this.currentFrameType);
      this.applyWeaponScale(S);
    }
  }

  /**
   * [Phase 85-Fix] Applies scaled weapon proportions `scale.set(S, S, S * zMult)` where `zMult = 1.2`
   * for long-barrel weapons (`TITAN-120`, `DCDD-5`), dynamically adjusts outboard X-axis mount clearance
   * so enlarged weapons never clip shoulder armor/torso across `STRIDER-X9`, `VANGUARD-M2`, and `COLOSSUS-G0`,
   * and resynchronizes exact 3D `muzzlePoint` & `ejectionPoint` coordinates to the extended barrel tips.
   */
  public applyWeaponScale(S: number): void {
    if (!this.currentWeaponGroup || !this.currentWeaponResult || this.isSpecialAttachment) {
      return;
    }

    const zMult = ArmPart.getWeaponLengthMultiplierZ(this.currentWeaponType);
    const Sz = S * zMult;

    this.group.scale.set(1, 1, 1);
    this.recoilGroup.scale.set(1, 1, 1);
    this.currentWeaponGroup.scale.set(S, S, Sz);

    const sign = this.spec.side === 'left' ? -1 : 1;
    // Per-weapon inboard receiver half-width (in unscaled local weapon space)
    let weaponInboardHalfWidth = 0.28;
    switch (this.currentWeaponType) {
      case 'missileLauncher':
        weaponInboardHalfWidth = 0.38;
        break;
      case 'flamethrower':
        weaponInboardHalfWidth = 0.36;
        break;
      case 'smoothboreCannon':
        weaponInboardHalfWidth = 0.31;
        break;
      case 'machineGun':
        weaponInboardHalfWidth = 0.24;
        break;
      case 'railgun':
      case 'twinCannon':
      default:
        weaponInboardHalfWidth = 0.28;
        break;
    }

    // Frame-tier shoulder clearance pad keeping the inboard weapon edge cleanly outside shoulder pauldrons
    const frameClearancePad =
      this.currentFrameType === 'heavyweight'
        ? 0.2
        : this.currentFrameType === 'balanced'
          ? 0.17
          : 0.15;
    const outboardX = sign * (frameClearancePad + weaponInboardHalfWidth * S);
    const weaponLocalZOffset = 0.0;

    this.currentWeaponGroup.position.set(outboardX, 0, weaponLocalZOffset);

    const muzzleX =
      outboardX + (this.currentWeaponResult.muzzleLocalX ?? 0) * S;
    const muzzleY = (this.currentWeaponResult.muzzleLocalY ?? 0.06) * S;
    const muzzleZ =
      (this.currentWeaponResult.muzzleLocalZ ?? this.spec.length) * Sz +
      weaponLocalZOffset;
    this.muzzlePoint.position.set(muzzleX, muzzleY, muzzleZ);

    const eject = this.currentWeaponResult.ejectionLocalOffset;
    if (eject) {
      this.ejectionPoint.position.set(
        outboardX + eject.x * S,
        eject.y * S,
        weaponLocalZOffset + eject.z * Sz
      );
    } else {
      this.ejectionPoint.position.set(
        outboardX + sign * 0.28 * S,
        0.1 * S,
        0.24 * Sz
      );
    }
  }

  /**
   * [Phase 85] Returns the exact world-space coordinate of this weapon's physical shell casing ejection port.
   */
  public getEjectionWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return this.ejectionPoint.getWorldPosition(target);
  }

  /**
   * Applies frame-proportional weapon scaling and shifts the weapon slightly outward on X
   * so neither scaled-down nor full-size weapons clip into the Mech torso.
   */
  private applyWeaponScaleAndOffset(): void {
    const S = ArmPart.getWeaponScaleForFrame(this.currentFrameType);
    this.applyWeaponScale(S);
  }

  /**
   * Dynamically rebuilds the weapon model when the player equips a different weapon in the Hangar.
   */
  public setWeaponType(type: WeaponType): void {
    if (this.currentWeaponGroup) {
      this.recoilGroup.remove(this.currentWeaponGroup);
      disposeObject3D(this.currentWeaponGroup);
      if (this.currentWeaponResult) {
        this.currentWeaponResult.geometries.forEach((g) => {
          if (g.userData?.shared !== true) g.dispose();
        });
        this.currentWeaponResult.materials.forEach((m) => {
          if (m.userData?.shared !== true) m.dispose();
        });
      }
    }

    this.isSpecialAttachment = false;
    this.currentWeaponType = type;
    this.proceduralRecoilOffset = 0;
    this.twinUpperRecoilOffset = 0;
    this.twinLowerRecoilOffset = 0;
    this.smoothboreSlideOffset = 0;

    const result = buildProceduralWeapon(type, this.spec);
    this.currentWeaponResult = result;
    this.currentWeaponGroup = result.group;

    this.setCamoColor(this.currentCamoPrimaryHex);
    this.applyWeaponScaleAndOffset();
    this.recoilGroup.add(this.currentWeaponGroup);
  }

  public getWeaponType(): WeaponType {
    return this.currentWeaponType;
  }

  /**
   * Hides or shows the arm & weapon assembly (used by weaponless Melee SurvivalEnemy units).
   */
  public setWeaponVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  /**
   * Equips a specialized SurvivalEnemy procedural attachment:
   * - `'sniperRifle'`: Dedicated Long-Barrel Sniper Rifle with Laser Pointer Designator (Ranged Type)
   * - `'orbitalStrikePod'`: Massive Shoulder-Mounted Orbital Uplink Dish & Transceiver Pod (Artillery Type)
   */
  public setSpecialSurvivalAttachment(
    kind: 'sniperRifle' | 'orbitalStrikePod'
  ): void {
    this.isSpecialAttachment = true;
    this.group.visible = true;
    if (this.currentWeaponGroup) {
      this.recoilGroup.remove(this.currentWeaponGroup);
      disposeObject3D(this.currentWeaponGroup);
      if (this.currentWeaponResult) {
        this.currentWeaponResult.geometries.forEach((g) => {
          if (g.userData?.shared !== true) g.dispose();
        });
        this.currentWeaponResult.materials.forEach((m) => {
          if (m.userData?.shared !== true) m.dispose();
        });
      }
    }

    const result =
      kind === 'sniperRifle'
        ? buildSniperRifleAttachment(this.spec.side)
        : buildOrbitalStrikePodAttachment(this.spec.side);
    this.currentWeaponResult = result;
    this.currentWeaponGroup = result.group;

    const sign = this.spec.side === 'left' ? -1 : 1;
    if (kind === 'orbitalStrikePod') {
      this.currentWeaponGroup.scale.setScalar(0.85);
      this.currentWeaponGroup.position.set(sign * 0.22, 0.28, -0.05);
      this.muzzlePoint.position.set(sign * 0.22, 1.15, 0.08);
    } else {
      const weaponScale = 0.85;
      this.currentWeaponGroup.scale.setScalar(weaponScale);
      const outboardX = sign * 0.18;
      const weaponLocalZOffset = -0.15;
      this.currentWeaponGroup.position.set(outboardX, 0, weaponLocalZOffset);
      const muzzleZ =
        (result.muzzleLocalZ ?? 2.25) * weaponScale + weaponLocalZOffset;
      this.muzzlePoint.position.set(outboardX, 0.06, muzzleZ);
    }

    this.recoilGroup.add(this.currentWeaponGroup);
  }

  public triggerMuzzleFlash(
    colorHex: number,
    scale = 1.0,
    barrelIndex?: 0 | 1
  ): void {
    this.flashDuration = 0.06;
    this.flashTimer = this.flashDuration;

    this.outerFlashMat.color.setHex(colorHex === 0xe0f2fe ? 0x38bdf8 : 0xf97316);
    this.innerCoreFlashMat.color.setHex(0xfef08a);
    this.outerFlashMat.opacity = 0.88;
    this.innerCoreFlashMat.opacity = 0.98;

    // [Phase 85] Align muzzle flash strictly to active alternating barrel for VULCAN-2 Twin Cannon
    if (this.currentWeaponType === 'twinCannon' && barrelIndex !== undefined) {
      const S = ArmPart.getWeaponScaleForFrame(this.currentFrameType);
      this.muzzleFlashGroup.position.set(
        (barrelIndex === 0 ? -0.14 : 0.14) * S,
        0,
        0
      );
    } else {
      this.muzzleFlashGroup.position.set(0, 0, 0);
    }

    const jitterScale = scale * (0.85 + Math.random() * 0.35);
    this.muzzleFlashGroup.scale.set(jitterScale, jitterScale, jitterScale * 1.25);
    this.muzzleFlashGroup.rotation.z = Math.random() * Math.PI;
    this.muzzleFlashGroup.visible = true;
  }

  public triggerRecoilKick(amount: number, barrelIndex?: 0 | 1): void {
    if (this.currentWeaponType === 'flamethrower') {
      this.proceduralRecoilOffset = 0;
      return;
    }

    if (this.currentWeaponType === 'twinCannon') {
      // [Phase 21 Req 2] Asymmetric Recoil: ONLY the fired barrel (0 = Left, 1 = Right) kicks back along local -Z!
      if (barrelIndex === 1) {
        this.twinLowerRecoilOffset = Math.min(0.28, this.twinLowerRecoilOffset + amount * 0.72);
      } else {
        this.twinUpperRecoilOffset = Math.min(0.28, this.twinUpperRecoilOffset + amount * 0.72);
      }
      // Keep main receiver housing steady
      this.proceduralRecoilOffset = 0;
      return;
    }

    if (this.currentWeaponType === 'smoothboreCannon') {
      // [Phase 21 & Phase 85] Heavy Recoil: Controlled hydraulic barrel slide proportioned to compact TITAN-120 receiver
      this.smoothboreSlideOffset = Math.min(0.42, this.smoothboreSlideOffset + amount * 0.58);
      this.proceduralRecoilOffset = Math.min(0.22, this.proceduralRecoilOffset + amount * 0.28);
      return;
    }

    this.proceduralRecoilOffset = Math.min(0.22, this.proceduralRecoilOffset + amount);
  }

  /**
   * [Phase 65 Requirement 1 — 파츠 교체(정비소) 화면 진입 시 무기 이펙트 및 반동 자세 강제 초기화]:
   * 총구 화염(Muzzle Flash), 포신 반동 밀림(Recoil), 개틀링 회전(Spin), 열기 발광(Thermal Glow) 상태를 즉시 0으로 리셋합니다.
   */
  public resetVisualEffectsAndPose(): void {
    this.flashTimer = 0;
    this.muzzleFlashGroup.visible = false;
    this.muzzleFlashGroup.rotation.set(0, 0, 0);
    this.muzzleFlashGroup.scale.setScalar(1.0);

    this.proceduralRecoilOffset = 0;
    this.twinUpperRecoilOffset = 0;
    this.twinLowerRecoilOffset = 0;
    this.smoothboreSlideOffset = 0;
    this.gatlingSpinSpeed = 0;

    this.recoilGroup.position.set(0, 0, 0);
    this.recoilGroup.rotation.set(0, 0, 0);

    if (this.currentWeaponResult?.rotaryBarrelGroup) {
      this.currentWeaponResult.rotaryBarrelGroup.rotation.z = 0;
    }
    if (this.currentWeaponResult?.twinUpperBarrelGroup) {
      this.currentWeaponResult.twinUpperBarrelGroup.position.z = 0;
    }
    if (this.currentWeaponResult?.twinLowerBarrelGroup) {
      this.currentWeaponResult.twinLowerBarrelGroup.position.z = 0;
    }
    if (this.currentWeaponResult?.smoothboreBarrelGroup) {
      this.currentWeaponResult.smoothboreBarrelGroup.position.z = 0;
    }
    if (this.currentWeaponResult) {
      for (let i = 0; i < this.currentWeaponResult.primaryMaterials.length; i++) {
        const mat = this.currentWeaponResult.primaryMaterials[i];
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
  }

  public setWeaponVisualState(
    dt: number,
    _colorHex: number,
    recoilOffset: number,
    heatRatio: number,
    isFiring = false,
    isReloading = false,
    reloadRatio = 0,
    chamberRemainingRatio = 0
  ): void {
    if (this.currentWeaponType === 'flamethrower') {
      this.proceduralRecoilOffset = 0;
      this.recoilGroup.position.z = 0;
    } else if (this.currentWeaponType === 'twinCannon') {
      // [Phase 21 Req 2] Twin Cannon Asymmetric Barrel Recoil:
      // Receiver stays locked at Z=0 while Upper and Lower barrels independently snap back and recover!
      this.recoilGroup.position.z = THREE.MathUtils.damp(
        this.recoilGroup.position.z,
        0,
        14.0,
        dt
      );
      this.twinUpperRecoilOffset = THREE.MathUtils.damp(
        this.twinUpperRecoilOffset,
        0,
        12.5,
        dt
      );
      this.twinLowerRecoilOffset = THREE.MathUtils.damp(
        this.twinLowerRecoilOffset,
        0,
        12.5,
        dt
      );

      if (this.currentWeaponResult?.twinUpperBarrelGroup) {
        const upperTargetZ = -this.twinUpperRecoilOffset;
        const upperSpeed =
          upperTargetZ < this.currentWeaponResult.twinUpperBarrelGroup.position.z
            ? 55.0
            : 12.5;
        this.currentWeaponResult.twinUpperBarrelGroup.position.z =
          THREE.MathUtils.damp(
            this.currentWeaponResult.twinUpperBarrelGroup.position.z,
            upperTargetZ,
            upperSpeed,
            dt
          );
      }
      if (this.currentWeaponResult?.twinLowerBarrelGroup) {
        const lowerTargetZ = -this.twinLowerRecoilOffset;
        const lowerSpeed =
          lowerTargetZ < this.currentWeaponResult.twinLowerBarrelGroup.position.z
            ? 55.0
            : 12.5;
        this.currentWeaponResult.twinLowerBarrelGroup.position.z =
          THREE.MathUtils.damp(
            this.currentWeaponResult.twinLowerBarrelGroup.position.z,
            lowerTargetZ,
            lowerSpeed,
            dt
          );
      }
    } else if (this.currentWeaponType === 'smoothboreCannon') {
      // [Phase 21 Req 2 & Phase 74 Req 3] Smoothbore Cannon Deep Hydraulic Slide & Chamber Return:
      // The long barrel assembly snaps deeply (-0.78m) into the hydraulic cylinders on fire and glides
      // back into battery across the CHAMBER interval (`chamberRemainingRatio`: 1 -> 0).
      this.smoothboreSlideOffset = THREE.MathUtils.damp(
        this.smoothboreSlideOffset,
        0,
        2.1,
        dt
      );
      this.proceduralRecoilOffset = THREE.MathUtils.damp(
        this.proceduralRecoilOffset,
        0,
        3.5,
        dt
      );

      if (this.currentWeaponResult?.smoothboreBarrelGroup) {
        const hydraulicChamberSlide =
          chamberRemainingRatio > 0
            ? Math.pow(chamberRemainingRatio, 0.82) * 0.38
            : 0;
        const barrelTargetZ = -Math.max(
          recoilOffset * 0.55,
          this.smoothboreSlideOffset,
          hydraulicChamberSlide
        );
        const slideSpeed =
          barrelTargetZ <
          this.currentWeaponResult.smoothboreBarrelGroup.position.z
            ? 52.0
            : 6.5;
        this.currentWeaponResult.smoothboreBarrelGroup.position.z =
          THREE.MathUtils.damp(
            this.currentWeaponResult.smoothboreBarrelGroup.position.z,
            barrelTargetZ,
            slideSpeed,
            dt
          );
      }

      const mountTargetZ = -this.proceduralRecoilOffset;
      const mountSpeed = mountTargetZ < this.recoilGroup.position.z ? 38.0 : 4.2;
      this.recoilGroup.position.z = THREE.MathUtils.damp(
        this.recoilGroup.position.z,
        mountTargetZ,
        mountSpeed,
        dt
      );
    } else {
      this.proceduralRecoilOffset = THREE.MathUtils.damp(
        this.proceduralRecoilOffset,
        0,
        5.8,
        dt
      );
      const rawTargetZ = -Math.max(recoilOffset, this.proceduralRecoilOffset);
      const targetZ = Math.max(-0.24, rawTargetZ);
      const lerpSpeed = targetZ < this.recoilGroup.position.z ? 42.0 : 5.8;
      this.recoilGroup.position.z = THREE.MathUtils.damp(
        this.recoilGroup.position.z,
        targetZ,
        lerpSpeed,
        dt
      );
    }

    // [Phase 74 Req 3] Full-Magazine RELOAD Mechanical Posture Animation:
    // During RELOADING, the arm/weapon assembly tilts downward and rolls slightly outboard
    // in a mechanical magazine-exchange pose, then smoothly locks back to neutral [0, 0, 0].
    if (!this.isSpecialAttachment) {
      const sign = this.spec.side === 'left' ? -1 : 1;
      let reloadWeight = 0;
      if (isReloading) {
        if (reloadRatio < 0.16) {
          reloadWeight = reloadRatio / 0.16;
        } else if (reloadRatio > 0.82) {
          reloadWeight = Math.max(0, (1.0 - reloadRatio) / 0.18);
        } else {
          reloadWeight = 1.0;
        }
      }
      const targetPitchX = reloadWeight * 0.38;
      const targetRollZ = reloadWeight * sign * 0.22;
      const targetDropY = -reloadWeight * 0.14;

      this.recoilGroup.rotation.x = THREE.MathUtils.damp(
        this.recoilGroup.rotation.x,
        targetPitchX,
        11.0,
        dt
      );
      this.recoilGroup.rotation.z = THREE.MathUtils.damp(
        this.recoilGroup.rotation.z,
        targetRollZ,
        11.0,
        dt
      );
      this.recoilGroup.position.y = THREE.MathUtils.damp(
        this.recoilGroup.position.y,
        targetDropY,
        11.0,
        dt
      );
    }

    // Gatling rotary barrel cluster spin animation
    if (this.currentWeaponResult?.rotaryBarrelGroup) {
      const targetSpinSpeed = isFiring && !isReloading ? 36.0 : 0.0;
      const accelDamp = isFiring && !isReloading ? 14.0 : 4.2;
      this.gatlingSpinSpeed = THREE.MathUtils.damp(
        this.gatlingSpinSpeed,
        targetSpinSpeed,
        accelDamp,
        dt
      );
      if (this.gatlingSpinSpeed > 0.01) {
        this.currentWeaponResult.rotaryBarrelGroup.rotation.z +=
          this.gatlingSpinSpeed * dt;
      }
    } else {
      this.gatlingSpinSpeed = 0;
    }

    // Flamethrower pilot light flicker
    if (this.currentWeaponResult?.pilotLight) {
      this.pilotFlickerClock += dt;
      const flicker =
        1.55 +
        Math.sin(this.pilotFlickerClock * 26.0) * 0.4 +
        (isFiring ? 2.2 : 0.0);
      this.currentWeaponResult.pilotLight.intensity = flicker;
    }

    // Thermal Overheat Glow across primary weapon materials
    if (this.currentWeaponResult && heatRatio > 0.05) {
      for (let i = 0; i < this.currentWeaponResult.primaryMaterials.length; i++) {
        const mat = this.currentWeaponResult.primaryMaterials[i];
        mat.emissive.copy(_overheatColor);
        mat.emissiveIntensity = heatRatio * 1.15;
      }
    } else if (this.currentWeaponResult) {
      for (let i = 0; i < this.currentWeaponResult.primaryMaterials.length; i++) {
        const mat = this.currentWeaponResult.primaryMaterials[i];
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }

    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt);
      const ratio = this.flashTimer / this.flashDuration;
      this.outerFlashMat.opacity = ratio * 0.88;
      this.innerCoreFlashMat.opacity = ratio * 0.98;

      if (this.flashTimer <= 0) {
        this.muzzleFlashGroup.visible = false;
      }
    }
  }

  public dispose(): void {
    disposeObject3D(this.group);
    if (this.currentWeaponResult) {
      this.currentWeaponResult.geometries.forEach((g) => {
        if (g.userData?.shared !== true) g.dispose();
      });
      this.currentWeaponResult.materials.forEach((m) => {
        if (m.userData?.shared !== true) m.dispose();
      });
    }
    this.geometries.forEach((g) => {
      if (g.userData?.shared !== true) g.dispose();
    });
    this.materials.forEach((m) => {
      if (m.userData?.shared !== true) m.dispose();
    });
  }
}
