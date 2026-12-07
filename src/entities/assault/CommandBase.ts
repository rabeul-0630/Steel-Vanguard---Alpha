/**
 * @file CommandBase.ts
 * @description Phase 100-A Procedural 3D Heavy-Industrial Command Base Fortress for Domination: Assault.
 *
 * Features:
 * - Octagonal multi-tier sloped armored bunker with 8 buttress piers, recessed louver exhaust vents,
 *   corner emergency beacons, and flanking sensor arrays.
 * - Variable 4-tier Siege Turret (`setPowerTier(0 | 1 | 2 | 3)`) + Overcharge rail/core glow
 *   (`setOverchargeProgress(0..1)`).
 * - Damage mitigation (`source === 'mech'` takes 25% damage, `source === 'siege'` takes 100%).
 * - Multi-stage structural damage VFX (<=50% smoke/sparks, <=25% fire + red emergency strobes,
 *   0 HP turret collapse + destruction hook).
 * - Text-free world-space 3D health bar and `getSiegeMuzzleWorldPosition()` pivot.
 * - Shared geometry/material reuse + strict instance-only `dispose()`.
 */

import * as THREE from 'three';
import type { ParticlePoolManager } from '../effects/ParticlePoolManager';
import {
  ASSAULT_FACTION_PALETTES,
  AssaultFaction,
  AssaultPowerTier,
  StructureDamageVfxPool,
  enableShadowsRecursive,
  getAssaultSharedAssets,
  getFactionArmorMaterials,
  shortestAngleDelta,
} from './AssaultStructureShared';

export type CommandBaseDamageSource = 'mech' | 'siege';

export interface CommandBaseOptions {
  faction: AssaultFaction;
  position?: THREE.Vector3;
  initialYaw?: number;
  maxHp?: number;
  onDestroyed?: (base: CommandBase) => void;
}

// Pre-allocated scratch helpers (Zero GC in update loops)
const _scratchDir = new THREE.Vector3();
const _scratchWorldPos = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _colorCoreNormal = new THREE.Color();
const _colorCoreOvercharge = new THREE.Color();
const _colorBarHigh = new THREE.Color();
const _colorBarMid = new THREE.Color(0xf97316);
const _colorBarLow = new THREE.Color(0xef4444);

// Local damage emission anchor offsets around exterior bunker walls (x, y, z)
const DAMAGE_VENT_ANCHORS: readonly [number, number, number][] = [
  [4.8, 2.2, 2.9],
  [-4.6, 2.4, -3.1],
  [3.4, 4.1, -3.5],
  [-3.8, 3.8, 3.2],
  [0.6, 5.2, 3.4],
  [-1.2, 5.0, -3.2],
];

const HEALTH_BAR_WIDTH = 7.4;
const HEALTH_BAR_HEIGHT = 0.58;
const HEALTH_BAR_Y = 9.85;

export class CommandBase {
  public readonly faction: AssaultFaction;
  public readonly maxHp: number;
  public readonly baseRadius = 7.5;
  public readonly baseHeight = 8.5;
  public readonly boundingBox = new THREE.Box3();
  public readonly group = new THREE.Group();

  public hp: number;
  public isDestroyed = false;
  public powerTier: AssaultPowerTier = 0;
  public overchargeProgress = 0;

  private readonly onDestroyedCallback?: (base: CommandBase) => void;
  private readonly damageVfx = new StructureDamageVfxPool(44);
  private readonly ownedMaterials: THREE.Material[] = [];

  // Instance-specific dynamic materials (disposed cleanly on dispose())
  private readonly coreGlowMat: THREE.MeshStandardMaterial;
  private readonly coolingCoreMat: THREE.MeshStandardMaterial;
  private readonly railGlowMat: THREE.MeshStandardMaterial;
  private readonly emergencyBeaconMat: THREE.MeshStandardMaterial;
  private readonly groundRingMat: THREE.MeshBasicMaterial;
  private readonly healthFillMat: THREE.MeshBasicMaterial;

  // Animated 3D sub-hierarchies
  private readonly siegeLiftGroup = new THREE.Group();
  private readonly siegeTurretYawGroup = new THREE.Group();
  private readonly siegeCollapseGroup = new THREE.Group();
  private readonly tier1CannonGroup = new THREE.Group();
  private readonly tier2LeftPod = new THREE.Group();
  private readonly tier2RightPod = new THREE.Group();
  private readonly tier2LeftShroud = new THREE.Group();
  private readonly tier2RightShroud = new THREE.Group();
  private readonly tier3RailGroup = new THREE.Group();
  private readonly tier3UpperRail: THREE.Mesh;
  private readonly tier3LowerRail: THREE.Mesh;

  // Muzzle anchors for each siege tier
  private readonly tier1MuzzleAnchor = new THREE.Object3D();
  private readonly tier2MuzzleAnchor = new THREE.Object3D();
  private readonly tier3MuzzleAnchor = new THREE.Object3D();

  // World-space 3D health bar (zero text)
  private readonly healthBarGroup = new THREE.Group();
  private readonly healthFillMesh: THREE.Mesh;

  // Smooth kinematics & animation state
  private elapsedTime = 0;
  private currentLiftY = 3.55;
  private currentTier1Deploy = 0;
  private currentTier2Deploy = 0;
  private currentTier3Deploy = 0;
  private currentCollapseProgress = 0;
  private targetTurretYaw = 0;
  private currentTurretYaw = 0;
  private turretRecoilOffset = 0;
  private hitFlashTimer = 0;
  private damageSmokeTimer = 0;
  private damageSparkTimer = 0;
  private damageFlameTimer = 0;
  private pendingDestructionParticles = false;
  private healthBarSuppressed = false;

