/**
 * @file AssaultStructureShared.ts
 * @description Shared geometry/material cache, faction palette constants, and lightweight
 * Zero-GC pooled damage VFX helper exclusively for Domination: Assault 3D structures.
 *
 * Resource ownership contract:
 * - Every geometry and static material exposed from `getAssaultSharedAssets()` is shared across
 *   all assault structures to sustain 60fps with minimal GPU buffer duplication.
 * - Per-instance `dispose()` methods MUST ONLY dispose materials/geometries owned by that
 *   specific instance, never the shared cache (unless `disposeAssaultSharedAssets()` is called
 *   during complete application teardown).
 */

import * as THREE from 'three';

export type AssaultFaction = 'corporate' | 'mercenary';
export type PowerPlantOwner = 'neutral' | AssaultFaction;
export type AssaultPowerTier = 0 | 1 | 2 | 3;

export interface FactionVisualPalette {
  readonly armorPrimary: number;
  readonly armorSecondary: number;
  readonly armorTrim: number;
  readonly emissiveCore: number;
  readonly emissiveBright: number;
  readonly healthBarFill: number;
}

export const ASSAULT_FACTION_PALETTES: Record<AssaultFaction, FactionVisualPalette> = {
  corporate: {
    armorPrimary: 0x1a273b, // Heavy dark navy slate armor
    armorSecondary: 0x263852, // Upper sloped steel-navy plating
    armorTrim: 0x3b5270, // Beveled industrial edge plates
    emissiveCore: 0x06b6d4, // Crisp tactical cyan
    emissiveBright: 0x67e8f9, // Overcharge cyan-white
    healthBarFill: 0x22d3ee,
  },
  mercenary: {
    armorPrimary: 0x2b3029, // Heavy dark charcoal-olive armor
    armorSecondary: 0x3f4739, // Military olive-drab plating
    armorTrim: 0x575d4f, // Weathered steel-olive trim
    emissiveCore: 0xf59e0b, // Tactical amber-orange
    emissiveBright: 0xfde047, // Overcharge amber-gold
    healthBarFill: 0xf59e0b,
  },
};

export const NEUTRAL_NODE_COLORS = {
  core: 0xcbd5e1,
  bright: 0xf8fafc,
  ring: 0x94a3b8,
  lockShield: 0xef4444,
  lockTrim: 0xfca5a5,
} as const;

export interface AssaultSharedAssets {
  // Static PBR Materials (distinct roughness >= 0.25 contrast between armor, gunmetal, vents)
  readonly matCorporateArmor: THREE.MeshStandardMaterial;
  readonly matCorporateArmorLight: THREE.MeshStandardMaterial;
  readonly matMercenaryArmor: THREE.MeshStandardMaterial;
  readonly matMercenaryArmorLight: THREE.MeshStandardMaterial;
  readonly matGunmetal: THREE.MeshStandardMaterial;
  readonly matDarkFrame: THREE.MeshStandardMaterial;
  readonly matVentGrill: THREE.MeshStandardMaterial;
  readonly matConcretePlinth: THREE.MeshStandardMaterial;
  readonly matHealthBarFrame: THREE.MeshBasicMaterial;
  readonly matHealthBarBg: THREE.MeshBasicMaterial;
  readonly matContactShadow: THREE.MeshBasicMaterial;

  // Shared Unit Primitives & Specialty Geometries
  readonly unitBoxGeo: THREE.BoxGeometry;
  readonly unitCylinderGeo: THREE.CylinderGeometry;
  readonly unitOctagonGeo: THREE.CylinderGeometry;
  readonly unitSphereGeo: THREE.SphereGeometry;
  readonly unitPlaneGeo: THREE.PlaneGeometry;
  readonly smokePuffGeo: THREE.DodecahedronGeometry;
  readonly sparkGeo: THREE.BoxGeometry;

  // CommandBase Specific Shared Geometries
  readonly baseLowerBunkerGeo: THREE.CylinderGeometry;
  readonly baseUpperBunkerGeo: THREE.CylinderGeometry;
  readonly baseRoofCollarGeo: THREE.CylinderGeometry;
  readonly baseTurretRingGeo: THREE.TorusGeometry;
  readonly baseGroundRingGeo: THREE.RingGeometry;
  readonly baseContactShadowGeo: THREE.CircleGeometry;

  // BaseDefenseTurret Specific Shared Geometries
  readonly turretSiloOuterGeo: THREE.CylinderGeometry;
  readonly turretSiloPitGeo: THREE.CylinderGeometry;
  readonly turretPedestalGeo: THREE.CylinderGeometry;
  readonly turretBarrelGeo: THREE.CylinderGeometry;
  readonly turretMuzzleBrakeGeo: THREE.CylinderGeometry;
  readonly turretDrumCheekGeo: THREE.CylinderGeometry;
  readonly turretRepairTrackGeo: THREE.RingGeometry;
  readonly turretRepairSegGeo: THREE.RingGeometry;

