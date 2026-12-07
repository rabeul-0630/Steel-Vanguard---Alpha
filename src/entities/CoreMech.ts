/**
 * @file CoreMech.ts
 * @description Phase 14 Unified Main Frame Mech Assembly Class with X-Ray Silhouette & Team Affiliation.
 * - Supports `team: 'blue' | 'red'` and attaches an X-Ray Silhouette Mesh layer (`depthTest: false`, `depthWrite: false`)
 *   tinted Blue (`0x38bdf8`) for Allies/Player and Red (`0xef4444`) for Enemies so mechs remain clearly visible behind buildings.
 * - Supports 1:1 identical stat balance (`maxHp`, `speed`, weapon damage) across Player and AI Bots.
 */

import * as THREE from 'three';
import {
  MainFrameType,
  MainFrameSpec,
  MAIN_FRAMES_CONFIG,
  CamoId,
  CamoPalette,
  CAMO_PALETTES,
} from '../config/MechConfig';
import { FactionId, TeamId } from '../config/SceneConfig';
import { BipedalFrameLegs, createLegsByFrame } from './LegsPart';
import { ArmPart } from './ArmPart';
import { BaseWeapon } from './weapons/BaseWeapon';
import { ObstacleEntity } from '../world/ObstacleManager';
import { ParticlePoolManager } from './effects/ParticlePoolManager';
import { disposeObject3D } from '../core/ObjectPool';
import {
  buildMainFrameCore,
  applyCamoPaletteToModel,
  applyDamageBlinkToModel,
  attachXRaySilhouetteMeshes,
  collectXRaySilhouetteMeshes,
  ProceduralModelResult,
} from './models/MechProceduralModels';
import type {
  EntityControlType,
  MechSyncSnapshot,
  PlayerInputState,
} from '../net/NetworkTypes';
import type { InterpolatedMechPose } from '../net/RemoteMechInterpolator';

// Pre-allocated scratch objects to avoid per-frame allocations
const _lookTarget = new THREE.Vector3();
const _lookMatrix = new THREE.Matrix4();
const _targetCoreQuat = new THREE.Quaternion();
const _pitchQuat = new THREE.Quaternion();
const _rightAxis = new THREE.Vector3(1, 0, 0);
const _upVector = new THREE.Vector3(0, 1, 0);
const _mechOriginAtCoreY = new THREE.Vector3();
const _bboxCenter = new THREE.Vector3();
const _bboxSize = new THREE.Vector3(2.1, 2.6, 2.1);
const _inputMoveDir = new THREE.Vector3();
const _inputAimPoint = new THREE.Vector3();
const _yawEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _EMPTY_OBSTACLES: readonly ObstacleEntity[] = [];

let _nextCoreMechNetSeq = 1;

export class CoreMech {
  /** Root container placed in the scene; translates on XZ plane */
  public readonly rootGroup = new THREE.Group();

  /** Upper Body (Core) Group that rotates toward aim target and holds LeftArm & RightArm */
  public readonly coreGroup = new THREE.Group();
  public coreModel: ProceduralModelResult;
  public readonly corePointLight: THREE.PointLight;

  /** Team Affiliation ('blue' = Corporate / Player PVE, 'red' = Mercenary) */
  public team: TeamId;
  /** [Phase 78] Faction 3D Model Variant ('corporate' | 'mercenary') */
  public faction: FactionId;
  /** [Phase 99] Network entity identifier & authoritative control ownership */
  public netId: string;
  public controlType: EntityControlType;

  /** [Phase 99] Cached simulation context for 2-arg `applyInputState(input, dt)` pipeline */
  private simArenaLimit = 140;
  private simObstacles: readonly ObstacleEntity[] = _EMPTY_OBSTACLES;
  private simParticles?: ParticlePoolManager;

  /**
   * [Phase 76 Requirement 1] Building-Occluded X-Ray Silhouette Material & cached mesh list.
   * Hidden (`visible = false`) by default; enabled exclusively when camera-to-unit obstacle raycast detects building occlusion.
   */
  public readonly xrayMaterial: THREE.MeshBasicMaterial;
  private xrayMeshes: THREE.Mesh[] = [];
  private isXRayVisible = false;

  /** Current Main Frame & Camo Configuration */
  public frameSpec: MainFrameSpec;
  public camo: CamoPalette;

  /** Mech Armor Integrity (HP) determined 1:1 by MainFrameSpec */
  public maxHp: number;
  public hp: number;
  public callsign = 'Ally YOU';
  public lastAttackerName = 'Hostile MECH';
  /** [Phase 87 Requirement 1] Recent attackers map (callsign -> timestamp in seconds) for 7-second Assist tracking */
  public readonly recentAttackers = new Map<string, number>();
  private damageFlashTimer = 0;
  private isDamageFlashActive = false;
  private shakeCooldown = 0;

  /**
   * [Phase 72 Requirement 2] Field Repair Station Hybrid Heal-over-Time (HoT) State:
   * - Stepping onto an active Field Repair Station restores 30% of `maxHp` immediately
   *   and sets `isRepairing = true` to restore an additional 20% of `maxHp` over `8.0` seconds.
   */
  public isRepairing = false;
  public repairRemainingTime = 0;
  public repairRatePerSec = 0;

  /**
   * [Phase 22 Requirement 1] Respawn Invincibility State & Semi-Transparent Blue Spherical Shield:
   * - Granted for 3.0 seconds immediately upon TDM respawn (`isInvincible = true`).
   * - Takes 0 damage while active and renders a semi-transparent blue energy sphere around the Mech.
   * - Immediately cancelled when 3.0 seconds expire OR the instant the player fires any weapon.
   */
  public isInvincible = false;
  public invincibilityTimer = 0;
  public readonly shieldGroup = new THREE.Group();
  private readonly shieldSphereMat: THREE.MeshBasicMaterial;
  private readonly shieldWireMat: THREE.MeshBasicMaterial;

  /**
   * [Phase 22 Requirement 4] 3D Model IFF (Identification Friend or Foe) Neon Emissive Decal Assembly:
   * - Blue Team ('blue'): Vivid Cyan-Blue Emissive (`0x00e5ff` / `0x38bdf8`) on Chest Core & Shoulder Pauldron trims.
   * - Red Team ('red'): Vivid Crimson-Red Emissive (`0xff1e42` / `0xef4444`) on Chest Core & Shoulder Pauldron trims.
   */
  private readonly iffNeonGroup = new THREE.Group();
  private readonly iffNeonMaterial: THREE.MeshStandardMaterial;

  /**
   * [Phase 16, Phase 30, Phase 40 & Phase 49 Requirement 1] Frame-Specific Thruster / Booster Capacity & Overheat State:
   * - Heavyweight: `maxThruster = 300` (2x upgraded large fuel tank capacity for sustained long-duration boost)
   * - Balanced   : `maxThruster = 200` (2x upgraded standard capacity)
   * - Lightweight: `maxThruster = 130` (2x upgraded compact dash tank capacity for agile bursts)
   * - Holding Shift (or AI `useThruster`) while moving boosts speed by 2.25x and drains `thrusterGauge` by `thrusterDrainRate` (36.0/s).
   * - If `thrusterGauge` reaches 0, `thrusterOverheated` locks out boost until `thrusterGauge >= maxThruster * 0.8`.
   */
  public maxThruster = 200;
  public thrusterGauge = 200;
  public thrusterOverheated = false;
  public isThrusting = false;

  public get maxThrusterGauge(): number {
    return this.maxThruster;
  }
  private thrusterParticleAccum = 0;
  public readonly thrusterPlumeGroup = new THREE.Group();
  private readonly thrusterNozzlePlumes: THREE.Group[] = [];
  private readonly thrusterOuterConeMat: THREE.MeshBasicMaterial;
  private readonly thrusterInnerConeMat: THREE.MeshBasicMaterial;

  /** [Phase 18 Req 1] Overall 3D Model & Hitbox Scale Multiplier (1.0 for Player/TDM, 1.5~2.0 for SurvivalEnemy) */
  public modelScale = 1.0;