  constructor(options: CommandBaseOptions) {
    this.faction = options.faction;
    this.maxHp = options.maxHp ?? 20000;
    this.hp = this.maxHp;
    this.onDestroyedCallback = options.onDestroyed;
    this.currentTurretYaw = options.initialYaw ?? 0;
    this.targetTurretYaw = this.currentTurretYaw;

    this.group.name = `CommandBase_${this.faction}`;
    if (options.position) {
      this.group.position.copy(options.position);
    }

    const assets = getAssaultSharedAssets();
    const palette = ASSAULT_FACTION_PALETTES[this.faction];
    const armorMats = getFactionArmorMaterials(this.faction);

    // Instance dynamic materials
    this.coreGlowMat = new THREE.MeshStandardMaterial({
      color: palette.emissiveCore,
      emissive: palette.emissiveCore,
      emissiveIntensity: 0.05,
      roughness: 0.25,
      metalness: 0.3,
    });
    this.coolingCoreMat = new THREE.MeshStandardMaterial({
      color: palette.emissiveCore,
      emissive: palette.emissiveCore,
      emissiveIntensity: 0.0,
      roughness: 0.22,
      metalness: 0.25,
    });
    this.railGlowMat = new THREE.MeshStandardMaterial({
      color: palette.emissiveBright,
      emissive: palette.emissiveCore,
      emissiveIntensity: 0.0,
      roughness: 0.18,
      metalness: 0.4,
    });
    this.emergencyBeaconMat = new THREE.MeshStandardMaterial({
      color: 0x3f1215,
      emissive: 0xef4444,
      emissiveIntensity: 0.0,
      roughness: 0.25,
      metalness: 0.2,
    });
    this.groundRingMat = new THREE.MeshBasicMaterial({
      color: palette.emissiveCore,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.healthFillMat = new THREE.MeshBasicMaterial({
      color: palette.healthBarFill,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });

    this.ownedMaterials.push(
      this.coreGlowMat,
      this.coolingCoreMat,
      this.railGlowMat,
      this.emergencyBeaconMat,
      this.groundRingMat,
      this.healthFillMat
    );

    // ------------------------------------------------------------------
    // 1. Grounding Shadow & Faction Perimeter Ring (Y = 0.02 / 0.04)
    // ------------------------------------------------------------------
    const contactShadow = new THREE.Mesh(assets.baseContactShadowGeo, assets.matContactShadow);
    contactShadow.position.y = 0.02;
    contactShadow.receiveShadow = false;
    contactShadow.castShadow = false;
    this.group.add(contactShadow);

    const groundRing = new THREE.Mesh(assets.baseGroundRingGeo, this.groundRingMat);
    groundRing.position.y = 0.045;
    groundRing.receiveShadow = false;
    groundRing.castShadow = false;
    this.group.add(groundRing);

    // ------------------------------------------------------------------
    // 2. Octagonal Multi-Tier Sloped Armored Bunker Body (Bottom at Y = 0)
    // ------------------------------------------------------------------
    const bunkerRoot = new THREE.Group();
    bunkerRoot.name = 'BunkerHull';

    const lowerBunker = new THREE.Mesh(assets.baseLowerBunkerGeo, armorMats.primary);
    lowerBunker.position.y = 1.35;
    lowerBunker.rotation.y = Math.PI / 8;
    bunkerRoot.add(lowerBunker);

    const upperBunker = new THREE.Mesh(assets.baseUpperBunkerGeo, armorMats.secondary);
    upperBunker.position.y = 3.75;
    upperBunker.rotation.y = Math.PI / 8;
    bunkerRoot.add(upperBunker);

    const roofCollar = new THREE.Mesh(assets.baseRoofCollarGeo, assets.matDarkFrame);
    roofCollar.position.y = 5.05;
    roofCollar.rotation.y = Math.PI / 8;
    bunkerRoot.add(roofCollar);

    const turretRing = new THREE.Mesh(assets.baseTurretRingGeo, assets.matGunmetal);
    turretRing.position.y = 5.38;
    bunkerRoot.add(turretRing);

    // Recessed armored well interior so retracted turret sits cleanly inside
    const turretWell = new THREE.Mesh(assets.unitCylinderGeo, assets.matVentGrill);
    turretWell.scale.set(2.95, 0.55, 2.95);
    turretWell.position.y = 5.14;
    bunkerRoot.add(turretWell);

    // 8 Radial Heavy Armor Buttresses (Structural Sloped Piers)
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      const buttressGroup = new THREE.Group();
      buttressGroup.position.set(cos * 6.45, 0, sin * 6.45);
      buttressGroup.rotation.y = -angle + Math.PI / 2;

      // Footing plinth
      const foot = new THREE.Mesh(assets.unitBoxGeo, assets.matConcretePlinth);
      foot.scale.set(1.65, 0.65, 2.05);
      foot.position.set(0, 0.325, 0.25);
      buttressGroup.add(foot);

      // Sloped armored strut
      const strut = new THREE.Mesh(assets.unitBoxGeo, armorMats.secondary);
      strut.scale.set(1.22, 3.05, 1.38);
      strut.position.set(0, 1.65, -0.25);
      strut.rotation.x = -0.34;
      buttressGroup.add(strut);

      // Gunmetal reinforcement spine
      const spine = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
      spine.scale.set(0.36, 2.95, 0.42);
      spine.position.set(0, 1.72, 0.35);
      spine.rotation.x = -0.34;
      buttressGroup.add(spine);

      // Faction accent trim strip on every alternating buttress
      if (i % 2 === 0) {
        const trimLight = new THREE.Mesh(assets.unitBoxGeo, this.coreGlowMat);
        trimLight.scale.set(0.18, 1.55, 0.14);
        trimLight.position.set(0, 1.85, 0.58);
        trimLight.rotation.x = -0.34;
        buttressGroup.add(trimLight);
      }

      bunkerRoot.add(buttressGroup);
    }

    // 4 Cardinal Recessed Heat-Sink Louver Exhaust Grills
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2;
      const ventGroup = new THREE.Group();
      ventGroup.position.set(Math.sin(angle) * 5.25, 3.45, Math.cos(angle) * 5.25);
      ventGroup.rotation.y = angle;

      const frame = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      frame.scale.set(2.45, 1.25, 0.45);
      ventGroup.add(frame);

      const recess = new THREE.Mesh(assets.unitBoxGeo, assets.matVentGrill);
      recess.scale.set(2.15, 0.98, 0.32);
      recess.position.z = 0.12;
      ventGroup.add(recess);

      // Horizontal armored cooling louvers
      for (let s = -1; s <= 1; s++) {
        const slat = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
        slat.scale.set(2.08, 0.14, 0.32);
        slat.position.set(0, s * 0.28, 0.22);
        slat.rotation.x = 0.35;
        ventGroup.add(slat);
      }

      bunkerRoot.add(ventGroup);
    }

    // 4 Corner Emergency Warning Beacon Pods (flash red at <=25% HP)
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const bx = Math.cos(angle) * 4.55;
      const bz = Math.sin(angle) * 4.55;

      const mast = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      mast.scale.set(0.55, 0.65, 0.55);
      mast.position.set(bx, 4.95, bz);
      bunkerRoot.add(mast);

      const strobe = new THREE.Mesh(assets.unitSphereGeo, this.emergencyBeaconMat);
      strobe.scale.setScalar(0.52);
      strobe.position.set(bx, 5.42, bz);
      bunkerRoot.add(strobe);
    }

