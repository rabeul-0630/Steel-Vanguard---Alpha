/**
 * @file MechModelShared.ts
 * @description Leaf module holding shared procedural mech model interfaces,
 * faction-camo PBR material cache, camo slot collector, and shadow hierarchy helper.
 * Extracted to eliminate circular ESM dependencies between `MechProceduralModels`
 * and faction-specific builders (`CorporateMechModels`, `MercenaryMechModels`).
 */

import * as THREE from 'three';
import { CamoPalette } from '../../config/MechConfig';
import type { FactionId } from '../../config/SceneConfig';

export interface ProceduralModelResult {
  group: THREE.Group;
  /** Primary armor materials (tinted by `camo.primaryHex`) */
  primaryMaterials: THREE.MeshStandardMaterial[];
  /** Secondary structural frame materials (tinted by `camo.secondaryHex`) */
  secondaryMaterials: THREE.MeshStandardMaterial[];
  /** Accent / hazard trim materials (tinted by `camo.accentHex`) */
  accentMaterials: THREE.MeshStandardMaterial[];
  /** [Phase 78] Sensor / optic visor materials (tinted by `camo.visorHex`) */
  visorMaterials?: THREE.MeshStandardMaterial[];
  emissiveMaterials: THREE.MeshStandardMaterial[];
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  muzzleLocalX?: number;
  muzzleLocalY?: number;
  muzzleLocalZ?: number;
  /** [Phase 85] Exact local-space shell casing ejection port coordinate */
  ejectionLocalOffset?: THREE.Vector3;
  /** Rotary barrel cluster group for Gatling spin animation when firing */
  rotaryBarrelGroup?: THREE.Group;
  /** [Phase 21 Req 2] Independent Upper Barrel Group for Twin Cannon asymmetric recoil */
  twinUpperBarrelGroup?: THREE.Group;
  /** [Phase 21 Req 2] Independent Lower Barrel Group for Twin Cannon asymmetric recoil */
  twinLowerBarrelGroup?: THREE.Group;
  /** [Phase 21 Req 2] Heavy sliding Barrel + Bore Evacuator + Piston Rod Group for Smoothbore Cannon deep recoil */
  smoothboreBarrelGroup?: THREE.Group;
  /** Always-on muzzle Pilot Light PointLight for Flamethrower (optional) */
  pilotLight?: THREE.PointLight;
  /** [Phase 96] Faction identifier for `${faction}_${camoId}` shared camo material caching */
  faction?: FactionId;
  /** [Phase 96] Armor meshes bound to shared camo primary/secondary/accent materials for zero-mutation rebinding */
  camoPrimaryMeshes?: THREE.Mesh[];
  camoSecondaryMeshes?: THREE.Mesh[];
  camoAccentMeshes?: THREE.Mesh[];
}

export interface BipedalRigResult extends ProceduralModelResult {
  leftHip: THREE.Group;
  rightHip: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftFoot: THREE.Group;
  rightFoot: THREE.Group;
  /**
   * [Phase 28 Requirement 3] Local-space orifice coordinates of the physical Thruster Nozzles
   * mounted on the lower body (rear pelvis & calves) where booster plumes and exhaust particles originate.
   */
  thrusterNozzlePositions: THREE.Vector3[];
}

export interface FactionCamoMaterialBundle {
  readonly primary: THREE.MeshStandardMaterial;
  readonly secondary: THREE.MeshStandardMaterial;
  readonly accent: THREE.MeshStandardMaterial;
}

const _sharedFactionCamoMatCache = new Map<string, FactionCamoMaterialBundle>();

/**
 * [Phase 96 Requirement 1] Shared PBR Camo Material Cache keyed strictly by `${faction}_${camo.id}`.
 * Guarantees zero GPU material duplication across 8v8 mechs and prevents one mech's camo switch
 * from overwriting another mech's armor color. All cached materials carry `userData.shared = true`.
 */
