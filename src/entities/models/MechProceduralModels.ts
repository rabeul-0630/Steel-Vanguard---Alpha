/**
 * @file MechProceduralModels.ts
 * @description Phase 13 Overhaul — 3-Tier Unified Main Frame Procedural Modeling & Camo Palette System.
 * - Hover and Tank models have been completely removed. All mechs use 2-legged Bipedal locomotion.
 * - Supports 3 distinct Main Frames (`MainFrameType`):
 *   1. `balanced` (VANGUARD-M2): Medium sloped-glacis combat torso + balanced reverse-joint legs.
 *   2. `lightweight` (STRIDER-X9): Sleek aerowedge stealth torso with swept stabilizer fins + thin, agile avian reverse-joint legs.
 *   3. `heavyweight` (COLOSSUS-G0): Massive Chobham/ERA fortress torso with towering shoulder shield pauldrons + colossal siege-pillar bipedal legs.
 * - Supports dynamic Camo/Color Palette variations (`CamoPalette`: Desert Tan, Urban Grey, Olive Drab, Crimson Ops)
 *   for both Player and Enemy Bot mechs.
 */

import * as THREE from 'three';
import {
  MainFrameSpec,
  MAIN_FRAMES_CONFIG,
  CamoPalette,
  CAMO_PALETTES,
  ArmSpec,
} from '../../config/MechConfig';
import { WeaponType } from '../../config/WeaponConfig';
import type { FactionId } from '../../config/SceneConfig';
import {
  buildMercenaryMainFrameCore,
  buildMercenaryBipedalChassis,
} from './MercenaryMechModels';
import {
  buildCorporateMainFrameCore,
  buildCorporateBipedalChassis,
} from './CorporateMechModels';
import { buildRemadeProceduralWeapon } from './WeaponProceduralModels';
import {
  ProceduralModelResult,
  BipedalRigResult,
  FactionCamoMaterialBundle,
  getSharedFactionCamoMaterials,
  collectCamoSlotMeshes,
  enableShadowsOnHierarchy,
} from './MechModelShared';

export type {
  ProceduralModelResult,
  BipedalRigResult,
  FactionCamoMaterialBundle,
};
export {
  getSharedFactionCamoMaterials,
  collectCamoSlotMeshes,
  enableShadowsOnHierarchy,
};

/** Shared non-disposable damage-flash materials so hitting one mech never mutates shared camo materials */
const _sharedCoreDamageFlashMat = new THREE.MeshStandardMaterial({
  color: 0xef4444,
  emissive: 0xffffff,
  emissiveIntensity: 0.9,
  metalness: 0.3,
  roughness: 0.5,
});
_sharedCoreDamageFlashMat.userData = { shared: true };

const _sharedLegsDamageFlashMat = new THREE.MeshStandardMaterial({
  color: 0xef4444,
  emissive: 0xef4444,
  emissiveIntensity: 0.85,
  metalness: 0.3,
  roughness: 0.5,
});
_sharedLegsDamageFlashMat.userData = { shared: true };



/**
 * [Phase 96] Toggles per-instance damage blink on a model without mutating shared cached camo materials.
 */
export function applyDamageBlinkToModel(
  model: ProceduralModelResult,
  active: boolean,
  camo: CamoPalette,
  isLegs = false
): void {
  if (model.camoPrimaryMeshes && model.camoPrimaryMeshes.length > 0) {
    const targetMat = active
      ? isLegs
        ? _sharedLegsDamageFlashMat
        : _sharedCoreDamageFlashMat
      : getSharedFactionCamoMaterials(model.faction ?? 'corporate', camo).primary;
    for (let i = 0; i < model.camoPrimaryMeshes.length; i++) {
      model.camoPrimaryMeshes[i].material = targetMat;
    }
    return;
  }

  for (let i = 0; i < model.primaryMaterials.length; i++) {
    const mat = model.primaryMaterials[i];
    if (mat.userData?.shared === true) continue;
    if (active) {
      mat.color.setHex(0xef4444);
      mat.emissive.setHex(isLegs ? 0xef4444 : 0xffffff);
      mat.emissiveIntensity = isLegs ? 0.85 : 0.9;
    } else {
      mat.color.setHex(camo.primaryHex);
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }
  }
}



