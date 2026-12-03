/**
 * @file MercenaryMechModels.ts
 * @description [Phase 95-B Remake] Sculpted Heavy-Industry Military Mercenary Main Frame 3D Builders
 * (`STRIDER-X9`, `VANGUARD-M2`, `COLOSSUS-G0`).
 *
 * Design & Optimization Architecture:
 * - Zero tiny repeating square/X-mark ERA blocks. Every silhouette is sculpted from large beveled
 *   sloped armor plates (`ExtrudeGeometry` side/top/front profiles), multi-layered wedge chassis,
 *   tubular steel rollcages, thick exposed silver hydraulic pistons, overhanging shoulder shields,
 *   and heavy industrial exhaust stacks/chimneys.
 * - Full Camo Palette (`CamoPalette`) compatibility: per-instance matte military `primaryMat` &
 *   `accentMat` repaint cleanly when changing camouflage in the Hangar and flash cleanly on damage,
 *   while shared dark olive-charcoal sub-armor, weathered gunmetal joints, brushed silver pistons,
 *   soot-stained exhaust steel, and vivid glowing Amber/Orange Mercenary optical sensors preserve
 *   unmistakable Mercenary heavy-industry identity.
 * - 100% Shared Geometry & Static PBR Material Caching (`userData.shared = true`) for 60fps 8v8
 *   performance, Hangar preview, building-occluded X-Ray silhouettes, and leak-free `cleanupBattleScene()`.
 * - Preserves 100% parity with Phase 85-Fix arm mount sockets (`leftArmOffset` / `rightArmOffset`),
 *   weapon scales (`1.0x / 1.15x / 1.30x`), bipedal leg joint pivots, and `thrusterNozzlePositions`.
 */

import * as THREE from 'three';
import { MainFrameSpec, CamoPalette } from '../../config/MechConfig';
import {
  ProceduralModelResult,
  BipedalRigResult,
  FactionCamoMaterialBundle,
  getSharedFactionCamoMaterials,
  collectCamoSlotMeshes,
  enableShadowsOnHierarchy,
} from './MechModelShared';

// =====================================================================================
// Shared Geometry & Static Mercenary PBR Material Cache (Zero Duplicate GPU Allocations)
// =====================================================================================

const _sharedMercGeoCache = new Map<string, THREE.BufferGeometry>();

function getSharedMercGeo(
  key: string,
  factory: () => THREE.BufferGeometry
): THREE.BufferGeometry {
  let geo = _sharedMercGeoCache.get(key);
  if (!geo) {
    geo = factory();
    geo.userData = { ...geo.userData, shared: true };
    _sharedMercGeoCache.set(key, geo);
  }
  return geo;
}

/**
 * Extrudes a 2D side-view silhouette polygon defined in `(z, y)` coordinates across `widthX`,
 * centered on `X = 0` so `+Z` is forward and `+Y` is up. Ideal for sloped noses, wedge chests,
 * faceted tank-turret torsos, and overhanging shoulder cowlings.
 */
function getSharedMercSideProfile(
  key: string,
  ptsZY: readonly [number, number][],
  widthX: number,
  bevelSize = 0.032,
  bevelThickness = 0.032
): THREE.BufferGeometry {
  return getSharedMercGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(ptsZY[0][0], ptsZY[0][1]);
    for (let i = 1; i < ptsZY.length; i++) {
      shape.lineTo(ptsZY[i][0], ptsZY[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      steps: 1,
      depth: widthX,
      bevelEnabled: bevelSize > 0,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -widthX * 0.5);
    // Maps (x_shape=z, y_shape=y, z_ext=x) -> (-z_ext, y_shape, +x_shape)
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  });
}

/**
 * Extrudes a 2D top-down footprint polygon defined in `(x, z)` coordinates across `heightY`,
 * centered on `Y = 0` so `X` is width and `+Z` is forward. Ideal for wide polygonal tank turrets,
 * flared bulkhead decks, and heavy stabilizer feet.
 */
function getSharedMercTopProfile(
  key: string,
  ptsXZ: readonly [number, number][],
  heightY: number,
  bevelSize = 0.03,
  bevelThickness = 0.03
): THREE.BufferGeometry {
  return getSharedMercGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(ptsXZ[0][0], ptsXZ[0][1]);
    for (let i = 1; i < ptsXZ.length; i++) {
      shape.lineTo(ptsXZ[i][0], ptsXZ[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      steps: 1,
      depth: heightY,
      bevelEnabled: bevelSize > 0,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -heightY * 0.5);
    // Maps (x_shape=x, y_shape=z, z_ext=y) -> (x_shape, -z_ext, y_shape)
    geo.rotateX(Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  });
}

/**
 * Extrudes a 2D front-view polygon defined in `(x, y)` coordinates across `depthZ`,
 * centered on `Z = 0`. Ideal for angular shields, sloped armor plates, and knee guards.
 */
function getSharedMercFrontProfile(
  key: string,
  ptsXY: readonly [number, number][],
  depthZ: number,
  bevelSize = 0.028,
  bevelThickness = 0.028
): THREE.BufferGeometry {
  return getSharedMercGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(ptsXY[0][0], ptsXY[0][1]);
    for (let i = 1; i < ptsXY.length; i++) {
      shape.lineTo(ptsXY[i][0], ptsXY[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      steps: 1,
      depth: depthZ,
      bevelEnabled: bevelSize > 0,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -depthZ * 0.5);
    geo.computeVertexNormals();
    return geo;
  });
}

function getSharedMercFrustum(
  key: string,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  scaleX = 1.0,
  scaleZ = 1.0
): THREE.BufferGeometry {
  return getSharedMercGeo(key, () => {
    const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 4);
    geo.rotateY(Math.PI / 4);
    if (scaleX !== 1.0 || scaleZ !== 1.0) {
      geo.scale(scaleX, 1.0, scaleZ);
    }
    geo.computeVertexNormals();
    return geo;
  });
}

function createSharedMercMat(
  params: THREE.MeshStandardMaterialParameters
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.userData = { ...mat.userData, shared: true };
  return mat;
}

// [Phase 96 Req 1] Primary, Secondary & Accent armor materials are dynamically resolved via
// `getSharedFactionCamoMaterials('mercenary', camo)` keyed by `mercenary_${camo.id}`.
// Charcoal rollcages/bumpers, weathered gunmetal, exhaust steel, silver pistons, and Amber/Orange sensors remain shared below.

/** Heavy Dark Charcoal Steel — rollcages, ramming bumpers, visor housings, radiator grilles, boot soles */
const SHARED_MERC_CHARCOAL_MAT = createSharedMercMat({
  color: 0x22262b,
  metalness: 0.48,
  roughness: 0.66,
});

/** Weathered Exposed Gunmetal — structural skeleton, rotary knee/shoulder hubs, hydraulic sleeves */
const SHARED_MERC_GUNMETAL_MAT = createSharedMercMat({
  color: 0x4d504c,
  metalness: 0.78,
  roughness: 0.44,
});

/** Heat-Darkened Industrial Exhaust Steel — exhaust chimneys, muffler stacks, thruster shrouds */
const SHARED_MERC_EXHAUST_MAT = createSharedMercMat({
  color: 0x2e2824,
  metalness: 0.84,
  roughness: 0.52,
});

/** Deep Soot Interior Bore — hollow exhaust openings, intake recesses, thruster throats */
const SHARED_MERC_SOOT_BORE_MAT = createSharedMercMat({
  color: 0x090a0c,
  metalness: 0.18,
  roughness: 0.94,
});

/** Brushed Silver Hydraulic Steel — exposed hydraulic piston rods & structural linkage shafts */
const SHARED_MERC_PISTON_MAT = createSharedMercMat({
  color: 0xc2ccd6,
  metalness: 0.92,
  roughness: 0.22,
});

/** Vivid Glowing Amber/Orange — signature Mercenary optical sensors & recessed visors */
const SHARED_MERC_AMBER_OPTIC_MAT = createSharedMercMat({
  color: 0xff9a2e,
  emissive: 0xff6a00,
  emissiveIntensity: 2.7,
  metalness: 0.14,
  roughness: 0.12,
});

/** Intense Red-Orange Optical Slit — Mercenary assault secondary optics & Colossus turret slit */
const SHARED_MERC_RED_ORANGE_OPTIC_MAT = createSharedMercMat({
  color: 0xff521c,
  emissive: 0xff3608,
  emissiveIntensity: 2.8,
  metalness: 0.14,
  roughness: 0.12,
});

// =====================================================================================
// Shared Heavy-Industry Structural Helpers (Hydraulics, Thrusters, Exhausts, Shoulders)
// =====================================================================================

/**
 * Appends an exposed heavy-duty hydraulic cylinder (gunmetal barrel + gleaming silver piston + clevis collars).
 */
function appendMercHydraulicCylinder(
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  radius: number,
  length: number,
  rotX = 0,
  rotZ = 0
): void {
  const cylGroup = new THREE.Group();
  cylGroup.position.set(x, y, z);
  cylGroup.rotation.set(rotX, 0, rotZ);

  const unitSleeveGeo = getSharedMercGeo(
    'm95r_hyd_sleeve',
    () => new THREE.CylinderGeometry(1.0, 1.0, 0.54, 10)
  );
  const unitRodGeo = getSharedMercGeo(
    'm95r_hyd_rod',
    () => new THREE.CylinderGeometry(0.64, 0.64, 0.98, 10)
  );
  const unitCollarGeo = getSharedMercGeo(
    'm95r_hyd_collar',
    () => new THREE.CylinderGeometry(1.26, 1.26, 0.085, 10)
  );

  const sleeve = new THREE.Mesh(unitSleeveGeo, SHARED_MERC_GUNMETAL_MAT);
  sleeve.scale.set(radius, length, radius);
  sleeve.position.y = length * 0.18;
  cylGroup.add(sleeve);

  const rod = new THREE.Mesh(unitRodGeo, SHARED_MERC_PISTON_MAT);
  rod.scale.set(radius, length, radius);
  rod.position.y = -length * 0.03;
  cylGroup.add(rod);

  const topCollar = new THREE.Mesh(unitCollarGeo, SHARED_MERC_CHARCOAL_MAT);
  topCollar.scale.set(radius, length, radius);
  topCollar.position.y = length * 0.43;
  cylGroup.add(topCollar);

  const midCollar = new THREE.Mesh(unitCollarGeo, SHARED_MERC_CHARCOAL_MAT);
  midCollar.scale.set(radius, length, radius);
  midCollar.position.y = -length * 0.1;
  cylGroup.add(midCollar);

  parent.add(cylGroup);
}

/**
 * Appends an industrial thruster nozzle (soot steel shroud + dark recessed bore + glowing amber throat)
 * and returns the exact orifice exit position in parent local space.
 */
function appendMercThrusterNozzle(
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  outerRadius: number,
  length: number,
  pitchX: number,
  nozzleGlowMat: THREE.MeshStandardMaterial,
  angular = false
): THREE.Vector3 {
  const nozzleGroup = new THREE.Group();
  nozzleGroup.position.set(x, y, z);
  nozzleGroup.rotation.x = pitchX;

  const bellGeo = angular
    ? getSharedMercGeo('m95r_noz_bell_ang', () => {
        const g = new THREE.CylinderGeometry(0.76, 1.0, 1.0, 4);
        g.rotateY(Math.PI / 4);
        g.rotateX(Math.PI / 2);
        return g;
      })
    : getSharedMercGeo('m95r_noz_bell_rnd', () => {
        const g = new THREE.CylinderGeometry(0.78, 1.0, 1.0, 14);
        g.rotateX(Math.PI / 2);
        return g;
      });

  const boreGeo = getSharedMercGeo('m95r_noz_bore', () => {
    const g = new THREE.CylinderGeometry(0.74, 0.58, 0.46, 12);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -0.32);
    return g;
  });

  const glowGeo = getSharedMercGeo('m95r_noz_glow', () => {
    const g = new THREE.CylinderGeometry(0.5, 0.5, 0.08, 12);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -0.46);
    return g;
  });

  const bell = new THREE.Mesh(bellGeo, SHARED_MERC_EXHAUST_MAT);
  bell.scale.set(outerRadius, outerRadius, length);
  nozzleGroup.add(bell);

  const bore = new THREE.Mesh(boreGeo, SHARED_MERC_SOOT_BORE_MAT);
  bore.scale.set(outerRadius, outerRadius, length);
  nozzleGroup.add(bore);

  const glow = new THREE.Mesh(glowGeo, nozzleGlowMat);
  glow.scale.set(outerRadius, outerRadius, length);
  nozzleGroup.add(glow);

  parent.add(nozzleGroup);

  return new THREE.Vector3(
    x,
    y - Math.sin(pitchX) * (length * 0.5),
    z - Math.cos(pitchX) * (length * 0.5)
  );
}