export function getSharedFactionCamoMaterials(
  faction: FactionId,
  camo: CamoPalette
): FactionCamoMaterialBundle {
  const cacheKey = `${faction}_${camo.id}`;
  let bundle = _sharedFactionCamoMatCache.get(cacheKey);
  if (!bundle) {
    const isMerc = faction === 'mercenary';
    const primary = new THREE.MeshStandardMaterial({
      color: camo.primaryHex,
      metalness: isMerc ? 0.28 : 0.36,
      roughness: isMerc ? 0.74 : 0.64,
    });
    primary.userData = { ...primary.userData, shared: true, camoCacheKey: cacheKey };

    const secondary = new THREE.MeshStandardMaterial({
      color: camo.secondaryHex,
      metalness: isMerc ? 0.34 : 0.42,
      roughness: isMerc ? 0.7 : 0.56,
    });
    secondary.userData = { ...secondary.userData, shared: true, camoCacheKey: cacheKey };

    const accent = new THREE.MeshStandardMaterial({
      color: camo.accentHex,
      metalness: isMerc ? 0.36 : 0.38,
      roughness: isMerc ? 0.52 : 0.48,
    });
    accent.userData = { ...accent.userData, shared: true, camoCacheKey: cacheKey };

    bundle = { primary, secondary, accent };
    _sharedFactionCamoMatCache.set(cacheKey, bundle);
  }
  return bundle;
}

/**
 * [Phase 96] Collects meshes assigned to the given shared camo material bundle once at build time
 * for O(N) live camo swapping and non-mutating per-mech damage flash.
 */
export function collectCamoSlotMeshes(
  root: THREE.Object3D,
  bundle: FactionCamoMaterialBundle
): {
  camoPrimaryMeshes: THREE.Mesh[];
  camoSecondaryMeshes: THREE.Mesh[];
  camoAccentMeshes: THREE.Mesh[];
} {
  const camoPrimaryMeshes: THREE.Mesh[] = [];
  const camoSecondaryMeshes: THREE.Mesh[] = [];
  const camoAccentMeshes: THREE.Mesh[] = [];

  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || mesh.name === 'XRaySilhouetteMesh') return;
    if (mesh.material === bundle.primary) {
      camoPrimaryMeshes.push(mesh);
    } else if (mesh.material === bundle.secondary) {
      camoSecondaryMeshes.push(mesh);
    } else if (mesh.material === bundle.accent) {
      camoAccentMeshes.push(mesh);
    }
  });

  return { camoPrimaryMeshes, camoSecondaryMeshes, camoAccentMeshes };
}

const _shadowCheckBox = new THREE.Box3();
const _shadowCheckSize = new THREE.Vector3();

/**
 * [Phase 45 Requirement 3] Optimized Shadow Hierarchy Configuration:
 * - Enables real-time shadow casting & receiving ONLY on primary structural Mech/Weapon/Mob body meshes
 *   (bounding box diagonal >= 0.34m and opaque material).
 * - Excludes tiny mechanical greebles (hex bolts, rivets, vent slits, gear teeth, small lenses) from shadow map draw calls.
 */
export function enableShadowsOnHierarchy(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;

    if (
      mesh.name === 'XRaySilhouetteMesh' ||
      (mesh.material &&
        !Array.isArray(mesh.material) &&
        (mesh.material as THREE.Material).transparent)
    ) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      return;
    }

    const geo = mesh.geometry;
    if (geo) {
      if (!geo.boundingBox) {
        geo.computeBoundingBox();
      }
      if (geo.boundingBox) {
        _shadowCheckBox.copy(geo.boundingBox);
        _shadowCheckBox.getSize(_shadowCheckSize);
        const diag = _shadowCheckSize.length();
        // Exclude tiny detail parts (bolts, rivets, small fins, vent slats) from shadow map rendering
        if (diag < 0.34) {
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          return;
        }
      }
    }

    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
}