/**
 * [Phase 13 Req 3 & Phase 96 Req 1] Applies a CamoPalette to an existing ProceduralModelResult in-place (Zero geometry rebuild).
 * - For faction-remake models using shared `${faction}_${camoId}` materials, rebinds mesh `.material` pointers cleanly
 *   without mutating any shared material's `.color` (preventing cross-mech color overwrite).
 * - Preserves faction-signature glowing visors (Corporate Cyan / Mercenary Amber) when `visorMaterials` is empty.
 */
export function applyCamoPaletteToModel(
  model: ProceduralModelResult,
  camo: CamoPalette
): void {
  if (
    (model.camoPrimaryMeshes && model.camoPrimaryMeshes.length > 0) ||
    (model.camoSecondaryMeshes && model.camoSecondaryMeshes.length > 0) ||
    (model.camoAccentMeshes && model.camoAccentMeshes.length > 0)
  ) {
    const bundle = getSharedFactionCamoMaterials(model.faction ?? 'corporate', camo);

    if (model.camoPrimaryMeshes) {
      for (let i = 0; i < model.camoPrimaryMeshes.length; i++) {
        model.camoPrimaryMeshes[i].material = bundle.primary;
      }
      model.primaryMaterials.length = 0;
      model.primaryMaterials.push(bundle.primary);
    }
    if (model.camoSecondaryMeshes) {
      for (let i = 0; i < model.camoSecondaryMeshes.length; i++) {
        model.camoSecondaryMeshes[i].material = bundle.secondary;
      }
      model.secondaryMaterials.length = 0;
      model.secondaryMaterials.push(bundle.secondary);
    }
    if (model.camoAccentMeshes) {
      for (let i = 0; i < model.camoAccentMeshes.length; i++) {
        model.camoAccentMeshes[i].material = bundle.accent;
      }
      model.accentMaterials.length = 0;
      model.accentMaterials.push(bundle.accent);
    }
    return;
  }

  for (let i = 0; i < model.primaryMaterials.length; i++) {
    if (model.primaryMaterials[i].userData?.shared !== true) {
      model.primaryMaterials[i].color.setHex(camo.primaryHex);
    }
  }
  for (let i = 0; i < model.secondaryMaterials.length; i++) {
    if (model.secondaryMaterials[i].userData?.shared !== true) {
      model.secondaryMaterials[i].color.setHex(camo.secondaryHex);
    }
  }
  for (let i = 0; i < model.accentMaterials.length; i++) {
    if (model.accentMaterials[i].userData?.shared !== true) {
      model.accentMaterials[i].color.setHex(camo.accentHex);
    }
  }
  if (model.visorMaterials) {
    for (let i = 0; i < model.visorMaterials.length; i++) {
      if (model.visorMaterials[i].userData?.shared !== true) {
        model.visorMaterials[i].color.setHex(camo.visorHex);
        model.visorMaterials[i].emissive.setHex(camo.visorHex);
      }
    }
  }
}

/**
 * [Phase 76 Requirement 1 — 건물 은폐 시에만 활성화되는 X-Ray 실루엣 메쉬 부착]:
 * - 모든 `XRaySilhouetteMesh`는 기본적으로 `visible = false`로 비활성화되어 생성되며,
 *   `GameEngine`의 카메라-기체 장애물(`obstacles`) Raycast 판정(0.1초 스로틀링)에서
 *   실제로 건물/엄폐물 뒤에 가려졌을 때만 `visible = true`로 전환됩니다.
 * - 건물과 기체 본체는 `renderOrder = 0`, X-RAY 실루엣은 `renderOrder = 10`으로 렌더링됩니다.
 */