    // 2 Heavy Asymmetric Comm/Radar Sub-Pods on Rear-Diagonal Flanks
    for (const side of [-1, 1]) {
      const pod = new THREE.Group();
      pod.position.set(side * 4.1, 4.9, -2.9);
      pod.rotation.y = side * 0.45;

      const housing = new THREE.Mesh(assets.unitBoxGeo, armorMats.primary);
      housing.scale.set(1.25, 0.95, 1.55);
      pod.add(housing);

      const radarPlate = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
      radarPlate.scale.set(0.95, 0.72, 0.18);
      radarPlate.position.set(0, 0.85, -0.2);
      radarPlate.rotation.x = -0.25;
      pod.add(radarPlate);

      const antenna = new THREE.Mesh(assets.unitCylinderGeo, assets.matGunmetal);
      antenna.scale.set(0.06, 1.75, 0.06);
      antenna.position.set(side * 0.36, 1.25, -0.35);
      pod.add(antenna);

      bunkerRoot.add(pod);
    }

    enableShadowsRecursive(bunkerRoot, true, true);
    this.group.add(bunkerRoot);

    // ------------------------------------------------------------------
    // 3. Variable Siege Turret Assembly (Tier 0 / 1 / 2 / 3)
    // ------------------------------------------------------------------
    this.siegeLiftGroup.name = 'SiegeTurretLift';
    this.siegeLiftGroup.position.y = this.currentLiftY;

    this.siegeTurretYawGroup.name = 'SiegeTurretYaw';
    this.siegeTurretYawGroup.rotation.y = this.currentTurretYaw;

    this.siegeCollapseGroup.name = 'SiegeTurretCollapse';

    // Turret core cupola hull
    const turretBasePlate = new THREE.Mesh(assets.unitOctagonGeo, assets.matDarkFrame);
    turretBasePlate.scale.set(2.65, 0.65, 2.65);
    turretBasePlate.position.y = 0.32;
    this.siegeCollapseGroup.add(turretBasePlate);

    const turretMainHull = new THREE.Mesh(assets.unitBoxGeo, armorMats.secondary);
    turretMainHull.scale.set(3.25, 1.65, 3.85);
    turretMainHull.position.set(0, 1.38, -0.18);
    this.siegeCollapseGroup.add(turretMainHull);

    // Sloped turret glacis & rear reactor bustle
    const turretGlacis = new THREE.Mesh(assets.unitBoxGeo, armorMats.primary);
    turretGlacis.scale.set(2.75, 1.15, 1.35);
    turretGlacis.position.set(0, 1.42, 1.82);
    turretGlacis.rotation.x = 0.28;
    this.siegeCollapseGroup.add(turretGlacis);

    const turretBustle = new THREE.Mesh(assets.unitBoxGeo, armorMats.primary);
    turretBustle.scale.set(2.85, 1.35, 1.65);
    turretBustle.position.set(0, 1.48, -2.35);
    this.siegeCollapseGroup.add(turretBustle);

    // Dorsal reactor core window on turret roof
    const dorsalCore = new THREE.Mesh(assets.unitBoxGeo, this.coreGlowMat);
    dorsalCore.scale.set(1.45, 0.24, 1.75);
    dorsalCore.position.set(0, 2.26, -0.45);
    this.siegeCollapseGroup.add(dorsalCore);

    // Front optical targeting visor
    const opticVisor = new THREE.Mesh(assets.unitBoxGeo, this.coreGlowMat);
    opticVisor.scale.set(1.32, 0.28, 0.24);
    opticVisor.position.set(0, 1.88, 1.98);
    this.siegeCollapseGroup.add(opticVisor);

    // --- Tier 1: Central Single-Barrel Light Siege Cannon ---
    this.tier1CannonGroup.name = 'Tier1SiegeCannon';
    this.tier1CannonGroup.position.set(0, 1.38, 1.55);

    const t1Mantlet = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
    t1Mantlet.scale.set(1.05, 0.88, 1.15);
    this.tier1CannonGroup.add(t1Mantlet);