/**
 * Shared heavy-industry mechanical shoulder coupling matching `leftArmOffset` / `rightArmOffset`
 * and Phase 85-Fix weapon scales (`1.0x / 1.15x / 1.30x`) with zero clipping.
 */
function appendMercShoulderJoints(
  group: THREE.Group,
  halfSpanX: number,
  jointScale = 1.0
): void {
  const innerBracketGeo = getSharedMercGeo(
    'm95r_sj_inner',
    () => new THREE.BoxGeometry(0.32, 0.54, 0.76)
  );
  const axleGeo = getSharedMercGeo('m95r_sj_axle', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.22, 0.68, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const gearHubGeo = getSharedMercGeo('m95r_sj_hub', () => {
    const g = new THREE.CylinderGeometry(0.31, 0.31, 0.16, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const outerYokeGeo = getSharedMercGeo(
    'm95r_sj_yoke',
    () => new THREE.BoxGeometry(0.18, 0.6, 0.64)
  );
  const jawGeo = getSharedMercGeo(
    'm95r_sj_jaw',
    () => new THREE.BoxGeometry(0.34, 0.11, 0.56)
  );
  const strutGeo = getSharedMercGeo(
    'm95r_sj_strut',
    () => new THREE.CylinderGeometry(0.055, 0.055, 0.54, 8)
  );

  for (let sign = -1; sign <= 1; sign += 2) {
    const jointGroup = new THREE.Group();
    jointGroup.name = `MercShoulderJoint_${sign < 0 ? 'Left' : 'Right'}`;
    jointGroup.position.set(sign * halfSpanX, 0.08, -0.08);
    jointGroup.scale.setScalar(jointScale);

    jointGroup.add(new THREE.Mesh(innerBracketGeo, SHARED_MERC_GUNMETAL_MAT));

    const axleMesh = new THREE.Mesh(axleGeo, SHARED_MERC_CHARCOAL_MAT);
    axleMesh.position.set(sign * 0.306, 0, 0);
    jointGroup.add(axleMesh);

    const gearHub = new THREE.Mesh(gearHubGeo, SHARED_MERC_GUNMETAL_MAT);
    gearHub.position.set(sign * 0.28, 0, 0);
    jointGroup.add(gearHub);

    const outerYoke = new THREE.Mesh(outerYokeGeo, SHARED_MERC_CHARCOAL_MAT);
    outerYoke.position.set(sign * 0.56, 0, 0);
    jointGroup.add(outerYoke);

    for (let j = -1; j <= 1; j += 2) {
      const jaw = new THREE.Mesh(jawGeo, SHARED_MERC_GUNMETAL_MAT);
      jaw.position.set(sign * 0.68, j * 0.24, 0);
      jointGroup.add(jaw);
    }

    for (let s = -1; s <= 1; s += 2) {
      const strut = new THREE.Mesh(strutGeo, SHARED_MERC_PISTON_MAT);
      strut.position.set(sign * 0.32, 0.25, s * 0.21);
      strut.rotation.z = sign * 1.15;
      jointGroup.add(strut);
    }

    group.add(jointGroup);
  }
}

// =====================================================================================
// [Phase 95-B Remake] MERCENARY MAINFRAME CORES (3 Distinct Heavy-Industry Silhouettes)
// =====================================================================================

export function buildMercenaryMainFrameCore(
  spec: MainFrameSpec,
  camo: CamoPalette
): ProceduralModelResult {
  const group = new THREE.Group();
  group.name = `MercenaryCore_${spec.id}`;

  // [Phase 96 Req 1] Shared `${faction}_${camoId}` PBR camo material bundle (`userData.shared = true`)
  const camoMats = getSharedFactionCamoMaterials('mercenary', camo);
  const reactorGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff8c1a,
    emissive: 0xff5a00,
    emissiveIntensity: 2.4,
    metalness: 0.16,
    roughness: 0.16,
  });

  const primaryMaterials: THREE.MeshStandardMaterial[] = [camoMats.primary];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [camoMats.secondary];
  const accentMaterials: THREE.MeshStandardMaterial[] = [camoMats.accent];
  const visorMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [reactorGlowMat];
  const materials: THREE.Material[] = [reactorGlowMat];
  // 100% of geometries are shared with `userData.shared = true`
  const geometries: THREE.BufferGeometry[] = [];

  if (spec.id === 'lightweight') {
    buildMercLightweightCore(group, camoMats, reactorGlowMat);
  } else if (spec.id === 'heavyweight') {
    buildMercHeavyweightCore(group, camoMats, reactorGlowMat);
  } else {
    buildMercBalancedCore(group, camoMats, reactorGlowMat);
  }

  enableShadowsOnHierarchy(group);
  const camoSlots = collectCamoSlotMeshes(group, camoMats);

  return {
    group,
    primaryMaterials,
    secondaryMaterials,
    accentMaterials,
    visorMaterials,
    emissiveMaterials,
    geometries,
    materials,
    faction: 'mercenary',
    ...camoSlots,
  };
}

/**
 * [Phase 95-B Remake Req 1] STRIDER-X9 (Mercenary Lightweight — 야전 강습 정찰형):
 * - Forward-raked sculpted sloped cockpit nose (single bold polygonal hull profile)
 * - Narrow, sharp glowing Amber/Orange dual optical sensors tucked beneath brow hood
 * - Upper tubular metal rollcage frame protecting cockpit crown + offset whip antenna
 * - Asymmetric shoulders: LEFT angled sloped Shoulder Shield + RIGHT compact Auxiliary Sensor Pod
 * - Dorsal twin cylindrical high-output exhaust boosters with retaining clamps & fuel feeds
 */
function buildMercLightweightCore(
  group: THREE.Group,
  camoMats: FactionCamoMaterialBundle,
  reactorGlowMat: THREE.MeshStandardMaterial
): void {
  // 1. Slim Exposed Gunmetal Spine & Waist Hydraulic Actuators
  const waistColGeo = getSharedMercGeo(
    'm95r_lt_waist',
    () => new THREE.CylinderGeometry(0.4, 0.32, 0.42, 12)
  );
  const waistCol = new THREE.Mesh(waistColGeo, SHARED_MERC_GUNMETAL_MAT);
  waistCol.position.set(0, -0.34, -0.04);
  group.add(waistCol);

  const waistRingGeo = getSharedMercGeo(
    'm95r_lt_wring',
    () => new THREE.CylinderGeometry(0.39, 0.44, 0.14, 12)
  );
  const waistRing = new THREE.Mesh(waistRingGeo, SHARED_MERC_CHARCOAL_MAT);
  waistRing.position.set(0, -0.49, -0.02);
  group.add(waistRing);

  for (let s = -1; s <= 1; s += 2) {
    appendMercHydraulicCylinder(group, s * 0.34, -0.24, 0.12, 0.045, 0.46, 0.12, s * -0.22);
  }

  // 2. Sculpted Forward-Sloped Assault Cockpit Nose (Side-Profile Beveled Extrusion)
  const mainHullGeo = getSharedMercSideProfile(
    'm95r_lt_hull',
    [
      [-0.68, -0.18],
      [-0.22, -0.3],
      [0.54, -0.24],
      [1.06, -0.02],
      [0.88, 0.22],
      [0.34, 0.5],
      [-0.46, 0.5],
      [-0.76, 0.26],
    ],
    0.84,
    0.036,
    0.036
  );
  group.add(new THREE.Mesh(mainHullGeo, camoMats.primary));

  // Tapered Upper Cockpit Canopy Spine Ridge (contrasting dark sub-armor)
  const canopyRidgeGeo = getSharedMercSideProfile(
    'm95r_lt_ridge',
    [
      [-0.56, 0.34],
      [0.38, 0.34],
      [0.92, 0.16],
      [0.54, 0.44],
      [0.2, 0.59],
      [-0.44, 0.58],
    ],
    0.46,
    0.024,
    0.024
  );
  group.add(new THREE.Mesh(canopyRidgeGeo, camoMats.secondary));

  // Swept Side Cheek Armor Fairings flanking the forward nose
  const cheekPlateGeo = getSharedMercSideProfile(
    'm95r_lt_cheek',
    [
      [-0.36, -0.18],
      [0.56, -0.16],
      [0.82, 0.04],
      [0.44, 0.28],
      [-0.28, 0.3],
    ],
    0.16,
    0.022,
    0.022
  );
  for (let s = -1; s <= 1; s += 2) {
    const cheek = new THREE.Mesh(cheekPlateGeo, camoMats.secondary);
    cheek.position.set(s * 0.48, 0.02, 0.02);
    cheek.rotation.y = s * -0.14;
    group.add(cheek);
  }

  // Forward Lower Chin Ram-Bumper & Intake Louver
  const chinSkidGeo = getSharedMercSideProfile(
    'm95r_lt_chin',
    [
      [0.14, -0.34],
      [0.72, -0.26],
      [0.96, -0.12],
      [0.58, -0.12],
      [0.18, -0.22],
    ],
    0.66,
    0.02,
    0.02
  );
  group.add(new THREE.Mesh(chinSkidGeo, SHARED_MERC_CHARCOAL_MAT));

  const noseStripeGeo = getSharedMercGeo(
    'm95r_lt_nstripe',
    () => new THREE.BoxGeometry(0.24, 0.045, 0.38)
  );
  const noseStripe = new THREE.Mesh(noseStripeGeo, camoMats.accent);
  noseStripe.position.set(0, 0.34, 0.68);
  noseStripe.rotation.x = 0.44;
  group.add(noseStripe);

  // 3. Narrow, Sharp Glowing Amber/Orange Dual Optical Sensors under Armored Visor Brow
  const visorRecessGeo = getSharedMercGeo(
    'm95r_lt_vrecess',
    () => new THREE.BoxGeometry(0.58, 0.16, 0.24)
  );
  const visorRecess = new THREE.Mesh(visorRecessGeo, SHARED_MERC_CHARCOAL_MAT);
  visorRecess.position.set(0, 0.44, 0.46);
  visorRecess.rotation.x = 0.24;
  group.add(visorRecess);

  const visorHoodGeo = getSharedMercSideProfile(
    'm95r_lt_vhood',
    [
      [0.12, 0.54],
      [0.64, 0.44],
      [0.68, 0.51],
      [0.24, 0.64],
    ],
    0.66,
    0.018,
    0.018
  );
  group.add(new THREE.Mesh(visorHoodGeo, camoMats.primary));

  // Dual Narrow Angled Sharp Amber/Orange Optical Slit Sensors
  const dualSensorSlitGeo = getSharedMercGeo(
    'm95r_lt_slit',
    () => new THREE.BoxGeometry(0.2, 0.048, 0.08)
  );
  for (let s = -1; s <= 1; s += 2) {
    const slit = new THREE.Mesh(
      dualSensorSlitGeo,
      s < 0 ? SHARED_MERC_AMBER_OPTIC_MAT : SHARED_MERC_RED_ORANGE_OPTIC_MAT
    );
    slit.position.set(s * 0.15, 0.44, 0.57);
    slit.rotation.y = s * 0.2;
    slit.rotation.z = s * -0.14;
    group.add(slit);
  }

  // 4. Upper Tubular Metal Rollcage (Protective Cockpit Frame Bars)
  const cageCrossGeo = getSharedMercGeo('m95r_lt_ccross', () => {
    const g = new THREE.CylinderGeometry(0.036, 0.036, 0.84, 8);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const cageRailGeo = getSharedMercGeo('m95r_lt_crail', () => {
    const g = new THREE.CylinderGeometry(0.036, 0.036, 0.92, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const cagePillarGeo = getSharedMercGeo(
    'm95r_lt_cpil',
    () => new THREE.CylinderGeometry(0.034, 0.034, 0.48, 8)
  );
  const cageJointGeo = getSharedMercGeo(
    'm95r_lt_cjnt',
    () => new THREE.BoxGeometry(0.08, 0.08, 0.08)
  );

  const frontBar = new THREE.Mesh(cageCrossGeo, SHARED_MERC_CHARCOAL_MAT);
  frontBar.position.set(0, 0.78, 0.42);
  group.add(frontBar);

  const rearBar = new THREE.Mesh(cageCrossGeo, SHARED_MERC_CHARCOAL_MAT);
  rearBar.position.set(0, 0.78, -0.44);
  group.add(rearBar);

  for (let s = -1; s <= 1; s += 2) {
    const rail = new THREE.Mesh(cageRailGeo, SHARED_MERC_CHARCOAL_MAT);
    rail.position.set(s * 0.42, 0.78, -0.01);
    group.add(rail);

    const fPil = new THREE.Mesh(cagePillarGeo, SHARED_MERC_CHARCOAL_MAT);
    fPil.position.set(s * 0.42, 0.56, 0.48);
    fPil.rotation.x = -0.24;
    group.add(fPil);

    const rPil = new THREE.Mesh(cagePillarGeo, SHARED_MERC_CHARCOAL_MAT);
    rPil.position.set(s * 0.42, 0.56, -0.48);
    rPil.rotation.x = 0.22;
    group.add(rPil);

    const jF = new THREE.Mesh(cageJointGeo, SHARED_MERC_GUNMETAL_MAT);
    jF.position.set(s * 0.42, 0.78, 0.42);
    group.add(jF);

    const jR = new THREE.Mesh(cageJointGeo, SHARED_MERC_GUNMETAL_MAT);
    jR.position.set(s * 0.42, 0.78, -0.44);
    group.add(jR);
  }

  // Offset Rear Recon Whip Antenna
  const whipGeo = getSharedMercGeo(
    'm95r_lt_whip',
    () => new THREE.CylinderGeometry(0.012, 0.024, 0.92, 6)
  );
  const whip = new THREE.Mesh(whipGeo, SHARED_MERC_PISTON_MAT);
  whip.position.set(0.42, 1.14, -0.48);
  whip.rotation.x = -0.24;
  whip.rotation.z = -0.14;
  group.add(whip);

  // 5. Asymmetric Shoulders (Cleanly inboard of |X| <= 1.28 for 100% weapon clearance):
  //    - LEFT (-X): Bold Angled Sloped Shoulder Shield (Sculpted faceted plate, zero tiny blocks!)
  //    - RIGHT (+X): Compact Auxiliary Recon Sensor Pod
  const leftShieldGroup = new THREE.Group();
  leftShieldGroup.position.set(-0.88, 0.34, 0.02);
  leftShieldGroup.rotation.z = 0.32;
  leftShieldGroup.rotation.y = -0.16;

  const shieldOuterGeo = getSharedMercFrontProfile(
    'm95r_lt_sh_out',
    [
      [-0.58, -0.42],
      [0.54, -0.34],
      [0.46, 0.48],
      [-0.12, 0.54],
      [-0.52, 0.32],
    ],
    0.15,
    0.03,
    0.03
  );
  const shieldOuter = new THREE.Mesh(shieldOuterGeo, camoMats.primary);
  shieldOuter.rotation.y = Math.PI / 2;
  leftShieldGroup.add(shieldOuter);

  // Layered chamfered upper shield ridge & charcoal backing strut
  const shieldRidgeGeo = getSharedMercGeo(
    'm95r_lt_sh_rdg',
    () => new THREE.BoxGeometry(0.16, 0.34, 0.96)
  );
  const shieldRidge = new THREE.Mesh(shieldRidgeGeo, camoMats.secondary);
  shieldRidge.position.set(-0.07, 0.12, 0);
  leftShieldGroup.add(shieldRidge);

  const shieldBackGeo = getSharedMercGeo(
    'm95r_lt_sh_bck',
    () => new THREE.BoxGeometry(0.14, 0.72, 0.84)
  );
  const shieldBack = new THREE.Mesh(shieldBackGeo, SHARED_MERC_CHARCOAL_MAT);
  shieldBack.position.set(0.11, -0.02, 0);
  leftShieldGroup.add(shieldBack);

  const shieldStripeGeo = getSharedMercGeo(
    'm95r_lt_sh_strp',
    () => new THREE.BoxGeometry(0.05, 0.1, 0.92)
  );
  const shieldStripe = new THREE.Mesh(shieldStripeGeo, camoMats.accent);
  shieldStripe.position.set(-0.11, -0.24, 0);
  leftShieldGroup.add(shieldStripe);
  group.add(leftShieldGroup);

  // RIGHT (+X): Compact Auxiliary Recon Sensor Pod
  const rightSensorGroup = new THREE.Group();
  rightSensorGroup.position.set(0.8, 0.46, 0.04);
  rightSensorGroup.rotation.z = -0.14;

  const podHullGeo = getSharedMercSideProfile(
    'm95r_lt_spod',
    [
      [-0.44, -0.18],
      [0.34, -0.16],
      [0.44, 0.02],
      [0.24, 0.24],
      [-0.36, 0.22],
    ],
    0.42,
    0.022,
    0.022
  );
  rightSensorGroup.add(new THREE.Mesh(podHullGeo, camoMats.secondary));

  const podCapGeo = getSharedMercGeo(
    'm95r_lt_spcap',
    () => new THREE.BoxGeometry(0.46, 0.08, 0.54)
  );
  const podCap = new THREE.Mesh(podCapGeo, camoMats.primary);
  podCap.position.set(0, 0.24, -0.04);
  rightSensorGroup.add(podCap);

  const podLensBezelGeo = getSharedMercGeo('m95r_lt_splensb', () => {
    const g = new THREE.CylinderGeometry(0.11, 0.12, 0.12, 12);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const podLensBezel = new THREE.Mesh(podLensBezelGeo, SHARED_MERC_CHARCOAL_MAT);
  podLensBezel.position.set(0, 0.03, 0.42);
  rightSensorGroup.add(podLensBezel);

  const podLensGeo = getSharedMercGeo('m95r_lt_splens', () => {
    const g = new THREE.CylinderGeometry(0.078, 0.078, 0.06, 12);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const podLens = new THREE.Mesh(podLensGeo, SHARED_MERC_AMBER_OPTIC_MAT);
  podLens.position.set(0, 0.03, 0.47);
  rightSensorGroup.add(podLens);

  const podLaserGeo = getSharedMercGeo('m95r_lt_slaser', () => {
    const g = new THREE.CylinderGeometry(0.04, 0.04, 0.32, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const podLaser = new THREE.Mesh(podLaserGeo, SHARED_MERC_GUNMETAL_MAT);
  podLaser.position.set(0.18, -0.06, 0.34);
  rightSensorGroup.add(podLaser);
  group.add(rightSensorGroup);

  // 6. Dorsal Twin Cylindrical High-Output Exhaust Boosters
  const boosterTankGeo = getSharedMercGeo('m95r_lt_btank', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.25, 1.06, 14);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const boosterDomeGeo = getSharedMercGeo(
    'm95r_lt_bdome',
    () => new THREE.SphereGeometry(0.22, 12, 8)
  );
  const boosterClampGeo = getSharedMercGeo('m95r_lt_bclamp', () => {
    const g = new THREE.CylinderGeometry(0.268, 0.268, 0.095, 14);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const boosterPipeGeo = getSharedMercGeo('m95r_lt_bpipe', () => {
    const g = new THREE.CylinderGeometry(0.038, 0.038, 0.66, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const boosterMountGeo = getSharedMercGeo(
    'm95r_lt_bmount',
    () => new THREE.BoxGeometry(0.24, 0.18, 0.44)
  );

  for (let sign = -1; sign <= 1; sign += 2) {
    const boosterGroup = new THREE.Group();
    boosterGroup.position.set(sign * 0.42, 0.3, -0.76);
    boosterGroup.rotation.y = sign * -0.18;
    boosterGroup.rotation.x = 0.24;

    boosterGroup.add(new THREE.Mesh(boosterTankGeo, SHARED_MERC_EXHAUST_MAT));

    const cap = new THREE.Mesh(boosterDomeGeo, camoMats.primary);
    cap.position.set(0, 0, 0.53);
    boosterGroup.add(cap);

    for (let cz = -1; cz <= 1; cz += 2) {
      const clamp = new THREE.Mesh(boosterClampGeo, SHARED_MERC_CHARCOAL_MAT);
      clamp.position.set(0, 0, cz * 0.24);
      boosterGroup.add(clamp);
    }

    const fuelLine = new THREE.Mesh(boosterPipeGeo, SHARED_MERC_PISTON_MAT);
    fuelLine.position.set(sign * -0.19, 0.17, 0.08);
    boosterGroup.add(fuelLine);

    const mount = new THREE.Mesh(boosterMountGeo, SHARED_MERC_GUNMETAL_MAT);
    mount.position.set(sign * -0.18, -0.06, 0.26);
    boosterGroup.add(mount);

    appendMercThrusterNozzle(boosterGroup, 0, 0, -0.66, 0.22, 0.36, 0, reactorGlowMat, false);
    group.add(boosterGroup);
  }

  appendMercShoulderJoints(group, 0.86, 0.88);
}

/**
 * [Phase 95-B Remake Req 2] VANGUARD-M2 (Mercenary Balanced — 전술 야전 돌격형):
 * - Sculpted Upper/Lower Angled Wedge Multi-Layer Chest (zero flat boxes, zero X-mark blocks!)
 * - Deeply recessed central armored visor bunker with glowing Orange/Amber slit
 * - Heavy lower frontal bumper crash-guard with gusset struts & hazard stripe
 * - Bold Overhang Shoulder Armor pauldrons + exposed curved side hydraulic pipes
 * - Dorsal angled Twin Muffler Exhaust Stacks + angular beveled Thruster Pack
 */
function buildMercBalancedCore(
  group: THREE.Group,
  camoMats: FactionCamoMaterialBundle,
  reactorGlowMat: THREE.MeshStandardMaterial
): void {
  // 1. Armored Industrial Waist Hub & Dual Hydraulic Pitch Actuators
  const waistRingGeo = getSharedMercGeo(
    'm95r_bl_wring',
    () => new THREE.CylinderGeometry(0.62, 0.68, 0.18, 16)
  );
  const waistRing = new THREE.Mesh(waistRingGeo, SHARED_MERC_CHARCOAL_MAT);
  waistRing.position.set(0, -0.48, 0);
  group.add(waistRing);

  const spineGeo = getSharedMercGeo(
    'm95r_bl_spine',
    () => new THREE.CylinderGeometry(0.46, 0.54, 0.38, 12)
  );
  const spine = new THREE.Mesh(spineGeo, SHARED_MERC_GUNMETAL_MAT);
  spine.position.set(0, -0.24, -0.02);
  group.add(spine);

  for (let s = -1; s <= 1; s += 2) {
    appendMercHydraulicCylinder(group, s * 0.48, -0.26, 0.14, 0.054, 0.46, 0.1, s * -0.16);
  }

  // 2. Sculpted Multi-Layer Upper/Lower Angled Wedge Chest Chassis
  // Inner dark armored core bulkhead
  const innerThoraxGeo = getSharedMercSideProfile(
    'm95r_bl_ithorax',
    [
      [-0.64, -0.22],
      [0.42, -0.24],
      [0.84, 0.08],
      [0.54, 0.56],
      [-0.58, 0.56],
      [-0.74, 0.18],
    ],
    1.28,
    0.032,
    0.032
  );
  group.add(new THREE.Mesh(innerThoraxGeo, camoMats.secondary));

  // Outer Sculpted Upper/Lower Sloped Wedge Glacis Prow (dramatic faceted nose!)
  const wedgeProwGeo = getSharedMercSideProfile(
    'm95r_bl_wedge',
    [
      [0.14, -0.24],
      [0.64, -0.16],
      [0.98, 0.14],
      [0.66, 0.52],
      [0.06, 0.62],
      [-0.22, 0.56],
      [-0.12, 0.1],
    ],
    1.04,
    0.034,
    0.034
  );
  group.add(new THREE.Mesh(wedgeProwGeo, camoMats.primary));

  // Angled Left & Right Layered Chest Cheek Armor Plates framing the wedge prow
  const chestCheekGeo = getSharedMercSideProfile(
    'm95r_bl_ccheek',
    [
      [-0.26, -0.14],
      [0.56, -0.08],
      [0.82, 0.16],
      [0.48, 0.48],
      [-0.24, 0.52],
    ],
    0.26,
    0.026,
    0.026
  );
  for (let s = -1; s <= 1; s += 2) {
    const cheek = new THREE.Mesh(chestCheekGeo, camoMats.primary);
    cheek.position.set(s * 0.58, 0.02, 0.02);
    cheek.rotation.y = s * -0.18;
    group.add(cheek);
  }

  // Heavy Lower Frontal Bumper Guard + Diagonal Steel Reinforcement Struts
  const frontBumperGeo = getSharedMercGeo(
    'm95r_bl_fbumper',
    () => new THREE.BoxGeometry(1.18, 0.15, 0.22)
  );
  const frontBumper = new THREE.Mesh(frontBumperGeo, SHARED_MERC_CHARCOAL_MAT);
  frontBumper.position.set(0, -0.14, 0.88);
  frontBumper.rotation.x = 0.22;
  group.add(frontBumper);

  const bumperToothGeo = getSharedMercGeo(
    'm95r_bl_btooth',
    () => new THREE.BoxGeometry(0.14, 0.26, 0.28)
  );
  for (let s = -1; s <= 1; s += 2) {
    const tooth = new THREE.Mesh(bumperToothGeo, SHARED_MERC_GUNMETAL_MAT);
    tooth.position.set(s * 0.42, -0.14, 0.8);
    tooth.rotation.x = 0.22;
    group.add(tooth);
  }

  const bumperAccentGeo = getSharedMercGeo(
    'm95r_bl_bacc',
    () => new THREE.BoxGeometry(0.48, 0.07, 0.05)
  );
  const bumperAccent = new THREE.Mesh(bumperAccentGeo, camoMats.accent);
  bumperAccent.position.set(0, -0.14, 0.99);
  group.add(bumperAccent);

  // 3. Deeply Recessed Central Armored Visor Bunker (Orange/Amber Glowing Slit)
  const visorBunkerGeo = getSharedMercSideProfile(
    'm95r_bl_vbunk',
    [
      [-0.26, 0.56],
      [0.54, 0.52],
      [0.58, 0.72],
      [0.24, 0.84],
      [-0.3, 0.8],
    ],
    0.72,
    0.024,
    0.024
  );
  group.add(new THREE.Mesh(visorBunkerGeo, camoMats.primary));

  const visorCavityGeo = getSharedMercGeo(
    'm95r_bl_vcav',
    () => new THREE.BoxGeometry(0.56, 0.15, 0.16)
  );
  const visorCavity = new THREE.Mesh(visorCavityGeo, SHARED_MERC_CHARCOAL_MAT);
  visorCavity.position.set(0, 0.65, 0.54);
  group.add(visorCavity);

  // Deeply recessed vivid Orange/Amber Visor Slit + Overhanging Armored Brow Lip
  const visorSlitGeo = getSharedMercGeo(
    'm95r_bl_vslit',
    () => new THREE.BoxGeometry(0.46, 0.068, 0.06)
  );
  const visorSlit = new THREE.Mesh(visorSlitGeo, SHARED_MERC_AMBER_OPTIC_MAT);
  visorSlit.position.set(0, 0.65, 0.6);
  group.add(visorSlit);

  const browLipGeo = getSharedMercGeo(
    'm95r_bl_blip',
    () => new THREE.BoxGeometry(0.68, 0.08, 0.24)
  );
  const browLip = new THREE.Mesh(browLipGeo, SHARED_MERC_CHARCOAL_MAT);
  browLip.position.set(0, 0.75, 0.56);
  browLip.rotation.x = 0.18;
  group.add(browLip);

  // Heavy Torso Chest Intake Vents (flanking upper glacis)
  const ventFrameGeo = getSharedMercGeo(
    'm95r_bl_vent',
    () => new THREE.BoxGeometry(0.24, 0.16, 0.14)
  );
  for (let s = -1; s <= 1; s += 2) {
    const vent = new THREE.Mesh(ventFrameGeo, SHARED_MERC_SOOT_BORE_MAT);
    vent.position.set(s * 0.38, 0.34, 0.78);
    vent.rotation.x = -0.42;
    group.add(vent);
  }

  // 4. Bold Angular Overhang Shoulder Armor + Exposed Side Hydraulic Pipes (Inside |X| <= 1.44)
  const overhangShellGeo = getSharedMercSideProfile(
    'm95r_bl_sh_ovr',
    [
      [-0.64, -0.18],
      [0.64, -0.14],
      [0.72, 0.12],
      [0.44, 0.42],
      [-0.48, 0.44],
      [-0.72, 0.16],
    ],
    0.44,
    0.032,
    0.032
  );
  const overhangTopCapGeo = getSharedMercGeo(
    'm95r_bl_sh_cap',
    () => new THREE.BoxGeometry(0.58, 0.11, 1.06)
  );
  const overhangLipGeo = getSharedMercGeo(
    'm95r_bl_sh_lip',
    () => new THREE.BoxGeometry(0.14, 0.34, 1.18)
  );
  const sidePipeGeo = getSharedMercGeo(
    'm95r_bl_spipe',
    () => new THREE.CylinderGeometry(0.048, 0.048, 0.78, 10)
  );
  const pipeClampGeo = getSharedMercGeo(
    'm95r_bl_pclamp',
    () => new THREE.CylinderGeometry(0.068, 0.068, 0.085, 10)
  );

  for (let sign = -1; sign <= 1; sign += 2) {
    const shGroup = new THREE.Group();
    shGroup.position.set(sign * 0.94, 0.34, 0.0);
    shGroup.rotation.z = sign * -0.2;

    shGroup.add(new THREE.Mesh(overhangShellGeo, camoMats.primary));

    const topCap = new THREE.Mesh(overhangTopCapGeo, camoMats.secondary);
    topCap.position.set(sign * 0.06, 0.42, 0);
    shGroup.add(topCap);

    // Outer Overhanging Sloped Armor Skirt Flange
    const outerLip = new THREE.Mesh(overhangLipGeo, SHARED_MERC_CHARCOAL_MAT);
    outerLip.position.set(sign * 0.28, -0.02, 0);
    outerLip.rotation.z = sign * 0.24;
    shGroup.add(outerLip);

    const shAccent = new THREE.Mesh(
      getSharedMercGeo('m95r_bl_shacc', () => new THREE.BoxGeometry(0.06, 0.08, 0.96)),
      camoMats.accent
    );
    shAccent.position.set(sign * 0.34, 0.16, 0);
    shGroup.add(shAccent);

    group.add(shGroup);

    // Exposed Gleaming Silver Side Hydraulic Pipes along lower torso flanks
    const pipeOuter = new THREE.Mesh(sidePipeGeo, SHARED_MERC_PISTON_MAT);
    pipeOuter.position.set(sign * 0.78, -0.06, 0.12);
    pipeOuter.rotation.x = 0.64;
    pipeOuter.rotation.z = sign * -0.18;
    group.add(pipeOuter);

    const pipeInner = new THREE.Mesh(sidePipeGeo, SHARED_MERC_GUNMETAL_MAT);
    pipeInner.position.set(sign * 0.74, -0.14, -0.18);
    pipeInner.rotation.x = 0.56;
    pipeInner.rotation.z = sign * -0.14;
    group.add(pipeInner);

    for (let k = -1; k <= 1; k += 2) {
      const clamp = new THREE.Mesh(pipeClampGeo, SHARED_MERC_CHARCOAL_MAT);
      clamp.position.set(sign * 0.78, -0.06 + k * 0.16, 0.12 + k * 0.16);
      clamp.rotation.x = 0.64;
      clamp.rotation.z = sign * -0.18;
      group.add(clamp);
    }
  }

  // 5. Dorsal Angled Twin Muffler Exhaust Stacks + Angular Beveled Thruster Pack
  const dorsalPackGeo = getSharedMercSideProfile(
    'm95r_bl_dpack',
    [
      [-1.08, -0.14],
      [-0.56, -0.22],
      [-0.54, 0.54],
      [-0.98, 0.56],
      [-1.18, 0.28],
    ],
    1.16,
    0.03,
    0.03
  );
  group.add(new THREE.Mesh(dorsalPackGeo, camoMats.secondary));

  const stackPipeGeo = getSharedMercGeo(
    'm95r_bl_stack',
    () => new THREE.CylinderGeometry(0.115, 0.135, 1.04, 12)
  );
  const mufflerDrumGeo = getSharedMercGeo(
    'm95r_bl_muff',
    () => new THREE.CylinderGeometry(0.17, 0.175, 0.52, 12)
  );
  const mufflerRingGeo = getSharedMercGeo(
    'm95r_bl_mring',
    () => new THREE.CylinderGeometry(0.19, 0.19, 0.06, 12)
  );
  const stackBoreGeo = getSharedMercGeo(
    'm95r_bl_sbore',
    () => new THREE.CylinderGeometry(0.092, 0.092, 0.12, 10)
  );

  for (let sign = -1; sign <= 1; sign += 2) {
    // Angled Twin Muffler Exhaust Stack rising diagonally behind shoulders
    const stackGroup = new THREE.Group();
    stackGroup.position.set(sign * 0.44, 0.78, -0.84);
    stackGroup.rotation.x = -0.28;
    stackGroup.rotation.z = sign * -0.14;

    stackGroup.add(new THREE.Mesh(stackPipeGeo, SHARED_MERC_EXHAUST_MAT));

    const muffler = new THREE.Mesh(mufflerDrumGeo, SHARED_MERC_CHARCOAL_MAT);
    muffler.position.set(0, -0.08, 0);
    stackGroup.add(muffler);

    for (let ry = -1; ry <= 1; ry += 2) {
      const ring = new THREE.Mesh(mufflerRingGeo, SHARED_MERC_GUNMETAL_MAT);
      ring.position.set(0, -0.08 + ry * 0.2, 0);
      stackGroup.add(ring);
    }

    const bore = new THREE.Mesh(stackBoreGeo, SHARED_MERC_SOOT_BORE_MAT);
    bore.position.set(0, 0.49, 0);
    stackGroup.add(bore);
    group.add(stackGroup);

    // Angular Beveled Thruster Nozzles embedded in Dorsal Pack
    appendMercThrusterNozzle(group, sign * 0.34, 0.02, -1.2, 0.21, 0.34, -0.18, reactorGlowMat, true);
  }

  appendMercShoulderJoints(group, 0.98, 0.96);
}

/**
 * [Phase 95-B Remake Req 3] COLOSSUS-G0 (Mercenary Heavyweight — 중장갑 공성 요새형):
 * - Wide, low-slung polygonal battle-tank turret upper hull (thick sloped frontal glacis +
 *   expanded lateral armored bulkheads + upper commander armor hatch + narrow Red-Orange slit)
 * - Massive heavy shield-like Side Armor Shields on both outer shoulders (cleanly clear of 1.30x arms!)
 * - Towering Twin Thick Industrial Exhaust Chimneys + Heavy-Duty Thruster Unit on dorsal bustle
 * - Zero tiny X-mark ERA bricks anywhere!
 */
function buildMercHeavyweightCore(
  group: THREE.Group,
  camoMats: FactionCamoMaterialBundle,
  reactorGlowMat: THREE.MeshStandardMaterial
): void {
  // 1. Massive Armored Turret Ring & Heavy Hydraulic Torso Stabilizers
  const turretRingGeo = getSharedMercGeo(
    'm95r_hv_tring',
    () => new THREE.CylinderGeometry(0.84, 0.92, 0.24, 16)
  );
  const turretRing = new THREE.Mesh(turretRingGeo, SHARED_MERC_CHARCOAL_MAT);
  turretRing.position.set(0, -0.46, 0);
  group.add(turretRing);

  const waistHubGeo = getSharedMercGeo(
    'm95r_hv_whub',
    () => new THREE.CylinderGeometry(0.68, 0.78, 0.36, 16)
  );
  const waistHub = new THREE.Mesh(waistHubGeo, SHARED_MERC_GUNMETAL_MAT);
  waistHub.position.set(0, -0.22, -0.02);
  group.add(waistHub);

  for (let s = -1; s <= 1; s += 2) {
    appendMercHydraulicCylinder(group, s * 0.64, -0.22, 0.22, 0.082, 0.46, 0.14, s * -0.16);
  }

  // 2. Wide, Low-Profile Battle-Tank Turret Polygonal Upper Hull (Top-Down + Side-Profile Sculpt)
  // Wide octagonal/polygonal tank turret main deck
  const turretDeckGeo = getSharedMercTopProfile(
    'm95r_hv_tdeck',
    [
      [-0.78, 0.96],
      [0.78, 0.96],
      [1.26, 0.36],
      [1.24, -0.58],
      [0.86, -0.96],
      [-0.86, -0.96],
      [-1.24, -0.58],
      [-1.26, 0.36],
    ],
    0.62,
    0.042,
    0.042
  );
  const turretDeck = new THREE.Mesh(turretDeckGeo, camoMats.primary);
  turretDeck.position.set(0, 0.18, 0.02);
  group.add(turretDeck);

  // Heavy Sloped Frontal Glacis & Lower Chin Wedge Armor (Side-Profile Extrusion)
  const frontGlacisGeo = getSharedMercSideProfile(
    'm95r_hv_glacis',
    [
      [0.24, -0.32],
      [0.88, -0.24],
      [1.22, 0.06],
      [0.86, 0.56],
      [-0.46, 0.64],
      [-0.86, 0.52],
      [-0.86, 0.18],
    ],
    1.28,
    0.04,
    0.04
  );
  group.add(new THREE.Mesh(frontGlacisGeo, camoMats.primary));

  // Heavy Welded Lower Chin Ramming Plate (Dark Charcoal Steel)
  const chinPlowGeo = getSharedMercSideProfile(
    'm95r_hv_cplow',
    [
      [0.44, -0.36],
      [1.06, -0.26],
      [1.26, -0.02],
      [0.98, 0.04],
      [0.52, -0.18],
    ],
    1.36,
    0.026,
    0.026
  );
  group.add(new THREE.Mesh(chinPlowGeo, SHARED_MERC_CHARCOAL_MAT));

  // Expanded Lateral Armored Bulkhead Sponsons (widening the siege hull)
  const sideBulkheadGeo = getSharedMercSideProfile(
    'm95r_hv_sbulk',
    [
      [-0.86, -0.18],
      [0.64, -0.16],
      [0.92, 0.12],
      [0.58, 0.52],
      [-0.78, 0.54],
      [-0.98, 0.24],
    ],
    0.34,
    0.03,
    0.03
  );
  for (let s = -1; s <= 1; s += 2) {
    const bulkhead = new THREE.Mesh(sideBulkheadGeo, camoMats.secondary);
    bulkhead.position.set(s * 0.96, 0.06, -0.04);
    bulkhead.rotation.y = s * -0.1;
    group.add(bulkhead);

    // Armored Frontal Cheek Deflector Slab with Accent Marking
    const cheekRibGeo = getSharedMercGeo(
      'm95r_hv_crib',
      () => new THREE.BoxGeometry(0.18, 0.42, 0.12)
    );
    const cheekRib = new THREE.Mesh(cheekRibGeo, SHARED_MERC_GUNMETAL_MAT);
    cheekRib.position.set(s * 0.56, 0.26, 1.06);
    cheekRib.rotation.x = -0.58;
    group.add(cheekRib);
  }

  const prowAccentGeo = getSharedMercGeo(
    'm95r_hv_pacc',
    () => new THREE.BoxGeometry(0.62, 0.09, 0.06)
  );
  const prowAccent = new THREE.Mesh(prowAccentGeo, camoMats.accent);
  prowAccent.position.set(0, -0.16, 1.2);
  prowAccent.rotation.x = 0.28;
  group.add(prowAccent);

  // 3. Upper Chest Armored Commander Hatch + Narrow Red-Orange Tank Observation Slit
  const hatchRingGeo = getSharedMercTopProfile(
    'm95r_hv_hatch',
    [
      [-0.48, 0.42],
      [0.48, 0.42],
      [0.62, 0.14],
      [0.56, -0.44],
      [-0.56, -0.44],
      [-0.62, 0.14],
    ],
    0.16,
    0.028,
    0.028
  );
  const hatchRing = new THREE.Mesh(hatchRingGeo, camoMats.secondary);
  hatchRing.position.set(0, 0.72, 0.06);
  group.add(hatchRing);

  // Heavy Hatch Lid & Welded Lift Bars
  const hatchLidGeo = getSharedMercGeo(
    'm95r_hv_hlid',
    () => new THREE.CylinderGeometry(0.32, 0.36, 0.08, 8)
  );
  const hatchLid = new THREE.Mesh(hatchLidGeo, SHARED_MERC_CHARCOAL_MAT);
  hatchLid.position.set(0, 0.83, -0.08);
  group.add(hatchLid);

  const hatchBarGeo = getSharedMercGeo('m95r_hv_hbar', () => {
    const g = new THREE.CylinderGeometry(0.032, 0.032, 0.62, 8);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const hatchBar = new THREE.Mesh(hatchBarGeo, SHARED_MERC_PISTON_MAT);
  hatchBar.position.set(0, 0.86, 0.28);
  group.add(hatchBar);

  // Deep Armored Periscope Slit Hood + Narrow Intense Red-Orange Observation Slit
  const slitHoodGeo = getSharedMercGeo(
    'm95r_hv_shood',
    () => new THREE.BoxGeometry(0.94, 0.22, 0.34)
  );
  const slitHood = new THREE.Mesh(slitHoodGeo, SHARED_MERC_CHARCOAL_MAT);
  slitHood.position.set(0, 0.56, 0.74);
  group.add(slitHood);

  const slitBrowGeo = getSharedMercGeo(
    'm95r_hv_sbrow',
    () => new THREE.BoxGeometry(1.04, 0.1, 0.42)
  );
  const slitBrow = new THREE.Mesh(slitBrowGeo, camoMats.primary);
  slitBrow.position.set(0, 0.68, 0.76);
  slitBrow.rotation.x = 0.14;
  group.add(slitBrow);

  const redSlitGeo = getSharedMercGeo(
    'm95r_hv_rslit',
    () => new THREE.BoxGeometry(0.74, 0.052, 0.06)
  );
  const redSlit = new THREE.Mesh(redSlitGeo, SHARED_MERC_RED_ORANGE_OPTIC_MAT);
  redSlit.position.set(0, 0.55, 0.91);
  group.add(redSlit);

  // 4. Massive Heavy Side Armor Shields on Both Outer Shoulders (Inside |X| <= 1.48, tall/wide fortress mass!)
  const heavyShieldGeo = getSharedMercFrontProfile(
    'm95r_hv_sshld',
    [
      [-0.78, -0.58],
      [0.78, -0.58],
      [0.9, -0.06],
      [0.64, 0.64],
      [-0.64, 0.64],
      [-0.9, -0.06],
    ],
    0.24,
    0.038,
    0.038
  );
  const shieldCorePanelGeo = getSharedMercFrontProfile(
    'm95r_hv_scpan',
    [
      [-0.56, -0.36],
      [0.56, -0.36],
      [0.64, 0.06],
      [0.44, 0.44],
      [-0.44, 0.44],
      [-0.64, 0.06],
    ],
    0.12,
    0.022,
    0.022
  );
  const shieldUpperDeflectorGeo = getSharedMercGeo(
    'm95r_hv_sudef',
    () => new THREE.BoxGeometry(0.42, 0.14, 1.38)
  );
  const shieldRibGeo = getSharedMercGeo(
    'm95r_hv_srib',
    () => new THREE.BoxGeometry(0.1, 0.98, 0.14)
  );

  for (let sign = -1; sign <= 1; sign += 2) {
    const shGroup = new THREE.Group();
    shGroup.position.set(sign * 1.24, 0.34, -0.02);
    shGroup.rotation.z = sign * -0.14;

    // Massive Outer Hexagonal Siege Shield Plate
    const shieldSlab = new THREE.Mesh(heavyShieldGeo, camoMats.primary);
    shieldSlab.rotation.y = Math.PI / 2;
    shGroup.add(shieldSlab);

    // Raised Layered Inner Armor Plate (Bold Structural Depth, Zero Tiny Blocks)
    const innerPanel = new THREE.Mesh(shieldCorePanelGeo, camoMats.secondary);
    innerPanel.rotation.y = Math.PI / 2;
    innerPanel.position.set(sign * 0.12, 0.04, 0);
    shGroup.add(innerPanel);

    // Sloped Upper Shoulder Deflector Hood Bridging Shield to Turret Deck
    const upperHood = new THREE.Mesh(shieldUpperDeflectorGeo, SHARED_MERC_CHARCOAL_MAT);
    upperHood.position.set(sign * -0.14, 0.64, 0);
    upperHood.rotation.z = sign * 0.34;
    shGroup.add(upperHood);

    // Twin Vertical Structural Girder Ribs & Heavy Hazard Stripe
    for (let rz = -1; rz <= 1; rz += 2) {
      const rib = new THREE.Mesh(shieldRibGeo, SHARED_MERC_GUNMETAL_MAT);
      rib.position.set(sign * 0.15, 0.0, rz * 0.42);
      shGroup.add(rib);
    }

    const shStripe = new THREE.Mesh(
      getSharedMercGeo('m95r_hv_shstr', () => new THREE.BoxGeometry(0.06, 0.12, 1.24)),
      camoMats.accent
    );
    shStripe.position.set(sign * 0.18, -0.36, 0);
    shGroup.add(shStripe);

    group.add(shGroup);
  }

  // 5. Dorsal Towering Heavy Exhaust Chimneys (2x) + Heavy-Duty Thruster Unit
  const heavyBustleGeo = getSharedMercSideProfile(
    'm95r_hv_bustle',
    [
      [-1.34, -0.22],
      [-0.72, -0.28],
      [-0.7, 0.62],
      [-1.24, 0.56],
      [-1.44, 0.24],
    ],
    1.52,
    0.036,
    0.036
  );
  group.add(new THREE.Mesh(heavyBustleGeo, camoMats.secondary));

  const chimneyPipeGeo = getSharedMercGeo(
    'm95r_hv_chim',
    () => new THREE.CylinderGeometry(0.165, 0.2, 1.48, 12)
  );
  const chimneyMufflerGeo = getSharedMercGeo(
    'm95r_hv_cmuf',
    () => new THREE.CylinderGeometry(0.24, 0.25, 0.68, 12)
  );
  const chimneyRimGeo = getSharedMercGeo(
    'm95r_hv_crim',
    () => new THREE.CylinderGeometry(0.21, 0.18, 0.13, 12)
  );
  const chimneyBoreGeo = getSharedMercGeo(
    'm95r_hv_cbore',
    () => new THREE.CylinderGeometry(0.135, 0.135, 0.14, 12)
  );
  const chimneyStrutGeo = getSharedMercGeo(
    'm95r_hv_cstr',
    () => new THREE.BoxGeometry(0.22, 0.12, 0.42)
  );

  for (let sign = -1; sign <= 1; sign += 2) {
    // Towering Heavy Industrial Exhaust Chimney
    const chimneyGroup = new THREE.Group();
    chimneyGroup.position.set(sign * 0.56, 0.96, -0.96);
    chimneyGroup.rotation.x = -0.18;
    chimneyGroup.rotation.z = sign * -0.08;

    chimneyGroup.add(new THREE.Mesh(chimneyPipeGeo, SHARED_MERC_EXHAUST_MAT));

    const muffler = new THREE.Mesh(chimneyMufflerGeo, SHARED_MERC_CHARCOAL_MAT);
    muffler.position.set(0, -0.18, 0);
    chimneyGroup.add(muffler);

    const rim = new THREE.Mesh(chimneyRimGeo, SHARED_MERC_GUNMETAL_MAT);
    rim.position.set(0, 0.72, 0);
    chimneyGroup.add(rim);

    const bore = new THREE.Mesh(chimneyBoreGeo, SHARED_MERC_SOOT_BORE_MAT);
    bore.position.set(0, 0.76, 0);
    chimneyGroup.add(bore);

    const strut = new THREE.Mesh(chimneyStrutGeo, SHARED_MERC_GUNMETAL_MAT);
    strut.position.set(0, -0.26, 0.22);
    chimneyGroup.add(strut);

    group.add(chimneyGroup);

    // Massive Heavy-Duty Angular Dorsal Thruster Unit
    appendMercThrusterNozzle(group, sign * 0.42, 0.02, -1.48, 0.29, 0.44, -0.14, reactorGlowMat, true);
  }

  // Center Auxiliary Boost Vent & Armored Radiator Grille
  const radGrilleGeo = getSharedMercGeo(
    'm95r_hv_rgrl',
    () => new THREE.BoxGeometry(0.56, 0.42, 0.12)
  );
  const radGrille = new THREE.Mesh(radGrilleGeo, SHARED_MERC_SOOT_BORE_MAT);
  radGrille.position.set(0, 0.28, -1.36);
  group.add(radGrille);

  appendMercShoulderJoints(group, 1.02, 0.98);
}

// =====================================================================================
// [Phase 95-B Remake] MERCENARY BIPEDAL CHASSIS (3-Tier Sculpted Heavy-Industry Legs)
// =====================================================================================

export function buildMercenaryBipedalChassis(
  spec: MainFrameSpec,
  camo: CamoPalette
): BipedalRigResult {
  const group = new THREE.Group();
  group.name = `MercenaryBipedalChassis_${spec.id}`;

  const camoMats = getSharedFactionCamoMaterials('mercenary', camo);
  const nozzleGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff8c1a,
    emissive: 0xff5a00,
    emissiveIntensity: 2.4,
    metalness: 0.16,
    roughness: 0.16,
  });

  const primaryMaterials: THREE.MeshStandardMaterial[] = [camoMats.primary];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [camoMats.secondary];
  const accentMaterials: THREE.MeshStandardMaterial[] = [camoMats.accent];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [nozzleGlowMat];
  const materials: THREE.Material[] = [nozzleGlowMat];
  const geometries: THREE.BufferGeometry[] = [];
  const thrusterNozzlePositions: THREE.Vector3[] = [];

  const leftHip = new THREE.Group();
  const rightHip = new THREE.Group();
  const leftKnee = new THREE.Group();
  const rightKnee = new THREE.Group();
  const leftFoot = new THREE.Group();
  const rightFoot = new THREE.Group();

  const legs = [
    { hip: leftHip, knee: leftKnee, foot: leftFoot, sign: -1 },
    { hip: rightHip, knee: rightKnee, foot: rightFoot, sign: 1 },
  ];

  if (spec.id === 'lightweight') {
    buildMercLightweightLegs(group, legs, thrusterNozzlePositions, camoMats, nozzleGlowMat);
  } else if (spec.id === 'heavyweight') {
    buildMercHeavyweightLegs(group, legs, thrusterNozzlePositions, camoMats, nozzleGlowMat);
  } else {
    buildMercBalancedLegs(group, legs, thrusterNozzlePositions, camoMats, nozzleGlowMat);
  }

  enableShadowsOnHierarchy(group);
  const camoSlots = collectCamoSlotMeshes(group, camoMats);

  return {
    group,
    leftHip,
    rightHip,
    leftKnee,
    rightKnee,
    leftFoot,
    rightFoot,
    thrusterNozzlePositions,
    primaryMaterials,
    secondaryMaterials,
    accentMaterials,
    emissiveMaterials,
    geometries,
    materials,
    faction: 'mercenary',
    ...camoSlots,
  };
}

/**
 * [Phase 95-B Remake Req 1] STRIDER-X9 Mercenary Slim Reverse-Joint Legs:
 * - Exposed silver hydraulic pistons on thighs & shins
 * - Sharp sculpted swept knee armor guards
 * - Agile dual-claw field recon boots flush on Y = 0
 */
function buildMercLightweightLegs(
  group: THREE.Group,
  legs: { hip: THREE.Group; knee: THREE.Group; foot: THREE.Group; sign: number }[],
  thrusterNozzlePositions: THREE.Vector3[],
  camoMats: FactionCamoMaterialBundle,
  nozzleGlowMat: THREE.MeshStandardMaterial
): void {
  const pelvisGeo = getSharedMercFrustum('m95r_lwl_pelv', 0.56, 0.44, 0.38, 1.15, 0.94);
  const pelvis = new THREE.Mesh(pelvisGeo, SHARED_MERC_GUNMETAL_MAT);
  pelvis.position.set(0, 1.34, 0);
  group.add(pelvis);

  const axleGeo = getSharedMercGeo('m95r_lwl_axle', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.14, 1.36, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const axle = new THREE.Mesh(axleGeo, SHARED_MERC_PISTON_MAT);
  axle.position.set(0, 1.32, 0);
  group.add(axle);

  // Forward-raked sculpted recon groin fairing
  const groinGeo = getSharedMercSideProfile(
    'm95r_lwl_groin',
    [
      [-0.1, -0.26],
      [0.24, -0.22],
      [0.44, 0.04],
      [0.26, 0.24],
      [-0.08, 0.2],
    ],
    0.44,
    0.022,
    0.022
  );
  const groin = new THREE.Mesh(groinGeo, camoMats.primary);
  groin.position.set(0, 1.24, 0.22);
  group.add(groin);

  const rearPodGeo = getSharedMercFrustum('m95r_lwl_rpod', 0.44, 0.54, 0.34, 1.16, 0.68);
  const rearPod = new THREE.Mesh(rearPodGeo, camoMats.secondary);
  rearPod.rotation.x = -Math.PI / 2;
  rearPod.position.set(0, 1.34, -0.44);
  group.add(rearPod);

  for (let s = -1; s <= 1; s += 2) {
    thrusterNozzlePositions.push(
      appendMercThrusterNozzle(group, s * 0.26, 1.33, -0.64, 0.16, 0.32, -0.08, nozzleGlowMat, false)
    );
  }

  legs[0].hip.position.set(-0.66, 1.32, 0);
  legs[1].hip.position.set(0.66, 1.32, 0);
  group.add(legs[0].hip, legs[1].hip);

  const hipDrumGeo = getSharedMercGeo('m95r_lwl_hdrum', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const hipCapGeo = getSharedMercGeo('m95r_lwl_hcap', () => {
    const g = new THREE.CylinderGeometry(0.11, 0.11, 0.34, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const femurGeo = getSharedMercGeo('m95r_lwl_femur', () => {
    const g = new THREE.CylinderGeometry(0.13, 0.11, 0.72, 12);
    g.translate(0, -0.35, 0);
    return g;
  });
  const thighCowlGeo = getSharedMercSideProfile(
    'm95r_lwl_tcowl',
    [
      [-0.18, -0.62],
      [0.18, -0.58],
      [0.28, -0.14],
      [0.16, 0.08],
      [-0.18, 0.04],
    ],
    0.34,
    0.022,
    0.022
  );
  const kneeHubGeo = getSharedMercGeo('m95r_lwl_khub', () => {
    const g = new THREE.CylinderGeometry(0.2, 0.2, 0.34, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeCapGeo = getSharedMercGeo('m95r_lwl_kcap', () => {
    const g = new THREE.CylinderGeometry(0.1, 0.1, 0.38, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  // Sharp Swept Angular Recon Knee Armor Guard
  const kneeBladeGeo = getSharedMercSideProfile(
    'm95r_lwl_kblade',
    [
      [0.08, -0.18],
      [0.34, -0.02],
      [0.44, 0.22],
      [0.2, 0.32],
      [0.06, 0.12],
    ],
    0.32,
    0.02,
    0.02
  );
  const shinRodGeo = getSharedMercGeo('m95r_lwl_srod', () => {
    const g = new THREE.CylinderGeometry(0.115, 0.095, 0.84, 12);
    g.translate(0, -0.4, 0);
    return g;
  });
  const shinCowlGeo = getSharedMercSideProfile(
    'm95r_lwl_scowl',
    [
      [-0.1, -0.74],
      [0.2, -0.68],
      [0.28, -0.12],
      [0.1, 0.02],
      [-0.12, -0.12],
    ],
    0.3,
    0.02,
    0.02
  );
  const ankleDrumGeo = getSharedMercGeo('m95r_lwl_adrum', () => {
    const g = new THREE.CylinderGeometry(0.15, 0.15, 0.34, 12);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 0.16, 0);
    return g;
  });
  const ankleGuardGeo = getSharedMercSideProfile(
    'm95r_lwl_agrd',
    [
      [-0.04, 0.12],
      [0.26, 0.1],
      [0.2, 0.34],
      [-0.06, 0.28],
    ],
    0.36,
    0.018,
    0.018
  );
  const footSoleGeo = getSharedMercGeo(
    'm95r_lwl_sole',
    () => new THREE.BoxGeometry(0.42, 0.14, 0.68)
  );
  const clawToeGeo = getSharedMercFrustum('m95r_lwl_toe', 0.08, 0.14, 0.42, 0.9, 0.74);
  const rearSpurGeo = getSharedMercFrustum('m95r_lwl_heel', 0.08, 0.15, 0.38, 0.92, 0.78);

  legs.forEach(({ hip, knee, foot, sign }) => {
    hip.add(
      new THREE.Mesh(hipDrumGeo, SHARED_MERC_GUNMETAL_MAT),
      new THREE.Mesh(hipCapGeo, SHARED_MERC_PISTON_MAT)
    );

    const thighContainer = new THREE.Group();
    thighContainer.rotation.x = -0.56;
    thighContainer.add(
      new THREE.Mesh(femurGeo, SHARED_MERC_CHARCOAL_MAT),
      new THREE.Mesh(thighCowlGeo, camoMats.primary)
    );

    // Prominent Exposed Silver Hydraulic Pistons on Thigh
    appendMercHydraulicCylinder(thighContainer, sign * 0.21, -0.35, -0.12, 0.052, 0.64);
    appendMercHydraulicCylinder(thighContainer, sign * -0.15, -0.36, 0.15, 0.042, 0.56);
    hip.add(thighContainer);

    knee.position.set(0, -0.7, 0);
    thighContainer.add(knee);
    knee.add(
      new THREE.Mesh(kneeHubGeo, SHARED_MERC_GUNMETAL_MAT),
      new THREE.Mesh(kneeCapGeo, SHARED_MERC_PISTON_MAT),
      new THREE.Mesh(kneeBladeGeo, camoMats.secondary)
    );

    const shinContainer = new THREE.Group();
    shinContainer.rotation.x = 1.04;
    shinContainer.add(
      new THREE.Mesh(shinRodGeo, SHARED_MERC_CHARCOAL_MAT),
      new THREE.Mesh(shinCowlGeo, camoMats.primary)
    );

    // Exposed Silver Rear Shin Hydraulic Piston
    appendMercHydraulicCylinder(shinContainer, sign * 0.15, -0.42, -0.15, 0.052, 0.72);
    appendMercThrusterNozzle(shinContainer, 0, -0.24, -0.22, 0.11, 0.24, -0.38, nozzleGlowMat, false);
    knee.add(shinContainer);

    foot.position.set(0, -0.82, 0);
    foot.rotation.x = -0.48;
    foot.add(
      new THREE.Mesh(ankleDrumGeo, SHARED_MERC_GUNMETAL_MAT),
      new THREE.Mesh(ankleGuardGeo, camoMats.secondary)
    );

    const ankleAccent = new THREE.Mesh(
      getSharedMercGeo('m95r_lwl_aacc', () => new THREE.BoxGeometry(0.24, 0.05, 0.06)),
      camoMats.accent
    );
    ankleAccent.position.set(0, 0.24, 0.25);
    foot.add(ankleAccent);

    const sole = new THREE.Mesh(footSoleGeo, SHARED_MERC_CHARCOAL_MAT);
    sole.position.set(0, 0.07, 0.08);
    foot.add(sole);

    for (let tx = -1; tx <= 1; tx += 2) {
      const toe = new THREE.Mesh(clawToeGeo, camoMats.primary);
      toe.rotation.x = Math.PI / 2;
      toe.position.set(tx * 0.14, 0.07, 0.44);
      foot.add(toe);
    }

    const heel = new THREE.Mesh(rearSpurGeo, SHARED_MERC_GUNMETAL_MAT);
    heel.rotation.x = -Math.PI / 2;
    heel.position.set(0, 0.06, -0.38);
    foot.add(heel);

    shinContainer.add(foot);
  });
}

/**
 * [Phase 95-B Remake Req 2] VANGUARD-M2 Mercenary Tactical Balanced Legs:
 * - Bold sculpted sloped thigh armor plates + angular hip side skirts
 * - Exposed circular rotary knee joint hubs (gunmetal drum + bearing ring + silver steel axle)
 * - Sloped frontal protective ankle skirt armor overhanging rugged combat boots flush on Y = 0
 * - Zero tiny X-mark ERA blocks!
 */
function buildMercBalancedLegs(
  group: THREE.Group,
  legs: { hip: THREE.Group; knee: THREE.Group; foot: THREE.Group; sign: number }[],
  thrusterNozzlePositions: THREE.Vector3[],
  camoMats: FactionCamoMaterialBundle,
  nozzleGlowMat: THREE.MeshStandardMaterial
): void {
  const pelvisCoreGeo = getSharedMercFrustum('m95r_ball_pelv', 0.86, 0.74, 0.46, 1.12, 0.94);
  const pelvisCore = new THREE.Mesh(pelvisCoreGeo, SHARED_MERC_GUNMETAL_MAT);
  pelvisCore.position.set(0, 1.26, 0);
  group.add(pelvisCore);

  // Sculpted Wedge Front Groin Armor Block
  const groinWedgeGeo = getSharedMercSideProfile(
    'm95r_ball_groin',
    [
      [0.06, -0.28],
      [0.42, -0.2],
      [0.54, 0.06],
      [0.34, 0.28],
      [0.04, 0.24],
    ],
    0.54,
    0.026,
    0.026
  );
  const groinWedge = new THREE.Mesh(groinWedgeGeo, camoMats.primary);
  groinWedge.position.set(0, 1.16, 0.16);
  group.add(groinWedge);

  const hipSkirtGeo = getSharedMercSideProfile(
    'm95r_ball_hskrt',
    [
      [-0.44, -0.24],
      [0.42, -0.2],
      [0.34, 0.22],
      [-0.36, 0.24],
    ],
    0.16,
    0.022,
    0.022
  );
  for (let s = -1; s <= 1; s += 2) {
    const skirt = new THREE.Mesh(hipSkirtGeo, camoMats.secondary);
    skirt.position.set(s * 0.72, 1.22, 0.02);
    skirt.rotation.z = s * -0.22;
    group.add(skirt);
  }

  const rearPackGeo = getSharedMercFrustum('m95r_ball_rpack', 0.58, 0.68, 0.36, 1.1, 0.7);
  const rearPack = new THREE.Mesh(rearPackGeo, camoMats.primary);
  rearPack.rotation.x = -Math.PI / 2;
  rearPack.position.set(0, 1.26, -0.44);
  group.add(rearPack);

  for (let s = -1; s <= 1; s += 2) {
    thrusterNozzlePositions.push(
      appendMercThrusterNozzle(group, s * 0.28, 1.25, -0.64, 0.18, 0.34, -0.08, nozzleGlowMat, true)
    );
  }

  legs[0].hip.position.set(-0.76, 1.24, 0);
  legs[1].hip.position.set(0.76, 1.24, 0);
  group.add(legs[0].hip, legs[1].hip);

  const hipDrumGeo = getSharedMercGeo('m95r_ball_hdrum', () => {
    const g = new THREE.CylinderGeometry(0.28, 0.28, 0.38, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const thighCoreGeo = getSharedMercGeo('m95r_ball_tcore', () => {
    const g = new THREE.CylinderGeometry(0.21, 0.24, 0.68, 12);
    g.translate(0, -0.32, 0);
    return g;
  });
  // Bold Sculpted Thigh Armor Shell (Side-Profile Beveled Polygon)
  const thighShellGeo = getSharedMercSideProfile(
    'm95r_ball_tshell',
    [
      [-0.26, -0.62],
      [0.3, -0.56],
      [0.38, -0.14],
      [0.24, 0.12],
      [-0.26, 0.08],
    ],
    0.54,
    0.028,
    0.028
  );
  const thighOuterPlateGeo = getSharedMercSideProfile(
    'm95r_ball_tout',
    [
      [-0.22, -0.54],
      [0.24, -0.48],
      [0.2, 0.02],
      [-0.2, 0.0],
    ],
    0.14,
    0.02,
    0.02
  );
  // Circular Exposed Rotary Knee Joint Hub
  const kneeHubGeo = getSharedMercGeo('m95r_ball_khub', () => {
    const g = new THREE.CylinderGeometry(0.3, 0.3, 0.52, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeRingGeo = getSharedMercGeo('m95r_ball_kring', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.22, 0.56, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeAxleGeo = getSharedMercGeo('m95r_ball_kaxle', () => {
    const g = new THREE.CylinderGeometry(0.12, 0.12, 0.6, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  // Clean Sculpted Sloped Knee Armor Cap (Zero X-mark blocks!)
  const kneeCapGeo = getSharedMercSideProfile(
    'm95r_ball_kcap',
    [
      [0.12, -0.22],
      [0.44, -0.1],
      [0.46, 0.16],
      [0.24, 0.34],
      [0.08, 0.22],
    ],
    0.46,
    0.024,
    0.024
  );
  const shinFrameGeo = getSharedMercGeo('m95r_ball_sfrm', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.2, 0.78, 12);
    g.translate(0, -0.38, -0.02);
    return g;
  });
  // Bold Sloped Shin Greave Armor
  const shinGreaveGeo = getSharedMercSideProfile(
    'm95r_ball_sgrv',
    [
      [-0.22, -0.74],
      [0.32, -0.68],
      [0.38, -0.14],
      [0.22, 0.04],
      [-0.24, -0.06],
    ],
    0.52,
    0.028,
    0.028
  );
  const ankleHubGeo = getSharedMercGeo('m95r_ball_ahub', () => {
    const g = new THREE.CylinderGeometry(0.2, 0.2, 0.48, 14);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 0.18, 0);
    return g;
  });
  // Front Protective Ankle Skirt Armor Apron
  const ankleSkirtGeo = getSharedMercSideProfile(
    'm95r_ball_askrt',
    [
      [0.06, 0.14],
      [0.48, 0.12],
      [0.38, 0.36],
      [0.04, 0.38],
    ],
    0.56,
    0.024,
    0.024
  );
  const bootSoleGeo = getSharedMercGeo('m95r_ball_sole', () => {
    const g = new THREE.BoxGeometry(0.58, 0.15, 0.96);
    g.translate(0, 0.075, 0.08);
    return g;
  });
  const toeGeo = getSharedMercFrustum('m95r_ball_toe', 0.16, 0.22, 0.17, 0.96, 1.38);
  const heelGeo = getSharedMercGeo('m95r_ball_heel', () => {
    const g = new THREE.BoxGeometry(0.42, 0.15, 0.36);
    g.translate(0, 0.075, -0.44);
    return g;
  });

  legs.forEach(({ hip, knee, foot, sign }) => {
    hip.add(new THREE.Mesh(hipDrumGeo, SHARED_MERC_GUNMETAL_MAT));

    const thighContainer = new THREE.Group();
    thighContainer.rotation.x = -0.32;
    thighContainer.add(
      new THREE.Mesh(thighCoreGeo, SHARED_MERC_CHARCOAL_MAT),
      new THREE.Mesh(thighShellGeo, camoMats.primary)
    );

    const thighOuter = new THREE.Mesh(thighOuterPlateGeo, camoMats.secondary);
    thighOuter.position.set(sign * 0.28, 0, 0);
    thighContainer.add(thighOuter);

    appendMercHydraulicCylinder(thighContainer, sign * -0.2, -0.32, -0.18, 0.054, 0.62);
    hip.add(thighContainer);

    knee.position.set(0, -0.64, 0);
    thighContainer.add(knee);

    // Prominent Exposed Circular Rotary Knee Hub + Clean Beveled Knee Cap
    knee.add(
      new THREE.Mesh(kneeHubGeo, SHARED_MERC_GUNMETAL_MAT),
      new THREE.Mesh(kneeRingGeo, SHARED_MERC_CHARCOAL_MAT),
      new THREE.Mesh(kneeAxleGeo, SHARED_MERC_PISTON_MAT),
      new THREE.Mesh(kneeCapGeo, camoMats.primary)
    );

    const shinContainer = new THREE.Group();
    shinContainer.rotation.x = 0.64;
    shinContainer.add(
      new THREE.Mesh(shinFrameGeo, SHARED_MERC_CHARCOAL_MAT),
      new THREE.Mesh(shinGreaveGeo, camoMats.primary)
    );

    const shinStripe = new THREE.Mesh(
      getSharedMercGeo('m95r_ball_sstrp', () => new THREE.BoxGeometry(0.32, 0.08, 0.06)),
      camoMats.accent
    );
    shinStripe.position.set(0, -0.44, 0.37);
    shinContainer.add(shinStripe);

    for (let ax = -1; ax <= 1; ax += 2) {
      appendMercHydraulicCylinder(shinContainer, ax * 0.17, -0.44, -0.23, 0.05, 0.58);
    }
    appendMercThrusterNozzle(shinContainer, 0, -0.28, -0.3, 0.13, 0.26, -0.3, nozzleGlowMat, true);
    knee.add(shinContainer);

    // Rugged Combat Boot + Front Protective Ankle Skirt Armor (Flush on Y = 0)
    foot.position.set(0, -0.76, 0);
    foot.rotation.x = -0.32;
    foot.add(
      new THREE.Mesh(ankleHubGeo, SHARED_MERC_GUNMETAL_MAT),
      new THREE.Mesh(ankleSkirtGeo, camoMats.secondary),
      new THREE.Mesh(bootSoleGeo, SHARED_MERC_CHARCOAL_MAT),
      new THREE.Mesh(heelGeo, SHARED_MERC_GUNMETAL_MAT)
    );

    for (let tx = -1; tx <= 1; tx += 2) {
      const toe = new THREE.Mesh(toeGeo, camoMats.primary);
      toe.position.set(tx * 0.16, 0.1, 0.58);
      foot.add(toe);
    }

    shinContainer.add(foot);
  });
}

/**
 * [Phase 95-B Remake Req 3] COLOSSUS-G0 Mercenary Ultra-Heavy Siege Legs:
 * - Extremely thick multi-plane polygonal armored thighs & wide fortress greaves (zero X-mark blocks!)
 * - Exposed Outer Dual Hydraulic Shock Absorbers on outer thighs AND outer/rear calves
 * - Oversized wide heavy armored Stabilizer Feet firmly planting on Y = 0
 */
function buildMercHeavyweightLegs(
  group: THREE.Group,
  legs: { hip: THREE.Group; knee: THREE.Group; foot: THREE.Group; sign: number }[],
  thrusterNozzlePositions: THREE.Vector3[],
  camoMats: FactionCamoMaterialBundle,
  nozzleGlowMat: THREE.MeshStandardMaterial
): void {
  const pelvisCoreGeo = getSharedMercFrustum('m95r_hvl_pelv', 0.9, 0.82, 0.5, 1.12, 0.96);
  const pelvisCore = new THREE.Mesh(pelvisCoreGeo, SHARED_MERC_GUNMETAL_MAT);
  pelvisCore.position.set(0, 1.38, 0);
  group.add(pelvisCore);

  const waistPedGeo = getSharedMercGeo('m95r_hvl_wped', () => {
    const g = new THREE.CylinderGeometry(0.66, 0.76, 0.34, 16);
    g.translate(0, 1.58, 0);
    return g;
  });
  const hipAxleGeo = getSharedMercGeo('m95r_hvl_haxle', () => {
    const g = new THREE.CylinderGeometry(0.26, 0.26, 1.74, 16);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 1.36, 0);
    return g;
  });
  group.add(
    new THREE.Mesh(waistPedGeo, SHARED_MERC_CHARCOAL_MAT),
    new THREE.Mesh(hipAxleGeo, SHARED_MERC_PISTON_MAT)
  );

  const hipYokeGeo = getSharedMercFrustum('m95r_hvl_hyoke', 0.34, 0.4, 0.44, 0.94, 1.12);
  for (let s = -1; s <= 1; s += 2) {
    appendMercHydraulicCylinder(group, s * 0.56, 1.52, 0.14, 0.088, 0.42, 0, s * 0.18);
    const yoke = new THREE.Mesh(hipYokeGeo, camoMats.primary);
    yoke.position.set(s * 0.62, 1.4, 0);
    group.add(yoke);
  }

  // Heavy Sculpted Pelvis Frontal Siege Bulkhead Plow
  const groinBulkheadGeo = getSharedMercSideProfile(
    'm95r_hvl_groin',
    [
      [0.08, -0.34],
      [0.64, -0.26],
      [0.78, 0.06],
      [0.54, 0.34],
      [0.06, 0.32],
    ],
    0.86,
    0.032,
    0.032
  );
  const groinBulkhead = new THREE.Mesh(groinBulkheadGeo, camoMats.primary);
  groinBulkhead.position.set(0, 1.24, 0.14);
  group.add(groinBulkhead);

  const groinLipGeo = getSharedMercGeo(
    'm95r_hvl_glip',
    () => new THREE.BoxGeometry(1.06, 0.16, 0.26)
  );
  const groinLip = new THREE.Mesh(groinLipGeo, SHARED_MERC_CHARCOAL_MAT);
  groinLip.position.set(0, 0.96, 0.72);
  groinLip.rotation.x = -0.22;
  group.add(groinLip);

  const rearPackGeo = getSharedMercFrustum('m95r_hvl_rpack', 0.64, 0.74, 0.42, 1.12, 0.76);
  const rearPack = new THREE.Mesh(rearPackGeo, camoMats.secondary);
  rearPack.rotation.x = -Math.PI / 2;
  rearPack.position.set(0, 1.4, -0.5);
  group.add(rearPack);

  for (let s = -1; s <= 1; s += 2) {
    thrusterNozzlePositions.push(
      appendMercThrusterNozzle(group, s * 0.34, 1.38, -0.74, 0.22, 0.4, -0.06, nozzleGlowMat, true)
    );
  }

  legs[0].hip.position.set(-0.76, 1.38, 0);
  legs[1].hip.position.set(0.76, 1.38, 0);
  group.add(legs[0].hip, legs[1].hip);

  const hipDrumGeo = getSharedMercGeo('m95r_hvl_hdrum', () => {
    const g = new THREE.CylinderGeometry(0.38, 0.38, 0.48, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const hipCapGeo = getSharedMercGeo('m95r_hvl_hcap', () => {
    const g = new THREE.CylinderGeometry(0.24, 0.28, 0.16, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  // Massive Sculpted Heavyweight Thigh Armor Bastion
  const thighBastionGeo = getSharedMercSideProfile(
    'm95r_hvl_tbast',
    [
      [-0.42, -0.66],
      [0.44, -0.6],
      [0.54, -0.14],
      [0.38, 0.18],
      [-0.4, 0.16],
    ],
    0.72,
    0.036,
    0.036
  );
  const thighOuterCowlGeo = getSharedMercSideProfile(
    'm95r_hvl_tocowl',
    [
      [-0.32, -0.58],
      [0.34, -0.52],
      [0.28, 0.08],
      [-0.3, 0.06],
    ],
    0.16,
    0.024,
    0.024
  );
  const kneeDrumGeo = getSharedMercGeo('m95r_hvl_kdrum', () => {
    const g = new THREE.CylinderGeometry(0.4, 0.4, 0.64, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeAxleGeo = getSharedMercGeo('m95r_hvl_kaxle', () => {
    const g = new THREE.CylinderGeometry(0.2, 0.2, 0.7, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  // Thick Sloped Fortress Knee Bastion Shield (Zero X-mark blocks!)
  const kneeBastionGeo = getSharedMercSideProfile(
    'm95r_hvl_kbast',
    [
      [0.14, -0.26],
      [0.62, -0.14],
      [0.68, 0.14],
      [0.42, 0.42],
      [0.12, 0.34],
    ],
    0.66,
    0.032,
    0.032
  );
  // Massive Flared Siege Greave Shin Armor
  const shinBastionGeo = getSharedMercSideProfile(
    'm95r_hvl_sbast',
    [
      [-0.44, -0.78],
      [0.54, -0.74],
      [0.58, -0.18],
      [0.36, 0.06],
      [-0.4, -0.02],
    ],
    0.82,
    0.036,
    0.036
  );
  const shinFrontSlabGeo = getSharedMercSideProfile(
    'm95r_hvl_sfslab',
    [
      [0.36, -0.68],
      [0.64, -0.64],
      [0.62, -0.16],
      [0.36, -0.06],
    ],
    0.58,
    0.024,
    0.024
  );
  const ankleHubGeo = getSharedMercGeo('m95r_hvl_ahub', () => {
    const g = new THREE.CylinderGeometry(0.38, 0.44, 0.26, 16);
    g.translate(0, 0.2, 0.02);
    return g;
  });
  // Extra-Wide Polygonal Heavy Stabilizer Foot Deck (Planted Solidly on Y = 0)
  const stabilizerFootGeo = getSharedMercTopProfile(
    'm95r_hvl_sfoot',
    [
      [-0.58, 0.96],
      [0.58, 0.96],
      [0.72, 0.36],
      [0.68, -0.44],
      [0.46, -0.82],
      [-0.46, -0.82],
      [-0.68, -0.44],
      [-0.72, 0.36],
    ],
    0.18,
    0.024,
    0.024
  );
  const footUpperArmorGeo = getSharedMercSideProfile(
    'm95r_hvl_fuarm',
    [
      [-0.54, 0.14],
      [0.78, 0.14],
      [0.62, 0.36],
      [-0.42, 0.34],
    ],
    0.92,
    0.028,
    0.028
  );
  const outriggerClawGeo = getSharedMercGeo(
    'm95r_hvl_outrig',
    () => new THREE.BoxGeometry(0.24, 0.16, 0.68)
  );

  legs.forEach(({ hip, knee, foot, sign }) => {
    hip.add(new THREE.Mesh(hipDrumGeo, SHARED_MERC_GUNMETAL_MAT));
    const hCap = new THREE.Mesh(hipCapGeo, camoMats.accent);
    hCap.position.set(sign * 0.27, 0, 0);
    hip.add(hCap);

    // Massive Outward-Canted Heavy Armored Thigh
    const thighContainer = new THREE.Group();
    thighContainer.rotation.x = -0.18;
    thighContainer.rotation.z = sign * 0.065;
    thighContainer.add(new THREE.Mesh(thighBastionGeo, camoMats.primary));

    const thighOuter = new THREE.Mesh(thighOuterCowlGeo, camoMats.secondary);
    thighOuter.position.set(sign * 0.36, 0, 0);
    thighContainer.add(thighOuter);

    // Outer Exposed Dual Hydraulic Shock Absorbers on Outer Thigh
    for (let pz = -1; pz <= 1; pz += 2) {
      appendMercHydraulicCylinder(thighContainer, sign * 0.49, -0.32, pz * 0.2, 0.088, 0.72);
    }
    hip.add(thighContainer);

    knee.position.set(0, -0.66, 0);
    thighContainer.add(knee);
    knee.add(
      new THREE.Mesh(kneeDrumGeo, SHARED_MERC_GUNMETAL_MAT),
      new THREE.Mesh(kneeAxleGeo, SHARED_MERC_PISTON_MAT),
      new THREE.Mesh(kneeBastionGeo, camoMats.primary)
    );

    const shinContainer = new THREE.Group();
    shinContainer.rotation.x = 0.34;
    shinContainer.add(
      new THREE.Mesh(shinBastionGeo, camoMats.primary),
      new THREE.Mesh(shinFrontSlabGeo, camoMats.secondary)
    );

    // Outer Exposed Dual Hydraulic Shock Absorbers on Outer Calf Flanks + Rear Stabilizer Pistons
    for (let pz = -1; pz <= 1; pz += 2) {
      appendMercHydraulicCylinder(shinContainer, sign * 0.5, -0.4, pz * 0.2, 0.084, 0.76);
    }
    for (let cx = -1; cx <= 1; cx += 2) {
      appendMercHydraulicCylinder(shinContainer, cx * 0.24, -0.4, -0.48, 0.078, 0.72);
    }

    appendMercThrusterNozzle(shinContainer, 0, -0.28, -0.56, 0.2, 0.34, -0.22, nozzleGlowMat, true);
    knee.add(shinContainer);

    // Extra-Wide Heavy Armored Stabilizer Foot (Flush on Y = 0)
    foot.position.set(0, -0.75, 0);
    foot.rotation.x = -0.16;
    foot.rotation.z = -sign * 0.065;
    foot.add(new THREE.Mesh(ankleHubGeo, SHARED_MERC_GUNMETAL_MAT));

    const soleMesh = new THREE.Mesh(stabilizerFootGeo, SHARED_MERC_CHARCOAL_MAT);
    soleMesh.position.set(0, 0.09, 0.06);
    foot.add(soleMesh);

    foot.add(new THREE.Mesh(footUpperArmorGeo, camoMats.primary));

    // Lateral Outrigger Stabilizer Clamps
    for (let tx = -1; tx <= 1; tx += 2) {
      const outrigger = new THREE.Mesh(outriggerClawGeo, SHARED_MERC_GUNMETAL_MAT);
      outrigger.position.set(tx * 0.64, 0.08, 0.08);
      foot.add(outrigger);
    }

    shinContainer.add(foot);
  });
}
