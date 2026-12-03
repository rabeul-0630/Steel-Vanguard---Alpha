/**
 * @file CorporateMechModels.ts
 * @description [Phase 95-A] High-Detail Corporate Faction Main Frame 3D Builders
 * (`STRIDER-X9`, `VANGUARD-M2`, `COLOSSUS-G0`).
 *
 * Design & Optimization Architecture:
 * - Signature Corporate Precision Tactical Palette:
 *   * Matte Dark Navy primary armor (`0x1c2d45`, high roughness) + Slate-Navy layered bevel plates (`0x2a405e`)
 *   * Slate Gunmetal structural frame (`0x3a485b`) & Deep Carbon Steel recessed grilles (`0x151c26`)
 *   * Crisp White / Light-Grey tactical line markings (`0xe6edf5`)
 *   * Exposed Brushed Silver Chrome hydraulic cylinders & shock absorbers (`0xcad5e2`)
 *   * Vivid Glowing Cyan optical visor & sensor slits (`0x00e5ff`)
 * - 100% Shared Geometry & Static Material Caching (`userData.shared = true`) so 8v8 battles,
 *   Hangar (STATE 06) live switching, X-Ray silhouettes, and `cleanupBattleScene()` run at 60fps with zero leaks.
 * - Preserves 100% parity with Phase 85-Fix arm mount sockets (`leftArmOffset` / `rightArmOffset`),
 *   weapon scales (`1.0x / 1.15x / 1.30x`), bipedal leg joint pivots, and physical lower-body thruster nozzles.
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
// Shared Geometry & Static Corporate PBR Material Cache (Zero Duplicate GPU Allocations)
// =====================================================================================

const _sharedCorpGeoCache = new Map<string, THREE.BufferGeometry>();

function getSharedCorpGeo(
  key: string,
  factory: () => THREE.BufferGeometry
): THREE.BufferGeometry {
  let geo = _sharedCorpGeoCache.get(key);
  if (!geo) {
    geo = factory();
    geo.userData = { ...geo.userData, shared: true };
    _sharedCorpGeoCache.set(key, geo);
  }
  return geo;
}

function getSharedSlopedFrustum(
  key: string,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  scaleX = 1.0,
  scaleZ = 1.0
): THREE.BufferGeometry {
  return getSharedCorpGeo(key, () => {
    const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 4);
    geo.rotateY(Math.PI / 4);
    if (scaleX !== 1.0 || scaleZ !== 1.0) {
      geo.scale(scaleX, 1.0, scaleZ);
    }
    geo.computeVertexNormals();
    return geo;
  });
}

function getSharedExtrudedPolygon(
  key: string,
  points: readonly [number, number][],
  depth: number,
  bevelSize = 0.025,
  bevelThickness = 0.025
): THREE.BufferGeometry {
  return getSharedCorpGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      shape.lineTo(points[i][0], points[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      steps: 1,
      depth,
      bevelEnabled: bevelSize > 0,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
    });
    geo.center();
    geo.computeVertexNormals();
    return geo;
  });
}

function createSharedCorpMat(
  params: THREE.MeshStandardMaterialParameters
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.userData = { ...mat.userData, shared: true };
  return mat;
}

// [Phase 96 Req 1] Primary, Secondary & Accent armor materials are dynamically resolved via
// `getSharedFactionCamoMaterials('corporate', camo)` keyed by `corporate_${camo.id}`.
// Structural gunmetal, carbon steel, white stripes, brushed chrome hydraulics, and Corporate Cyan visors remain shared below.

/** Slate Gunmetal — structural frame, hip/ankle housings, thruster mounts */
const SHARED_CORP_GUNMETAL_MAT = createSharedCorpMat({
  color: 0x3b495c,
  metalness: 0.8,
  roughness: 0.38,
});

/** Deep Carbon Steel — recessed cooling vents, radiator grilles, dark joint cores */
const SHARED_CORP_DARK_STEEL_MAT = createSharedCorpMat({
  color: 0x151c26,
  metalness: 0.86,
  roughness: 0.44,
});

/** White / Light-Grey — crisp Corporate tactical stripe markings */
const SHARED_CORP_WHITE_STRIPE_MAT = createSharedCorpMat({
  color: 0xe6edf5,
  metalness: 0.18,
  roughness: 0.48,
});

/** Brushed Silver Chrome — exposed hydraulic piston rods & shock absorbers */
const SHARED_CORP_CHROME_MAT = createSharedCorpMat({
  color: 0xcbd5e1,
  metalness: 0.94,
  roughness: 0.18,
});

/** Vivid Cyan — Corporate precision optical visor & micro sensor slits */
const SHARED_CORP_CYAN_VISOR_MAT = createSharedCorpMat({
  color: 0x67e8f9,
  emissive: 0x00e5ff,
  emissiveIntensity: 2.45,
  metalness: 0.25,
  roughness: 0.16,
});

/** Recessed Dark Thruster Shroud & Bore */
const SHARED_CORP_NOZZLE_OUTER_MAT = createSharedCorpMat({
  color: 0x1c2430,
  metalness: 0.88,
  roughness: 0.38,
});

const SHARED_CORP_NOZZLE_BORE_MAT = createSharedCorpMat({
  color: 0x070a0f,
  metalness: 0.35,
  roughness: 0.88,
});

// =====================================================================================
// Shared Sub-Assembly Helpers (Shoulder Yokes, Hydraulic Cylinders, Physical Nozzles)
// =====================================================================================