export function attachXRaySilhouetteMeshes(
  root: THREE.Object3D,
  xrayMaterial: THREE.MeshBasicMaterial
): THREE.Mesh[] {
  const targetMeshes: THREE.Mesh[] = [];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (
      mesh.isMesh &&
      mesh.name !== 'XRaySilhouetteMesh' &&
      !mesh.userData.hasXRayChild &&
      !(mesh.material as THREE.Material).transparent
    ) {
      targetMeshes.push(mesh);
    }
  });

  const createdXRayMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < targetMeshes.length; i++) {
    const baseMesh = targetMeshes[i];
    baseMesh.userData.hasXRayChild = true;
    baseMesh.renderOrder = 0;

    const xrayMesh = new THREE.Mesh(baseMesh.geometry, xrayMaterial);
    xrayMesh.name = 'XRaySilhouetteMesh';
    xrayMesh.castShadow = false;
    xrayMesh.receiveShadow = false;
    xrayMesh.renderOrder = 10;
    xrayMesh.visible = false;
    baseMesh.add(xrayMesh);
    createdXRayMeshes.push(xrayMesh);
  }

  return createdXRayMeshes;
}

/**
 * Collects all attached `XRaySilhouetteMesh` instances under a hierarchy so visibility
 * can be toggled in O(N) without repeated tree traversal.
 */
export function collectXRaySilhouetteMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const result: THREE.Mesh[] = [];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && mesh.name === 'XRaySilhouetteMesh') {
      result.push(mesh);
    }
  });
  return result;
}

// =====================================================================================
// [Phase 13, 28, 95-A, 95-B] 메인 프레임 3단계 상체(Core) 모델링 빌더
// - `corporate`  : [Phase 95-A] 기업 진영 정밀 전술 디자인 (`CorporateMechModels.ts`)
// - `mercenary`  : [Phase 95-B] 용병 진영 야전 중공업 디자인 (`MercenaryMechModels.ts`)
// =====================================================================================
export function buildMainFrameCore(
  spec: MainFrameSpec,
  camo: CamoPalette = CAMO_PALETTES.desertTan,
  faction: FactionId = 'corporate'
): ProceduralModelResult {
  if (faction === 'mercenary') {
    return buildMercenaryMainFrameCore(spec, camo);
  }
  return buildCorporateMainFrameCore(spec, camo);
}

// =====================================================================================
// [Phase 13, 28, 95-A, 95-B] 메인 프레임 3단계 2족 보행 하체(Bipedal Chassis) 모델링 빌더
// - `corporate`  : [Phase 95-A] 기업 진영 정밀 전술 하체 (`CorporateMechModels.ts`)
// - `mercenary`  : [Phase 95-B] 용병 진영 야전 중공업 하체 (`MercenaryMechModels.ts`)
// =====================================================================================
export function buildMainFrameBipedalChassis(
  spec: MainFrameSpec,
  camo: CamoPalette = CAMO_PALETTES.desertTan,
  faction: FactionId = 'corporate'
): BipedalRigResult {
  if (faction === 'mercenary') {
    return buildMercenaryBipedalChassis(spec, camo);
  }
  return buildCorporateBipedalChassis(spec, camo);
}

// =====================================================================================
// [Phase 85] 전 기체 무기 3D 모델링 리메이크 (무기-본체 비율 엄격 제한 + 고밀도 메카니컬 디테일)
// - 원칙 3: 모든 무기는 장착된 메카 본체(상체+다리) 체급을 절대 초과하지 않도록 엄격히 설계됨.
//   * 리시버 폭: 0.44m ~ 0.56m (IMR-9 포드 0.62m) = 메카 상체 폭의 33~42% 이내
//   * 총기 전체 전장(포신 포함): 1.40m ~ 2.58m = 메카 전고(2.45m~2.95m)의 55~89% 이내
// - 공유 Geometry 캐싱(userData.shared = true)을 통해 8v8 대규모 교전 및 다수 웨이브 스폰 시에도
//   드로우콜·메모리 누수 없이 60fps를 유지.
// =====================================================================================
const _sharedWeaponGeometryCache = new Map<string, THREE.BufferGeometry>();