  // PowerPlantNode Specific Shared Geometries
  readonly plantPlinthGeo: THREE.CylinderGeometry;
  readonly plantCoreColumnGeo: THREE.CylinderGeometry;
  readonly plantTurbineRingGeo: THREE.TorusGeometry;
  readonly plantCaptureOuterRingGeo: THREE.RingGeometry;
  readonly plantCaptureInnerRingGeo: THREE.RingGeometry;
  readonly plantCaptureSegGeo: THREE.RingGeometry;
  readonly plantLockShieldCylGeo: THREE.CylinderGeometry;
  readonly plantLockShieldRingGeo: THREE.TorusGeometry;
}

let _sharedAssets: AssaultSharedAssets | null = null;

function createUnitCylinder(): THREE.CylinderGeometry {
  return new THREE.CylinderGeometry(1, 1, 1, 16, 1, false);
}

function createRadialRing(
  innerR: number,
  outerR: number,
  segments: number,
  thetaStart = 0,
  thetaLength = Math.PI * 2
): THREE.RingGeometry {
  const geo = new THREE.RingGeometry(innerR, outerR, segments, 1, thetaStart, thetaLength);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function getAssaultSharedAssets(): AssaultSharedAssets {
  if (_sharedAssets) return _sharedAssets;

  const corp = ASSAULT_FACTION_PALETTES.corporate;
  const merc = ASSAULT_FACTION_PALETTES.mercenary;

  const baseContactShadowGeo = new THREE.CircleGeometry(8.8, 32);
  baseContactShadowGeo.rotateX(-Math.PI / 2);

  // Horizontal turret barrels aligned along +Z
  const turretBarrelGeo = new THREE.CylinderGeometry(0.11, 0.135, 1.95, 10, 1, false);
  turretBarrelGeo.rotateX(Math.PI / 2);
  turretBarrelGeo.translate(0, 0, 0.975);

  const turretMuzzleBrakeGeo = new THREE.CylinderGeometry(0.155, 0.145, 0.28, 10, 1, false);
  turretMuzzleBrakeGeo.rotateX(Math.PI / 2);
  turretMuzzleBrakeGeo.translate(0, 0, 1.98);

  // Side cheek ammo drums aligned along X axis
  const turretDrumCheekGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.42, 12, 1, false);
  turretDrumCheekGeo.rotateZ(Math.PI / 2);

  // 20-segment repair ring wedge (single arc segment cloned in placement around Y)
  const repairSegCount = 20;
  const repairSegArc = (Math.PI * 2) / repairSegCount;
  const turretRepairSegGeo = createRadialRing(2.12, 2.52, 4, 0, repairSegArc * 0.78);

  // 24-segment capture progress arc wedge for PowerPlantNode (9.5m capture zone)
  const captureSegCount = 24;
  const captureSegArc = (Math.PI * 2) / captureSegCount;
  const plantCaptureSegGeo = createRadialRing(8.62, 9.16, 4, 0, captureSegArc * 0.8);

  _sharedAssets = {
    // Materials: clear roughness separation (Armor 0.62 vs Gunmetal 0.28 vs Vent 0.80)
    matCorporateArmor: new THREE.MeshStandardMaterial({
      color: corp.armorPrimary,
      roughness: 0.62,
      metalness: 0.36,
    }),
    matCorporateArmorLight: new THREE.MeshStandardMaterial({
      color: corp.armorSecondary,
      roughness: 0.56,
      metalness: 0.42,
    }),
    matMercenaryArmor: new THREE.MeshStandardMaterial({
      color: merc.armorPrimary,
      roughness: 0.65,
      metalness: 0.32,
    }),
    matMercenaryArmorLight: new THREE.MeshStandardMaterial({
      color: merc.armorSecondary,
      roughness: 0.58,
      metalness: 0.36,
    }),
    matGunmetal: new THREE.MeshStandardMaterial({
      color: 0x3b4450,
      roughness: 0.28,
      metalness: 0.86,
    }),
    matDarkFrame: new THREE.MeshStandardMaterial({
      color: 0x1b2028,
      roughness: 0.46,
      metalness: 0.72,
    }),
    matVentGrill: new THREE.MeshStandardMaterial({
      color: 0x11151b,
      roughness: 0.82,
      metalness: 0.22,
    }),
    matConcretePlinth: new THREE.MeshStandardMaterial({
      color: 0x2b313a,
      roughness: 0.86,
      metalness: 0.14,
    }),
    matHealthBarFrame: new THREE.MeshBasicMaterial({
      color: 0x0b111b,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    }),
    matHealthBarBg: new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    }),
    matContactShadow: new THREE.MeshBasicMaterial({
      color: 0x05070b,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),

    // Unit geometries
    unitBoxGeo: new THREE.BoxGeometry(1, 1, 1),
    unitCylinderGeo: createUnitCylinder(),
    unitOctagonGeo: new THREE.CylinderGeometry(1, 1, 1, 8, 1, false),
    unitSphereGeo: new THREE.SphereGeometry(0.5, 10, 8),
    unitPlaneGeo: new THREE.PlaneGeometry(1, 1),
    smokePuffGeo: new THREE.DodecahedronGeometry(0.42, 0),
    sparkGeo: new THREE.BoxGeometry(0.14, 0.14, 0.36),

    // CommandBase shared geometries (Octagonal multi-tier sloped armored bunker, baseRadius 7.5m)
    baseLowerBunkerGeo: new THREE.CylinderGeometry(6.35, 7.5, 2.7, 8, 1, false),
    baseUpperBunkerGeo: new THREE.CylinderGeometry(4.45, 5.75, 2.15, 8, 1, false),
    baseRoofCollarGeo: new THREE.CylinderGeometry(3.35, 3.85, 0.72, 8, 1, false),
    baseTurretRingGeo: new THREE.TorusGeometry(3.15, 0.24, 8, 24),
    baseGroundRingGeo: createRadialRing(7.45, 7.95, 32),
    baseContactShadowGeo,

    // BaseDefenseTurret shared geometries
    turretSiloOuterGeo: new THREE.CylinderGeometry(1.72, 2.02, 0.76, 8, 1, false),
    turretSiloPitGeo: new THREE.CylinderGeometry(1.32, 1.32, 0.62, 16, 1, false),
    turretPedestalGeo: new THREE.CylinderGeometry(0.62, 0.76, 1.35, 12, 1, false),
    turretBarrelGeo,
    turretMuzzleBrakeGeo,
    turretDrumCheekGeo,
    turretRepairTrackGeo: createRadialRing(2.08, 2.56, 32),
    turretRepairSegGeo,

    // PowerPlantNode shared geometries (captureRadius 9.5m, coreCollisionRadius 2.4m)
    plantPlinthGeo: new THREE.CylinderGeometry(2.15, 2.4, 0.95, 8, 1, false),
    plantCoreColumnGeo: new THREE.CylinderGeometry(0.92, 0.92, 5.4, 16, 1, false),
    plantTurbineRingGeo: new THREE.TorusGeometry(1.88, 0.16, 8, 24),
    plantCaptureOuterRingGeo: createRadialRing(9.25, 9.55, 48),
    plantCaptureInnerRingGeo: createRadialRing(8.36, 8.54, 48),
    plantCaptureSegGeo,
    plantLockShieldCylGeo: new THREE.CylinderGeometry(4.4, 4.75, 6.2, 24, 1, true),
    plantLockShieldRingGeo: new THREE.TorusGeometry(4.55, 0.11, 8, 32),
  };

  // Orient torus rings horizontally around Y
  _sharedAssets.baseTurretRingGeo.rotateX(Math.PI / 2);
  _sharedAssets.plantTurbineRingGeo.rotateX(Math.PI / 2);
  _sharedAssets.plantLockShieldRingGeo.rotateX(Math.PI / 2);

  return _sharedAssets;
}