function appendCorpShoulderJoints(
  group: THREE.Group,
  halfSpanX: number,
  jointScale = 1.0
): void {
  const innerBracketGeo = getSharedCorpGeo(
    'corp_sj_inner',
    () => new THREE.BoxGeometry(0.3, 0.52, 0.74)
  );
  const axleGeo = getSharedCorpGeo('corp_sj_axle', () => {
    const g = new THREE.CylinderGeometry(0.21, 0.21, 0.66, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const gearHubGeo = getSharedCorpGeo('corp_sj_hub', () => {
    const g = new THREE.CylinderGeometry(0.3, 0.3, 0.15, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const chromeCapGeo = getSharedCorpGeo('corp_sj_cap', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.14, 0.2, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const outerYokeGeo = getSharedCorpGeo(
    'corp_sj_yoke',
    () => new THREE.BoxGeometry(0.16, 0.58, 0.62)
  );
  const jawGeo = getSharedCorpGeo(
    'corp_sj_jaw',
    () => new THREE.BoxGeometry(0.32, 0.1, 0.54)
  );
  const strutGeo = getSharedCorpGeo(
    'corp_sj_strut',
    () => new THREE.CylinderGeometry(0.048, 0.048, 0.56, 8)
  );

  for (let s = -1; s <= 1; s += 2) {
    const joint = new THREE.Group();
    joint.name = `CorpShoulderJoint_${s < 0 ? 'Left' : 'Right'}`;
    joint.position.set(s * halfSpanX, 0.08, -0.07);
    joint.scale.setScalar(jointScale);

    joint.add(new THREE.Mesh(innerBracketGeo, SHARED_CORP_GUNMETAL_MAT));

    const axle = new THREE.Mesh(axleGeo, SHARED_CORP_DARK_STEEL_MAT);
    axle.position.set(s * 0.3, 0, 0);
    joint.add(axle);

    const hub = new THREE.Mesh(gearHubGeo, SHARED_CORP_GUNMETAL_MAT);
    hub.position.set(s * 0.26, 0, 0);
    joint.add(hub);

    const cap = new THREE.Mesh(chromeCapGeo, SHARED_CORP_CHROME_MAT);
    cap.position.set(s * 0.27, 0, 0);
    joint.add(cap);

    const yoke = new THREE.Mesh(outerYokeGeo, SHARED_CORP_DARK_STEEL_MAT);
    yoke.position.set(s * 0.55, 0, 0);
    joint.add(yoke);

    for (let j = -1; j <= 1; j += 2) {
      const jaw = new THREE.Mesh(jawGeo, SHARED_CORP_GUNMETAL_MAT);
      jaw.position.set(s * 0.66, j * 0.24, 0);
      joint.add(jaw);

      const strut = new THREE.Mesh(strutGeo, SHARED_CORP_CHROME_MAT);
      strut.position.set(s * 0.31, 0.25, j * 0.21);
      strut.rotation.z = s * 1.12;
      joint.add(strut);
    }

    group.add(joint);
  }
}

function appendCorpThrusterNozzle(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  outerRadius: number,
  length: number,
  pitchX: number,
  glowMat: THREE.MeshStandardMaterial
): THREE.Vector3 {
  const keyPrefix = `corp_noz_${outerRadius.toFixed(2)}_${length.toFixed(2)}`;
  const bellGeo = getSharedCorpGeo(`${keyPrefix}_bell`, () => {
    const g = new THREE.CylinderGeometry(
      outerRadius * 0.76,
      outerRadius,
      length,
      14
    );
    g.rotateX(Math.PI / 2);
    return g;
  });
  const collarGeo = getSharedCorpGeo(`${keyPrefix}_collar`, () => {
    const g = new THREE.CylinderGeometry(
      outerRadius * 1.06,
      outerRadius * 0.96,
      length * 0.22,
      14
    );
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, length * 0.28);
    return g;
  });
  const boreGeo = getSharedCorpGeo(`${keyPrefix}_bore`, () => {
    const g = new THREE.CylinderGeometry(
      outerRadius * 0.74,
      outerRadius * 0.56,
      length * 0.45,
      12
    );
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -length * 0.32);
    return g;
  });
  const glowGeo = getSharedCorpGeo(`${keyPrefix}_glow`, () => {
    const g = new THREE.CylinderGeometry(
      outerRadius * 0.5,
      outerRadius * 0.5,
      0.05,
      12
    );
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -length * 0.48);
    return g;
  });

  const nozzleGroup = new THREE.Group();
  nozzleGroup.position.set(x, y, z);
  nozzleGroup.rotation.x = pitchX;

  nozzleGroup.add(
    new THREE.Mesh(bellGeo, SHARED_CORP_NOZZLE_OUTER_MAT),
    new THREE.Mesh(collarGeo, SHARED_CORP_GUNMETAL_MAT),
    new THREE.Mesh(boreGeo, SHARED_CORP_NOZZLE_BORE_MAT),
    new THREE.Mesh(glowGeo, glowMat)
  );
  parent.add(nozzleGroup);

  return new THREE.Vector3(
    x,
    y - Math.sin(pitchX) * (length * 0.5),
    z - Math.cos(pitchX) * (length * 0.5)
  );
}

/**
 * Adds a sleek two-stage exposed silver hydraulic piston cylinder (dark sleeve + chrome rod + end collars)
 * centered at `(x, y, z)` along local Y with optional pitch/roll.
 */
function appendHydraulicShockCylinder(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  sleeveRadius: number,
  totalLength: number,
  rotX = 0,
  rotZ = 0
): void {
  const key = `corp_hyd_${sleeveRadius.toFixed(3)}_${totalLength.toFixed(2)}`;
  const sleeveGeo = getSharedCorpGeo(`${key}_slv`, () => {
    const g = new THREE.CylinderGeometry(
      sleeveRadius,
      sleeveRadius,
      totalLength * 0.54,
      10
    );
    g.translate(0, totalLength * 0.21, 0);
    return g;
  });
  const collarGeo = getSharedCorpGeo(`${key}_col`, () => {
    const g = new THREE.CylinderGeometry(
      sleeveRadius * 1.26,
      sleeveRadius * 1.26,
      0.06,
      10
    );
    g.translate(0, -totalLength * 0.04, 0);
    return g;
  });
  const rodGeo = getSharedCorpGeo(`${key}_rod`, () => {
    return new THREE.CylinderGeometry(
      sleeveRadius * 0.66,
      sleeveRadius * 0.66,
      totalLength,
      10
    );
  });

  const hydGroup = new THREE.Group();
  hydGroup.position.set(x, y, z);
  hydGroup.rotation.set(rotX, 0, rotZ);
  hydGroup.add(
    new THREE.Mesh(sleeveGeo, SHARED_CORP_GUNMETAL_MAT),
    new THREE.Mesh(collarGeo, SHARED_CORP_DARK_STEEL_MAT),
    new THREE.Mesh(rodGeo, SHARED_CORP_CHROME_MAT)
  );
  parent.add(hydGroup);
}

// =====================================================================================
// 1. CORPORATE UPPER CORE BUILDERS (`STRIDER-X9`, `VANGUARD-M2`, `COLOSSUS-G0`)
// =====================================================================================

export function buildCorporateMainFrameCore(
  spec: MainFrameSpec,
  camo: CamoPalette
): ProceduralModelResult {
  const group = new THREE.Group();
  group.name = `CorpMainFrameCore_${spec.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const primaryMaterials: THREE.MeshStandardMaterial[] = [];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [];
  const accentMaterials: THREE.MeshStandardMaterial[] = [];
  const visorMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];

  // [Phase 96 Req 1] Shared `${faction}_${camoId}` PBR camo material bundle (`userData.shared = true`)
  // keeps Corporate Cyan visor, chrome hydraulics, gunmetal skeleton, and white markings intact
  // while repainting Primary, Secondary, and Accent armor plates accurately for all 6 camos.
  const camoMats = getSharedFactionCamoMaterials('corporate', camo);
  const reactorGlowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x00e5ff,
    emissiveIntensity: 2.2,
    metalness: 0.35,
    roughness: 0.2,
  });

  primaryMaterials.push(camoMats.primary);
  secondaryMaterials.push(camoMats.secondary);
  accentMaterials.push(camoMats.accent);
  emissiveMaterials.push(reactorGlowMat);
  materials.push(reactorGlowMat);

  if (spec.id === 'lightweight') {
    buildCorpLightweightCore(group, camoMats, reactorGlowMat);
  } else if (spec.id === 'heavyweight') {
    buildCorpHeavyweightCore(group, camoMats, reactorGlowMat);
  } else {
    buildCorpBalancedCore(group, camoMats, reactorGlowMat);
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
    faction: 'corporate',
    ...camoSlots,
  };
}

/**
 * [Phase 95-A Req 1] STRIDER-X9 (Corporate Lightweight Recon Frame):
 * - Sleek forward-swept aerodynamic sloped cockpit nose + narrow glowing cyan optical visor
 * - Sloped aero shoulder fins (`|x| <= 1.24` core-local -> zero weapon clipping)
 * - Dorsal twin slim high-speed booster nozzles + compact vertical comms antenna fin
 * - Crisp white tactical stripes along nose & shoulder fins
 */
function buildCorpLightweightCore(
  group: THREE.Group,
  camoMats: FactionCamoMaterialBundle,
  reactorGlowMat: THREE.MeshStandardMaterial
): void {
  // 1. Tapered Wasp-Waist Actuator Column + Exposed Silver Hydraulic Tendons
  const waistColGeo = getSharedCorpGeo('corp_lw_waist_col', () => {
    const g = new THREE.CylinderGeometry(0.42, 0.34, 0.38, 12);
    g.translate(0, -0.34, -0.02);
    return g;
  });
  const waistRingGeo = getSharedCorpGeo('corp_lw_waist_ring', () => {
    const g = new THREE.CylinderGeometry(0.4, 0.45, 0.14, 14);
    g.translate(0, -0.49, 0);
    return g;
  });
  group.add(
    new THREE.Mesh(waistColGeo, SHARED_CORP_DARK_STEEL_MAT),
    new THREE.Mesh(waistRingGeo, SHARED_CORP_GUNMETAL_MAT)
  );
  for (let s = -1; s <= 1; s += 2) {
    appendHydraulicShockCylinder(group, s * 0.34, -0.25, 0.14, 0.044, 0.42, 0, s * -0.22);
  }

  // 2. Central Aerodynamic Fuselage Core + Forward-Swept Sloped Cockpit Nose (Beveled Extrude)
  const coreSpineGeo = getSharedSlopedFrustum('corp_lw_spine', 0.56, 0.45, 0.52, 1.06, 1.46);
  const coreSpine = new THREE.Mesh(coreSpineGeo, SHARED_CORP_GUNMETAL_MAT);
  coreSpine.position.set(0, 0.08, -0.06);
  group.add(coreSpine);

  const upperDeckGeo = getSharedSlopedFrustum('corp_lw_deck', 0.44, 0.58, 0.32, 0.98, 1.44);
  const upperDeck = new THREE.Mesh(upperDeckGeo, camoMats.primary);
  upperDeck.position.set(0, 0.36, -0.06);
  group.add(upperDeck);

  // Forward-protruding beveled stealth cockpit nose profile (extruded along X -> sleek side profile!)
  const noseProfileGeo = getSharedExtrudedPolygon(
    'corp_lw_nose_profile',
    [
      [-0.58, -0.22],
      [0.64, -0.08],
      [0.86, 0.02],
      [0.54, 0.24],
      [-0.18, 0.34],
      [-0.58, 0.24],
    ],
    0.58,
    0.035,
    0.035
  );
  const noseProfile = new THREE.Mesh(noseProfileGeo, camoMats.primary);
  noseProfile.rotation.y = -Math.PI / 2;
  noseProfile.position.set(0, 0.18, 0.48);
  group.add(noseProfile);

  // Layered chamfered upper nose cowl + lower splitter keel blade
  const noseHoodGeo = getSharedSlopedFrustum('corp_lw_nose_hood', 0.16, 0.38, 0.98, 0.9, 0.52);
  const noseHood = new THREE.Mesh(noseHoodGeo, camoMats.secondary);
  noseHood.position.set(0, 0.32, 0.46);
  noseHood.rotation.x = Math.PI / 2 + 0.18;
  group.add(noseHood);

  const chinKeelGeo = getSharedSlopedFrustum('corp_lw_chin_keel', 0.1, 0.34, 0.92, 0.78, 0.44);
  const chinKeel = new THREE.Mesh(chinKeelGeo, SHARED_CORP_GUNMETAL_MAT);
  chinKeel.position.set(0, -0.1, 0.54);
  chinKeel.rotation.x = Math.PI / 2 + 0.26;
  group.add(chinKeel);

  // Twin Forward Aero Strake Rails flanking the nose (Metal Rage signature!)
  const noseRailGeo = getSharedCorpGeo('corp_lw_nose_rail', () => new THREE.BoxGeometry(0.08, 0.11, 0.86));
  for (let s = -1; s <= 1; s += 2) {
    const rail = new THREE.Mesh(noseRailGeo, SHARED_CORP_GUNMETAL_MAT);
    rail.position.set(s * 0.36, 0.04, 0.58);
    rail.rotation.x = 0.22;
    rail.rotation.y = s * -0.12;
    group.add(rail);
  }

  // Forward Silver Pitot Probe
  const pitotGeo = getSharedCorpGeo('corp_lw_pitot', () => {
    const g = new THREE.ConeGeometry(0.026, 0.38, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const pitot = new THREE.Mesh(pitotGeo, SHARED_CORP_CHROME_MAT);
  pitot.position.set(0, 0.14, 1.46);
  group.add(pitot);

  // Crisp White Tactical Stripes on Nose Canopy
  const noseStripeGeo = getSharedCorpGeo('corp_lw_nose_stripe', () => new THREE.BoxGeometry(0.055, 0.025, 0.74));
  for (let s = -1; s <= 1; s += 2) {
    const stripe = new THREE.Mesh(noseStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    stripe.position.set(s * 0.14, 0.42, 0.38);
    stripe.rotation.x = 0.26;
    group.add(stripe);
  }

  // 3. Narrow Razor-Sharp Glowing Cyan Optical Visor + Micro Brow Optics
  const visorHousingGeo = getSharedCorpGeo('corp_lw_visor_house', () => new THREE.BoxGeometry(0.56, 0.13, 0.24));
  const visorHousing = new THREE.Mesh(visorHousingGeo, SHARED_CORP_DARK_STEEL_MAT);
  visorHousing.position.set(0, 0.26, 0.86);
  group.add(visorHousing);

  const visorSlitCenterGeo = getSharedCorpGeo('corp_lw_visor_center', () => new THREE.BoxGeometry(0.24, 0.052, 0.08));
  const visorCenter = new THREE.Mesh(visorSlitCenterGeo, SHARED_CORP_CYAN_VISOR_MAT);
  visorCenter.position.set(0, 0.26, 0.97);
  group.add(visorCenter);

  const visorWingGeo = getSharedCorpGeo('corp_lw_visor_wing', () => new THREE.BoxGeometry(0.24, 0.048, 0.07));
  for (let s = -1; s <= 1; s += 2) {
    const wingVisor = new THREE.Mesh(visorWingGeo, SHARED_CORP_CYAN_VISOR_MAT);
    wingVisor.position.set(s * 0.22, 0.28, 0.91);
    wingVisor.rotation.y = s * -0.44;
    wingVisor.rotation.z = s * 0.16;
    group.add(wingVisor);
  }

  // 4. Sloped Aero Shoulder Fairings & Swept-Back Aero Fins (strictly inside |x| <= 1.24 for weapon clearance)
  const cowlGeo = getSharedSlopedFrustum('corp_lw_sh_cowl', 0.22, 0.34, 1.12, 0.72, 0.68);
  const aeroFinGeo = getSharedExtrudedPolygon(
    'corp_lw_aero_fin',
    [
      [-0.38, -0.06],
      [0.34, -0.06],
      [0.06, 0.48],
      [-0.46, 0.56],
    ],
    0.06,
    0.015,
    0.015
  );
  const finStripeGeo = getSharedCorpGeo('corp_lw_fin_stripe', () => new THREE.BoxGeometry(0.08, 0.05, 0.56));
  const badgeGeo = getSharedCorpGeo('corp_lw_badge', () => new THREE.BoxGeometry(0.06, 0.14, 0.44));

  for (let s = -1; s <= 1; s += 2) {
    const shoulderGrp = new THREE.Group();
    shoulderGrp.position.set(s * 0.66, 0.22, 0.0);
    shoulderGrp.rotation.z = s * -0.2;

    const cowl = new THREE.Mesh(cowlGeo, camoMats.primary);
    cowl.rotation.x = Math.PI / 2;
    shoulderGrp.add(cowl);

    // Swept-back Corporate Aero Shoulder Fin
    const aeroFin = new THREE.Mesh(aeroFinGeo, camoMats.secondary);
    aeroFin.rotation.y = Math.PI / 2;
    aeroFin.position.set(s * 0.16, 0.36, -0.18);
    aeroFin.rotation.z = s * -0.34;
    shoulderGrp.add(aeroFin);

    // Crisp White Tactical Stripe on Shoulder Cowl
    const stripe = new THREE.Mesh(finStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    stripe.position.set(s * 0.06, 0.22, 0.04);
    shoulderGrp.add(stripe);

    // Subtle recessed squad trim inlay (for damage flash / camo response)
    const badge = new THREE.Mesh(badgeGeo, camoMats.accent);
    badge.position.set(s * 0.22, 0.02, 0.08);
    shoulderGrp.add(badge);

    group.add(shoulderGrp);
  }

  // 5. Dorsal High-Speed Twin Slim Booster Nozzles + Compact Vertical Comms Antenna Fin
  const dorsalPackGeo = getSharedSlopedFrustum('corp_lw_back_pack', 0.44, 0.52, 0.46, 1.04, 0.74);
  const dorsalPack = new THREE.Mesh(dorsalPackGeo, SHARED_CORP_GUNMETAL_MAT);
  dorsalPack.rotation.x = -Math.PI / 2;
  dorsalPack.position.set(0, 0.24, -0.62);
  group.add(dorsalPack);

  const slimPodGeo = getSharedCorpGeo('corp_lw_slim_pod', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.17, 0.66, 12);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const slimFinGeo = getSharedExtrudedPolygon(
    'corp_lw_dorsal_wing',
    [
      [-0.36, 0],
      [0.24, 0],
      [-0.18, 0.68],
      [-0.44, 0.68],
    ],
    0.045,
    0.012,
    0.012
  );

  for (let s = -1; s <= 1; s += 2) {
    const pod = new THREE.Mesh(slimPodGeo, camoMats.primary);
    pod.position.set(s * 0.26, 0.3, -0.78);
    pod.rotation.x = -0.14;
    group.add(pod);

    appendCorpThrusterNozzle(group, s * 0.26, 0.25, -1.12, 0.14, 0.28, -0.14, reactorGlowMat);

    // Compact swept rear stabilizer winglet
    const rearWing = new THREE.Mesh(slimFinGeo, camoMats.secondary);
    rearWing.rotation.y = Math.PI / 2;
    rearWing.position.set(s * 0.34, 0.46, -0.68);
    rearWing.rotation.z = s * -0.42;
    group.add(rearWing);
  }

  // Asymmetric Compact Tactical Comms Antenna Fin (Right dorsal deck)
  const antennaBaseGeo = getSharedCorpGeo('corp_lw_ant_base', () => new THREE.BoxGeometry(0.12, 0.18, 0.22));
  const antennaBladeGeo = getSharedExtrudedPolygon(
    'corp_lw_ant_blade',
    [
      [-0.12, 0],
      [0.08, 0],
      [-0.04, 0.72],
      [-0.14, 0.72],
    ],
    0.032,
    0.008,
    0.008
  );
  const antBase = new THREE.Mesh(antennaBaseGeo, SHARED_CORP_GUNMETAL_MAT);
  antBase.position.set(0.32, 0.56, -0.36);
  const antBlade = new THREE.Mesh(antennaBladeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  antBlade.rotation.y = Math.PI / 2;
  antBlade.position.set(0.32, 0.98, -0.4);
  group.add(antBase, antBlade);

  appendCorpShoulderJoints(group, 0.86, 0.88);
}

/**
 * [Phase 95-A Req 2] VANGUARD-M2 (Corporate Balanced Combat Frame):
 * - Multi-layered angular sloped armor chest + upper tactical sensor pod (cyan optical visor)
 * - Side shoulder armor with top recessed heat-dissipation vent grilles (`|x| <= 1.30` -> zero 1.15x weapon clipping)
 * - Precision hydraulic waist rotation hub with twin chrome cylinders
 * - Balanced dual dorsal thruster pack + vertical tactical antenna mast
 */
function buildCorpBalancedCore(
  group: THREE.Group,
  camoMats: FactionCamoMaterialBundle,
  reactorGlowMat: THREE.MeshStandardMaterial
): void {
  // 1. Precision Articulated Waist Turret Hub + Exposed Silver Hydraulic Cylinders
  const waistRingGeo = getSharedCorpGeo('corp_bal_waist_ring', () => {
    const g = new THREE.CylinderGeometry(0.62, 0.68, 0.18, 16);
    g.translate(0, -0.48, 0);
    return g;
  });
  const waistSpineGeo = getSharedCorpGeo('corp_bal_spine', () => {
    const g = new THREE.CylinderGeometry(0.45, 0.52, 0.36, 14);
    g.translate(0, -0.24, -0.02);
    return g;
  });
  const abdomenGeo = getSharedSlopedFrustum('corp_bal_abdomen', 0.64, 0.52, 0.32, 1.12, 0.92);
  const abdomen = new THREE.Mesh(abdomenGeo, SHARED_CORP_GUNMETAL_MAT);
  abdomen.position.set(0, -0.18, 0.08);
  group.add(
    new THREE.Mesh(waistRingGeo, SHARED_CORP_DARK_STEEL_MAT),
    new THREE.Mesh(waistSpineGeo, SHARED_CORP_GUNMETAL_MAT),
    abdomen
  );

  for (let s = -1; s <= 1; s += 2) {
    appendHydraulicShockCylinder(group, s * 0.47, -0.26, 0.16, 0.056, 0.42, 0, s * -0.18);
  }

  // 2. Multi-Layered Angular Sloped Chest Hull & Split Tactical Breastplates
  const thoraxGeo = getSharedSlopedFrustum('corp_bal_thorax', 0.92, 0.72, 0.58, 1.22, 1.06);
  const thorax = new THREE.Mesh(thoraxGeo, SHARED_CORP_GUNMETAL_MAT);
  thorax.position.set(0, 0.22, 0.02);
  group.add(thorax);

  // Central protruding angular sternum wedge (beveled)
  const sternumGeo = getSharedSlopedFrustum('corp_bal_sternum', 0.36, 0.48, 0.68, 0.96, 0.76);
  const sternum = new THREE.Mesh(sternumGeo, camoMats.primary);
  sternum.position.set(0, 0.2, 0.62);
  sternum.rotation.x = Math.PI / 2 - 0.32;
  group.add(sternum);

  // Upper beveled chest glacis plate + white vertical center tactical stripe
  const upperChestCapGeo = getSharedSlopedFrustum('corp_bal_chest_cap', 0.42, 0.58, 0.24, 1.18, 0.88);
  const upperChestCap = new THREE.Mesh(upperChestCapGeo, camoMats.secondary);
  upperChestCap.position.set(0, 0.46, 0.24);
  group.add(upperChestCap);

  const centerStripeGeo = getSharedCorpGeo('corp_bal_c_stripe', () => new THREE.BoxGeometry(0.11, 0.04, 0.66));
  const centerStripe = new THREE.Mesh(centerStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  centerStripe.position.set(0, 0.38, 0.62);
  centerStripe.rotation.x = 0.42;
  group.add(centerStripe);

  // Recessed Chest Reactor Core Slit (Glowing Cyan)
  const coreFrameGeo = getSharedCorpGeo('corp_bal_core_frm', () => new THREE.BoxGeometry(0.4, 0.16, 0.14));
  const coreSlitGeo = getSharedCorpGeo('corp_bal_core_slit', () => new THREE.BoxGeometry(0.28, 0.07, 0.08));
  const coreFrame = new THREE.Mesh(coreFrameGeo, SHARED_CORP_DARK_STEEL_MAT);
  coreFrame.position.set(0, 0.16, 0.89);
  const coreSlit = new THREE.Mesh(coreSlitGeo, SHARED_CORP_CYAN_VISOR_MAT);
  coreSlit.position.set(0, 0.16, 0.94);
  group.add(coreFrame, coreSlit);

  // Layered Left/Right Breastplates + Intake Vent Louvers + White Tactical Markings
  const breastGeo = getSharedSlopedFrustum('corp_bal_breast', 0.36, 0.46, 0.52, 0.94, 0.88);
  const breastSubGeo = getSharedCorpGeo('corp_bal_breast_sub', () => new THREE.BoxGeometry(0.32, 0.15, 0.26));
  const chestStripeGeo = getSharedCorpGeo('corp_bal_ch_stripe', () => new THREE.BoxGeometry(0.32, 0.045, 0.06));
  const ventSlatGeo = getSharedCorpGeo('corp_bal_vent_slat', () => new THREE.BoxGeometry(0.26, 0.025, 0.05));
  const collarPlateGeo = getSharedCorpGeo('corp_bal_collar', () => new THREE.BoxGeometry(0.34, 0.09, 0.48));

  for (let s = -1; s <= 1; s += 2) {
    const bp = new THREE.Mesh(breastGeo, camoMats.primary);
    bp.position.set(s * 0.47, 0.22, 0.44);
    bp.rotation.y = s * -0.26;
    bp.rotation.x = 0.22;
    group.add(bp);

    const stripe = new THREE.Mesh(chestStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    stripe.position.set(s * 0.49, 0.34, 0.68);
    stripe.rotation.y = s * -0.26;
    stripe.rotation.z = s * -0.18;
    group.add(stripe);

    const intake = new THREE.Mesh(breastSubGeo, SHARED_CORP_DARK_STEEL_MAT);
    intake.position.set(s * 0.48, 0.04, 0.68);
    intake.rotation.y = s * -0.22;
    group.add(intake);

    for (let v = 0; v < 2; v++) {
      const slat = new THREE.Mesh(ventSlatGeo, SHARED_CORP_GUNMETAL_MAT);
      slat.position.set(s * 0.49, 0.01 + v * 0.055, 0.8);
      slat.rotation.y = s * -0.22;
      group.add(slat);
    }

    const collar = new THREE.Mesh(collarPlateGeo, camoMats.secondary);
    collar.position.set(s * 0.44, 0.53, 0.16);
    collar.rotation.z = s * 0.22;
    group.add(collar);
  }

  // 3. Upper Tactical Sensor Pod (Precision Corporate Turret Head + Cyan Panoramic Visor)
  const sensorBaseGeo = getSharedSlopedFrustum('corp_bal_sens_base', 0.3, 0.42, 0.3, 1.06, 1.18);
  const sensorBase = new THREE.Mesh(sensorBaseGeo, camoMats.primary);
  sensorBase.position.set(0, 0.64, 0.12);
  group.add(sensorBase);

  const visorCavityGeo = getSharedCorpGeo('corp_bal_vis_cav', () => new THREE.BoxGeometry(0.46, 0.13, 0.34));
  const visorCavity = new THREE.Mesh(visorCavityGeo, SHARED_CORP_DARK_STEEL_MAT);
  visorCavity.position.set(0, 0.64, 0.26);
  group.add(visorCavity);

  const visorStripGeo = getSharedCorpGeo('corp_bal_vis_strip', () => new THREE.BoxGeometry(0.42, 0.072, 0.36));
  const visorStrip = new THREE.Mesh(visorStripGeo, SHARED_CORP_CYAN_VISOR_MAT);
  visorStrip.position.set(0, 0.64, 0.28);
  group.add(visorStrip);

  const sensorCrestGeo = getSharedCorpGeo('corp_bal_sens_crest', () => new THREE.BoxGeometry(0.14, 0.12, 0.52));
  const sensorCrest = new THREE.Mesh(sensorCrestGeo, camoMats.secondary);
  sensorCrest.position.set(0, 0.8, 0.1);
  group.add(sensorCrest);

  const crestStripeGeo = getSharedCorpGeo('corp_bal_crest_str', () => new THREE.BoxGeometry(0.06, 0.03, 0.48));
  const crestStripe = new THREE.Mesh(crestStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  crestStripe.position.set(0, 0.87, 0.1);
  group.add(crestStripe);

  // Side micro rangefinder pods on head
  const rfPodGeo = getSharedCorpGeo('corp_bal_rf_pod', () => new THREE.BoxGeometry(0.1, 0.14, 0.26));
  for (let s = -1; s <= 1; s += 2) {
    const rf = new THREE.Mesh(rfPodGeo, SHARED_CORP_GUNMETAL_MAT);
    rf.position.set(s * 0.28, 0.66, 0.08);
    group.add(rf);
  }

  // 4. Layered Side Shoulder Armor + Top Recessed Heat-Dissipation Vent Grilles (`|x| <= 1.30`)
  const pauldronMainGeo = getSharedSlopedFrustum('corp_bal_sh_main', 0.34, 0.46, 0.54, 0.84, 1.44);
  const pauldronCapGeo = getSharedSlopedFrustum('corp_bal_sh_cap', 0.24, 0.36, 0.18, 0.9, 1.34);
  const topVentBayGeo = getSharedCorpGeo('corp_bal_sh_ventbay', () => new THREE.BoxGeometry(0.28, 0.06, 0.72));
  const topVentBarGeo = getSharedCorpGeo('corp_bal_sh_ventbar', () => new THREE.BoxGeometry(0.26, 0.04, 0.055));
  const shStripeGeo = getSharedCorpGeo('corp_bal_sh_stripe', () => new THREE.BoxGeometry(0.08, 0.06, 0.86));
  const shBadgeGeo = getSharedCorpGeo('corp_bal_sh_badge', () => new THREE.BoxGeometry(0.09, 0.26, 0.64));

  for (let s = -1; s <= 1; s += 2) {
    const pGrp = new THREE.Group();
    pGrp.position.set(s * 0.84, 0.28, 0.02);
    pGrp.rotation.z = s * -0.16;

    pGrp.add(new THREE.Mesh(pauldronMainGeo, camoMats.primary));

    const cap = new THREE.Mesh(pauldronCapGeo, camoMats.secondary);
    cap.position.set(s * 0.03, 0.32, 0);
    pGrp.add(cap);

    // Top Heat-Dissipation Grille Bay (4 slotted louver bars)
    const ventBay = new THREE.Mesh(topVentBayGeo, SHARED_CORP_DARK_STEEL_MAT);
    ventBay.position.set(s * 0.03, 0.42, 0);
    pGrp.add(ventBay);

    for (let g = 0; g < 4; g++) {
      const bar = new THREE.Mesh(topVentBarGeo, SHARED_CORP_GUNMETAL_MAT);
      bar.position.set(s * 0.03, 0.45, -0.24 + g * 0.16);
      pGrp.add(bar);
    }

    // Crisp White Tactical Shoulder Trim Stripe
    const stripe = new THREE.Mesh(shStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    stripe.position.set(s * 0.24, 0.16, 0);
    pGrp.add(stripe);

    // Recessed Side Armor Trim (for damage flash / camo sync)
    const sideBadge = new THREE.Mesh(shBadgeGeo, camoMats.accent);
    sideBadge.position.set(s * 0.31, -0.06, 0);
    sideBadge.rotation.z = s * 0.24;
    pGrp.add(sideBadge);

    group.add(pGrp);
  }

  // 5. Balanced Dual Dorsal Thruster Pack + Vertical Tactical Antenna Mast
  const packCoreGeo = getSharedSlopedFrustum('corp_bal_pack', 0.56, 0.68, 0.52, 1.14, 0.82);
  const packCore = new THREE.Mesh(packCoreGeo, SHARED_CORP_GUNMETAL_MAT);
  packCore.rotation.x = -Math.PI / 2;
  packCore.position.set(0, 0.24, -0.68);
  group.add(packCore);

  const packShellGeo = getSharedCorpGeo('corp_bal_pack_shl', () => new THREE.BoxGeometry(0.92, 0.44, 0.24));
  const packShell = new THREE.Mesh(packShellGeo, camoMats.primary);
  packShell.position.set(0, 0.32, -0.78);
  group.add(packShell);

  const podCasingGeo = getSharedSlopedFrustum('corp_bal_pod', 0.18, 0.24, 0.62, 0.92, 1.05);
  for (let s = -1; s <= 1; s += 2) {
    const pod = new THREE.Mesh(podCasingGeo, camoMats.secondary);
    pod.position.set(s * 0.36, 0.3, -0.84);
    pod.rotation.x = -0.22;
    group.add(pod);

    appendCorpThrusterNozzle(group, s * 0.36, 0.18, -1.1, 0.17, 0.32, -0.22, reactorGlowMat);
  }

  // Vertical Corporate Tactical Antenna Mast (Left dorsal deck — iconic silhouette!)
  const mastBaseGeo = getSharedCorpGeo('corp_bal_mast_base', () => new THREE.CylinderGeometry(0.08, 0.11, 0.28, 10));
  const mastShaftGeo = getSharedCorpGeo('corp_bal_mast_shaft', () => new THREE.CylinderGeometry(0.026, 0.042, 1.05, 8));
  const mastTipGeo = getSharedCorpGeo('corp_bal_mast_tip', () => new THREE.BoxGeometry(0.07, 0.16, 0.12));

  const mastBase = new THREE.Mesh(mastBaseGeo, SHARED_CORP_GUNMETAL_MAT);
  mastBase.position.set(-0.42, 0.62, -0.62);
  const mastShaft = new THREE.Mesh(mastShaftGeo, SHARED_CORP_CHROME_MAT);
  mastShaft.position.set(-0.42, 1.24, -0.64);
  mastShaft.rotation.x = -0.06;
  const mastTip = new THREE.Mesh(mastTipGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  mastTip.position.set(-0.42, 1.62, -0.67);
  group.add(mastBase, mastShaft, mastTip);

  appendCorpShoulderJoints(group, 0.98, 0.96);
}

/**
 * [Phase 95-A Req 3] COLOSSUS-G0 (Corporate Heavyweight Fortress Frame):
 * - Broad, imposing multi-layered heavy armored chest block with Chobham glacis & triple cyan visor slits
 * - Large rectangular heavy shoulder armor plates with recessed heat-dissipation slits (`|x| <= 1.36` -> zero 1.30x weapon clipping)
 * - Massive dorsal cooling radiator fin array + high-output dual thruster units
 */
function buildCorpHeavyweightCore(
  group: THREE.Group,
  camoMats: FactionCamoMaterialBundle,
  reactorGlowMat: THREE.MeshStandardMaterial
): void {
  // 1. Heavy Beveled Waist Turret Ring & Layered Citadel Hull
  const turretRingGeo = getSharedCorpGeo('corp_hv_turret', () => {
    const g = new THREE.CylinderGeometry(0.76, 0.86, 0.34, 16);
    g.translate(0, -0.54, 0);
    return g;
  });
  group.add(new THREE.Mesh(turretRingGeo, SHARED_CORP_GUNMETAL_MAT));

  const lowerHullGeo = getSharedSlopedFrustum('corp_hv_low_hull', 1.08, 0.88, 0.58, 0.98, 0.88);
  const lowerHull = new THREE.Mesh(lowerHullGeo, SHARED_CORP_GUNMETAL_MAT);
  lowerHull.position.set(0, -0.18, -0.02);
  group.add(lowerHull);

  const upperCitadelGeo = getSharedSlopedFrustum('corp_hv_up_cit', 0.96, 1.14, 0.62, 1.0, 0.9);
  const upperCitadel = new THREE.Mesh(upperCitadelGeo, camoMats.primary);
  upperCitadel.position.set(0, 0.32, 0);
  group.add(upperCitadel);

  // 2. Broad Multi-Layered Heavy Armored Chest Block & Glacis Slabs
  const chestMainBlockGeo = getSharedCorpGeo('corp_hv_chest_blk', () => new THREE.BoxGeometry(1.36, 0.58, 0.58));
  const chestMainBlock = new THREE.Mesh(chestMainBlockGeo, camoMats.primary);
  chestMainBlock.position.set(0, 0.14, 0.54);
  chestMainBlock.rotation.x = -0.18;
  group.add(chestMainBlock);

  const upperGlacisSlabGeo = getSharedSlopedFrustum('corp_hv_glacis', 0.58, 0.84, 0.58, 1.18, 0.56);
  const upperGlacisSlab = new THREE.Mesh(upperGlacisSlabGeo, camoMats.secondary);
  upperGlacisSlab.position.set(0, 0.3, 0.68);
  upperGlacisSlab.rotation.x = Math.PI / 2 - 0.34;
  group.add(upperGlacisSlab);

  // Lower Heavy Armored Chin Deflector + Recessed Front Cooling Vents
  const chinPlowGeo = getSharedSlopedFrustum('corp_hv_chin', 0.72, 0.86, 0.3, 1.1, 0.46);
  const chinPlow = new THREE.Mesh(chinPlowGeo, SHARED_CORP_GUNMETAL_MAT);
  chinPlow.position.set(0, -0.24, 0.74);
  chinPlow.rotation.x = -0.42;
  group.add(chinPlow);

  // Triple Bolted Composite Armor Modules + White Tactical Stripes on Front Chest
  const chestModGeo = getSharedCorpGeo('corp_hv_ch_mod', () => new THREE.BoxGeometry(0.32, 0.24, 0.14));
  const chestStripeGeo = getSharedCorpGeo('corp_hv_ch_str', () => new THREE.BoxGeometry(0.3, 0.045, 0.06));
  for (let i = -1; i <= 1; i++) {
    const mod = new THREE.Mesh(chestModGeo, i === 0 ? camoMats.secondary : camoMats.primary);
    mod.position.set(i * 0.42, 0.14, 0.88);
    mod.rotation.x = -0.18;
    group.add(mod);

    if (i !== 0) {
      const stripe = new THREE.Mesh(chestStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
      stripe.position.set(i * 0.42, 0.28, 0.9);
      stripe.rotation.x = -0.18;
      group.add(stripe);
    }
  }

  // 3. Heavy Armored Command Cupola + Recessed Triple Cyan Optical Visor Slits
  const cupolaGeo = getSharedSlopedFrustum('corp_hv_cupola', 0.62, 0.86, 0.36, 1.08, 0.84);
  const cupola = new THREE.Mesh(cupolaGeo, camoMats.primary);
  cupola.position.set(0, 0.72, -0.02);
  group.add(cupola);

  const cupolaBrowGeo = getSharedCorpGeo('corp_hv_brow', () => new THREE.BoxGeometry(0.84, 0.12, 0.38));
  const cupolaBrow = new THREE.Mesh(cupolaBrowGeo, camoMats.secondary);
  cupolaBrow.position.set(0, 0.68, 0.52);
  group.add(cupolaBrow);

  const visorSlotFrameGeo = getSharedCorpGeo('corp_hv_vis_frm', () => new THREE.BoxGeometry(0.76, 0.16, 0.18));
  const visorSlotFrame = new THREE.Mesh(visorSlotFrameGeo, SHARED_CORP_DARK_STEEL_MAT);
  visorSlotFrame.position.set(0, 0.56, 0.62);
  group.add(visorSlotFrame);

  const visorSlitGeo = getSharedCorpGeo('corp_hv_vis_slit', () => new THREE.BoxGeometry(0.2, 0.072, 0.08));
  for (let v = -1; v <= 1; v++) {
    const slit = new THREE.Mesh(visorSlitGeo, SHARED_CORP_CYAN_VISOR_MAT);
    slit.position.set(v * 0.24, 0.56, 0.7);
    group.add(slit);
  }

  // Twin Roof White Tactical Markings
  const roofStripeGeo = getSharedCorpGeo('corp_hv_roof_str', () => new THREE.BoxGeometry(0.1, 0.03, 0.58));
  for (let s = -1; s <= 1; s += 2) {
    const rs = new THREE.Mesh(roofStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    rs.position.set(s * 0.32, 0.91, -0.02);
    group.add(rs);
  }

  // 4. Large Rectangular Heavy Armored Shoulder Plates with Heat-Dissipation Slits (`|x| <= 1.36`)
  const shBlockGeo = getSharedCorpGeo('corp_hv_sh_blk', () => new THREE.BoxGeometry(0.54, 0.76, 1.24));
  const shChamferTopGeo = getSharedSlopedFrustum('corp_hv_sh_top', 0.26, 0.42, 0.22, 0.88, 1.48);
  const shOuterPlateGeo = getSharedCorpGeo('corp_hv_sh_out', () => new THREE.BoxGeometry(0.14, 0.64, 1.14));
  const shVentRecessGeo = getSharedCorpGeo('corp_hv_sh_vrec', () => new THREE.BoxGeometry(0.32, 0.07, 0.82));
  const shVentSlitGeo = getSharedCorpGeo('corp_hv_sh_vslit', () => new THREE.BoxGeometry(0.3, 0.04, 0.06));
  const shSideSlitGeo = getSharedCorpGeo('corp_hv_sh_sslit', () => new THREE.BoxGeometry(0.06, 0.06, 0.78));
  const shStripeGeo = getSharedCorpGeo('corp_hv_sh_str', () => new THREE.BoxGeometry(0.08, 0.1, 1.18));
  const shBadgeGeo = getSharedCorpGeo('corp_hv_sh_badge', () => new THREE.BoxGeometry(0.08, 0.18, 0.86));

  for (let s = -1; s <= 1; s += 2) {
    const shGrp = new THREE.Group();
    shGrp.position.set(s * 0.94, 0.34, 0.0);
    shGrp.rotation.z = s * -0.1;

    shGrp.add(new THREE.Mesh(shBlockGeo, camoMats.primary));

    const topCap = new THREE.Mesh(shChamferTopGeo, camoMats.secondary);
    topCap.position.set(0, 0.46, 0);
    shGrp.add(topCap);

    // Top Heat-Dissipation Vent Slits (5 recessed slats)
    const ventRecess = new THREE.Mesh(shVentRecessGeo, SHARED_CORP_DARK_STEEL_MAT);
    ventRecess.position.set(0, 0.57, 0);
    shGrp.add(ventRecess);
    for (let k = 0; k < 5; k++) {
      const slat = new THREE.Mesh(shVentSlitGeo, SHARED_CORP_GUNMETAL_MAT);
      slat.position.set(0, 0.6, -0.32 + k * 0.16);
      shGrp.add(slat);
    }

    // Thick Outer Rectangular Armor Plate + Side Cooling Slits + White Tactical Band
    const outerPlate = new THREE.Mesh(shOuterPlateGeo, camoMats.secondary);
    outerPlate.position.set(s * 0.3, -0.02, 0);
    shGrp.add(outerPlate);

    for (let j = 0; j < 2; j++) {
      const sideSlit = new THREE.Mesh(shSideSlitGeo, SHARED_CORP_DARK_STEEL_MAT);
      sideSlit.position.set(s * 0.38, 0.12 - j * 0.14, 0);
      shGrp.add(sideSlit);
    }

    const whiteBand = new THREE.Mesh(shStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    whiteBand.position.set(s * 0.36, 0.28, 0);
    shGrp.add(whiteBand);

    const badge = new THREE.Mesh(shBadgeGeo, camoMats.accent);
    badge.position.set(s * 0.36, -0.24, 0);
    shGrp.add(badge);

    group.add(shGrp);
  }

  // 5. Massive Dorsal Cooling Radiator Fin Array + High-Output Dual Thruster Units
  const dorsalBaseGeo = getSharedCorpGeo('corp_hv_back_base', () => new THREE.BoxGeometry(1.48, 0.86, 0.56));
  const dorsalBase = new THREE.Mesh(dorsalBaseGeo, SHARED_CORP_GUNMETAL_MAT);
  dorsalBase.position.set(0, 0.34, -0.78);
  group.add(dorsalBase);

  const dorsalArmorCapGeo = getSharedCorpGeo('corp_hv_back_cap', () => new THREE.BoxGeometry(1.36, 0.24, 0.62));
  const dorsalArmorCap = new THREE.Mesh(dorsalArmorCapGeo, camoMats.primary);
  dorsalArmorCap.position.set(0, 0.82, -0.76);
  group.add(dorsalArmorCap);

  // 6 Vertical Heavy Cooling Radiator Fins + Cyan Thermal Core Glow Bar
  const radFinGeo = getSharedCorpGeo('corp_hv_rad_fin', () => new THREE.BoxGeometry(0.06, 0.72, 0.34));
  const radCoreGlowGeo = getSharedCorpGeo('corp_hv_rad_glow', () => new THREE.BoxGeometry(0.68, 0.44, 0.08));
  for (let f = 0; f < 6; f++) {
    const fin = new THREE.Mesh(radFinGeo, f % 2 === 0 ? SHARED_CORP_DARK_STEEL_MAT : SHARED_CORP_GUNMETAL_MAT);
    fin.position.set(-0.32 + f * 0.128, 0.42, -1.08);
    group.add(fin);
  }
  const radGlow = new THREE.Mesh(radCoreGlowGeo, reactorGlowMat);
  radGlow.position.set(0, 0.42, -1.04);
  group.add(radGlow);

  // Twin High-Output Heavy Dorsal Thruster Units flanking the radiator array
  const hvThrusterHouseGeo = getSharedCorpGeo('corp_hv_thr_house', () => {
    const g = new THREE.CylinderGeometry(0.26, 0.3, 0.68, 14);
    g.rotateX(Math.PI / 2);
    return g;
  });
  for (let s = -1; s <= 1; s += 2) {
    const housing = new THREE.Mesh(hvThrusterHouseGeo, camoMats.secondary);
    housing.position.set(s * 0.62, 0.32, -0.94);
    housing.rotation.x = -0.14;
    group.add(housing);

    appendCorpThrusterNozzle(group, s * 0.62, 0.26, -1.32, 0.25, 0.38, -0.14, reactorGlowMat);
  }

  appendCorpShoulderJoints(group, 1.02, 0.98);
}

// =====================================================================================
// 2. CORPORATE BIPEDAL CHASSIS / LEG BUILDERS (`STRIDER-X9`, `VANGUARD-M2`, `COLOSSUS-G0`)
// =====================================================================================

export function buildCorporateBipedalChassis(
  spec: MainFrameSpec,
  camo: CamoPalette
): BipedalRigResult {
  const group = new THREE.Group();
  group.name = `CorpBipedalChassis_${spec.id}`;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const primaryMaterials: THREE.MeshStandardMaterial[] = [];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [];
  const accentMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];
  const thrusterNozzlePositions: THREE.Vector3[] = [];

  const camoMats = getSharedFactionCamoMaterials('corporate', camo);
  const nozzleGlowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x00e5ff,
    emissiveIntensity: 2.2,
    metalness: 0.4,
    roughness: 0.2,
  });

  primaryMaterials.push(camoMats.primary);
  secondaryMaterials.push(camoMats.secondary);
  accentMaterials.push(camoMats.accent);
  emissiveMaterials.push(nozzleGlowMat);
  materials.push(nozzleGlowMat);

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
    buildCorpLightweightLegs(
      group,
      legs,
      thrusterNozzlePositions,
      camoMats,
      nozzleGlowMat
    );
  } else if (spec.id === 'heavyweight') {
    buildCorpHeavyweightLegs(
      group,
      legs,
      thrusterNozzlePositions,
      camoMats,
      nozzleGlowMat
    );
  } else {
    buildCorpBalancedLegs(
      group,
      legs,
      thrusterNozzlePositions,
      camoMats,
      nozzleGlowMat
    );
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
    faction: 'corporate',
    ...camoSlots,
  };
}

/**
 * [Phase 95-A Req 1] STRIDER-X9 Reverse-Joint Bipedal Legs:
 * - Exposed silver hydraulic piston cylinders along thigh & shin
 * - Sleek angled knee armor + aerodynamic heel spur
 * - High-speed articulated claw feet resting flush on Y=0
 */
function buildCorpLightweightLegs(
  group: THREE.Group,
  legs: { hip: THREE.Group; knee: THREE.Group; foot: THREE.Group; sign: number }[],
  thrusterNozzlePositions: THREE.Vector3[],
  camoMats: FactionCamoMaterialBundle,
  nozzleGlowMat: THREE.MeshStandardMaterial
): void {
  const pelvisGeo = getSharedSlopedFrustum('corp_lwl_pelvis', 0.56, 0.44, 0.38, 1.15, 0.94);
  const pelvis = new THREE.Mesh(pelvisGeo, SHARED_CORP_GUNMETAL_MAT);
  pelvis.position.set(0, 1.34, 0);
  group.add(pelvis);

  const axleGeo = getSharedCorpGeo('corp_lwl_axle', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.14, 1.36, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const axle = new THREE.Mesh(axleGeo, SHARED_CORP_CHROME_MAT);
  axle.position.set(0, 1.32, 0);
  group.add(axle);

  const groinBladeGeo = getSharedSlopedFrustum('corp_lwl_groin', 0.16, 0.34, 0.56, 0.72, 0.94);
  const groinBlade = new THREE.Mesh(groinBladeGeo, camoMats.primary);
  groinBlade.position.set(0, 1.18, 0.38);
  groinBlade.rotation.x = -0.46;
  group.add(groinBlade);

  const groinStripeGeo = getSharedCorpGeo('corp_lwl_g_str', () => new THREE.BoxGeometry(0.08, 0.36, 0.05));
  const groinStripe = new THREE.Mesh(groinStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  groinStripe.position.set(0, 1.2, 0.55);
  groinStripe.rotation.x = -0.46;
  group.add(groinStripe);

  const rearPodGeo = getSharedSlopedFrustum('corp_lwl_rpod', 0.44, 0.54, 0.34, 1.16, 0.68);
  const rearPod = new THREE.Mesh(rearPodGeo, camoMats.primary);
  rearPod.rotation.x = -Math.PI / 2;
  rearPod.position.set(0, 1.34, -0.44);
  group.add(rearPod);

  for (let s = -1; s <= 1; s += 2) {
    thrusterNozzlePositions.push(
      appendCorpThrusterNozzle(group, s * 0.26, 1.33, -0.64, 0.16, 0.32, -0.08, nozzleGlowMat)
    );
  }

  legs[0].hip.position.set(-0.66, 1.32, 0);
  legs[1].hip.position.set(0.66, 1.32, 0);
  group.add(legs[0].hip, legs[1].hip);

  const hipDrumGeo = getSharedCorpGeo('corp_lwl_hipdrum', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const hipCapGeo = getSharedCorpGeo('corp_lwl_hipcap', () => {
    const g = new THREE.CylinderGeometry(0.11, 0.11, 0.34, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const hipFinGeo = getSharedSlopedFrustum('corp_lwl_hipfin', 0.09, 0.21, 0.44, 0.46, 1.16);
  const femurGeo = getSharedCorpGeo('corp_lwl_femur', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.11, 0.72, 12);
    g.translate(0, -0.35, 0);
    return g;
  });
  const thighArmorGeo = getSharedSlopedFrustum('corp_lwl_thigh', 0.25, 0.17, 0.68, 0.82, 1.24);
  const thighStripeGeo = getSharedCorpGeo('corp_lwl_th_str', () => new THREE.BoxGeometry(0.05, 0.44, 0.1));
  const kneeHubGeo = getSharedCorpGeo('corp_lwl_khub', () => {
    const g = new THREE.CylinderGeometry(0.19, 0.19, 0.32, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeCapGeo = getSharedCorpGeo('corp_lwl_kcap', () => {
    const g = new THREE.CylinderGeometry(0.1, 0.1, 0.36, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeGuardGeo = getSharedSlopedFrustum('corp_lwl_kguard', 0.08, 0.22, 0.42, 0.76, 0.85);
  const kneeSpurGeo = getSharedSlopedFrustum('corp_lwl_kspur', 0.05, 0.16, 0.48, 0.45, 0.95);
  const shinRodGeo = getSharedCorpGeo('corp_lwl_shinrod', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.1, 0.88, 12);
    g.translate(0, -0.42, 0);
    return g;
  });
  const shinBladeGeo = getSharedSlopedFrustum('corp_lwl_shblade', 0.12, 0.18, 0.74, 0.58, 1.24);
  const shinStripeGeo = getSharedCorpGeo('corp_lwl_sh_str', () => new THREE.BoxGeometry(0.06, 0.48, 0.05));
  const ankleDrumGeo = getSharedCorpGeo('corp_lwl_ank', () => {
    const g = new THREE.CylinderGeometry(0.14, 0.15, 0.24, 12);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 0.12, 0);
    return g;
  });
  const footSoleGeo = getSharedSlopedFrustum('corp_lwl_sole', 0.21, 0.29, 0.14, 0.86, 1.46);
  const clawToeGeo = getSharedSlopedFrustum('corp_lwl_claw', 0.055, 0.11, 0.4, 0.74, 0.82);
  const clawTipGeo = getSharedCorpGeo('corp_lwl_ctip', () => {
    const g = new THREE.ConeGeometry(0.06, 0.24, 4);
    g.rotateY(Math.PI / 4);
    g.rotateX(Math.PI / 2 + 0.16);
    return g;
  });
  const clawKnuckleGeo = getSharedCorpGeo('corp_lwl_knk', () => {
    const g = new THREE.CylinderGeometry(0.05, 0.05, 0.14, 8);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const rearDewclawGeo = getSharedSlopedFrustum('corp_lwl_dew', 0.05, 0.12, 0.36, 0.76, 0.8);

  legs.forEach(({ hip, knee, foot, sign }) => {
    hip.add(
      new THREE.Mesh(hipDrumGeo, SHARED_CORP_GUNMETAL_MAT),
      new THREE.Mesh(hipCapGeo, SHARED_CORP_CHROME_MAT)
    );
    const hipFin = new THREE.Mesh(hipFinGeo, camoMats.secondary);
    hipFin.position.set(sign * 0.16, 0.08, -0.06);
    hipFin.rotation.z = sign * -0.32;
    hip.add(hipFin);

    // Forward-pitched reverse-joint upper thigh
    const thighContainer = new THREE.Group();
    thighContainer.rotation.x = -0.56;
    thighContainer.add(new THREE.Mesh(femurGeo, SHARED_CORP_DARK_STEEL_MAT));

    const thighArmor = new THREE.Mesh(thighArmorGeo, camoMats.primary);
    thighArmor.position.set(0, -0.33, 0.04);
    thighContainer.add(thighArmor);

    const tStripe = new THREE.Mesh(thighStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    tStripe.position.set(sign * 0.17, -0.3, 0.06);
    thighContainer.add(tStripe);

    // Prominent Exposed Silver Hydraulic Piston Cylinder on Thigh
    appendHydraulicShockCylinder(thighContainer, sign * 0.17, -0.34, -0.14, 0.054, 0.66);
    hip.add(thighContainer);

    // Reverse-Joint Knee / Hock Joint
    knee.position.set(0, -0.68, 0);
    thighContainer.add(knee);
    knee.add(
      new THREE.Mesh(kneeHubGeo, SHARED_CORP_GUNMETAL_MAT),
      new THREE.Mesh(kneeCapGeo, SHARED_CORP_CHROME_MAT)
    );

    const kneeGuard = new THREE.Mesh(kneeGuardGeo, camoMats.secondary);
    kneeGuard.position.set(0, 0.06, -0.2);
    kneeGuard.rotation.x = -0.5;
    knee.add(kneeGuard);

    const kneeSpur = new THREE.Mesh(kneeSpurGeo, camoMats.accent);
    kneeSpur.position.set(0, 0.08, 0.24);
    kneeSpur.rotation.x = 1.15;
    knee.add(kneeSpur);

    // Digitigrade Lower Leg / Shin
    const shinContainer = new THREE.Group();
    shinContainer.rotation.x = 1.04;
    shinContainer.add(new THREE.Mesh(shinRodGeo, SHARED_CORP_DARK_STEEL_MAT));

    const shinBlade = new THREE.Mesh(shinBladeGeo, camoMats.primary);
    shinBlade.position.set(0, -0.36, 0.14);
    shinContainer.add(shinBlade);

    const sStripe = new THREE.Mesh(shinStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    sStripe.position.set(0, -0.34, 0.26);
    shinContainer.add(sStripe);

    // Exposed Silver Rear Shin Hydraulic Actuator Piston
    appendHydraulicShockCylinder(shinContainer, sign * 0.13, -0.42, -0.14, 0.046, 0.68);

    appendCorpThrusterNozzle(shinContainer, 0, -0.24, -0.22, 0.11, 0.24, -0.38, nozzleGlowMat);
    knee.add(shinContainer);

    // High-Speed Articulated Claw Foot (Flush on Y=0)
    foot.position.set(0, -0.82, 0);
    foot.rotation.x = -0.48;
    foot.add(new THREE.Mesh(ankleDrumGeo, SHARED_CORP_CHROME_MAT));

    const sole = new THREE.Mesh(footSoleGeo, SHARED_CORP_GUNMETAL_MAT);
    sole.position.set(0, 0.07, 0.08);
    foot.add(sole);

    for (let tx = -1; tx <= 1; tx += 2) {
      const knuckle = new THREE.Mesh(clawKnuckleGeo, SHARED_CORP_CHROME_MAT);
      knuckle.position.set(tx * 0.13, 0.09, 0.28);
      foot.add(knuckle);

      const toe = new THREE.Mesh(clawToeGeo, camoMats.primary);
      toe.rotation.x = Math.PI / 2;
      toe.position.set(tx * 0.14, 0.07, 0.45);
      foot.add(toe);

      const tip = new THREE.Mesh(clawTipGeo, SHARED_CORP_GUNMETAL_MAT);
      tip.position.set(tx * 0.14, 0.05, 0.73);
      foot.add(tip);
    }

    const dewclaw = new THREE.Mesh(rearDewclawGeo, camoMats.secondary);
    dewclaw.rotation.x = -Math.PI / 2;
    dewclaw.position.set(0, 0.06, -0.38);
    foot.add(dewclaw);

    shinContainer.add(foot);
  });
}

/**
 * [Phase 95-A Req 2] VANGUARD-M2 Balanced Bipedal Legs:
 * - Articulated pelvic skirt armor plates (front & side) with white tactical markings
 * - Detailed knee & ankle rotary joint hubs with chrome axle caps
 * - Twin calf hydraulic pistons + split-toe corporate tactical combat boots
 */
function buildCorpBalancedLegs(
  group: THREE.Group,
  legs: { hip: THREE.Group; knee: THREE.Group; foot: THREE.Group; sign: number }[],
  thrusterNozzlePositions: THREE.Vector3[],
  camoMats: FactionCamoMaterialBundle,
  nozzleGlowMat: THREE.MeshStandardMaterial
): void {
  const pelvisCoreGeo = getSharedSlopedFrustum('corp_ball_pelv', 0.84, 0.72, 0.44, 1.12, 0.92);
  const pelvisCore = new THREE.Mesh(pelvisCoreGeo, SHARED_CORP_GUNMETAL_MAT);
  pelvisCore.position.set(0, 1.26, 0);
  group.add(pelvisCore);

  const crotchGeo = getSharedSlopedFrustum('corp_ball_crotch', 0.32, 0.44, 0.48, 0.88, 0.78);
  const crotch = new THREE.Mesh(crotchGeo, camoMats.primary);
  crotch.position.set(0, 1.16, 0.44);
  crotch.rotation.x = -0.26;
  group.add(crotch);

  const crotchStripeGeo = getSharedCorpGeo('corp_ball_cstr', () => new THREE.BoxGeometry(0.1, 0.32, 0.05));
  const crotchStripe = new THREE.Mesh(crotchStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  crotchStripe.position.set(0, 1.18, 0.62);
  crotchStripe.rotation.x = -0.26;
  group.add(crotchStripe);

  // Articulated Front & Side Pelvic Skirt Armor Plates
  const frontSkirtGeo = getSharedCorpGeo('corp_ball_fskirt', () => new THREE.BoxGeometry(0.32, 0.36, 0.1));
  const skirtStripeGeo = getSharedCorpGeo('corp_ball_sstr', () => new THREE.BoxGeometry(0.28, 0.045, 0.05));
  const sideTassetGeo = getSharedSlopedFrustum('corp_ball_tasset', 0.16, 0.24, 0.4, 0.65, 1.65);

  for (let s = -1; s <= 1; s += 2) {
    const fSkirt = new THREE.Mesh(frontSkirtGeo, camoMats.secondary);
    fSkirt.position.set(s * 0.36, 1.16, 0.47);
    fSkirt.rotation.x = -0.22;
    fSkirt.rotation.y = s * 0.18;
    group.add(fSkirt);

    const sStripe = new THREE.Mesh(skirtStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    sStripe.position.set(s * 0.37, 1.05, 0.54);
    sStripe.rotation.x = -0.22;
    sStripe.rotation.y = s * 0.18;
    group.add(sStripe);

    const tasset = new THREE.Mesh(sideTassetGeo, camoMats.primary);
    tasset.position.set(s * 0.68, 1.22, 0.02);
    tasset.rotation.z = s * -0.22;
    group.add(tasset);
  }

  const rearPackGeo = getSharedSlopedFrustum('corp_ball_rpack', 0.56, 0.66, 0.34, 1.1, 0.68);
  const rearPack = new THREE.Mesh(rearPackGeo, camoMats.primary);
  rearPack.rotation.x = -Math.PI / 2;
  rearPack.position.set(0, 1.26, -0.44);
  group.add(rearPack);

  for (let s = -1; s <= 1; s += 2) {
    thrusterNozzlePositions.push(
      appendCorpThrusterNozzle(group, s * 0.28, 1.25, -0.64, 0.18, 0.34, -0.08, nozzleGlowMat)
    );
  }

  legs[0].hip.position.set(-0.76, 1.24, 0);
  legs[1].hip.position.set(0.76, 1.24, 0);
  group.add(legs[0].hip, legs[1].hip);

  const hipDrumGeo = getSharedCorpGeo('corp_ball_hdrum', () => {
    const g = new THREE.CylinderGeometry(0.26, 0.26, 0.36, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const thighCoreGeo = getSharedCorpGeo('corp_ball_tcore', () => {
    const g = new THREE.CylinderGeometry(0.19, 0.22, 0.68, 12);
    g.translate(0, -0.32, 0);
    return g;
  });
  const thighArmorGeo = getSharedSlopedFrustum('corp_ball_tarm', 0.28, 0.34, 0.64, 0.96, 1.12);
  const thighFlangeGeo = getSharedCorpGeo('corp_ball_tflg', () => new THREE.BoxGeometry(0.1, 0.54, 0.38));
  const kneeHubGeo = getSharedCorpGeo('corp_ball_khub', () => {
    const g = new THREE.CylinderGeometry(0.24, 0.24, 0.42, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeAxleCapGeo = getSharedCorpGeo('corp_ball_kcap', () => {
    const g = new THREE.CylinderGeometry(0.13, 0.13, 0.46, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeGuardGeo = getSharedSlopedFrustum('corp_ball_kgrd', 0.24, 0.34, 0.48, 0.94, 0.68);
  const kneeCrestGeo = getSharedCorpGeo('corp_ball_kcrst', () => new THREE.BoxGeometry(0.18, 0.26, 0.14));
  const kneeStripeGeo = getSharedCorpGeo('corp_ball_kstr', () => new THREE.BoxGeometry(0.24, 0.05, 0.06));
  const shinFrameGeo = getSharedCorpGeo('corp_ball_sfrm', () => {
    const g = new THREE.CylinderGeometry(0.2, 0.18, 0.78, 12);
    g.translate(0, -0.38, -0.02);
    return g;
  });
  const shinGreaveGeo = getSharedSlopedFrustum('corp_ball_sgrv', 0.28, 0.36, 0.72, 0.94, 1.14);
  const shinBladeGeo = getSharedCorpGeo('corp_ball_sbld', () => new THREE.BoxGeometry(0.22, 0.62, 0.14));
  const ankleHubGeo = getSharedCorpGeo('corp_ball_ahub', () => {
    const g = new THREE.CylinderGeometry(0.18, 0.18, 0.44, 14);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 0.18, 0);
    return g;
  });
  const ankleCapGeo = getSharedCorpGeo('corp_ball_acap', () => {
    const g = new THREE.CylinderGeometry(0.1, 0.1, 0.48, 12);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 0.18, 0);
    return g;
  });
  const ankleGuardGeo = getSharedSlopedFrustum('corp_ball_agrd', 0.26, 0.34, 0.18, 0.96, 0.85);
  const bootSoleGeo = getSharedCorpGeo('corp_ball_sole', () => {
    const g = new THREE.BoxGeometry(0.52, 0.14, 0.92);
    g.translate(0, 0.07, 0.08);
    return g;
  });
  const toeGeo = getSharedSlopedFrustum('corp_ball_toe', 0.14, 0.2, 0.16, 0.92, 1.35);
  const heelGeo = getSharedCorpGeo('corp_ball_heel', () => {
    const g = new THREE.BoxGeometry(0.36, 0.14, 0.34);
    g.translate(0, 0.07, -0.44);
    return g;
  });

  legs.forEach(({ hip, knee, foot, sign }) => {
    hip.add(new THREE.Mesh(hipDrumGeo, SHARED_CORP_GUNMETAL_MAT));

    const thighContainer = new THREE.Group();
    thighContainer.rotation.x = -0.32;
    thighContainer.add(new THREE.Mesh(thighCoreGeo, SHARED_CORP_DARK_STEEL_MAT));

    const thighArmor = new THREE.Mesh(thighArmorGeo, camoMats.primary);
    thighArmor.position.set(0, -0.3, 0.04);
    thighContainer.add(thighArmor);

    const flange = new THREE.Mesh(thighFlangeGeo, camoMats.secondary);
    flange.position.set(sign * 0.23, -0.3, -0.02);
    thighContainer.add(flange);

    appendHydraulicShockCylinder(thighContainer, sign * -0.18, -0.32, -0.14, 0.048, 0.62);
    hip.add(thighContainer);

    knee.position.set(0, -0.64, 0);
    thighContainer.add(knee);

    // Precision Knee Rotary Hub + Chrome Center Cap + Layered Knee Shield
    knee.add(
      new THREE.Mesh(kneeHubGeo, SHARED_CORP_GUNMETAL_MAT),
      new THREE.Mesh(kneeAxleCapGeo, SHARED_CORP_CHROME_MAT)
    );
    const kneeGuard = new THREE.Mesh(kneeGuardGeo, camoMats.primary);
    kneeGuard.position.set(0, 0.06, 0.26);
    kneeGuard.rotation.x = 0.24;
    knee.add(kneeGuard);

    const kneeCrest = new THREE.Mesh(kneeCrestGeo, camoMats.accent);
    kneeCrest.position.set(0, 0.14, 0.36);
    kneeCrest.rotation.x = 0.3;
    knee.add(kneeCrest);

    const kStripe = new THREE.Mesh(kneeStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    kStripe.position.set(0, 0.02, 0.42);
    kStripe.rotation.x = 0.24;
    knee.add(kStripe);

    const shinContainer = new THREE.Group();
    shinContainer.rotation.x = 0.64;
    shinContainer.add(new THREE.Mesh(shinFrameGeo, SHARED_CORP_DARK_STEEL_MAT));

    const shinGreave = new THREE.Mesh(shinGreaveGeo, camoMats.primary);
    shinGreave.position.set(0, -0.38, 0.06);
    shinContainer.add(shinGreave);

    const shinBlade = new THREE.Mesh(shinBladeGeo, camoMats.secondary);
    shinBlade.position.set(0, -0.36, 0.28);
    shinBlade.rotation.x = -0.08;
    shinContainer.add(shinBlade);

    for (let ax = -1; ax <= 1; ax += 2) {
      appendHydraulicShockCylinder(shinContainer, ax * 0.15, -0.45, -0.2, 0.044, 0.54);
    }

    appendCorpThrusterNozzle(shinContainer, 0, -0.28, -0.28, 0.13, 0.26, -0.3, nozzleGlowMat);
    knee.add(shinContainer);

    // Ankle Hub + Split-Toe Tactical Combat Boot
    foot.position.set(0, -0.76, 0);
    foot.rotation.x = -0.32;
    foot.add(
      new THREE.Mesh(ankleHubGeo, SHARED_CORP_GUNMETAL_MAT),
      new THREE.Mesh(ankleCapGeo, SHARED_CORP_CHROME_MAT),
      new THREE.Mesh(bootSoleGeo, SHARED_CORP_DARK_STEEL_MAT),
      new THREE.Mesh(heelGeo, SHARED_CORP_GUNMETAL_MAT)
    );

    const ankleGuard = new THREE.Mesh(ankleGuardGeo, camoMats.secondary);
    ankleGuard.position.set(0, 0.2, 0.14);
    foot.add(ankleGuard);

    for (let tx = -1; tx <= 1; tx += 2) {
      const toe = new THREE.Mesh(toeGeo, camoMats.primary);
      toe.position.set(tx * 0.15, 0.1, 0.58);
      foot.add(toe);
    }

    shinContainer.add(foot);
  });
}

/**
 * [Phase 95-A Req 3] COLOSSUS-G0 Heavy Armored Bipedal Legs:
 * - Thick A-line heavy armored thighs & flared siege greaves
 * - Dual exposed heavy silver hydraulic shock absorbers on thighs & calves
 * - Wide, rock-solid Stabilizer Foot with lateral outriggers & heel anchor
 */
function buildCorpHeavyweightLegs(
  group: THREE.Group,
  legs: { hip: THREE.Group; knee: THREE.Group; foot: THREE.Group; sign: number }[],
  thrusterNozzlePositions: THREE.Vector3[],
  camoMats: FactionCamoMaterialBundle,
  nozzleGlowMat: THREE.MeshStandardMaterial
): void {
  const pelvisCoreGeo = getSharedSlopedFrustum('corp_hvl_pelv', 0.84, 0.76, 0.48, 1.08, 0.92);
  const pelvisCore = new THREE.Mesh(pelvisCoreGeo, SHARED_CORP_GUNMETAL_MAT);
  pelvisCore.position.set(0, 1.38, 0);
  group.add(pelvisCore);

  const waistPedGeo = getSharedCorpGeo('corp_hvl_wped', () => {
    const g = new THREE.CylinderGeometry(0.62, 0.72, 0.34, 16);
    g.translate(0, 1.58, 0);
    return g;
  });
  const hipAxleGeo = getSharedCorpGeo('corp_hvl_haxle', () => {
    const g = new THREE.CylinderGeometry(0.24, 0.24, 1.68, 16);
    g.rotateZ(Math.PI / 2);
    g.translate(0, 1.36, 0);
    return g;
  });
  group.add(
    new THREE.Mesh(waistPedGeo, SHARED_CORP_DARK_STEEL_MAT),
    new THREE.Mesh(hipAxleGeo, SHARED_CORP_CHROME_MAT)
  );

  const hipYokeGeo = getSharedSlopedFrustum('corp_hvl_hyoke', 0.32, 0.38, 0.42, 0.9, 1.08);
  for (let s = -1; s <= 1; s += 2) {
    appendHydraulicShockCylinder(group, s * 0.56, 1.52, 0.14, 0.082, 0.4, 0, s * 0.18);
    const yoke = new THREE.Mesh(hipYokeGeo, camoMats.primary);
    yoke.position.set(s * 0.62, 1.4, 0);
    group.add(yoke);
  }

  const groinGeo = getSharedSlopedFrustum('corp_hvl_groin', 0.44, 0.56, 0.58, 0.98, 0.78);
  const groin = new THREE.Mesh(groinGeo, camoMats.primary);
  groin.position.set(0, 1.24, 0.48);
  groin.rotation.x = -0.2;
  group.add(groin);

  const groinStripeGeo = getSharedCorpGeo('corp_hvl_gstr', () => new THREE.BoxGeometry(0.42, 0.08, 0.06));
  const groinStripe = new THREE.Mesh(groinStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
  groinStripe.position.set(0, 1.32, 0.74);
  groinStripe.rotation.x = -0.2;
  group.add(groinStripe);

  const groinBumpGeo = getSharedCorpGeo('corp_hvl_gbump', () => {
    const g = new THREE.BoxGeometry(0.48, 0.18, 0.26);
    g.translate(0, 1.06, 0.62);
    return g;
  });
  group.add(new THREE.Mesh(groinBumpGeo, camoMats.secondary));

  const rearPackGeo = getSharedSlopedFrustum('corp_hvl_rpack', 0.62, 0.7, 0.4, 1.1, 0.72);
  const rearPack = new THREE.Mesh(rearPackGeo, camoMats.primary);
  rearPack.rotation.x = -Math.PI / 2;
  rearPack.position.set(0, 1.4, -0.5);
  group.add(rearPack);

  for (let s = -1; s <= 1; s += 2) {
    thrusterNozzlePositions.push(
      appendCorpThrusterNozzle(group, s * 0.34, 1.38, -0.74, 0.22, 0.4, -0.06, nozzleGlowMat)
    );
  }

  legs[0].hip.position.set(-0.76, 1.38, 0);
  legs[1].hip.position.set(0.76, 1.38, 0);
  group.add(legs[0].hip, legs[1].hip);

  const hipDrumGeo = getSharedCorpGeo('corp_hvl_hdrum', () => {
    const g = new THREE.CylinderGeometry(0.35, 0.35, 0.46, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const hipCapGeo = getSharedCorpGeo('corp_hvl_hcap', () => {
    const g = new THREE.CylinderGeometry(0.22, 0.26, 0.14, 14);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const thighCylGeo = getSharedCorpGeo('corp_hvl_tcyl', () => {
    const g = new THREE.CylinderGeometry(0.36, 0.41, 0.72, 16);
    g.translate(0, -0.34, 0);
    return g;
  });
  const thighOuterGeo = getSharedSlopedFrustum('corp_hvl_tout', 0.34, 0.4, 0.64, 0.7, 1.18);
  const thighFrontGeo = getSharedSlopedFrustum('corp_hvl_tfrt', 0.32, 0.38, 0.62, 0.96, 0.68);
  const kneeDrumGeo = getSharedCorpGeo('corp_hvl_kdrum', () => {
    const g = new THREE.CylinderGeometry(0.35, 0.35, 0.56, 16);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeCapGeo = getSharedCorpGeo('corp_hvl_kcap', () => {
    const g = new THREE.CylinderGeometry(0.18, 0.18, 0.62, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const kneeShieldGeo = getSharedSlopedFrustum('corp_hvl_kshld', 0.38, 0.48, 0.56, 1.08, 0.68);
  const kneeStripeGeo = getSharedCorpGeo('corp_hvl_kstr', () => new THREE.BoxGeometry(0.46, 0.1, 0.12));
  const shinPillarGeo = getSharedCorpGeo('corp_hvl_spil', () => {
    const g = new THREE.CylinderGeometry(0.4, 0.5, 0.82, 16);
    g.translate(0, -0.39, 0);
    return g;
  });
  const outerCalfGeo = getSharedSlopedFrustum('corp_hvl_ocalf', 0.34, 0.46, 0.74, 0.74, 1.24);
  const shinCollarGeo = getSharedCorpGeo('corp_hvl_scol', () => {
    const g = new THREE.CylinderGeometry(0.48, 0.52, 0.2, 16);
    g.translate(0, -0.58, 0);
    return g;
  });
  const frontShinGeo = getSharedSlopedFrustum('corp_hvl_fshin', 0.36, 0.46, 0.68, 1.06, 0.64);
  const ankleHubGeo = getSharedCorpGeo('corp_hvl_ahub', () => {
    const g = new THREE.CylinderGeometry(0.32, 0.38, 0.24, 16);
    g.translate(0, 0.2, 0.02);
    return g;
  });
  const flatSoleGeo = getSharedCorpGeo('corp_hvl_sole', () => {
    const g = new THREE.BoxGeometry(0.92, 0.16, 1.26);
    g.translate(0, 0.08, 0.1);
    return g;
  });
  const footDeckGeo = getSharedSlopedFrustum('corp_hvl_fdeck', 0.54, 0.74, 0.22, 1.04, 1.34);
  const toePadGeo = getSharedCorpGeo('corp_hvl_toe', () => new THREE.BoxGeometry(0.32, 0.15, 0.44));
  const outriggerGeo = getSharedCorpGeo('corp_hvl_outrig', () => new THREE.BoxGeometry(0.18, 0.14, 0.56));
  const heelPadGeo = getSharedCorpGeo('corp_hvl_heel', () => {
    const g = new THREE.BoxGeometry(0.72, 0.15, 0.42);
    g.translate(0, 0.075, -0.58);
    return g;
  });

  legs.forEach(({ hip, knee, foot, sign }) => {
    hip.add(new THREE.Mesh(hipDrumGeo, SHARED_CORP_GUNMETAL_MAT));
    const hCap = new THREE.Mesh(hipCapGeo, camoMats.accent);
    hCap.position.set(sign * 0.25, 0, 0);
    hip.add(hCap);

    // Outward-canted Heavy A-Line Thigh
    const thighContainer = new THREE.Group();
    thighContainer.rotation.x = -0.18;
    thighContainer.rotation.z = sign * 0.065;
    thighContainer.add(new THREE.Mesh(thighCylGeo, camoMats.primary));

    const thighOuter = new THREE.Mesh(thighOuterGeo, camoMats.secondary);
    thighOuter.position.set(sign * 0.22, -0.34, 0.02);
    thighContainer.add(thighOuter);

    const thighFront = new THREE.Mesh(thighFrontGeo, SHARED_CORP_GUNMETAL_MAT);
    thighFront.position.set(0, -0.34, 0.28);
    thighContainer.add(thighFront);

    // Dual Parallel Heavy Silver Hydraulic Shock Absorbers on Outer Thigh
    for (let pz = -1; pz <= 1; pz += 2) {
      appendHydraulicShockCylinder(thighContainer, sign * 0.38, -0.32, pz * 0.18, 0.078, 0.66);
    }
    hip.add(thighContainer);

    knee.position.set(0, -0.66, 0);
    thighContainer.add(knee);
    knee.add(
      new THREE.Mesh(kneeDrumGeo, SHARED_CORP_GUNMETAL_MAT),
      new THREE.Mesh(kneeCapGeo, SHARED_CORP_CHROME_MAT)
    );

    const kneeShield = new THREE.Mesh(kneeShieldGeo, camoMats.primary);
    kneeShield.position.set(0, 0.06, 0.38);
    kneeShield.rotation.x = 0.14;
    knee.add(kneeShield);

    const kStripe = new THREE.Mesh(kneeStripeGeo, SHARED_CORP_WHITE_STRIPE_MAT);
    kStripe.position.set(0, 0.18, 0.58);
    knee.add(kStripe);

    const shinContainer = new THREE.Group();
    shinContainer.rotation.x = 0.34;
    shinContainer.add(
      new THREE.Mesh(shinPillarGeo, camoMats.primary),
      new THREE.Mesh(shinCollarGeo, SHARED_CORP_DARK_STEEL_MAT)
    );

    const outerCalf = new THREE.Mesh(outerCalfGeo, camoMats.secondary);
    outerCalf.position.set(sign * 0.26, -0.4, 0.02);
    outerCalf.rotation.z = sign * 0.06;
    shinContainer.add(outerCalf);

    const frontShin = new THREE.Mesh(frontShinGeo, SHARED_CORP_GUNMETAL_MAT);
    frontShin.position.set(0, -0.4, 0.38);
    shinContainer.add(frontShin);

    // Dual Parallel Heavy Hydraulic Shock Absorbers on Rear Calf
    for (let cx = -1; cx <= 1; cx += 2) {
      appendHydraulicShockCylinder(shinContainer, cx * 0.2, -0.4, -0.38, 0.072, 0.72);
    }

    appendCorpThrusterNozzle(shinContainer, 0, -0.28, -0.48, 0.18, 0.32, -0.22, nozzleGlowMat);
    knee.add(shinContainer);

    // Extra-Wide Planted Heavy Stabilizer Foot (Flush on Y=0)
    foot.position.set(0, -0.75, 0);
    foot.rotation.x = -0.16;
    foot.rotation.z = -sign * 0.065;
    foot.add(
      new THREE.Mesh(ankleHubGeo, SHARED_CORP_GUNMETAL_MAT),
      new THREE.Mesh(flatSoleGeo, SHARED_CORP_DARK_STEEL_MAT),
      new THREE.Mesh(heelPadGeo, camoMats.secondary)
    );

    const footDeck = new THREE.Mesh(footDeckGeo, camoMats.primary);
    footDeck.position.set(0, 0.22, 0.12);
    foot.add(footDeck);

    // Dual Front Stabilizer Toes + Lateral Outrigger Stabilizer Clamps
    for (let tx = -1; tx <= 1; tx += 2) {
      const toePad = new THREE.Mesh(toePadGeo, camoMats.primary);
      toePad.position.set(tx * 0.27, 0.075, 0.79);
      foot.add(toePad);

      const outrigger = new THREE.Mesh(outriggerGeo, SHARED_CORP_GUNMETAL_MAT);
      outrigger.position.set(tx * 0.5, 0.07, 0.12);
      foot.add(outrigger);
    }

    shinContainer.add(foot);
  });
}