function getSharedWeaponGeo(
  key: string,
  factory: () => THREE.BufferGeometry
): THREE.BufferGeometry {
  let geo = _sharedWeaponGeometryCache.get(key);
  if (!geo) {
    geo = factory();
    geo.userData = { ...geo.userData, shared: true };
    _sharedWeaponGeometryCache.set(key, geo);
  }
  return geo;
}

export function buildProceduralWeapon(
  weaponType: WeaponType,
  armSpec: ArmSpec
): ProceduralModelResult {
  return buildRemadeProceduralWeapon(weaponType, armSpec);
}

/**
 * [Phase 85] Remade Precision Sniper Cannon Attachment (compat builder for special attachments).
 */
export function buildSniperRifleAttachment(
  side: 'left' | 'right'
): ProceduralModelResult {
  const group = new THREE.Group();
  group.name = `SurvivalSniperRifle_${side}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const primaryMaterials: THREE.MeshStandardMaterial[] = [];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [];
  const accentMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];

  const receiverMat = new THREE.MeshStandardMaterial({
    color: 0x1b2028,
    metalness: 0.88,
    roughness: 0.44,
  });
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.94,
    roughness: 0.32,
  });
  const shroudMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.72,
    roughness: 0.5,
  });
  const scopeLensMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 3.2,
    roughness: 0.18,
  });

  primaryMaterials.push(receiverMat);
  secondaryMaterials.push(shroudMat);
  accentMaterials.push(barrelMat);
  emissiveMaterials.push(scopeLensMat);
  materials.push(receiverMat, barrelMat, shroudMat, scopeLensMat);

  const addPart = (
    geoKey: string,
    factory: () => THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number
  ) => {
    const geo = getSharedWeaponGeo(geoKey, factory);
    if (!geometries.includes(geo)) geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
  };

  // Rear Recoil Counterweight Block
  addPart(
    'sniper_att_counterweight_v85',
    () => new THREE.BoxGeometry(0.36, 0.34, 0.32),
    shroudMat,
    0,
    0.06,
    -0.44
  );
  // Receiver Body
  addPart(
    'sniper_att_receiver_v85',
    () => new THREE.BoxGeometry(0.4, 0.38, 0.86),
    receiverMat,
    0,
    0.06,
    0.08
  );
  // Top Optical Scope + Cyan Glowing Lens
  addPart(
    'sniper_att_scope_tube_v85',
    () => {
      const g = new THREE.CylinderGeometry(0.072, 0.064, 0.64, 14);
      g.rotateX(Math.PI / 2);
      return g;
    },
    barrelMat,
    0,
    0.34,
    0.16
  );
  addPart(
    'sniper_att_scope_lens_v85',
    () => {
      const g = new THREE.CylinderGeometry(0.064, 0.064, 0.04, 14);
      g.rotateX(Math.PI / 2);
      return g;
    },
    scopeLensMat,
    0,
    0.34,
    0.49
  );
  // Long Slim Precision Barrel + Cooling Rings
  addPart(
    'sniper_att_barrel_v85',
    () => {
      const g = new THREE.CylinderGeometry(0.046, 0.064, 1.56, 14);
      g.rotateX(Math.PI / 2);
      return g;
    },
    barrelMat,
    0,
    0.08,
    1.22
  );
  for (const rz of [0.68, 0.92, 1.16, 1.4]) {
    addPart(
      'sniper_att_cool_ring_v85',
      () => {
        const g = new THREE.CylinderGeometry(0.076, 0.076, 0.05, 14);
        g.rotateX(Math.PI / 2);
        return g;
      },
      receiverMat,
      0,
      0.08,
      rz
    );
  }
  addPart(
    'sniper_att_brake_v85',
    () => new THREE.BoxGeometry(0.18, 0.14, 0.22),
    receiverMat,
    0,
    0.08,
    2.02
  );

  enableShadowsOnHierarchy(group);

  return {
    group,
    primaryMaterials,
    secondaryMaterials,
    accentMaterials,
    emissiveMaterials,
    geometries,
    materials,
    muzzleLocalY: 0.08,
    muzzleLocalZ: 2.12,
  };
}

/**
 * [Phase 85] Remade Compact Shoulder Orbital / Cluster Pod Attachment.
 */
export function buildOrbitalStrikePodAttachment(
  side: 'left' | 'right'
): ProceduralModelResult {
  const group = new THREE.Group();
  group.name = `OrbitalStrikePod_${side}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const primaryMaterials: THREE.MeshStandardMaterial[] = [];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [];
  const accentMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];

  const podArmorMat = new THREE.MeshStandardMaterial({
    color: 0x27272a,
    metalness: 0.85,
    roughness: 0.48,
  });
  const dishSteelMat = new THREE.MeshStandardMaterial({
    color: 0x52525b,
    metalness: 0.9,
    roughness: 0.35,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    metalness: 0.65,
    roughness: 0.5,
  });
  const beaconGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff3b3b,
    emissive: 0xef4444,
    emissiveIntensity: 3.8,
    roughness: 0.15,
  });

  primaryMaterials.push(podArmorMat);
  secondaryMaterials.push(dishSteelMat);
  accentMaterials.push(hazardMat);
  emissiveMaterials.push(beaconGlowMat);
  materials.push(podArmorMat, dishSteelMat, hazardMat, beaconGlowMat);

  const sign = side === 'left' ? -1 : 1;

  const baseBoxGeo = getSharedWeaponGeo(
    'orbital_pod_box_v85',
    () => new THREE.BoxGeometry(0.68, 0.62, 0.88)
  );
  const baseMesh = new THREE.Mesh(baseBoxGeo, podArmorMat);
  baseMesh.position.set(sign * 0.08, 0.2, -0.04);
  group.add(baseMesh);

  const cowlGeo = getSharedWeaponGeo(
    'orbital_pod_cowl_v85',
    () => new THREE.BoxGeometry(0.72, 0.16, 0.92)
  );
  const cowlMesh = new THREE.Mesh(cowlGeo, hazardMat);
  cowlMesh.position.set(sign * 0.08, 0.46, -0.04);
  group.add(cowlMesh);

  const dishBowlGeo = getSharedWeaponGeo('orbital_pod_dish_v85', () => {
    const g = new THREE.CylinderGeometry(0.46, 0.16, 0.2, 18);
    g.rotateX(0.38);
    return g;
  });
  const dishMesh = new THREE.Mesh(dishBowlGeo, dishSteelMat);
  dishMesh.position.set(sign * 0.1, 0.78, 0.0);
  group.add(dishMesh);

  const feedBeaconGeo = getSharedWeaponGeo(
    'orbital_pod_beacon_v85',
    () => new THREE.SphereGeometry(0.09, 12, 10)
  );
  const beaconMesh = new THREE.Mesh(feedBeaconGeo, beaconGlowMat);
  beaconMesh.position.set(sign * 0.1, 0.98, 0.08);
  group.add(beaconMesh);

  geometries.push(baseBoxGeo, cowlGeo, dishBowlGeo, feedBeaconGeo);

  enableShadowsOnHierarchy(group);

  return {
    group,
    primaryMaterials,
    secondaryMaterials,
    accentMaterials,
    emissiveMaterials,
    geometries,
    materials,
    muzzleLocalY: 0.2,
    muzzleLocalZ: 0.48,
  };
}