  /** World-space bounding volumes for projectile & hitscan collision checks */
  public readonly boundingBox = new THREE.Box3();
  public readonly boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.45);

  /** Attached modular components */
  private legs: BipedalFrameLegs;
  private leftArm: ArmPart;
  private rightArm: ArmPart;
  private leftWeapon: BaseWeapon;
  private rightWeapon: BaseWeapon;

  /** Upper-body pitch kickback angle when weapons fire */
  private coreRecoilPitch = 0;
  /** Idle breathing motion clock when stationary */
  private idleBreathingTime = 0;
  /** Showcase soft-focus target/current yaw for Hangar & Field Armory tabs */
  private showcaseFocusTargetYaw = 0;
  private showcaseFocusCurrentYaw = 0;

  /** Mount sockets on the Core */
  private readonly leftArmSocket = new THREE.Group();
  private readonly rightArmSocket = new THREE.Group();
  private readonly legsSocket = new THREE.Group();

  /** [Phase 85] Downward Reverse-Thruster Flame Group & Contact Shadow for High-Altitude Drop-In */
  private readonly dropThrusterGroup = new THREE.Group();
  private readonly dropThrusterNozzles: THREE.Group[] = [];
  private contactShadowMesh!: THREE.Mesh;

  /** [Phase 85] Orbital Drop-In & Hydraulic Touchdown Compression State Machine */
  public isDropSequenceActive = false;
  public dropPhase: 'IDLE' | 'WARNING' | 'DESCENDING' | 'COMPRESSION' = 'IDLE';
  private dropDelayTimer = 0;
  private dropElapsed = 0;
  private dropDuration = 0.72;
  private dropStartAltitude = 34.0;
  private dropIsRespawnWarning = false;
  private dropWarningRingSpawned = false;
  private dropGrantInvincibilitySec = 0;
  private landingCompressionTimer = 0;
  private readonly landingCompressionDuration = 0.44;
  private dropExhaustAccum = 0;
  private dropForwardYaw = 0;

  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];

  constructor(
    initialFrameType: MainFrameType,
    leftArm: ArmPart,
    rightArm: ArmPart,
    leftWeapon: BaseWeapon,
    rightWeapon: BaseWeapon,
    initialCamoId: CamoId = 'desertTan',
    enablePointLight = true,
    team: TeamId = 'blue',
    faction: FactionId = team === 'red' ? 'mercenary' : 'corporate',
    netId?: string,
    controlType: EntityControlType = 'local'
  ) {
    this.team = team;
    this.faction = faction;
    this.netId = netId ?? `mech_${_nextCoreMechNetSeq++}`;
    this.controlType = controlType;
    this.frameSpec = MAIN_FRAMES_CONFIG[initialFrameType];
    this.camo = CAMO_PALETTES[initialCamoId];
    this.maxHp = this.frameSpec.maxHp;
    this.hp = this.maxHp;
    this.maxThruster = this.frameSpec.maxThruster;
    this.thrusterGauge = this.maxThruster;

    this.rootGroup.name = `MechRoot_${team}_${faction}`;
    this.coreGroup.name = 'CoreUpperBody';

    // [Phase 76 Req 1] X-Ray Silhouette Material (disabled by default; toggled ONLY when occluded behind buildings)
    this.xrayMaterial = new THREE.MeshBasicMaterial({
      color: team === 'blue' ? 0x38bdf8 : 0xef4444,
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.GreaterDepth,
      transparent: true,
      opacity: 0.5,
      visible: false,
    });
    this.sharedMaterials.push(this.xrayMaterial);

    // 1. Build Upper Torso for the selected Main Frame, Camo, and Faction
    this.coreModel = buildMainFrameCore(this.frameSpec, this.camo, this.faction);
    this.coreModel.group.scale.setScalar(this.frameSpec.coreScale);
    this.coreGroup.add(this.coreModel.group);

    // [Phase 22 Req 4] Team IFF Neon Emissive Decal Strips on Upper Core (Chest Reactor + Shoulder Pauldron Trim + Dorsal Beacons)
    const iffHex = team === 'blue' ? 0x00e5ff : 0xff1e42;
    this.iffNeonMaterial = new THREE.MeshStandardMaterial({
      color: iffHex,
      emissive: iffHex,
      emissiveIntensity: 2.35,
      roughness: 0.2,
      metalness: 0.1,
    });
    this.buildIffNeonCoreDecals();
    this.syncTeamEmissiveMaterials();
    this.coreGroup.add(this.iffNeonGroup);
    this.sharedMaterials.push(this.iffNeonMaterial);

    // [Phase 22 Req 1] Semi-Transparent Blue Spherical Shield for 3s Respawn Invincibility
    this.shieldSphereMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shieldWireMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      wireframe: true,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    const shieldSphereGeo = new THREE.SphereGeometry(2.35, 20, 14);
    const shieldWireGeo = new THREE.SphereGeometry(2.38, 12, 10);
    const shieldSolidMesh = new THREE.Mesh(shieldSphereGeo, this.shieldSphereMat);
    const shieldWireMesh = new THREE.Mesh(shieldWireGeo, this.shieldWireMat);
    shieldSolidMesh.castShadow = false;
    shieldSolidMesh.receiveShadow = false;
    shieldWireMesh.castShadow = false;
    shieldWireMesh.receiveShadow = false;
    shieldSolidMesh.renderOrder = 4;
    shieldWireMesh.renderOrder = 5;
    this.shieldGroup.name = 'InvincibilityShieldSphere';
    this.shieldGroup.position.set(0, 1.48, 0);
    this.shieldGroup.visible = false;
    this.shieldGroup.add(shieldSolidMesh, shieldWireMesh);
    this.rootGroup.add(this.shieldGroup);
    this.sharedGeometries.push(shieldSphereGeo, shieldWireGeo);
    this.sharedMaterials.push(this.shieldSphereMat, this.shieldWireMat);

    // Soft PointLight illuminating the ground around the player mech
    this.corePointLight = new THREE.PointLight(
      0x38bdf8,
      enablePointLight ? 1.9 : 0,
      18.0,
      1.5
    );
    this.corePointLight.position.set(0, 0.55, 0.5);
    this.corePointLight.visible = enablePointLight;
    this.coreGroup.add(this.corePointLight);

    // [Phase 28 Requirement 3] Lower-Body Rear Blue Thruster Booster Plumes
    // Attached to `this.legs.rig.group` (NOT `coreGroup`) so booster flames always fire backward
    // along the lower-body movement direction from the physical pelvis thruster nozzles!
    this.thrusterOuterConeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.thrusterInnerConeMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    const outerJetGeo = new THREE.ConeGeometry(0.24, 1.5, 6);
    outerJetGeo.rotateX(-Math.PI / 2);
    outerJetGeo.translate(0, 0, -0.75);
    const innerJetGeo = new THREE.ConeGeometry(0.13, 1.02, 6);
    innerJetGeo.rotateX(-Math.PI / 2);
    innerJetGeo.translate(0, 0, -0.5);

    for (let i = 0; i < 2; i++) {
      const nozzleGroup = new THREE.Group();
      const outerJetMesh = new THREE.Mesh(outerJetGeo, this.thrusterOuterConeMat);
      const innerJetMesh = new THREE.Mesh(innerJetGeo, this.thrusterInnerConeMat);
      outerJetMesh.castShadow = false;
      outerJetMesh.receiveShadow = false;
      innerJetMesh.castShadow = false;
      innerJetMesh.receiveShadow = false;
      nozzleGroup.add(outerJetMesh, innerJetMesh);
      this.thrusterNozzlePlumes.push(nozzleGroup);
      this.thrusterPlumeGroup.add(nozzleGroup);
    }
    this.thrusterPlumeGroup.name = 'LowerBodyThrusterPlumes';
    this.thrusterPlumeGroup.visible = false;

    this.sharedGeometries.push(outerJetGeo, innerJetGeo);
    this.sharedMaterials.push(
      this.thrusterOuterConeMat,
      this.thrusterInnerConeMat
    );

    // [Phase 85 Requirement 3 & 4] Downward Reverse-Thruster Flame Cones for Orbital Drop-In
    const dropOuterConeGeo = new THREE.ConeGeometry(0.32, 2.2, 6);
    dropOuterConeGeo.rotateX(Math.PI); // tip pointing downward (-Y)
    dropOuterConeGeo.translate(0, -1.1, 0);
    const dropInnerConeGeo = new THREE.ConeGeometry(0.18, 1.5, 6);
    dropInnerConeGeo.rotateX(Math.PI);
    dropInnerConeGeo.translate(0, -0.75, 0);

    for (let i = 0; i < 2; i++) {
      const dropNozzle = new THREE.Group();
      const outerDropMesh = new THREE.Mesh(
        dropOuterConeGeo,
        this.thrusterOuterConeMat
      );
      const innerDropMesh = new THREE.Mesh(
        dropInnerConeGeo,
        this.thrusterInnerConeMat
      );
      outerDropMesh.castShadow = false;
      outerDropMesh.receiveShadow = false;
      innerDropMesh.castShadow = false;
      innerDropMesh.receiveShadow = false;
      dropNozzle.position.set(i === 0 ? -0.38 : 0.38, 1.15, -0.35);
      dropNozzle.add(outerDropMesh, innerDropMesh);
      this.dropThrusterNozzles.push(dropNozzle);
      this.dropThrusterGroup.add(dropNozzle);
    }
    this.dropThrusterGroup.name = 'DownwardDropThrusterPlumes';
    this.dropThrusterGroup.visible = false;
    this.rootGroup.add(this.dropThrusterGroup);
    this.sharedGeometries.push(dropOuterConeGeo, dropInnerConeGeo);

    // Contact shadow plane beneath the mech chassis
    const shadowGeo = new THREE.PlaneGeometry(4.5, 4.5);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.castShadow = false;
    shadowMesh.receiveShadow = false;
    shadowMesh.position.y = 0.015;
    this.contactShadowMesh = shadowMesh;
    this.rootGroup.add(shadowMesh);
    this.sharedGeometries.push(shadowGeo);
    this.sharedMaterials.push(shadowMat);

    // 2. Build Lower Bipedal Chassis for the selected Main Frame, Camo, and Faction
    this.legs = createLegsByFrame(initialFrameType, this.camo, this.faction);
    this.legsSocket.add(this.legs.group);
    this.syncThrusterPlumesToLegs();

    this.coreGroup.add(this.leftArmSocket, this.rightArmSocket);
    this.rootGroup.add(this.legsSocket, this.coreGroup);

    // 3. Attach Arms & Weapons
    this.leftArm = leftArm;
    this.rightArm = rightArm;
    this.leftWeapon = leftWeapon;
    this.rightWeapon = rightWeapon;

    this.leftArmSocket.add(this.leftArm.group);
    this.rightArmSocket.add(this.rightArm.group);

    this.leftArm.setFrameType(initialFrameType);
    this.rightArm.setFrameType(initialFrameType);
    this.leftArm.setWeaponType(this.leftWeapon.spec.id);
    this.rightArm.setWeaponType(this.rightWeapon.spec.id);
    this.leftArm.setCamoColor(this.camo.primaryHex);
    this.rightArm.setCamoColor(this.camo.primaryHex);
    this.syncLeftRightWeaponScale();

    this.leftArm.setWeaponVisualState(0, this.leftWeapon.spec.armColor, 0, 0);
    this.rightArm.setWeaponVisualState(0, this.rightWeapon.spec.armColor, 0, 0);

    // 4. Attach X-Ray Silhouette Meshes across the entire Mech hierarchy (default visible = false)
    attachXRaySilhouetteMeshes(this.rootGroup, this.xrayMaterial);
    this.refreshXRayMeshCache();

    this.syncFrameSocketsAndElevation();
    this.updateBoundingVolumes();
  }

  private refreshXRayMeshCache(): void {
    this.xrayMeshes = collectXRaySilhouetteMeshes(this.rootGroup);
    for (let i = 0; i < this.xrayMeshes.length; i++) {
      this.xrayMeshes[i].visible = this.isXRayVisible;
    }
    this.xrayMaterial.visible = this.isXRayVisible;
  }

  /**
   * [Phase 76 Requirement 1] Toggles all X-Ray silhouette child meshes on this Mech
   * based on camera-to-unit obstacle occlusion raycast results.
   */
  public setXRayVisible(visible: boolean): void {
    if (this.isXRayVisible === visible) return;
    this.isXRayVisible = visible;
    this.xrayMaterial.visible = visible;
    for (let i = 0; i < this.xrayMeshes.length; i++) {
      this.xrayMeshes[i].visible = visible;
    }
  }

  /**
   * [Phase 22 Requirement 4] Builds 3D IFF Neon Emissive Decals on the Upper Core:
   * - Front Chest Core V-Chevron & Reactor Strip
   * - Left & Right Shoulder Pauldron Neon Edge Strips
   * - Dorsal Top IFF Identification Beacons (visible from quarter-view isometric camera)
   */
  private buildIffNeonCoreDecals(): void {
    this.iffNeonGroup.name = 'IFFNeonDecalGroup';

    // 1. Front Chest Core Neon V-Strips
    const chestStripGeo = new THREE.BoxGeometry(0.46, 0.085, 0.06);
    const leftChestStrip = new THREE.Mesh(chestStripGeo, this.iffNeonMaterial);
    leftChestStrip.position.set(-0.22, 0.14, 0.72);
    leftChestStrip.rotation.z = -0.24;

    const rightChestStrip = new THREE.Mesh(chestStripGeo, this.iffNeonMaterial);
    rightChestStrip.position.set(0.22, 0.14, 0.72);
    rightChestStrip.rotation.z = 0.24;

    // 2. Shoulder Pauldron Rim Neon Decals (High visibility from top-down isometric view)
    const shoulderRimGeo = new THREE.BoxGeometry(0.12, 0.1, 0.92);
    const leftShoulderRim = new THREE.Mesh(shoulderRimGeo, this.iffNeonMaterial);
    leftShoulderRim.position.set(-0.74, 0.36, 0.02);

    const rightShoulderRim = new THREE.Mesh(
      shoulderRimGeo,
      this.iffNeonMaterial
    );
    rightShoulderRim.position.set(0.74, 0.36, 0.02);

    // 3. Dorsal Top Roof IFF Identification Bar
    const dorsalBarGeo = new THREE.BoxGeometry(0.76, 0.08, 0.16);
    const dorsalBar = new THREE.Mesh(dorsalBarGeo, this.iffNeonMaterial);
    dorsalBar.position.set(0, 0.52, -0.18);

    this.iffNeonGroup.add(
      leftChestStrip,
      rightChestStrip,
      leftShoulderRim,
      rightShoulderRim,
      dorsalBar
    );
    this.sharedGeometries.push(chestStripGeo, shoulderRimGeo, dorsalBarGeo);
  }

  private syncTeamEmissiveMaterials(): void {
    const iffHex = this.team === 'blue' ? 0x00e5ff : 0xff1e42;
    this.iffNeonMaterial.color.setHex(iffHex);
    this.iffNeonMaterial.emissive.setHex(iffHex);
    for (let i = 0; i < this.coreModel.emissiveMaterials.length; i++) {
      const mat = this.coreModel.emissiveMaterials[i];
      mat.color.setHex(iffHex);
      mat.emissive.setHex(iffHex);
      mat.emissiveIntensity = 2.1;
    }
  }

  public setTeam(team: TeamId): void {
    this.team = team;
    this.leftWeapon.team = team;
    this.rightWeapon.team = team;
    this.xrayMaterial.color.setHex(team === 'blue' ? 0x38bdf8 : 0xef4444);
    this.syncTeamEmissiveMaterials();
  }

  /**
   * [Phase 22 Requirement 1] Activates the 3-second Respawn Invincibility state & Blue Spherical Shield.
   */
  public activateInvincibility(duration = 3.0): void {
    this.isInvincible = true;
    this.invincibilityTimer = duration;
    this.shieldGroup.visible = true;
  }

  /**
   * [Phase 22 Requirement 1] Immediately cancels Respawn Invincibility & hides the Blue Spherical Shield
   * (triggered when 3.0s expires OR the instant the player fires any weapon).
   */
  public clearInvincibility(): void {
    if (!this.isInvincible && !this.shieldGroup.visible) return;
    this.isInvincible = false;
    this.invincibilityTimer = 0;
    this.shieldGroup.visible = false;
  }

  /**
   * [Phase 78 Requirement 3] Switches the Mech's 3D Faction Silhouette ('corporate' | 'mercenary')
   * in-place, preserving frame type, camo, weapons, HP, and re-attaching building-occluded X-Ray meshes.
   */
  public setFaction(faction: FactionId): void {
    if (this.faction === faction) return;
    this.faction = faction;
    this.rebuildFrameGeometryForCurrentSpec();
  }

  /**
   * Unified Main Frame Replacement (`balanced` | `lightweight` | `heavyweight`).
   */
  public setMainFrame(type: MainFrameType): void {
    if (this.frameSpec.id === type) return;

    const prevHpRatio = this.maxHp > 0 ? this.hp / this.maxHp : 1.0;
    const prevThrusterRatio =
      this.maxThruster > 0 ? this.thrusterGauge / this.maxThruster : 1.0;

    this.frameSpec = MAIN_FRAMES_CONFIG[type];
    this.maxHp = this.frameSpec.maxHp;
    this.hp = Math.max(1, Math.round(this.maxHp * prevHpRatio));
    this.maxThruster = this.frameSpec.maxThruster;
    this.thrusterGauge = Math.max(
      0,
      Math.min(this.maxThruster, this.maxThruster * prevThrusterRatio)
    );

    this.rebuildFrameGeometryForCurrentSpec();
  }

  private rebuildFrameGeometryForCurrentSpec(): void {
    const type = this.frameSpec.id;
    const prevVelocity = this.legs.velocity.clone();
    const prevQuat = this.legs.group.quaternion.clone();

    this.coreGroup.remove(this.coreModel.group);
    disposeObject3D(this.coreModel.group);
    this.coreModel.geometries.forEach((g) => {
      if (g.userData?.shared !== true) g.dispose();
    });
    this.coreModel.materials.forEach((m) => {
      if (m.userData?.shared !== true) m.dispose();
    });

    this.legsSocket.remove(this.legs.group);
    this.legs.dispose();

    this.coreModel = buildMainFrameCore(this.frameSpec, this.camo, this.faction);
    this.coreModel.group.scale.setScalar(this.frameSpec.coreScale);
    this.coreGroup.add(this.coreModel.group);
    this.iffNeonGroup.scale.setScalar(this.frameSpec.coreScale);
    this.syncTeamEmissiveMaterials();

    this.legs = createLegsByFrame(type, this.camo, this.faction);
    this.legs.velocity.copy(prevVelocity);
    this.legs.group.quaternion.copy(prevQuat);
    this.legsSocket.add(this.legs.group);
    this.syncThrusterPlumesToLegs();

    this.leftArm.setFrameType(type);
    this.rightArm.setFrameType(type);
    this.syncLeftRightWeaponScale();

    attachXRaySilhouetteMeshes(this.rootGroup, this.xrayMaterial);
    this.refreshXRayMeshCache();

    this.isDamageFlashActive = false;
    this.syncFrameSocketsAndElevation();
    this.updateBoundingVolumes();
  }

  /**
   * [Phase 33 Requirement 2] Enforces 1:1 identical weapon scaling across Left Arm (`leftWeaponGroup`)
   * and Right Arm (`rightWeaponGroup`) using a single shared scale variable `S`.
   */
  public syncLeftRightWeaponScale(): void {
    const S = ArmPart.getWeaponScaleForFrame(this.frameSpec.id);
    this.leftArmSocket.scale.set(1, 1, 1);
    this.rightArmSocket.scale.set(1, 1, 1);
    this.leftArm.applyWeaponScale(S);
    this.rightArm.applyWeaponScale(S);
  }

  public setCamoPalette(camoId: CamoId): void {
    this.camo = CAMO_PALETTES[camoId];
    this.damageFlashTimer = 0;
    this.isDamageFlashActive = false;
    applyCamoPaletteToModel(this.coreModel, this.camo);
    this.syncTeamEmissiveMaterials();
    this.legs.setCamoPalette(this.camo);
    this.leftArm.setCamoColor(this.camo.primaryHex);
    this.rightArm.setCamoColor(this.camo.primaryHex);
  }

  public getMainFrameType(): MainFrameType {
    return this.frameSpec.id;
  }

  public getCamoId(): CamoId {
    return this.camo.id;
  }

  private syncFrameSocketsAndElevation(): void {
    this.coreGroup.position.y =
      this.frameSpec.legHeight + this.frameSpec.coreHeight * 0.38;
    this.leftArmSocket.position.set(
      this.frameSpec.leftArmOffset[0],
      this.frameSpec.leftArmOffset[1],
      this.frameSpec.leftArmOffset[2]
    );
    this.rightArmSocket.position.set(
      this.frameSpec.rightArmOffset[0],
      this.frameSpec.rightArmOffset[1],
      this.frameSpec.rightArmOffset[2]
    );
  }

  /**
   * [Phase 28 Requirement 3] Attaches the booster flame `thrusterPlumeGroup` directly to the
   * lower-body `legs.rig.group` and aligns each plume with the physical lower-body thruster nozzles.
   */
  private syncThrusterPlumesToLegs(): void {
    if (this.thrusterPlumeGroup.parent) {
      this.thrusterPlumeGroup.parent.remove(this.thrusterPlumeGroup);
    }
    this.legs.rig.group.add(this.thrusterPlumeGroup);

    const nozzlePositions = this.legs.rig.thrusterNozzlePositions;
    for (let i = 0; i < this.thrusterNozzlePlumes.length; i++) {
      const plume = this.thrusterNozzlePlumes[i];
      const pos = nozzlePositions[i];
      if (pos) {
        plume.position.copy(pos);
      } else {
        plume.position.set(i === 0 ? -0.28 : 0.28, 1.24, -0.78);
      }
    }
  }

  /**
   * [Phase 18 Requirement 1] Sets the overall 3D visual scale of the Mech and proportionally expands
   * its `Box3` and `Sphere` collision volumes so enlarged SurvivalEnemy targets have matching hitboxes.
   */
  public setModelScale(scale: number): void {
    this.modelScale = scale;
    this.rootGroup.scale.setScalar(scale);
    this.legs.collisionScale = scale;
    this.updateBoundingVolumes();
  }

  public updateBoundingVolumes(): void {
    const r = this.frameSpec.radiusBottom * 1.05 * this.modelScale;
    const h =
      (this.frameSpec.legHeight + this.frameSpec.coreHeight) * this.modelScale;
    _bboxCenter.set(
      this.rootGroup.position.x,
      h * 0.5,
      this.rootGroup.position.z
    );
    _bboxSize.set(r * 2, h, r * 2);
    this.boundingBox.setFromCenterAndSize(_bboxCenter, _bboxSize);
    this.boundingSphere.center.copy(_bboxCenter);
    this.boundingSphere.radius = Math.max(r, h * 0.48);
  }

  public applyDamage(
    amount: number,
    autoRestoreOnZero = true,
    attackerName?: string
  ): boolean {
    // [Phase 22 Requirement 1] Zero damage taken while Respawn Invincibility is active (`isInvincible === true`)
    if (this.isInvincible) {
      return false;
    }

    if (attackerName) {
      this.lastAttackerName = attackerName;
      if (attackerName !== this.callsign) {
        this.recentAttackers.set(attackerName, performance.now() * 0.001);
      }
    }
    this.hp = Math.max(0, this.hp - amount);
    this.damageFlashTimer = 0.1;

    if (autoRestoreOnZero && this.hp <= 0) {
      this.hp = this.maxHp;
    }

    if (this.shakeCooldown <= 0) {
      this.shakeCooldown = 0.28;
      return true;
    }
    return false;
  }

  /**
   * [Phase 72 Requirement 2] Triggers Field Repair Station Hybrid Recovery:
   * 1. Immediately restores `instantRatio` (30%) of `maxHp`.
   * 2. Activates continuous repair (`isRepairing = true`) restoring `hotRatio` (20%) of `maxHp` over `durationSec` (8.0s).
   */
  public triggerRepairStationHeal(
    instantRatio = 0.3,
    hotRatio = 0.2,
    durationSec = 8.0
  ): void {
    if (this.hp <= 0) return;
    const instantHeal = this.maxHp * instantRatio;
    this.hp = Math.min(this.maxHp, this.hp + instantHeal);

    if (this.hp < this.maxHp && hotRatio > 0 && durationSec > 0) {
      this.isRepairing = true;
      this.repairRemainingTime = durationSec;
      this.repairRatePerSec = (this.maxHp * hotRatio) / durationSec;
    } else {
      this.isRepairing = false;
      this.repairRemainingTime = 0;
      this.repairRatePerSec = 0;
    }
  }

  public applyWeaponRecoilImpulse(
    shotDirection: THREE.Vector3,
    impulse: number
  ): void {
    const massResistance =
      this.frameSpec.id === 'heavyweight'
        ? 0.62
        : this.frameSpec.id === 'lightweight'
        ? 1.28
        : 1.0;

    // [Phase 21 Req 2] Heavy Dual Recoil:
    // High-impulse weapons (Smoothbore Cannon `impulse = 4.85`) apply a strong velocity surge
    // and upper-body pitch kickback so the entire Mech (upper & lower body) visibly jolts backward!
    const velocityMultiplier = impulse >= 3.0 ? 2.45 : 1.0;
    this.legs.velocity.x -=
      shotDirection.x * impulse * velocityMultiplier * massResistance;
    this.legs.velocity.z -=
      shotDirection.z * impulse * velocityMultiplier * massResistance;

    this.coreRecoilPitch = Math.min(
      0.26,
      this.coreRecoilPitch + impulse * 0.042 * massResistance
    );
  }

  public setLeftWeapon(weapon: BaseWeapon): void {
    weapon.team = this.team;
    weapon.attackerName = this.callsign;
    this.leftWeapon = weapon;
    this.leftArm.setFrameType(this.frameSpec.id);
    this.leftArm.setWeaponType(weapon.spec.id);
    this.syncLeftRightWeaponScale();
    this.leftArm.setWeaponVisualState(0, weapon.spec.armColor, 0, 0);
    attachXRaySilhouetteMeshes(this.leftArm.group, this.xrayMaterial);
    this.refreshXRayMeshCache();
  }

  public setRightWeapon(weapon: BaseWeapon): void {
    weapon.team = this.team;
    weapon.attackerName = this.callsign;
    this.rightWeapon = weapon;
    this.rightArm.setFrameType(this.frameSpec.id);
    this.rightArm.setWeaponType(weapon.spec.id);
    this.syncLeftRightWeaponScale();
    this.rightArm.setWeaponVisualState(0, weapon.spec.armColor, 0, 0);
    attachXRaySilhouetteMeshes(this.rightArm.group, this.xrayMaterial);
    this.refreshXRayMeshCache();
  }

  public getLegs(): BipedalFrameLegs {
    return this.legs;
  }

  public getLeftArm(): ArmPart {
    return this.leftArm;
  }

  public getRightArm(): ArmPart {
    return this.rightArm;
  }

  public getLeftWeapon(): BaseWeapon {
    return this.leftWeapon;
  }

  public getRightWeapon(): BaseWeapon {
    return this.rightWeapon;
  }

  public triggerManualReload(): void {
    this.leftWeapon.triggerManualReload();
    this.rightWeapon.triggerManualReload();
  }

  /**
   * [Phase 65 Requirement 1 — 파츠 교체(정비소) 화면 진입 시 기체 정자세(Idle) 및 이펙트 강제 초기화]:
   * 인게임에서 사격, 부스터 기동, 피격, 혹은 격파(사망)된 도중 [B] 키를 눌러 파츠 교체 창에 진입하더라도,
   * 기체의 회전값(`rootGroup`, `coreGroup`, `legs.group`)을 정면 `(0, 0, 0)`으로 강제 초기화하고,
   * 상체와 하체가 비틀리지 않은 꼿꼿한 기본 대기(Idle) 애니메이션 상태를 유지하며,
   * 사격 화염(Muzzle Flash), 부스터 불꽃(Thruster Plume), 피격 점멸 등 모든 전투 시각 효과를 즉시 제거합니다.
   */
  public resetToHangarIdlePose(): void {
    this.damageFlashTimer = 0;
    this.coreRecoilPitch = 0;
    this.idleBreathingTime = 0;
    this.isThrusting = false;
    this.isRepairing = false;
    this.repairRemainingTime = 0;
    this.repairRatePerSec = 0;
    this.thrusterParticleAccum = 0;
    this.thrusterPlumeGroup.visible = false;
    this.dropThrusterGroup.visible = false;
    this.shieldGroup.visible = false;

    this.cancelDropInSequence();

    this.rootGroup.rotation.set(0, 0, 0);
    this.coreGroup.rotation.set(0, 0, 0);
    this.legs.resetToIdlePose();
    this.leftArm.resetVisualEffectsAndPose();
    this.rightArm.resetVisualEffectsAndPose();

    this.isDamageFlashActive = false;
    applyDamageBlinkToModel(this.coreModel, false, this.camo, false);
    this.legs.setDamageBlink(false);

    this.syncFrameSocketsAndElevation();
    this.coreGroup.updateMatrixWorld(true);
    this.rootGroup.updateMatrixWorld(true);
    this.updateBoundingVolumes();
  }

  public resetForDeployment(spawnPos?: THREE.Vector3): void {
    this.maxHp = this.frameSpec.maxHp;
    this.hp = this.maxHp;
    this.recentAttackers.clear();
    this.clearInvincibility();
    this.maxThruster = this.frameSpec.maxThruster;
    this.thrusterGauge = this.maxThruster;
    this.thrusterOverheated = false;
    if (spawnPos) {
      this.rootGroup.position.copy(spawnPos);
      this.rootGroup.position.y = 0;
    } else {
      this.rootGroup.position.set(0, 0, 0);
    }
    this.leftWeapon.resetState();
    this.rightWeapon.resetState();
    this.resetToHangarIdlePose();
  }

  /**
   * [Phase 87 Requirement 1] Collects unique callsigns that damaged this Mech within `windowSec`
   * (excluding `killerName` and this Mech's own callsign) into `out` with zero array allocation.
   */
  public collectRecentAssists(
    killerName: string,
    windowSec = 7.0,
    out: string[] = []
  ): string[] {
    out.length = 0;
    const nowSec = performance.now() * 0.001;
    this.recentAttackers.forEach((hitTimeSec, attackerName) => {
      if (
        attackerName !== killerName &&
        attackerName !== this.callsign &&
        nowSec - hitTimeSec <= windowSec
      ) {
        out.push(attackerName);
      }
    });
    return out;
  }

  public clearRecentAttackers(): void {
    this.recentAttackers.clear();
  }

  /**
   * [Phase 85 Requirement 3, 4 & 5] Cleanly cancels any active orbital drop-in or hydraulic landing state
   * and restores ground elevation (`Y = 0`) and full sub-group visibility.
   */
  public cancelDropInSequence(): void {
    this.isDropSequenceActive = false;
    this.dropPhase = 'IDLE';
    this.dropDelayTimer = 0;
    this.dropElapsed = 0;
    this.dropWarningRingSpawned = false;
    this.landingCompressionTimer = 0;
    this.dropExhaustAccum = 0;
    this.dropThrusterGroup.visible = false;
    this.coreGroup.visible = true;
    this.legsSocket.visible = true;
    if (this.rootGroup.position.y !== 0) {
      this.rootGroup.position.y = 0;
    }
    if (this.contactShadowMesh) {
      this.contactShadowMesh.position.y = 0.015;
      this.contactShadowMesh.scale.setScalar(1.0);
    }
  }

  /**
   * [Phase 85 Requirement 3 & 4] Initiates the high-altitude reverse-thruster drop-in sequence.
   * @param delayOrWarningSec Initial countdown stagger (0.0~0.35s) or respawn warning duration (0.3s)
   * @param dropDurationSec Time to descend from startAltitude to Y=0 (e.g. 0.72s or 0.55s)
   * @param startAltitude Starting altitude in meters (+30m ~ +38m)
   * @param isRespawnWithWarning True when respawning mid-battle (shows 0.3s ground target ring before drop)
   * @param grantInvincibilitySec Invincibility shield duration granted upon touchdown (e.g. 3.0s on respawn)
   * @param forwardYaw Optional facing yaw in radians (defaults to facing toward center (0,0,0))
   */
  public startDropInSequence(
    delayOrWarningSec = 0,
    dropDurationSec = 0.72,
    startAltitude = 34.0,
    isRespawnWithWarning = false,
    grantInvincibilitySec = 0,
    forwardYaw?: number
  ): void {
    this.isDropSequenceActive = true;
    this.dropDelayTimer = Math.max(0, delayOrWarningSec);
    this.dropElapsed = 0;
    this.dropDuration = Math.max(0.25, dropDurationSec);
    this.dropStartAltitude = Math.max(12.0, startAltitude);
    this.dropIsRespawnWarning = isRespawnWithWarning;
    this.dropWarningRingSpawned = false;
    this.dropGrantInvincibilitySec = Math.max(0, grantInvincibilitySec);
    this.landingCompressionTimer = 0;
    this.dropExhaustAccum = 0;

    // Orient mech toward center of battlefield (or explicit forwardYaw)
    if (forwardYaw !== undefined) {
      this.dropForwardYaw = forwardYaw;
    } else {
      const px = this.rootGroup.position.x;
      const pz = this.rootGroup.position.z;
      this.dropForwardYaw =
        Math.abs(px) + Math.abs(pz) > 0.5 ? Math.atan2(-px, -pz) : 0;
    }

    this.rootGroup.visible = true;
    this.rootGroup.rotation.set(0, 0, 0);
    this.legs.resetToIdlePose();
    this.legs.group.rotation.set(0, this.dropForwardYaw, 0);
    this.coreGroup.rotation.set(0, this.dropForwardYaw, 0);
    this.thrusterPlumeGroup.visible = false;

    this.rootGroup.position.y = this.dropStartAltitude;
    if (this.contactShadowMesh) {
      this.contactShadowMesh.position.y = -this.dropStartAltitude + 0.015;
      this.contactShadowMesh.scale.setScalar(0.32);
    }

    if (this.dropDelayTimer > 0) {
      this.dropPhase = 'WARNING';
      if (this.dropIsRespawnWarning) {
        this.coreGroup.visible = false;
        this.legsSocket.visible = false;
      } else {
        this.coreGroup.visible = true;
        this.legsSocket.visible = true;
      }
      this.dropThrusterGroup.visible = false;
    } else {
      this.dropPhase = 'DESCENDING';
      this.coreGroup.visible = true;
      this.legsSocket.visible = true;
      this.dropThrusterGroup.visible = true;
      this.legs.applyLandingCompression(0, 1.0);
    }

    this.syncFrameSocketsAndElevation();
    this.coreGroup.updateMatrixWorld(true);
    this.rootGroup.updateMatrixWorld(true);
    this.updateBoundingVolumes();
  }

  /**
   * [Phase 85 Requirement 3 & 4] Ticks the orbital drop-in descent, reverse-thruster flames,
   * touchdown dust shockwave ring, and hydraulic knee/torso shock compression rebound.
   * @returns true while the mech is still airborne ('WARNING' or 'DESCENDING'), false once on the ground.
   */
  public updateDropInAndLanding(
    dt: number,
    particles?: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    triggerCameraShake = false
  ): boolean {
    if (!this.isDropSequenceActive || this.dropPhase === 'IDLE') {
      return false;
    }

    const baseElevation =
      this.frameSpec.legHeight + this.frameSpec.coreHeight * 0.38;

    if (this.dropPhase === 'WARNING') {
      if (
        this.dropIsRespawnWarning &&
        !this.dropWarningRingSpawned &&
        particles
      ) {
        this.dropWarningRingSpawned = true;
        particles.spawnDropZoneWarningRing(
          this.rootGroup.position,
          3.1 * this.modelScale,
          Math.max(0.28, this.dropDelayTimer + 0.08),
          this.team === 'blue' ? 0x38bdf8 : 0xef4444
        );
      }

      this.dropDelayTimer -= dt;
      if (this.dropDelayTimer <= 0) {
        this.dropPhase = 'DESCENDING';
        this.coreGroup.visible = true;
        this.legsSocket.visible = true;
        this.dropThrusterGroup.visible = true;
        this.legs.applyLandingCompression(0, 1.0);
      }
      return true;
    }

    if (this.dropPhase === 'DESCENDING') {
      this.dropElapsed += dt;
      const t = THREE.MathUtils.clamp(
        this.dropElapsed / this.dropDuration,
        0,
        1
      );
      // High-velocity orbital entry with retro-thruster braking curve near the ground
      const altitudeRatio = (1 - t) * (1 - 0.32 * t);
      const currentY = Math.max(0, this.dropStartAltitude * altitudeRatio);
      this.rootGroup.position.y = currentY;

      if (this.contactShadowMesh) {
        this.contactShadowMesh.position.y = -currentY + 0.015;
        this.contactShadowMesh.scale.setScalar(0.32 + 0.68 * t);
      }

      // Pulse downward reverse-thruster flames
      this.dropThrusterGroup.visible = true;
      const flamePulse = 0.88 + Math.random() * 0.48;
      for (let i = 0; i < this.dropThrusterNozzles.length; i++) {
        this.dropThrusterNozzles[i].scale.set(1.0, flamePulse, 1.0);
      }

      this.dropExhaustAccum += dt;
      if (this.dropExhaustAccum >= 0.035) {
        this.dropExhaustAccum = 0;
        particles?.spawnDropThrusterExhaust(
          this.rootGroup.position,
          this.modelScale
        );
      }

      // Maintain mid-air braced leg & core posture
      this.legs.applyLandingCompression(0, 1.0);
      this.coreGroup.position.set(0, baseElevation, 0);
      this.coreGroup.rotation.set(0.06, this.dropForwardYaw, 0);

      if (t >= 1.0) {
        // Touchdown Impact (`Y = 0`)
        this.rootGroup.position.y = 0;
        if (this.contactShadowMesh) {
          this.contactShadowMesh.position.y = 0.015;
          this.contactShadowMesh.scale.setScalar(1.0);
        }
        this.dropThrusterGroup.visible = false;
        this.dropPhase = 'COMPRESSION';
        this.landingCompressionTimer = this.landingCompressionDuration;

        if (this.dropGrantInvincibilitySec > 0) {
          this.activateInvincibility(this.dropGrantInvincibilitySec);
        }

        const dustScale =
          this.modelScale *
          (this.frameSpec.id === 'heavyweight'
            ? 1.28
            : this.frameSpec.id === 'lightweight'
            ? 0.92
            : 1.08);
        particles?.spawnLandingDustShockwave(
          this.rootGroup.position,
          dustScale
        );

        if (triggerCameraShake && onCameraShake) {
          const shakeAmp =
            this.frameSpec.id === 'heavyweight' ? 0.34 : 0.25;
          onCameraShake(shakeAmp, 0.22);
        }
      }

      this.coreGroup.updateMatrixWorld(true);
      this.rootGroup.updateMatrixWorld(true);
      this.updateBoundingVolumes();
      return t < 1.0;
    }

    if (this.dropPhase === 'COMPRESSION') {
      this.landingCompressionTimer = Math.max(
        0,
        this.landingCompressionTimer - dt
      );
      const progress =
        1.0 - this.landingCompressionTimer / this.landingCompressionDuration;

      // Fast hydraulic impact compression (0 -> 0.22) followed by smooth spring recovery (0.22 -> 1.0)
      let compressionFactor = 0;
      if (progress < 0.22) {
        compressionFactor = progress / 0.22;
      } else {
        const recoverT = (progress - 0.22) / 0.78;
        compressionFactor = Math.pow(1.0 - recoverT, 1.85);
      }

      const frameDepth =
        this.frameSpec.id === 'heavyweight'
          ? 0.56
          : this.frameSpec.id === 'lightweight'
          ? 0.38
          : 0.46;

      this.legs.applyLandingCompression(compressionFactor, 0);
      this.coreGroup.position.set(
        0,
        baseElevation - frameDepth * compressionFactor,
        0
      );
      this.coreGroup.rotation.set(
        0.13 * compressionFactor,
        this.dropForwardYaw,
        0
      );

      if (this.landingCompressionTimer <= 0) {
        this.legs.resetToIdlePose();
        this.legs.group.rotation.set(0, this.dropForwardYaw, 0);
        this.coreGroup.position.set(0, baseElevation, 0);
        this.coreGroup.rotation.set(0, this.dropForwardYaw, 0);
        this.dropPhase = 'IDLE';
        this.isDropSequenceActive = false;
      }

      this.coreGroup.updateMatrixWorld(true);
      this.rootGroup.updateMatrixWorld(true);
      this.updateBoundingVolumes();
      return false;
    }

    return false;
  }

  /**
   * [Phase 85 Requirement 2 & 3] Updates the Mech during the 3-second pre-match COUNTDOWN:
   * executes high-altitude drop-in, hydraulic landing compression, dust shockwave, and
   * holds a forward-facing Ready Stance until ENGAGE.
   */
  public updateCountdownReadyStance(
    dt: number,
    particles?: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    isPlayer = false
  ): void {
    if (this.isDropSequenceActive) {
      this.updateDropInAndLanding(dt, particles, onCameraShake, isPlayer);
      if (this.isDropSequenceActive) {
        this.leftArm.setWeaponVisualState(
          dt,
          this.leftWeapon.spec.armColor,
          0,
          0,
          false
        );
        this.rightArm.setWeaponVisualState(
          dt,
          this.rightWeapon.spec.armColor,
          0,
          0,
          false
        );
        return;
      }
    }

    // Combat Ready Stance after landing during remaining countdown (1 ~ ENGAGE)
    this.thrusterPlumeGroup.visible = false;
    this.dropThrusterGroup.visible = false;
    this.isThrusting = false;

    this.idleBreathingTime += dt * 2.0;
    const baseElevation =
      this.frameSpec.legHeight + this.frameSpec.coreHeight * 0.38;
    const breatheY = Math.sin(this.idleBreathingTime) * 0.032;
    const breathePitch = Math.sin(this.idleBreathingTime) * 0.014;

    this.coreGroup.position.set(0, baseElevation + breatheY, 0);
    this.coreGroup.rotation.set(breathePitch, this.dropForwardYaw, 0);
    this.legs.group.rotation.set(0, this.dropForwardYaw, 0);

    this.leftArm.setWeaponVisualState(
      dt,
      this.leftWeapon.spec.armColor,
      0,
      0,
      false
    );
    this.rightArm.setWeaponVisualState(
      dt,
      this.rightWeapon.spec.armColor,
      0,
      0,
      false
    );

    this.coreGroup.updateMatrixWorld(true);
    this.rootGroup.updateMatrixWorld(true);
    this.updateBoundingVolumes();
  }

  public setShowcaseFocusAngle(targetYawRad: number): void {
    this.showcaseFocusTargetYaw = targetYawRad;
  }

  public updateShowcaseIdle(
    dt: number,
    rotateShowcase = false,
    useSoftFocus = false
  ): void {
    // [Phase 76 Req 1] Always keep X-Ray silhouette hidden during Hangar/Lobby/Menu showcase
    this.setXRayVisible(false);

    // [Phase 65 Requirement 1] Keep rootGroup, legs, and core pitch/roll strictly locked to upright (0, 0, 0)
    this.rootGroup.rotation.set(0, 0, 0);
    this.legs.group.rotation.set(0, 0, 0);
    this.thrusterPlumeGroup.visible = false;
    this.isThrusting = false;

    this.idleBreathingTime += dt * 1.6;
    const baseElevation =
      this.frameSpec.legHeight + this.frameSpec.coreHeight * 0.38;
    const breatheY = Math.sin(this.idleBreathingTime) * 0.035;
    this.coreGroup.position.set(0, baseElevation + breatheY, 0);
    this.coreGroup.rotation.x = 0;
    this.coreGroup.rotation.z = 0;

    if (useSoftFocus) {
      this.showcaseFocusCurrentYaw = THREE.MathUtils.damp(
        this.showcaseFocusCurrentYaw,
        this.showcaseFocusTargetYaw,
        6.5,
        dt
      );
      const subtleIdleSway = Math.sin(this.idleBreathingTime * 0.4) * 0.04;
      this.coreGroup.rotation.y = this.showcaseFocusCurrentYaw + subtleIdleSway;
    } else if (rotateShowcase) {
      this.coreGroup.rotation.y = Math.sin(this.idleBreathingTime * 0.45) * 0.38;
      this.showcaseFocusCurrentYaw = this.coreGroup.rotation.y;
    } else {
      this.coreGroup.rotation.y = 0;
      this.showcaseFocusCurrentYaw = 0;
    }

    this.leftArm.setWeaponVisualState(
      dt,
      this.leftWeapon.spec.armColor,
      0,
      0,
      false
    );
    this.rightArm.setWeaponVisualState(
      dt,
      this.rightWeapon.spec.armColor,
      0,
      0,
      false
    );
    this.coreGroup.updateMatrixWorld(true);
    this.rootGroup.updateMatrixWorld(true);
  }

  /**
   * [Phase 99] Assigns network entity identifier and control ownership (`local` | `remote` | `ai`).
   */
  public setNetworkIdentity(
    netId: string,
    controlType: EntityControlType
  ): void {
    this.netId = netId;
    this.controlType = controlType;
  }

  /**
   * [Phase 99] Binds the arena/collision/particle context used by `applyInputState(input, dt)`.
   */
  public setSimulationContext(
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles?: ParticlePoolManager
  ): void {
    this.simArenaLimit = arenaLimit;
    this.simObstacles = obstacles;
    this.simParticles = particles;
  }

  /**
   * [Phase 99] Unified input ingestion pipeline for both local keyboard/mouse controls
   * and future remote multiplayer `PlayerInputState` packets.
   */
  public applyInputState(
    input: PlayerInputState,
    dt: number,
    arenaLimit?: number,
    obstacles?: readonly ObstacleEntity[],
    particles?: ParticlePoolManager
  ): boolean {
    if (input.reload) {
      this.triggerManualReload();
    }

    _inputMoveDir.set(input.moveX, 0, input.moveZ);
    const lenSq = _inputMoveDir.lengthSq();
    if (lenSq > 1.0001) {
      _inputMoveDir.multiplyScalar(1 / Math.sqrt(lenSq));
    }

    _inputAimPoint.set(input.aimX, 0, input.aimZ);

    const effectiveArenaLimit = arenaLimit ?? this.simArenaLimit;
    const effectiveObstacles = obstacles ?? this.simObstacles;
    const effectiveParticles = particles ?? this.simParticles;

    return this.update(
      dt,
      _inputMoveDir,
      _inputAimPoint,
      input.fireL,
      input.fireR,
      effectiveArenaLimit,
      effectiveObstacles,
      input.boost,
      effectiveParticles
    );
  }

  /**
   * [Phase 99] Captures a serializable `MechSyncSnapshot` of this Mech's current state.
   */
  public toSyncSnapshot(timestamp = performance.now()): MechSyncSnapshot {
    _yawEuler.setFromQuaternion(this.legs.group.quaternion, 'YXZ');
    const legYaw = _yawEuler.y;
    _yawEuler.setFromQuaternion(this.coreGroup.quaternion, 'YXZ');
    const torsoYaw = _yawEuler.y;

    return {
      netId: this.netId,
      faction: this.faction,
      frameType: this.frameSpec.id,
      camoId: this.camo.id,
      leftWeapon: this.leftWeapon.spec.id,
      rightWeapon: this.rightWeapon.spec.id,
      x: this.rootGroup.position.x,
      y: this.rootGroup.position.y,
      z: this.rootGroup.position.z,
      legYaw,
      torsoYaw,
      hp: this.hp,
      maxHp: this.maxHp,
      thruster: this.thrusterGauge,
      isAlive: this.hp > 0 && this.rootGroup.visible,
      isInvincible: this.isInvincible,
      team: this.team,
      callsign: this.callsign,
      controlType: this.controlType,
      timestamp,
    };
  }

  /**
   * [Phase 99] Applies an interpolated remote pose from `RemoteMechInterpolator` to this Mech.
   */
  public applyRemotePose(pose: InterpolatedMechPose): void {
    this.rootGroup.position.set(pose.x, pose.y, pose.z);
    this.legs.group.rotation.set(0, pose.legYaw, 0);
    this.coreGroup.rotation.set(0, pose.torsoYaw, 0);
    this.hp = pose.hp;
    this.maxHp = pose.maxHp;
    this.thrusterGauge = pose.thruster;
    this.rootGroup.visible = pose.isAlive;
    this.isInvincible = pose.isInvincible;
    this.shieldGroup.visible = pose.isInvincible && pose.isAlive;
    this.coreGroup.updateMatrixWorld(true);
    this.rootGroup.updateMatrixWorld(true);
    this.updateBoundingVolumes();
  }

  public update(
    dt: number,
    moveInputDir: THREE.Vector3,
    aimPointWorld: THREE.Vector3,
    leftTriggerHeld: boolean,
    rightTriggerHeld: boolean,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    wantThrusterBoost = false,
    particles?: ParticlePoolManager
  ): boolean {
    if (this.shakeCooldown > 0) {
      this.shakeCooldown = Math.max(0, this.shakeCooldown - dt);
    }

    // [Phase 85 Requirement 3 & 4] Tick mid-match respawn drop-in & hydraulic landing compression
    if (this.isDropSequenceActive) {
      const stillAirborne = this.updateDropInAndLanding(
        dt,
        particles,
        undefined,
        false
      );
      if (stillAirborne) {
        this.leftArm.setWeaponVisualState(
          dt,
          this.leftWeapon.spec.armColor,
          0,
          0,
          false
        );
        this.rightArm.setWeaponVisualState(
          dt,
          this.rightWeapon.spec.armColor,
          0,
          0,
          false
        );
        return false;
      }
    }

    // [Phase 72 Requirement 2] Tick Field Repair Station Continuous Heal-over-Time (20% over 8.0s, clamped to maxHp)
    if (this.isRepairing && this.hp > 0) {
      this.repairRemainingTime -= dt;
      this.hp = Math.min(this.maxHp, this.hp + this.repairRatePerSec * dt);
      if (this.repairRemainingTime <= 0 || this.hp >= this.maxHp) {
        this.isRepairing = false;
        this.repairRemainingTime = 0;
        this.repairRatePerSec = 0;
      }
    }

    // [Phase 22 Requirement 1] Respawn Invincibility Timer & Blue Shield Pulse
    if (this.isInvincible) {
      this.invincibilityTimer = Math.max(0, this.invincibilityTimer - dt);
      if (this.invincibilityTimer <= 0) {
        this.clearInvincibility();
      } else {
        this.shieldGroup.visible = true;
        this.shieldGroup.rotation.y += dt * 2.1;
        this.shieldGroup.rotation.x = Math.sin(this.invincibilityTimer * 4.5) * 0.12;
        const pulse = 0.96 + Math.sin(this.invincibilityTimer * 12.0) * 0.04;
        this.shieldGroup.scale.setScalar(pulse);
        this.shieldSphereMat.opacity =
          0.22 + Math.sin(this.invincibilityTimer * 10.0) * 0.08;
        this.shieldWireMat.opacity =
          0.38 + Math.cos(this.invincibilityTimer * 10.0) * 0.14;
      }
    }

    // [Phase 16, Phase 30 & Phase 49 Requirement 1] Frame-Specific Thruster / Booster Capacity, Drain & Regen Management
    const hasMoveInput = moveInputDir.lengthSq() > 0.0001;
    if (
      wantThrusterBoost &&
      hasMoveInput &&
      !this.thrusterOverheated &&
      this.thrusterGauge > 0
    ) {
      this.isThrusting = true;
      const drainRate = this.frameSpec.thrusterDrainRate || 36.0;
      this.thrusterGauge = Math.max(0, this.thrusterGauge - drainRate * dt);
      if (this.thrusterGauge <= 0) {
        this.thrusterGauge = 0;
        this.thrusterOverheated = true;
        this.isThrusting = false;
      }
    } else {
      this.isThrusting = false;
      const regenRate = this.thrusterOverheated
        ? this.frameSpec.thrusterOverheatRegenRate
        : this.frameSpec.thrusterRegenRate;
      this.thrusterGauge = Math.min(
        this.maxThruster,
        this.thrusterGauge + regenRate * dt
      );
      if (
        this.thrusterOverheated &&
        this.thrusterGauge >= this.maxThruster * 0.8
      ) {
        this.thrusterOverheated = false;
      }
    }

    // Keep rootGroup rotation strictly at identity during combat so world-space upper/lower body
    // quaternions and muzzle firing directions never desync.
    if (
      this.rootGroup.rotation.x !== 0 ||
      this.rootGroup.rotation.y !== 0 ||
      this.rootGroup.rotation.z !== 0
    ) {
      this.rootGroup.rotation.set(0, 0, 0);
    }

    // Apply 2.25x high-speed boost multiplier & Phase 23 Gliding Pose flag while thrusting
    this.legs.boostMultiplier = this.isThrusting ? 2.25 : 1.0;
    this.legs.isBoosting = this.isThrusting;

    // 1. Update lower body movement & predictive AABB wall-sliding
    const hitObstacle = this.legs.updateMovement(
      dt,
      moveInputDir,
      this.rootGroup.position,
      arenaLimit,
      obstacles
    );

    // [Phase 28 Requirement 3] Update Lower-Body Rear Blue Booster Plumes & Particle Exhaust
    // Plumes are parented to `this.legs.rig.group` at the physical pelvis thruster nozzle origins.
    if (this.isThrusting) {
      this.thrusterPlumeGroup.visible = true;
      const pulse = 0.9 + Math.random() * 0.45;
      for (let i = 0; i < this.thrusterNozzlePlumes.length; i++) {
        this.thrusterNozzlePlumes[i].scale.set(1.0, 1.0, pulse);
      }

      this.thrusterParticleAccum += dt;
      if (this.thrusterParticleAccum >= 0.036) {
        this.thrusterParticleAccum = 0;
        particles?.spawnThrusterBoostExhaust(
          this.rootGroup.position,
          this.legs.group.quaternion,
          this.legs.velocity,
          this.legs.rig.thrusterNozzlePositions
        );
      }
    } else {
      this.thrusterPlumeGroup.visible = false;
      this.thrusterParticleAccum = 0;
    }

    // 2. Rotate Upper Core + Both Arms toward aimPointWorld (accounting for rootGroup modelScale)
    const worldCoreY = this.coreGroup.position.y * this.modelScale;
    _lookTarget.set(
      aimPointWorld.x,
      worldCoreY,
      aimPointWorld.z
    );
    _mechOriginAtCoreY.set(
      this.rootGroup.position.x,
      worldCoreY,
      this.rootGroup.position.z
    );

    const speed = Math.hypot(this.legs.velocity.x, this.legs.velocity.z);
    const baseElevation =
      this.frameSpec.legHeight + this.frameSpec.coreHeight * 0.38;

    let breathePitch = 0;
    let breatheY = 0;
    if (speed < 0.25) {
      this.idleBreathingTime += dt * 1.45;
      breatheY = Math.sin(this.idleBreathingTime) * 0.032;
      breathePitch = Math.sin(this.idleBreathingTime) * 0.012;
    }

    this.coreGroup.position.set(
      0,
      baseElevation + this.legs.verticalBobOffset + breatheY,
      0
    );

    const dx = _lookTarget.x - _mechOriginAtCoreY.x;
    const dz = _lookTarget.z - _mechOriginAtCoreY.z;
    if (dx * dx + dz * dz > 0.001) {
      _lookMatrix.lookAt(_lookTarget, _mechOriginAtCoreY, _upVector);
      _targetCoreQuat.setFromRotationMatrix(_lookMatrix);

      const netPitch =
        breathePitch + this.legs.chassisPitchOffset - this.coreRecoilPitch;
      if (Math.abs(netPitch) > 0.0001) {
        _pitchQuat.setFromAxisAngle(_rightAxis, netPitch);
        _targetCoreQuat.multiply(_pitchQuat);
      }

      if (this.coreRecoilPitch > 0.001) {
        this.coreRecoilPitch = THREE.MathUtils.damp(
          this.coreRecoilPitch,
          0,
          3.2,
          dt
        );
      }

      const aimAlpha = 1 - Math.exp(-this.frameSpec.aimTurnSpeed * dt);
      this.coreGroup.quaternion.slerp(_targetCoreQuat, aimAlpha);
    }

    // 3. Damage Blink feedback across Core & Legs (non-mutating shared material swap)
    const isFlashing = this.damageFlashTimer > 0;
    if (isFlashing) {
      this.damageFlashTimer = Math.max(0, this.damageFlashTimer - dt);
    }
    if (isFlashing !== this.isDamageFlashActive) {
      this.isDamageFlashActive = isFlashing;
      applyDamageBlinkToModel(this.coreModel, isFlashing, this.camo, false);
      this.legs.setDamageBlink(isFlashing);
    }

    this.coreGroup.updateMatrixWorld(true);
    this.updateBoundingVolumes();

    // 4. Simultaneous & Independent Left (LMB) and Right (RMB) Weapon Evaluation
    this.leftWeapon.update(
      dt,
      leftTriggerHeld,
      this.leftArm.muzzlePoint,
      aimPointWorld
    );
    this.rightWeapon.update(
      dt,
      rightTriggerHeld,
      this.rightArm.muzzlePoint,
      aimPointWorld
    );

    const leftTelemetry = this.leftWeapon.getTelemetry();
    const rightTelemetry = this.rightWeapon.getTelemetry();
    const isLeftFiring =
      leftTriggerHeld &&
      (leftTelemetry.status === 'READY' || leftTelemetry.status === 'FIRING') &&
      leftTelemetry.currentAmmo > 0;
    const isRightFiring =
      rightTriggerHeld &&
      (rightTelemetry.status === 'READY' || rightTelemetry.status === 'FIRING') &&
      rightTelemetry.currentAmmo > 0;

    // [Phase 22 Requirement 1] Firing any weapon immediately cancels Respawn Invincibility & Shield
    if (this.isInvincible && (isLeftFiring || isRightFiring)) {
      this.clearInvincibility();
    }

    this.leftArm.setWeaponVisualState(
      dt,
      this.leftWeapon.spec.armColor,
      this.leftWeapon.currentRecoilOffset,
      this.leftWeapon.barrelHeatRatio,
      isLeftFiring,
      this.leftWeapon.getIsReloading(),
      this.leftWeapon.getReloadRatio(),
      this.leftWeapon.getChamberRemainingRatio()
    );
    this.rightArm.setWeaponVisualState(
      dt,
      this.rightWeapon.spec.armColor,
      this.rightWeapon.currentRecoilOffset,
      this.rightWeapon.barrelHeatRatio,
      isRightFiring,
      this.rightWeapon.getIsReloading(),
      this.rightWeapon.getReloadRatio(),
      this.rightWeapon.getChamberRemainingRatio()
    );

    return hitObstacle;
  }

  public dispose(): void {
    disposeObject3D(this.rootGroup);
    this.legs.dispose();
    this.leftArm.dispose();
    this.rightArm.dispose();
    this.coreModel.geometries.forEach((g) => {
      if (g.userData?.shared !== true) g.dispose();
    });
    this.coreModel.materials.forEach((m) => {
      if (m.userData?.shared !== true) m.dispose();
    });
    this.sharedGeometries.forEach((g) => {
      if (g.userData?.shared !== true) g.dispose();
    });
    this.sharedMaterials.forEach((m) => {
      if (m.userData?.shared !== true) m.dispose();
    });
    this.xrayMaterial.dispose();
  }
}