    const t1Barrel = new THREE.Mesh(assets.unitCylinderGeo, assets.matGunmetal);
    t1Barrel.rotation.x = Math.PI / 2;
    t1Barrel.scale.set(0.32, 3.6, 0.32);
    t1Barrel.position.set(0, 0, 2.05);
    this.tier1CannonGroup.add(t1Barrel);

    const t1Shroud = new THREE.Mesh(assets.unitBoxGeo, armorMats.primary);
    t1Shroud.scale.set(0.84, 0.62, 1.85);
    t1Shroud.position.set(0, 0.05, 1.25);
    this.tier1CannonGroup.add(t1Shroud);

    const t1Muzzle = new THREE.Mesh(assets.unitCylinderGeo, assets.matDarkFrame);
    t1Muzzle.rotation.x = Math.PI / 2;
    t1Muzzle.scale.set(0.42, 0.56, 0.42);
    t1Muzzle.position.set(0, 0, 3.9);
    this.tier1CannonGroup.add(t1Muzzle);

    this.tier1MuzzleAnchor.position.set(0, 0, 4.25);
    this.tier1CannonGroup.add(this.tier1MuzzleAnchor);
    this.siegeCollapseGroup.add(this.tier1CannonGroup);

    // --- Tier 2: Opening Side Shrouds + Twin Heavy Siege Barrels + Cooling Cores ---
    const buildTier2Wing = (
      side: -1 | 1,
      shroudGroup: THREE.Group,
      podGroup: THREE.Group
    ): void => {
      shroudGroup.position.set(side * 1.72, 1.42, -0.1);
      const shroudPlate = new THREE.Mesh(assets.unitBoxGeo, armorMats.primary);
      shroudPlate.scale.set(0.42, 1.52, 3.15);
      shroudGroup.add(shroudPlate);

      const shroudRib = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
      shroudRib.scale.set(0.5, 0.28, 2.85);
      shroudRib.position.set(side * 0.08, 0.55, 0);
      shroudGroup.add(shroudRib);
      this.siegeCollapseGroup.add(shroudGroup);

      podGroup.position.set(side * 1.35, 1.38, 0.65);

      const podHousing = new THREE.Mesh(assets.unitBoxGeo, armorMats.secondary);
      podHousing.scale.set(0.98, 1.12, 2.35);
      podGroup.add(podHousing);

      // Glowing lateral cooling core exposed at Tier 2+
      const coolingCore = new THREE.Mesh(assets.unitBoxGeo, this.coolingCoreMat);
      coolingCore.scale.set(0.22, 0.62, 1.65);
      coolingCore.position.set(side * 0.46, 0.02, -0.15);
      podGroup.add(coolingCore);

      // Thick heavy siege cannon barrel
      const heavyBarrel = new THREE.Mesh(assets.unitCylinderGeo, assets.matGunmetal);
      heavyBarrel.rotation.x = Math.PI / 2;
      heavyBarrel.scale.set(0.38, 4.2, 0.38);
      heavyBarrel.position.set(0, 0, 2.85);
      podGroup.add(heavyBarrel);

      const recoilJacket = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      recoilJacket.scale.set(0.82, 0.78, 1.9);
      recoilJacket.position.set(0, 0, 1.85);
      podGroup.add(recoilJacket);

      const muzzleCollar = new THREE.Mesh(assets.unitCylinderGeo, assets.matDarkFrame);
      muzzleCollar.rotation.x = Math.PI / 2;
      muzzleCollar.scale.set(0.49, 0.65, 0.49);
      muzzleCollar.position.set(0, 0, 5.05);
      podGroup.add(muzzleCollar);

      this.siegeCollapseGroup.add(podGroup);
    };

    buildTier2Wing(-1, this.tier2LeftShroud, this.tier2LeftPod);
    buildTier2Wing(1, this.tier2RightShroud, this.tier2RightPod);

    this.tier2MuzzleAnchor.position.set(0, 1.38, 6.1);
    this.siegeCollapseGroup.add(this.tier2MuzzleAnchor);

    // --- Tier 3: Colossal Central Overcharge Rail / Ion Superweapon ---
    this.tier3RailGroup.name = 'Tier3OverchargeRail';
    this.tier3RailGroup.position.set(0, 2.02, 0.8);

    const railBreech = new THREE.Mesh(assets.unitBoxGeo, armorMats.primary);
    railBreech.scale.set(1.55, 1.12, 2.45);
    railBreech.position.set(0, 0.12, 0.55);
    this.tier3RailGroup.add(railBreech);

    this.tier3UpperRail = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
    this.tier3UpperRail.scale.set(0.92, 0.34, 6.2);
    this.tier3UpperRail.position.set(0, 0.42, 4.25);
    this.tier3RailGroup.add(this.tier3UpperRail);

    this.tier3LowerRail = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
    this.tier3LowerRail.scale.set(0.92, 0.34, 6.2);
    this.tier3LowerRail.position.set(0, -0.26, 4.25);
    this.tier3RailGroup.add(this.tier3LowerRail);

    // Central high-energy plasma accelerator channel between upper & lower rails
    const railChannelGlow = new THREE.Mesh(assets.unitBoxGeo, this.railGlowMat);
    railChannelGlow.scale.set(0.44, 0.32, 6.0);
    railChannelGlow.position.set(0, 0.08, 4.18);
    this.tier3RailGroup.add(railChannelGlow);

    // Magnetic accelerator ring clamps along the extended barrel
    for (let r = 0; r < 3; r++) {
      const clamp = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      clamp.scale.set(1.16, 1.12, 0.34);
      clamp.position.set(0, 0.08, 2.35 + r * 1.65);
      this.tier3RailGroup.add(clamp);

      const clampGlow = new THREE.Mesh(assets.unitBoxGeo, this.railGlowMat);
      clampGlow.scale.set(1.22, 0.22, 0.16);
      clampGlow.position.set(0, 0.08, 2.35 + r * 1.65);
      this.tier3RailGroup.add(clampGlow);
    }