export function getFactionArmorMaterials(faction: AssaultFaction): {
  primary: THREE.MeshStandardMaterial;
  secondary: THREE.MeshStandardMaterial;
} {
  const assets = getAssaultSharedAssets();
  if (faction === 'corporate') {
    return {
      primary: assets.matCorporateArmor,
      secondary: assets.matCorporateArmorLight,
    };
  }
  return {
    primary: assets.matMercenaryArmor,
    secondary: assets.matMercenaryArmorLight,
  };
}

export function enableShadowsRecursive(root: THREE.Object3D, cast = true, receive = true): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = cast;
      obj.receiveShadow = receive;
    }
  });
}

/**
 * Shortest signed angular delta in [-PI, PI] for smooth turret yaw tracking.
 */
export function shortestAngleDelta(currentRad: number, targetRad: number): number {
  let diff = (targetRad - currentRad) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export type LocalDamageParticleKind = 'smoke' | 'spark' | 'flame';

interface LocalDamageParticleSlot {
  active: boolean;
  kind: LocalDamageParticleKind;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
}

/**
 * Ultra-lightweight Zero-GC self-contained particle pool for structure damage smoke,
 * sparks, and flames. Uses shared geometries from `getAssaultSharedAssets()` and
 * cleanly disposes all its per-instance materials when `dispose()` is invoked.
 */
export class StructureDamageVfxPool {
  public readonly group = new THREE.Group();
  private readonly slots: LocalDamageParticleSlot[] = [];
  private cursor = 0;

  constructor(capacity: number) {
    this.group.name = 'StructureDamageVfxPool';
    const assets = getAssaultSharedAssets();
    for (let i = 0; i < capacity; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0x1f2937,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(assets.smokePuffGeo, material);
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      this.slots.push({
        active: false,
        kind: 'smoke',
        mesh,
        material,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        lifetime: 1,
        startScale: 1,
        endScale: 2,
        baseOpacity: 0.7,
      });
    }
  }

  public spawn(
    kind: LocalDamageParticleKind,
    localX: number,
    localY: number,
    localZ: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity = 0.85
  ): void {
    if (this.slots.length === 0) return;
    const assets = getAssaultSharedAssets();
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.slots.length;

    slot.active = true;
    slot.kind = kind;
    slot.mesh.geometry = kind === 'spark' ? assets.sparkGeo : assets.smokePuffGeo;
    slot.mesh.position.set(localX, localY, localZ);
    slot.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    slot.mesh.scale.setScalar(startScale);
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.age = 0;
    slot.lifetime = Math.max(0.08, lifetime);
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.material.color.setHex(colorHex);
    slot.material.opacity = baseOpacity;
    slot.mesh.visible = true;
  }

  public update(dt: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;

      s.age += dt;
      if (s.age >= s.lifetime) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }

      const t = s.age / s.lifetime;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;

      if (s.kind === 'spark') {
        s.vy -= 14.5 * dt;
        s.mesh.rotation.x += 9.0 * dt;
        s.mesh.rotation.z += 7.5 * dt;
        if (s.mesh.position.y < 0.08) {
          s.mesh.position.y = 0.08;
          s.vy = Math.abs(s.vy) * 0.35;
        }
      } else if (s.kind === 'smoke') {
        const drag = Math.exp(-1.2 * dt);
        s.vx *= drag;
        s.vz *= drag;
        s.mesh.rotation.y += 1.4 * dt;
      } else {
        // flame
        s.vy += 2.2 * dt;
        s.mesh.rotation.y += 3.2 * dt;
      }

      const scale = THREE.MathUtils.lerp(s.startScale, s.endScale, t);
      s.mesh.scale.setScalar(Math.max(0.01, scale));
      s.material.opacity = s.baseOpacity * (1.0 - t) * (1.0 - t * 0.35);
    }
  }

  public clear(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      s.active = false;
      s.mesh.visible = false;
    }
  }

  public dispose(): void {
    this.clear();
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].material.dispose();
    }
    this.slots.length = 0;
    this.group.clear();
  }
}