    this.tier3MuzzleAnchor.position.set(0, 0.08, 7.45);
    this.tier3RailGroup.add(this.tier3MuzzleAnchor);
    this.siegeCollapseGroup.add(this.tier3RailGroup);

    enableShadowsRecursive(this.siegeCollapseGroup, true, true);
    this.siegeTurretYawGroup.add(this.siegeCollapseGroup);
    this.siegeLiftGroup.add(this.siegeTurretYawGroup);
    this.group.add(this.siegeLiftGroup);

    // ------------------------------------------------------------------
    // 4. World-Space 3D Health Bar (Zero Text, Clean Tactical Gauge)
    // ------------------------------------------------------------------
    this.healthBarGroup.name = 'CommandBaseHealthBar';
    this.healthBarGroup.position.set(0, HEALTH_BAR_Y, 0);
    // Default isometric orientation when update() is called without an explicit camera
    this.healthBarGroup.rotation.set(-0.58, Math.PI / 4, 0, 'YXZ');

    const hbFrame = new THREE.Mesh(assets.unitPlaneGeo, assets.matHealthBarFrame);
    hbFrame.scale.set(HEALTH_BAR_WIDTH + 0.36, HEALTH_BAR_HEIGHT + 0.26, 1);
    hbFrame.position.z = -0.02;
    hbFrame.renderOrder = 20;
    this.healthBarGroup.add(hbFrame);

    const hbBg = new THREE.Mesh(assets.unitPlaneGeo, assets.matHealthBarBg);
    hbBg.scale.set(HEALTH_BAR_WIDTH, HEALTH_BAR_HEIGHT, 1);
    hbBg.position.z = -0.01;
    hbBg.renderOrder = 21;
    this.healthBarGroup.add(hbBg);

    this.healthFillMesh = new THREE.Mesh(assets.unitPlaneGeo, this.healthFillMat);
    this.healthFillMesh.scale.set(HEALTH_BAR_WIDTH, HEALTH_BAR_HEIGHT - 0.06, 1);
    this.healthFillMesh.position.set(0, 0, 0);
    this.healthFillMesh.renderOrder = 22;
    this.healthBarGroup.add(this.healthFillMesh);

    this.group.add(this.healthBarGroup);

    // 5. Local Zero-GC Damage VFX Sub-Pool
    this.group.add(this.damageVfx.group);

    this.updateBoundingBox();
    this.syncTierTransforms();
    this.syncHealthBarVisual();
  }

  public setPosition(x: number, y: number, z: number): void {
    this.group.position.set(x, y, z);
    this.updateBoundingBox();
  }

  public updateBoundingBox(): void {
    const p = this.group.position;
    this.boundingBox.min.set(p.x - this.baseRadius, p.y, p.z - this.baseRadius);
    this.boundingBox.max.set(
      p.x + this.baseRadius,
      p.y + this.baseHeight,
      p.z + this.baseRadius
    );
  }

  public getHpRatio(): number {
    return this.maxHp > 0 ? THREE.MathUtils.clamp(this.hp / this.maxHp, 0, 1) : 0;
  }

  /**
   * Applies damage to the Command Base:
   * - `source === 'mech'`: 75% mitigation (only 25% of rawDamage applied).
   * - `source === 'siege'`: 100% full damage applied.
   * Returns actual applied HP damage.
   */
  public applyDamage(rawDamage: number, source: CommandBaseDamageSource): number {
    if (this.isDestroyed || rawDamage <= 0) return 0;

    const multiplier = source === 'mech' ? 0.25 : 1.0;
    const effectiveDamage = rawDamage * multiplier;
    const applied = Math.min(this.hp, effectiveDamage);
    this.hp = Math.max(0, this.hp - applied);
    this.hitFlashTimer = source === 'siege' ? 0.24 : 0.1;

    this.syncHealthBarVisual();

    if (this.hp <= 0 && !this.isDestroyed) {
      this.triggerDestruction();
    }

    return applied;
  }

  /**
   * Sets power tier based on captured Power Plants (`0 ~ 3`).
   */
  public setPowerTier(tier: AssaultPowerTier): void {
    this.powerTier = tier;
    if (tier < 3) {
      this.overchargeProgress = 0;
    }
  }

  /**
   * Sets Tier 3 overcharge progress (`0 ~ 1`) driving rail/core charge glow & pulse frequency.
   */
  public setOverchargeProgress(progress: number): void {
    this.overchargeProgress = THREE.MathUtils.clamp(progress, 0, 1);
  }

  /**
   * Smoothly aims the upper siege turret yaw toward a world target position.
   */
  public aimSiegeTurretAt(targetPos: THREE.Vector3, dt?: number): void {
    if (this.isDestroyed) return;
    _scratchDir.subVectors(targetPos, this.group.position);
    if (_scratchDir.x * _scratchDir.x + _scratchDir.z * _scratchDir.z < 0.001) return;
    this.targetTurretYaw = Math.atan2(_scratchDir.x, _scratchDir.z);

    if (dt !== undefined && dt > 0) {
      const delta = shortestAngleDelta(this.currentTurretYaw, this.targetTurretYaw);
      const maxStep = 2.6 * dt;
      this.currentTurretYaw += THREE.MathUtils.clamp(delta, -maxStep, maxStep);
      this.siegeTurretYawGroup.rotation.y = this.currentTurretYaw;
    }
  }

  /**
   * Triggers a crisp physical recoil kickback on the active siege barrel assembly.
   */
  public triggerSiegeRecoil(strength = 0.85): void {
    this.turretRecoilOffset = Math.max(this.turretRecoilOffset, THREE.MathUtils.clamp(strength, 0.2, 1.4));
  }

  /**
   * Returns world-space muzzle coordinates of the currently active siege cannon tier
   * for Phase 100-B siege projectile / beam spawning.
   */
  public getSiegeMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateWorldMatrix(true, true);
    if (this.powerTier >= 3) {
      return this.tier3MuzzleAnchor.getWorldPosition(out);
    }
    if (this.powerTier === 2) {
      return this.tier2MuzzleAnchor.getWorldPosition(out);
    }
    return this.tier1MuzzleAnchor.getWorldPosition(out);
  }

  /**
   * Returns world-space coordinates of the Command Base central siege turret receiver
   * (dorsal core / receiver hub) for exact intro power transmission pulse alignment.
   */
  public getSiegeTurretReceiverWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateWorldMatrix(true, true);
    this.siegeTurretYawGroup.getWorldPosition(out);
    out.y += 1.65;
    return out;
  }

  /**
   * Suppresses or restores the 3D world health bar (e.g. hidden during the 4.5s Assault intro).
   */
  public setWorldHealthBarVisible(visible: boolean): void {
    this.healthBarSuppressed = !visible;
    this.healthBarGroup.visible = !this.isDestroyed && !this.healthBarSuppressed;
  }

  public update(
    dt: number,
    particles?: ParticlePoolManager,
    camera?: THREE.Camera
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsedTime += safeDt;

    // 1. Billboarding health bar toward active camera
    if (camera && this.healthBarGroup.visible) {
      camera.getWorldQuaternion(_scratchQuat);
      this.healthBarGroup.quaternion.copy(_scratchQuat);
    }

    // 2. Smooth siege turret yaw & recoil recovery
    if (!this.isDestroyed) {
      const yawDelta = shortestAngleDelta(this.currentTurretYaw, this.targetTurretYaw);
      const maxYawStep = 2.4 * safeDt;
      this.currentTurretYaw += THREE.MathUtils.clamp(yawDelta, -maxYawStep, maxYawStep);
      this.siegeTurretYawGroup.rotation.y = this.currentTurretYaw;
    }
    this.turretRecoilOffset = THREE.MathUtils.damp(this.turretRecoilOffset, 0, 9.5, safeDt);

    // 3. Smooth Power Tier morphing & elevator kinematics
    const activeTier = this.isDestroyed ? 0 : this.powerTier;
    const targetLiftY = activeTier === 0 ? 3.55 : 5.38;
    const targetTier1 = activeTier >= 1 ? 1 : 0;
    const targetTier2 = activeTier >= 2 ? 1 : 0;
    const targetTier3 = activeTier >= 3 ? 1 : 0;

    this.currentLiftY = THREE.MathUtils.damp(this.currentLiftY, targetLiftY, 4.8, safeDt);
    this.currentTier1Deploy = THREE.MathUtils.damp(this.currentTier1Deploy, targetTier1, 5.5, safeDt);
    this.currentTier2Deploy = THREE.MathUtils.damp(this.currentTier2Deploy, targetTier2, 4.6, safeDt);
    this.currentTier3Deploy = THREE.MathUtils.damp(this.currentTier3Deploy, targetTier3, 4.2, safeDt);
    this.currentCollapseProgress = THREE.MathUtils.damp(
      this.currentCollapseProgress,
      this.isDestroyed ? 1 : 0,
      3.4,
      safeDt
    );

    this.syncTierTransforms();

    // 4. Emissive Core, Cooling Core, Overcharge Pulse & Emergency Strobe
    this.updateEmissives(safeDt);

    // 5. One-shot destruction burst into external ParticlePoolManager if connected
    if (this.pendingDestructionParticles && particles) {
      this.pendingDestructionParticles = false;
      _scratchWorldPos.copy(this.group.position);
      _scratchWorldPos.y += 2.5;
      particles.spawnOrbitalStrikeExplosion(_scratchWorldPos, 9.5);
      _scratchWorldPos.y += 3.2;
      particles.spawnMissileExplosion(_scratchWorldPos, 7.2);
    }

    // 6. Structural Damage Stage VFX (HP <= 50%, HP <= 25%, Destroyed smolder)
    this.updateDamageVfx(safeDt, particles);
    this.damageVfx.update(safeDt);
  }

  public reset(): void {
    this.hp = this.maxHp;
    this.isDestroyed = false;
    this.powerTier = 0;
    this.overchargeProgress = 0;
    this.currentLiftY = 3.55;
    this.currentTier1Deploy = 0;
    this.currentTier2Deploy = 0;
    this.currentTier3Deploy = 0;
    this.currentCollapseProgress = 0;
    this.turretRecoilOffset = 0;
    this.hitFlashTimer = 0;
    this.damageSmokeTimer = 0;
    this.damageSparkTimer = 0;
    this.damageFlameTimer = 0;
    this.pendingDestructionParticles = false;

    this.damageVfx.clear();
    this.healthBarGroup.visible = !this.healthBarSuppressed;
    this.syncTierTransforms();
    this.syncHealthBarVisual();
    this.updateEmissives(0);
  }

  public dispose(): void {
    this.damageVfx.dispose();
    for (let i = 0; i < this.ownedMaterials.length; i++) {
      this.ownedMaterials[i].dispose();
    }
    this.ownedMaterials.length = 0;
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
    this.group.clear();
  }

  private triggerDestruction(): void {
    this.isDestroyed = true;
    this.overchargeProgress = 0;
    this.healthBarGroup.visible = false;
    this.pendingDestructionParticles = true;

    // Immediate local collapse explosion puff + fire + sparks burst
    for (let i = 0; i < 14; i++) {
      const theta = (i / 14) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 2.8 + Math.random() * 6.5;
      this.damageVfx.spawn(
        i % 3 === 0 ? 'flame' : 'smoke',
        Math.cos(theta) * 2.2,
        4.2 + Math.random() * 2.0,
        Math.sin(theta) * 2.2,
        Math.cos(theta) * spd,
        3.5 + Math.random() * 5.2,
        Math.sin(theta) * spd,
        i % 3 === 0 ? 0xf97316 : 0x1e242b,
        1.4,
        3.4,
        1.15 + Math.random() * 0.55,
        0.92
      );
    }

    for (let i = 0; i < 10; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = 5.5 + Math.random() * 8.5;
      this.damageVfx.spawn(
        'spark',
        (Math.random() - 0.5) * 3.0,
        5.0 + Math.random() * 1.5,
        (Math.random() - 0.5) * 3.0,
        Math.cos(theta) * spd,
        6.0 + Math.random() * 7.0,
        Math.sin(theta) * spd,
        0xfef08a,
        1.3,
        0.4,
        0.75 + Math.random() * 0.35,
        1.0
      );
    }

    this.onDestroyedCallback?.(this);
  }

  private syncTierTransforms(): void {
    // When destroyed, turret partially sinks and tilts sideways into collapsed rubble posture
    const collapseSink = this.currentCollapseProgress * 1.05;
    this.siegeLiftGroup.position.y = this.currentLiftY - collapseSink;

    this.siegeCollapseGroup.rotation.z = this.currentCollapseProgress * 0.44;
    this.siegeCollapseGroup.rotation.x = this.currentCollapseProgress * 0.24;

    // Tier 1 single barrel extension + recoil
    const t1 = this.currentTier1Deploy;
    this.tier1CannonGroup.visible = t1 > 0.02;
    this.tier1CannonGroup.position.z = THREE.MathUtils.lerp(0.15, 1.55, t1) - this.turretRecoilOffset * 0.65;
    this.tier1CannonGroup.scale.set(
      THREE.MathUtils.lerp(0.75, 1.0, t1),
      THREE.MathUtils.lerp(0.75, 1.0, t1),
      Math.max(0.05, t1)
    );

    // Tier 2 side armor shrouds open outward + twin heavy barrels extend
    const t2 = this.currentTier2Deploy;
    const shroudOut = THREE.MathUtils.lerp(1.72, 2.68, t2);
    const shroudTilt = t2 * 0.42;
    this.tier2LeftShroud.position.x = -shroudOut;
    this.tier2LeftShroud.rotation.z = shroudTilt;
    this.tier2RightShroud.position.x = shroudOut;
    this.tier2RightShroud.rotation.z = -shroudTilt;

    const podVisible = t2 > 0.02;
    this.tier2LeftPod.visible = podVisible;
    this.tier2RightPod.visible = podVisible;
    const podOut = THREE.MathUtils.lerp(1.15, 2.08, t2);
    const podZ = THREE.MathUtils.lerp(-0.45, 0.72, t2) - this.turretRecoilOffset * 0.85;
    this.tier2LeftPod.position.set(-podOut, 1.38, podZ);
    this.tier2RightPod.position.set(podOut, 1.38, podZ);
    const podScaleZ = Math.max(0.05, t2);
    this.tier2LeftPod.scale.set(1, 1, podScaleZ);
    this.tier2RightPod.scale.set(1, 1, podScaleZ);

    // Tier 3 colossal central rail/ion cannon extension + overcharge rail separation
    const t3 = this.currentTier3Deploy;
    this.tier3RailGroup.visible = t3 > 0.02;
    const chargeVibration =
      t3 > 0.85 && this.overchargeProgress > 0.15 && !this.isDestroyed
        ? Math.sin(this.elapsedTime * 52.0) * 0.035 * this.overchargeProgress
        : 0;
    this.tier3RailGroup.position.set(
      chargeVibration,
      THREE.MathUtils.lerp(1.45, 2.15, t3),
      THREE.MathUtils.lerp(-1.85, 0.95, t3) - this.turretRecoilOffset * 1.15
    );
    this.tier3RailGroup.scale.set(
      THREE.MathUtils.lerp(0.65, 1.0, t3),
      THREE.MathUtils.lerp(0.65, 1.0, t3),
      Math.max(0.05, t3)
    );

    const railSpread = 0.08 * this.overchargeProgress;
    this.tier3UpperRail.position.y = 0.42 + railSpread;
    this.tier3LowerRail.position.y = -0.26 - railSpread;
  }

  private updateEmissives(dt: number): void {
    const palette = ASSAULT_FACTION_PALETTES[this.faction];
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    }

    if (this.isDestroyed) {
      this.coreGlowMat.emissiveIntensity = 0;
      this.coolingCoreMat.emissiveIntensity = 0;
      this.railGlowMat.emissiveIntensity = 0;
      this.emergencyBeaconMat.emissiveIntensity = 0.15;
      this.groundRingMat.opacity = 0.12;
      return;
    }

    const tier = this.powerTier;
    const oc = this.overchargeProgress;
    const hitBoost = this.hitFlashTimer > 0 ? 1.4 : 0;

    // Core emissive scales cleanly from Tier 0 (extinguished) -> Tier 3 (pulsing overcharge)
    const baseCoreIntensity =
      tier === 0
        ? 0.0
        : tier === 1
        ? 1.15
        : tier === 2
        ? 1.75
        : 2.25 + oc * 2.1 + Math.sin(this.elapsedTime * (7 + oc * 18)) * (0.35 + oc * 0.75);

    _colorCoreNormal.setHex(palette.emissiveCore);
    _colorCoreOvercharge.setHex(palette.emissiveBright);

    this.coreGlowMat.emissive.lerpColors(
      _colorCoreNormal,
      _colorCoreOvercharge,
      tier === 3 ? oc * 0.65 : 0
    );
    this.coreGlowMat.emissiveIntensity = Math.max(0, baseCoreIntensity + hitBoost);

    // Tier 2 lateral cooling cores
    const coolingIntensity =
      tier >= 2
        ? (1.55 + Math.sin(this.elapsedTime * 5.2) * 0.28) * this.currentTier2Deploy +
          (tier === 3 ? oc * 1.4 : 0)
        : 0;
    this.coolingCoreMat.emissiveIntensity = Math.max(0, coolingIntensity);

    // Tier 3 overcharge rail pulse
    if (tier === 3) {
      const pulseFreq = 6.0 + oc * 24.0;
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * pulseFreq);
      this.railGlowMat.emissive.lerpColors(_colorCoreNormal, _colorCoreOvercharge, 0.25 + oc * 0.75);
      this.railGlowMat.emissiveIntensity =
        (1.1 + oc * 3.6 + pulse * (0.4 + oc * 1.6)) * this.currentTier3Deploy;
    } else {
      this.railGlowMat.emissiveIntensity = 0;
    }

    // Emergency crimson corner strobes active at HP <= 25%
    const hpRatio = this.getHpRatio();
    if (hpRatio <= 0.25) {
      const blink = Math.sin(this.elapsedTime * 14.0) > 0 ? 3.2 : 0.25;
      this.emergencyBeaconMat.emissiveIntensity = blink;
    } else {
      this.emergencyBeaconMat.emissiveIntensity = 0.0;
    }

    this.groundRingMat.opacity = tier === 0 ? 0.24 : 0.42 + tier * 0.12;
  }

  private updateDamageVfx(dt: number, particles?: ParticlePoolManager): void {
    const hpRatio = this.getHpRatio();
    if (!this.isDestroyed && hpRatio > 0.5) return;

    // 1. Dark smoke emission (HP <= 50%, thicker at <=25% and smoldering at 0%)
    const smokeInterval = this.isDestroyed ? 0.22 : hpRatio <= 0.25 ? 0.14 : 0.28;
    this.damageSmokeTimer += dt;
    if (this.damageSmokeTimer >= smokeInterval) {
      this.damageSmokeTimer = 0;
      const anchor =
        DAMAGE_VENT_ANCHORS[Math.floor(Math.random() * DAMAGE_VENT_ANCHORS.length)];
      this.damageVfx.spawn(
        'smoke',
        anchor[0] + (Math.random() - 0.5) * 0.9,
        anchor[1],
        anchor[2] + (Math.random() - 0.5) * 0.9,
        (Math.random() - 0.5) * 0.9,
        1.8 + Math.random() * 1.5,
        (Math.random() - 0.5) * 0.9,
        hpRatio <= 0.25 || this.isDestroyed ? 0x171b22 : 0x333c48,
        0.75,
        2.35,
        1.45 + Math.random() * 0.5,
        0.68
      );
    }

    // 2. Electrical armor sparks (HP <= 50%)
    const sparkInterval = this.isDestroyed ? 0.55 : hpRatio <= 0.25 ? 0.24 : 0.46;
    this.damageSparkTimer += dt;
    if (this.damageSparkTimer >= sparkInterval) {
      this.damageSparkTimer = 0;
      const anchor =
        DAMAGE_VENT_ANCHORS[Math.floor(Math.random() * DAMAGE_VENT_ANCHORS.length)];
      for (let i = 0; i < 2; i++) {
        this.damageVfx.spawn(
          'spark',
          anchor[0],
          anchor[1] + 0.2,
          anchor[2],
          (Math.random() - 0.5) * 5.8,
          2.6 + Math.random() * 3.8,
          (Math.random() - 0.5) * 5.8,
          i === 0 ? 0xfef08a : 0x38bdf8,
          0.95,
          0.35,
          0.38 + Math.random() * 0.2,
          0.98
        );
      }

      if (particles && hpRatio <= 0.25 && !this.isDestroyed && Math.random() < 0.35) {
        _scratchWorldPos.set(
          this.group.position.x + anchor[0],
          this.group.position.y + anchor[1],
          this.group.position.z + anchor[2]
        );
        particles.spawnImpactBurst(_scratchWorldPos, 0xf97316, 2, 1.3);
      }
    }

    // 3. Intense exterior fire plumes (HP <= 25%)
    if (hpRatio <= 0.25 && !this.isDestroyed) {
      this.damageFlameTimer += dt;
      if (this.damageFlameTimer >= 0.13) {
        this.damageFlameTimer = 0;
        const anchor =
          DAMAGE_VENT_ANCHORS[Math.floor(Math.random() * DAMAGE_VENT_ANCHORS.length)];
        this.damageVfx.spawn(
          'flame',
          anchor[0] + (Math.random() - 0.5) * 0.6,
          anchor[1] + 0.15,
          anchor[2] + (Math.random() - 0.5) * 0.6,
          (Math.random() - 0.5) * 0.8,
          2.4 + Math.random() * 1.8,
          (Math.random() - 0.5) * 0.8,
          Math.random() > 0.45 ? 0xf97316 : 0xfef08a,
          0.65,
          1.45,
          0.42 + Math.random() * 0.18,
          0.88
        );
      }
    }
  }

  private syncHealthBarVisual(): void {
    const ratio = this.getHpRatio();
    const clamped = Math.max(0.0001, ratio);
    this.healthFillMesh.scale.x = HEALTH_BAR_WIDTH * clamped;
    this.healthFillMesh.position.x = -HEALTH_BAR_WIDTH * 0.5 * (1 - clamped);
    this.healthFillMesh.visible = ratio > 0;

    const palette = ASSAULT_FACTION_PALETTES[this.faction];
    _colorBarHigh.setHex(palette.healthBarFill);

    if (ratio > 0.5) {
      this.healthFillMat.color.copy(_colorBarHigh);
    } else if (ratio > 0.25) {
      this.healthFillMat.color.copy(_colorBarMid);
    } else {
      this.healthFillMat.color.copy(_colorBarLow);
    }
  }
}