/**
 * Optional full teardown helper for shared assault geometry/material cache.
 * Call ONLY when shutting down the entire WebGL context or permanently unloading Assault assets.
 */
export function disposeAssaultSharedAssets(): void {
  if (!_sharedAssets) return;
  const a = _sharedAssets;
  a.matCorporateArmor.dispose();
  a.matCorporateArmorLight.dispose();
  a.matMercenaryArmor.dispose();
  a.matMercenaryArmorLight.dispose();
  a.matGunmetal.dispose();
  a.matDarkFrame.dispose();
  a.matVentGrill.dispose();
  a.matConcretePlinth.dispose();
  a.matHealthBarFrame.dispose();
  a.matHealthBarBg.dispose();
  a.matContactShadow.dispose();

  a.unitBoxGeo.dispose();
  a.unitCylinderGeo.dispose();
  a.unitOctagonGeo.dispose();
  a.unitSphereGeo.dispose();
  a.unitPlaneGeo.dispose();
  a.smokePuffGeo.dispose();
  a.sparkGeo.dispose();

  a.baseLowerBunkerGeo.dispose();
  a.baseUpperBunkerGeo.dispose();
  a.baseRoofCollarGeo.dispose();
  a.baseTurretRingGeo.dispose();
  a.baseGroundRingGeo.dispose();
  a.baseContactShadowGeo.dispose();

  a.turretSiloOuterGeo.dispose();
  a.turretSiloPitGeo.dispose();
  a.turretPedestalGeo.dispose();
  a.turretBarrelGeo.dispose();
  a.turretMuzzleBrakeGeo.dispose();
  a.turretDrumCheekGeo.dispose();
  a.turretRepairTrackGeo.dispose();
  a.turretRepairSegGeo.dispose();

  a.plantPlinthGeo.dispose();
  a.plantCoreColumnGeo.dispose();
  a.plantTurbineRingGeo.dispose();
  a.plantCaptureOuterRingGeo.dispose();
  a.plantCaptureInnerRingGeo.dispose();
  a.plantCaptureSegGeo.dispose();
  a.plantLockShieldCylGeo.dispose();
  a.plantLockShieldRingGeo.dispose();

  _sharedAssets = null;
}
