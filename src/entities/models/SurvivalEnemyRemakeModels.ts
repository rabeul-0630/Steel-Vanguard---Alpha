/**
 * @file SurvivalEnemyRemakeModels.ts
 * @description [Phase 89] Dedicated High-Detail Heavy Industrial Remake Builders for Survival Mode General Mobs (3 Roles):
 * 1. `buildMeleeRemakeModel()` (`STRIKE-UNIT`):
 *    - Agile bipedal assault mech with forward-raked sloped armor chest prow, glowing crimson mono-eye/visor sensor,
 *      aerodynamic sloped shoulder armor with micro booster vents, forearm rotary elbow joints seamlessly linked to
 *      Phase 86 dual high-frequency vibro-blade gauntlets, exposed silver/dark-metal hydraulic leg pistons between
 *      dual thigh/shin armor plates, beveled knee guards, and high-speed 3-toe claw feet (`Claw Foot`).
 * 2. `buildSniperRemakeModel()` (`SNIPER-UNIT`):
 *    - Low, wide 4-legged heavy quadruped sniper mech with polygonal beveled sloped turret carapace, precision front
 *      blue optical targeting sensor, large rear recoil-stabilizing counterweight & heat radiator grille, thick outer
 *      sloped leg armor shields + inner exposed hydraulic cylinders & rotary hubs + ground-anchoring spike feet
 *      (`Anchor Foot`), and prominent central ventral leap thruster bell + cooling ring for 3-stage booster leaps.
 * 3. `buildArtilleryRemakeModel()` (`SIEGE-ARTILLERY`):
 *    - Armless heavy bipedal/hovering siege artillery mech with massive multi-layered sloped side armor shields
 *      (staggered ERA reactive armor blocks + visible bolt/rivet studs), upper ballistic radar/fire-control antenna fin,
 *      reinforced dorsal gantry mount + hydraulic lift cylinders supporting Phase 86 twin 4-barrel cluster cannon pods,
 *      recessed under-chassis leg storage bay (`Leg Bay`) + oversized hover thruster nozzle, and heavy reverse-joint
 *      legs with hydraulic shock absorbers.
 *
 * Optimization & Compatibility:
 * - 100% of static geometries and static materials are cached at module scope (`userData.shared = true`).
 * - Exact Phase 82 scale/ground contact (`Y = 0.00`), Phase 86 weapon pivots/muzzles, Phase 76 X-Ray silhouettes,
 *   and Phase 79 `cleanupBattleScene()` disposal contracts are preserved 100%.
 */

import * as THREE from 'three';
import {
  attachPhase86MeleeVibroGauntlet,
  buildLongSniperCannon,
  buildQuadBarrelClusterPod,
  ClusterArtilleryModelRig,
  MeleeStrikerModelRig,
  QuadSniperModelRig,
  SpiderLegJoint,
  SurvivalBipedalLegsRig,
} from './SurvivalEnemyModels';

// ============================================================================
// Module-Scope Shared Geometry & Material Cache (userData.shared = true)
// ============================================================================

const _geoCache = new Map<string, THREE.BufferGeometry>();
const _matCache = new Map<string, THREE.Material>();

function sharedGeo<T extends THREE.BufferGeometry>(
  key: string,
  factory: () => T
): T {
  const cached = _geoCache.get(key);
  if (cached) return cached as T;
  const created = factory();
  created.userData.shared = true;
  _geoCache.set(key, created);
  return created;
}

function sharedStdMat(
  key: string,
  params: THREE.MeshStandardMaterialParameters
): THREE.MeshStandardMaterial {
  const cached = _matCache.get(key);
  if (cached) return cached as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshStandardMaterial(params);
  mat.userData.shared = true;
  _matCache.set(key, mat);
  return mat;
}

function sharedBasicMat(
  key: string,
  params: THREE.MeshBasicMaterialParameters
): THREE.MeshBasicMaterial {
  const cached = _matCache.get(key);
  if (cached) return cached as THREE.MeshBasicMaterial;
  const mat = new THREE.MeshBasicMaterial(params);
  mat.userData.shared = true;
  _matCache.set(key, mat);
  return mat;
}

function sharedExtrudedShape(
  key: string,
  points: readonly [number, number][],
  depth: number,
  bevelSize = 0.015,
  bevelThickness = 0.015,
  postTransform?: (geo: THREE.BufferGeometry) => void
): THREE.BufferGeometry {
  return sharedGeo(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) {
      shape.lineTo(points[i][0], points[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevelSize > 0,
      bevelSegments: 1,
      steps: 1,
      bevelSize,
      bevelThickness,
    });
    geo.translate(0, 0, -depth * 0.5);
    if (postTransform) {
      postTransform(geo);
    }
    geo.computeVertexNormals();
    return geo;
  });
}

function makeMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  castShadow = true,
  receiveShadow = true
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

/** Shared industrial hydraulic cylinder + brass seal collar + chrome piston rod */
function attachRemakeHydraulicPiston(
  parent: THREE.Object3D,
  keyPrefix: string,
  x: number,
  y: number,
  z: number,
  length: number,
  rotX: number,
  rotZ = 0,
  radiusScale = 1.0
): void {
  const cylMat = sharedStdMat('s89_dark_joint', {
    color: 0x161b22,
    metalness: 0.84,
    roughness: 0.34,
    flatShading: true,
  });
  const chromeMat = sharedStdMat('s89_chrome_rod', {
    color: 0xd5deea,
    metalness: 0.95,
    roughness: 0.15,
  });
  const collarMat = sharedStdMat('s89_brass_trim', {
    color: 0xc28e3a,
    metalness: 0.88,
    roughness: 0.26,
  });

  const cylGeo = sharedGeo(
    `${keyPrefix}_cyl_${length.toFixed(2)}_${radiusScale.toFixed(2)}`,
    () =>
      new THREE.CylinderGeometry(
        0.056 * radiusScale,
        0.06 * radiusScale,
        length * 0.54,
        8
      )
  );
  const collarGeo = sharedGeo(
    `${keyPrefix}_col_${radiusScale.toFixed(2)}`,
    () =>
      new THREE.CylinderGeometry(
        0.068 * radiusScale,
        0.068 * radiusScale,
        0.042 * radiusScale,
        8
      )
  );
  const rodGeo = sharedGeo(
    `${keyPrefix}_rod_${length.toFixed(2)}_${radiusScale.toFixed(2)}`,
    () =>
      new THREE.CylinderGeometry(
        0.032 * radiusScale,
        0.032 * radiusScale,
        length * 0.96,
        8
      )
  );

  const pGroup = new THREE.Group();
  pGroup.position.set(x, y, z);
  pGroup.rotation.set(rotX, 0, rotZ);

  const cyl = makeMesh(cylGeo, cylMat, false, false);
  cyl.position.y = length * 0.18;
  const collar = makeMesh(collarGeo, collarMat, false, false);
  collar.position.y = -length * 0.08;
  const rod = makeMesh(rodGeo, chromeMat, false, false);
  rod.position.y = -length * 0.06;

  pGroup.add(cyl, collar, rod);
  parent.add(pGroup);
}

// ============================================================================
// 1. MELEE STRIKER REMAKE (`buildMeleeRemakeModel` / `STRIKE-UNIT`)
//    Agile bipedal striker with sloped chest prow, crimson mono-eye/visor,
//    aerodynamic shoulder armor + micro vents, exposed leg hydraulics,
//    high-speed 3-toe claw feet, and seamless Phase 86 dual vibro-blade link.
// ============================================================================

export function buildMeleeRemakeModel(): MeleeStrikerModelRig {
  const group = new THREE.Group();
  group.name = 'SurvivalMeleeRemakeModel_Phase89';

  // Per-instance hit-flash & emissive materials
  const primaryArmorMat = new THREE.MeshStandardMaterial({
    color: 0xb01e24, // Weathered crimson tactical striker armor
    metalness: 0.58,
    roughness: 0.36,
    emissive: 0x1a0305,
    emissiveIntensity: 0.24,
    flatShading: true,
  });
  const sensorBladeGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff3b1f,
    emissive: 0xff2233,
    emissiveIntensity: 2.4,
    roughness: 0.16,
    metalness: 0.14,
  });

  // Shared static industrial materials
  const darkFrameMat = sharedStdMat('s89_dark_frame', {
    color: 0x1e242e,
    metalness: 0.82,
    roughness: 0.36,
    flatShading: true,
  });
  const gunmetalMat = sharedStdMat('s89_gunmetal', {
    color: 0x3b4452,
    metalness: 0.76,
    roughness: 0.38,
    flatShading: true,
  });
  const darkCrimsonMat = sharedStdMat('s89_melee_dark_crimson', {
    color: 0x64141a,
    metalness: 0.62,
    roughness: 0.4,
    flatShading: true,
  });
  const darkJointMat = sharedStdMat('s89_dark_joint', {
    color: 0x161b22,
    metalness: 0.84,
    roughness: 0.34,
    flatShading: true,
  });
  const steelTrimMat = sharedStdMat('s89_steel_trim', {
    color: 0x8a97a8,
    metalness: 0.86,
    roughness: 0.26,
    flatShading: true,
  });
  const brassTrimMat = sharedStdMat('s89_brass_trim', {
    color: 0xc28e3a,
    metalness: 0.88,
    roughness: 0.26,
  });
  const ventGlowMat = sharedStdMat('s89_melee_vent_glow', {
    color: 0xf97316,
    emissive: 0xea580c,
    emissiveIntensity: 1.4,
    roughness: 0.25,
    metalness: 0.2,
  });

  // ── 1. Sculpted Pelvis & Sloped Hip Armor Skirt ──
  const pelvisBlock = makeMesh(
    sharedGeo('s89_m_pelvis', () => new THREE.BoxGeometry(0.9, 0.34, 0.76)),
    darkFrameMat
  );
  pelvisBlock.position.set(0, 1.48, 0);
  group.add(pelvisBlock);

  const frontCodpiece = makeMesh(
    sharedExtrudedShape(
      's89_m_codpiece',
      [
        [-0.28, 0.18],
        [0.28, 0.18],
        [0.18, -0.24],
        [-0.18, -0.24],
      ],
      0.24,
      0.015,
      0.015
    ),
    primaryArmorMat
  );
  frontCodpiece.position.set(0, 1.38, 0.38);
  frontCodpiece.rotation.x = -0.24;
  group.add(frontCodpiece);

  const sideSkirtGeo = sharedExtrudedShape(
    's89_m_side_skirt',
    [
      [-0.3, 0.16],
      [0.34, 0.12],
      [0.26, -0.18],
      [-0.26, -0.14],
    ],
    0.14,
    0.012,
    0.012,
    (g) => g.rotateY(-Math.PI / 2)
  );
  for (const side of [-1, 1] as const) {
    const skirt = makeMesh(sideSkirtGeo, darkCrimsonMat);
    skirt.position.set(side * 0.52, 1.48, 0.04);
    skirt.rotation.z = -side * 0.22;
    group.add(skirt);
  }

  // ── 2. Reverse-Joint Bipedal Legs (Dual Armor Plates + Exposed Pistons + Knee Guard + 3-Toe Claw Foot) ──
  const thighOuterGeo = sharedExtrudedShape(
    's89_m_thigh_outer_p',
    [
      [-0.22, 0.36],
      [0.26, 0.3],
      [0.18, -0.34],
      [-0.18, -0.32],
    ],
    0.12,
    0.014,
    0.014,
    (g) => g.rotateY(-Math.PI / 2)
  );
  const shinGreaveGeo = sharedExtrudedShape(
    's89_m_shin_greave_p',
    [
      [-0.17, 0.34],
      [0.17, 0.34],
      [0.12, -0.34],
      [-0.12, -0.34],
    ],
    0.16,
    0.014,
    0.014
  );
  const kneeShieldGeo = sharedExtrudedShape(
    's89_m_knee_shield',
    [
      [-0.16, 0.18],
      [0.16, 0.18],
      [0.11, -0.18],
      [-0.11, -0.18],
    ],
    0.16,
    0.014,
    0.014
  );
  const clawToeGeo = sharedExtrudedShape(
    's89_m_claw_toe',
    [
      [-0.06, 0.08],
      [0.06, 0.08],
      [0.04, -0.07],
      [-0.04, -0.07],
    ],
    0.42,
    0.01,
    0.01
  );

  const buildRemakeStrikerLeg = (sideSign: -1 | 1) => {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(sideSign * 0.56, 1.46, 0);
    group.add(hipPivot);

    // Rotary hip drum + brass bolt hub
    const hipDrum = makeMesh(
      sharedGeo('s89_m_hip_drum', () => new THREE.CylinderGeometry(0.19, 0.19, 0.3, 10)),
      darkJointMat
    );
    hipDrum.rotation.z = Math.PI / 2;
    hipPivot.add(hipDrum);

    const hipBolt = makeMesh(
      sharedGeo('s89_m_hip_bolt', () => new THREE.CylinderGeometry(0.09, 0.09, 0.34, 8)),
      brassTrimMat,
      false,
      false
    );
    hipBolt.rotation.z = Math.PI / 2;
    hipPivot.add(hipBolt);

    // Inner dark thigh skeleton frame + dual front/outer layered thigh armor plates
    const thighFrame = makeMesh(
      sharedGeo('s89_m_thigh_frame', () => new THREE.BoxGeometry(0.24, 0.7, 0.32)),
      darkFrameMat
    );
    thighFrame.position.set(0, -0.34, 0.1);
    thighFrame.rotation.x = -0.26;
    hipPivot.add(thighFrame);

    const thighFrontPlate = makeMesh(
      sharedGeo('s89_m_thigh_front', () => new THREE.BoxGeometry(0.32, 0.64, 0.16)),
      primaryArmorMat
    );
    thighFrontPlate.position.set(0, -0.32, 0.25);
    thighFrontPlate.rotation.x = -0.26;
    hipPivot.add(thighFrontPlate);

    const thighSidePlate = makeMesh(thighOuterGeo, darkCrimsonMat);
    thighSidePlate.position.set(sideSign * 0.2, -0.32, 0.12);
    thighSidePlate.rotation.x = -0.26;
    hipPivot.add(thighSidePlate);

    // Exposed silver/dark-metal hydraulic piston cylinder nestled between thigh armor layers
    attachRemakeHydraulicPiston(
      hipPivot,
      's89_m_thigh_hyd',
      sideSign * 0.14,
      -0.36,
      -0.14,
      0.58,
      -0.25,
      0,
      0.95
    );
    attachRemakeHydraulicPiston(
      hipPivot,
      's89_m_thigh_hyd_in',
      -sideSign * 0.11,
      -0.34,
      -0.08,
      0.52,
      -0.24,
      0,
      0.78
    );

    // Knee Pivot (`y = -0.70, z = +0.20`)
    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.7, 0.2);
    hipPivot.add(kneePivot);

    const kneeDrum = makeMesh(
      sharedGeo('s89_m_knee_drum', () => new THREE.CylinderGeometry(0.17, 0.17, 0.36, 10)),
      darkJointMat
    );
    kneeDrum.rotation.z = Math.PI / 2;
    kneePivot.add(kneeDrum);

    const kneeCap = makeMesh(kneeShieldGeo, primaryArmorMat);
    kneeCap.position.set(0, 0.05, 0.18);
    kneeCap.rotation.x = 0.24;
    kneePivot.add(kneeCap);

    const kneeCapTrim = makeMesh(
      sharedGeo('s89_m_knee_trim', () => new THREE.BoxGeometry(0.14, 0.22, 0.08)),
      steelTrimMat,
      false,
      false
    );
    kneeCapTrim.position.set(0, 0.06, 0.25);
    kneeCapTrim.rotation.x = 0.24;
    kneePivot.add(kneeCapTrim);

    // Dual-layer shin skeleton + sloped front greave + side calf armor + exposed rear hydraulic damper
    const shinFrame = makeMesh(
      sharedGeo('s89_m_shin_frame', () => new THREE.BoxGeometry(0.22, 0.72, 0.24)),
      gunmetalMat
    );
    shinFrame.position.set(0, -0.36, -0.12);
    shinFrame.rotation.x = 0.28;
    kneePivot.add(shinFrame);

    const shinGreave = makeMesh(shinGreaveGeo, primaryArmorMat);
    shinGreave.position.set(0, -0.34, 0.05);
    shinGreave.rotation.x = 0.28;
    kneePivot.add(shinGreave);

    const shinCalfPlate = makeMesh(
      sharedGeo('s89_m_shin_calf', () => new THREE.BoxGeometry(0.12, 0.46, 0.24)),
      darkCrimsonMat
    );
    shinCalfPlate.position.set(sideSign * 0.16, -0.34, -0.06);
    shinCalfPlate.rotation.x = 0.28;
    kneePivot.add(shinCalfPlate);

    attachRemakeHydraulicPiston(
      kneePivot,
      's89_m_shin_hyd',
      0,
      -0.36,
      -0.28,
      0.56,
      0.28,
      0,
      0.95
    );

    // [Phase 91] Calf Rearward Booster Thruster Nozzle & Glowing Blue/Orange Flame Cone
    const calfNozzle = makeMesh(
      sharedGeo('s91_m_calf_nozzle', () => new THREE.CylinderGeometry(0.08, 0.125, 0.24, 8)),
      darkFrameMat,
      false,
      false
    );
    calfNozzle.position.set(0, -0.44, -0.34);
    calfNozzle.rotation.x = Math.PI / 2 + 0.42;
    kneePivot.add(calfNozzle);

    const calfFlameGroup = new THREE.Group();
    calfFlameGroup.position.set(0, -0.49, -0.44);
    calfFlameGroup.rotation.x = Math.PI / 2 + 0.42;
    calfFlameGroup.visible = false;

    const calfFlameOuterMat = sharedBasicMat('s91_m_boost_flame_outer', {
      color: 0xf97316,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const calfFlameCoreMat = sharedBasicMat('s91_m_boost_flame_core', {
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const calfFlameOuterGeo = sharedGeo('s91_m_calf_flame_outer', () => {
      const g = new THREE.ConeGeometry(0.145, 0.92, 8, 1, true);
      g.translate(0, -0.46, 0);
      return g;
    });
    const calfFlameCoreGeo = sharedGeo('s91_m_calf_flame_core', () => {
      const g = new THREE.ConeGeometry(0.082, 0.64, 8, 1, true);
      g.translate(0, -0.32, 0);
      return g;
    });

    const calfOuterCone = makeMesh(calfFlameOuterGeo, calfFlameOuterMat, false, false);
    const calfCoreCone = makeMesh(calfFlameCoreGeo, calfFlameCoreMat, false, false);
    calfFlameGroup.add(calfOuterCone, calfCoreCone);
    kneePivot.add(calfFlameGroup);

    // High-speed 3-Toe Claw Foot (`Claw Foot`) planted exactly at Y = 0.00 (1.46 - 0.70 - 0.76 = 0.00)
    const footPivot = new THREE.Group();
    footPivot.position.set(0, -0.76, -0.2);
    kneePivot.add(footPivot);

    const ankleHub = makeMesh(
      sharedGeo('s89_m_ankle_hub', () => new THREE.CylinderGeometry(0.13, 0.15, 0.26, 8)),
      darkJointMat
    );
    ankleHub.rotation.z = Math.PI / 2;
    ankleHub.position.set(0, 0.14, 0.04);
    footPivot.add(ankleHub);

    const footChassis = makeMesh(
      sharedGeo('s89_m_foot_chassis', () => new THREE.BoxGeometry(0.34, 0.14, 0.48)),
      darkFrameMat
    );
    footChassis.position.set(0, 0.07, 0.14);
    footPivot.add(footChassis);

    // Dual splayed forward assault claw toes
    for (const toeSide of [-1, 1] as const) {
      const frontClaw = makeMesh(clawToeGeo, primaryArmorMat);
      frontClaw.position.set(toeSide * 0.14, 0.08, 0.44);
      frontClaw.rotation.set(0.12, toeSide * 0.22, 0);
      footPivot.add(frontClaw);

      const clawTip = makeMesh(
        sharedGeo('s89_m_claw_tip', () => new THREE.BoxGeometry(0.08, 0.09, 0.14)),
        steelTrimMat,
        false,
        false
      );
      clawTip.position.set(toeSide * 0.19, 0.05, 0.64);
      clawTip.rotation.y = toeSide * 0.22;
      footPivot.add(clawTip);
    }

    // Rear high-traction stabilizer spur claw
    const rearSpur = makeMesh(
      sharedGeo('s89_m_rear_spur', () => new THREE.BoxGeometry(0.16, 0.11, 0.34)),
      darkCrimsonMat
    );
    rearSpur.position.set(0, 0.06, -0.22);
    rearSpur.rotation.x = -0.16;
    footPivot.add(rearSpur);

    return { hipPivot, kneePivot, footPivot, calfFlameGroup };
  };

  const leftLeg = buildRemakeStrikerLeg(-1);
  const rightLeg = buildRemakeStrikerLeg(1);

  const legsRig: SurvivalBipedalLegsRig = {
    leftHip: leftLeg.hipPivot,
    leftKnee: leftLeg.kneePivot,
    leftFoot: leftLeg.footPivot,
    rightHip: rightLeg.hipPivot,
    rightKnee: rightLeg.kneePivot,
    rightFoot: rightLeg.footPivot,
  };

  // ── 3. Forward-Raked Sloped Armor Torso, Crimson Mono-Eye/Visor Head & Booster Pack ──
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 1.98, 0.04);
  group.add(torsoGroup);

  const waistColumn = makeMesh(
    sharedGeo('s89_m_waist_col', () => new THREE.CylinderGeometry(0.32, 0.38, 0.36, 10)),
    darkJointMat
  );
  waistColumn.position.set(0, -0.28, -0.02);
  torsoGroup.add(waistColumn);

  for (const side of [-1, 1] as const) {
    attachRemakeHydraulicPiston(
      torsoGroup,
      's89_m_waist_hyd',
      side * 0.35,
      -0.24,
      0.14,
      0.38,
      0,
      -side * 0.16,
      0.85
    );
  }

  const torsoCore = makeMesh(
    sharedGeo('s89_m_torso_core', () => new THREE.BoxGeometry(1.0, 0.72, 0.98)),
    darkFrameMat
  );
  torsoGroup.add(torsoCore);

  // Forward-jutting sculpted Sloped Armor Chest Prow (Metal Rage agile striker prow)
  const chestProwGeo = sharedExtrudedShape(
    's89_m_chest_prow_s',
    [
      [-0.36, -0.26],
      [0.36, -0.26],
      [0.44, 0.06],
      [0.24, 0.32],
      [-0.24, 0.32],
      [-0.44, 0.06],
    ],
    0.88,
    0.02,
    0.02
  );
  const chestProw = makeMesh(chestProwGeo, primaryArmorMat);
  chestProw.position.set(0, 0.1, 0.36);
  chestProw.rotation.x = 0.28;
  torsoGroup.add(chestProw);

  // Center armored keel rib + front intake grille slats
  const chestSpine = makeMesh(
    sharedGeo('s89_m_chest_spine', () => new THREE.BoxGeometry(0.18, 0.56, 0.22)),
    steelTrimMat
  );
  chestSpine.position.set(0, 0.12, 0.76);
  chestSpine.rotation.x = 0.28;
  torsoGroup.add(chestSpine);

  const chestSlatGeo = sharedGeo('s89_m_chest_slat', () => new THREE.BoxGeometry(0.24, 0.04, 0.08));
  for (const side of [-1, 1] as const) {
    const flankPlate = makeMesh(
      sharedGeo('s89_m_flank_plate', () => new THREE.BoxGeometry(0.32, 0.54, 0.74)),
      darkCrimsonMat
    );
    flankPlate.position.set(side * 0.46, 0.1, 0.22);
    flankPlate.rotation.y = -side * 0.22;
    torsoGroup.add(flankPlate);

    for (let v = 0; v < 3; v++) {
      const slat = makeMesh(chestSlatGeo, gunmetalMat, false, false);
      slat.position.set(side * 0.44, -0.02 + v * 0.09, 0.61);
      slat.rotation.y = -side * 0.22;
      torsoGroup.add(slat);
    }
  }

  // Forward Predator Head Cowl + Recessed Glowing Crimson Mono-Eye / Optical Visor
  const headCowlGeo = sharedExtrudedShape(
    's89_m_head_cowl',
    [
      [-0.3, -0.14],
      [0.3, -0.14],
      [0.24, 0.18],
      [-0.24, 0.18],
    ],
    0.78,
    0.018,
    0.018
  );
  const headCowl = makeMesh(headCowlGeo, primaryArmorMat);
  headCowl.position.set(0, 0.52, 0.32);
  headCowl.rotation.x = 0.22;
  torsoGroup.add(headCowl);

  const headCrestFin = makeMesh(
    sharedGeo('s89_m_head_crest', () => new THREE.BoxGeometry(0.11, 0.26, 0.68)),
    darkCrimsonMat
  );
  headCrestFin.position.set(0, 0.72, 0.18);
  headCrestFin.rotation.x = -0.18;
  torsoGroup.add(headCrestFin);

  const visorHousing = makeMesh(
    sharedGeo('s89_m_visor_box', () => new THREE.BoxGeometry(0.56, 0.17, 0.24)),
    darkJointMat
  );
  visorHousing.position.set(0, 0.45, 0.64);
  torsoGroup.add(visorHousing);

  // Sleek glowing crimson optical visor slit + focused bright central Mono-Eye lens
  const visorSlit = makeMesh(
    sharedGeo('s89_m_visor_slit', () => new THREE.BoxGeometry(0.48, 0.065, 0.14)),
    sensorBladeGlowMat,
    false,
    false
  );
  visorSlit.position.set(0, 0.45, 0.71);
  torsoGroup.add(visorSlit);

  const monoEyeLens = makeMesh(
    sharedGeo('s89_m_monoeye', () => {
      const g = new THREE.CylinderGeometry(0.065, 0.065, 0.12, 10);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    sensorBladeGlowMat,
    false,
    false
  );
  monoEyeLens.position.set(0, 0.45, 0.74);
  torsoGroup.add(monoEyeLens);

  // Rear Angular Thruster Pack & Cooling Vents
  const rearPack = makeMesh(
    sharedGeo('s89_m_backpack', () => new THREE.BoxGeometry(0.84, 0.64, 0.5)),
    gunmetalMat
  );
  rearPack.position.set(0, 0.16, -0.64);
  rearPack.rotation.x = -0.18;
  torsoGroup.add(rearPack);

  const packVentFinGeo = sharedGeo('s89_m_pack_fin', () => new THREE.BoxGeometry(0.08, 0.52, 0.36));
  const packNozzleGeo = sharedGeo('s89_m_pack_nozzle', () => new THREE.CylinderGeometry(0.11, 0.17, 0.3, 10));
  const packFlameOuterMat = sharedBasicMat('s91_m_boost_flame_outer', {
    color: 0xf97316,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const packFlameCoreMat = sharedBasicMat('s91_m_boost_flame_core', {
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const packFlameOuterGeo = sharedGeo('s91_m_pack_flame_outer', () => {
    const g = new THREE.ConeGeometry(0.21, 1.55, 8, 1, true);
    g.translate(0, -0.775, 0);
    return g;
  });
  const packFlameCoreGeo = sharedGeo('s91_m_pack_flame_core', () => {
    const g = new THREE.ConeGeometry(0.115, 1.05, 8, 1, true);
    g.translate(0, -0.525, 0);
    return g;
  });

  const boosterFlames: THREE.Group[] = [
    leftLeg.calfFlameGroup,
    rightLeg.calfFlameGroup,
  ];

  for (const side of [-1, 1] as const) {
    const fin = makeMesh(packVentFinGeo, darkCrimsonMat);
    fin.position.set(side * 0.34, 0.44, -0.74);
    fin.rotation.x = -0.32;
    torsoGroup.add(fin);

    const nozzle = makeMesh(packNozzleGeo, darkFrameMat);
    nozzle.position.set(side * 0.25, 0.04, -0.94);
    nozzle.rotation.x = Math.PI / 2 + 0.26;
    torsoGroup.add(nozzle);

    const nozzleGlow = makeMesh(
      sharedGeo('s89_m_nozzle_glow', () => new THREE.CylinderGeometry(0.08, 0.08, 0.06, 8)),
      ventGlowMat,
      false,
      false
    );
    nozzleGlow.position.set(side * 0.25, 0.0, -1.06);
    nozzleGlow.rotation.x = Math.PI / 2 + 0.26;
    torsoGroup.add(nozzleGlow);

    // [Phase 91] Twin Dorsal Backpack Booster Flame Cones (Blue plasma inner core + Orange outer jet)
    const packFlameGroup = new THREE.Group();
    packFlameGroup.position.set(side * 0.25, -0.02, -1.08);
    packFlameGroup.rotation.x = Math.PI / 2 + 0.26;
    packFlameGroup.visible = false;

    const outerCone = makeMesh(packFlameOuterGeo, packFlameOuterMat, false, false);
    const coreCone = makeMesh(packFlameCoreGeo, packFlameCoreMat, false, false);
    packFlameGroup.add(outerCone, coreCone);
    torsoGroup.add(packFlameGroup);
    boosterFlames.push(packFlameGroup);
  }

  // ── 4. Arms: Aerodynamic Sloped Shoulder Armor + Micro Booster Vents + Forearm Rotary Joint + Phase 86 Dual Vibro-Blades ──
  const pauldronWingGeo = sharedExtrudedShape(
    's89_m_pauldron_wing',
    [
      [-0.48, -0.32],
      [0.44, -0.22],
      [0.54, 0.26],
      [0.12, 0.44],
      [-0.42, 0.34],
    ],
    0.18,
    0.016,
    0.016,
    (g) => g.rotateY(-Math.PI / 2)
  );

  const buildRemakeStrikerArm = (sideSign: -1 | 1): THREE.Group => {
    const armPivot = new THREE.Group();

    const shDrum = makeMesh(
      sharedGeo('s89_m_sh_drum', () => new THREE.CylinderGeometry(0.22, 0.22, 0.38, 10)),
      darkJointMat
    );
    shDrum.rotation.z = Math.PI / 2;
    armPivot.add(shDrum);

    // Aerodynamic sloped multi-layered wing shoulder armor
    const pauldronMain = makeMesh(pauldronWingGeo, primaryArmorMat);
    pauldronMain.position.set(sideSign * 0.24, 0.28, -0.06);
    pauldronMain.rotation.set(0.22, sideSign * 0.16, -sideSign * 0.34);
    armPivot.add(pauldronMain);

    const pauldronLayer2 = makeMesh(
      sharedGeo('s89_m_pauldron_l2', () => new THREE.BoxGeometry(0.12, 0.48, 0.72)),
      darkCrimsonMat
    );
    pauldronLayer2.position.set(sideSign * 0.36, 0.26, -0.04);
    pauldronLayer2.rotation.set(0.22, sideSign * 0.16, -sideSign * 0.34);
    armPivot.add(pauldronLayer2);

    // Shoulder Micro Booster Vent (Upper rear edge)
    const microVentHood = makeMesh(
      sharedGeo('s89_m_sh_vent_hood', () => new THREE.BoxGeometry(0.22, 0.16, 0.34)),
      gunmetalMat
    );
    microVentHood.position.set(sideSign * 0.26, 0.54, -0.32);
    microVentHood.rotation.set(0.28, sideSign * 0.14, -sideSign * 0.32);
    armPivot.add(microVentHood);

    const microVentGlow = makeMesh(
      sharedGeo('s89_m_sh_vent_glow', () => new THREE.BoxGeometry(0.14, 0.08, 0.06)),
      ventGlowMat,
      false,
      false
    );
    microVentGlow.position.set(sideSign * 0.28, 0.51, -0.49);
    microVentGlow.rotation.set(0.28, sideSign * 0.14, -sideSign * 0.32);
    armPivot.add(microVentGlow);

    // Upper Arm Frame + Exposed Hydraulic Actuator
    const upperArm = makeMesh(
      sharedGeo('s89_m_upper_arm', () => new THREE.BoxGeometry(0.24, 0.56, 0.28)),
      darkFrameMat
    );
    upperArm.position.set(sideSign * 0.12, -0.26, 0.06);
    upperArm.rotation.x = -0.34;
    armPivot.add(upperArm);

    attachRemakeHydraulicPiston(
      armPivot,
      's89_m_arm_hyd',
      sideSign * 0.25,
      -0.22,
      0.03,
      0.46,
      -0.34,
      0,
      0.8
    );

    // Forearm Rotary Elbow Joint Hub (Seamlessly linking Upper Arm -> Phase 86 Dual Vibro-Blade Gauntlet)
    const elbowRotaryHub = makeMesh(
      sharedGeo('s89_m_elbow_rotary', () => new THREE.CylinderGeometry(0.15, 0.15, 0.34, 10)),
      darkJointMat
    );
    elbowRotaryHub.rotation.z = Math.PI / 2;
    elbowRotaryHub.position.set(sideSign * 0.16, -0.46, 0.14);
    armPivot.add(elbowRotaryHub);

    const elbowCapRing = makeMesh(
      sharedGeo('s89_m_elbow_ring', () => new THREE.CylinderGeometry(0.09, 0.09, 0.38, 8)),
      brassTrimMat,
      false,
      false
    );
    elbowCapRing.rotation.z = Math.PI / 2;
    elbowCapRing.position.set(sideSign * 0.16, -0.46, 0.14);
    armPivot.add(elbowCapRing);

    // Attach exact Phase 86 Dual High-Frequency Vibro-Blade Gauntlet
    attachPhase86MeleeVibroGauntlet(
      armPivot,
      sideSign,
      primaryArmorMat,
      sensorBladeGlowMat
    );

    return armPivot;
  };

  const leftArmPivot = buildRemakeStrikerArm(-1);
  leftArmPivot.position.set(-0.74, 0.22, 0.08);
  torsoGroup.add(leftArmPivot);

  const rightArmPivot = buildRemakeStrikerArm(1);
  rightArmPivot.position.set(0.74, 0.22, 0.08);
  torsoGroup.add(rightArmPivot);

  return {
    group,
    torsoGroup,
    leftArmPivot,
    rightArmPivot,
    legsRig,
    boosterFlames,
    emissiveMaterials: [primaryArmorMat, sensorBladeGlowMat],
    instanceMaterials: [primaryArmorMat, sensorBladeGlowMat],
  };
}

// ============================================================================
// 2. QUADRUPEDAL MECHANICAL SNIPER REMAKE (`buildSniperRemakeModel` / `SNIPER-UNIT`)
//    Low-profile polygonal sloped turret, front precision blue optical lens,
//    large rear recoil-stabilizing counterweight & heat grille, 4 thick armored
//    legs with inner exposed hydraulics + spike anchor feet, and prominent
//    central ventral leap propulsion nozzle & cooling ring.
// ============================================================================

export function buildSniperRemakeModel(): QuadSniperModelRig {
  const group = new THREE.Group();
  group.name = 'SurvivalSniperRemakeModel_Phase89';

  const primaryArmorMat = new THREE.MeshStandardMaterial({
    color: 0xc24d2c, // Weathered Metal Rage Phantom terracotta-red
    metalness: 0.56,
    roughness: 0.42,
    emissive: 0x180703,
    emissiveIntensity: 0.2,
    flatShading: true,
  });
  const blueSensorMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 2.55,
    roughness: 0.14,
    metalness: 0.1,
  });

  const darkFrameMat = sharedStdMat('s89_dark_frame', {
    color: 0x1e242e,
    metalness: 0.82,
    roughness: 0.36,
    flatShading: true,
  });
  const steelMat = sharedStdMat('s89_sniper_steel', {
    color: 0x64748b,
    metalness: 0.8,
    roughness: 0.3,
    flatShading: true,
  });
  const darkJointMat = sharedStdMat('s89_dark_joint', {
    color: 0x161b22,
    metalness: 0.84,
    roughness: 0.34,
    flatShading: true,
  });
  const darkTerracottaMat = sharedStdMat('s89_dark_terracotta', {
    color: 0x7a2b14,
    metalness: 0.58,
    roughness: 0.45,
    flatShading: true,
  });
  const brassTrimMat = sharedStdMat('s89_brass_trim', {
    color: 0xc28e3a,
    metalness: 0.88,
    roughness: 0.26,
  });
  const leapPreheatMat = sharedBasicMat('s89_leap_preheat', {
    color: 0x00f0ff,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const leapOuterFlameMat = sharedBasicMat('s89_leap_flame_outer', {
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const leapInnerFlameMat = sharedBasicMat('s89_leap_flame_inner', {
    color: 0xfef08a,
    transparent: true,
    opacity: 0.98,
    depthWrite: false,
  });

  // ── 1. Heavy Octagonal Undercarriage Hub & Prominent Central Ventral Leap Booster ──
  const chassisGroup = new THREE.Group();
  chassisGroup.position.set(0, 1.18, 0);
  group.add(chassisGroup);

  const lowerHub = makeMesh(
    sharedGeo('s89_s_hub', () => new THREE.CylinderGeometry(0.92, 0.78, 0.46, 8)),
    darkFrameMat
  );
  lowerHub.position.set(0, -0.05, 0);
  chassisGroup.add(lowerHub);

  const hubCollar = makeMesh(
    sharedGeo('s89_s_hub_collar', () => new THREE.CylinderGeometry(1.02, 0.96, 0.16, 8)),
    steelMat
  );
  hubCollar.position.set(0, 0.1, 0);
  chassisGroup.add(hubCollar);

  // Permanent Under-Chassis Ventral Circular Propulsion Nozzle & Cooling Ring (Always visible structurally!)
  const permanentNozzleHousing = makeMesh(
    sharedGeo('s89_s_ventral_ring', () => new THREE.CylinderGeometry(0.56, 0.66, 0.24, 14)),
    darkJointMat,
    false,
    false
  );
  permanentNozzleHousing.position.set(0, -0.32, 0);
  chassisGroup.add(permanentNozzleHousing);

  const coolingRingTorus = makeMesh(
    sharedGeo('s89_s_cool_ring', () => {
      const g = new THREE.TorusGeometry(0.62, 0.065, 8, 18);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    steelMat,
    false,
    false
  );
  coolingRingTorus.position.set(0, -0.36, 0);
  chassisGroup.add(coolingRingTorus);

  // Animated Booster Leap Thruster Assembly (Pre-heat Glow Ring + Plasma Leap Pillar)
  const leapThrusterGroup = new THREE.Group();
  leapThrusterGroup.position.set(0, -0.28, 0);
  chassisGroup.add(leapThrusterGroup);

  const thrusterBell = makeMesh(
    sharedGeo('s89_s_thruster_bell', () => new THREE.CylinderGeometry(0.42, 0.58, 0.28, 12)),
    brassTrimMat,
    false,
    false
  );
  leapThrusterGroup.add(thrusterBell);

  const leapPreheatRing = makeMesh(
    sharedGeo('s89_s_preheat_ring', () => {
      const g = new THREE.TorusGeometry(0.56, 0.09, 8, 18);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    leapPreheatMat,
    false,
    false
  );
  leapPreheatRing.position.set(0, -0.15, 0);
  leapThrusterGroup.add(leapPreheatRing);

  const leapFlameGroup = new THREE.Group();
  leapThrusterGroup.add(leapFlameGroup);

  const outerLeapFlame = makeMesh(
    sharedGeo('s89_s_leap_outer', () => new THREE.ConeGeometry(0.64, 2.05, 10)),
    leapOuterFlameMat,
    false,
    false
  );
  outerLeapFlame.rotation.x = Math.PI;
  outerLeapFlame.position.set(0, -1.06, 0);
  leapFlameGroup.add(outerLeapFlame);

  const innerLeapFlame = makeMesh(
    sharedGeo('s89_s_leap_inner', () => new THREE.ConeGeometry(0.34, 1.4, 8)),
    leapInnerFlameMat,
    false,
    false
  );
  innerLeapFlame.rotation.x = Math.PI;
  innerLeapFlame.position.set(0, -0.76, 0);
  leapFlameGroup.add(innerLeapFlame);
  leapThrusterGroup.visible = false;

  // ── 2. Four Heavy Armored Spider Legs (Outer Sloped Shield + Inner Exposed Hydraulics + Spike Anchor Foot) ──
  const spiderLegs: SpiderLegJoint[] = [];
  const legSpecs: readonly { yaw: number; phase: number }[] = [
    { yaw: Math.PI * 0.25, phase: 0 },
    { yaw: -Math.PI * 0.25, phase: Math.PI },
    { yaw: Math.PI * 0.75, phase: Math.PI },
    { yaw: -Math.PI * 0.75, phase: 0 },
  ];

  // Beveled Phantom-style tapered outer leg carapace shield
  const outerLegArmorGeo = sharedExtrudedShape(
    's89_s_leg_shield_ext',
    [
      [-0.3, 0.44],
      [0.3, 0.44],
      [0.34, 0.04],
      [0.18, -0.68],
      [-0.18, -0.68],
      [-0.34, 0.04],
    ],
    0.26,
    0.022,
    0.022
  );
  const femurArmorGeo = sharedExtrudedShape(
    's89_s_femur_armor',
    [
      [-0.2, -0.14],
      [0.2, -0.14],
      [0.16, 0.2],
      [-0.16, 0.2],
    ],
    0.96,
    0.015,
    0.015
  );
  const anchorSpikeGeo = sharedGeo(
    's89_s_anchor_spike',
    () => new THREE.ConeGeometry(0.28, 0.84, 4)
  );
  const anchorTalonGeo = sharedGeo(
    's89_s_anchor_talon',
    () => new THREE.BoxGeometry(0.11, 0.34, 0.24)
  );

  for (let i = 0; i < legSpecs.length; i++) {
    const spec = legSpecs[i];
    const hipPivot = new THREE.Group();
    hipPivot.position.set(
      Math.sin(spec.yaw) * 0.76,
      -0.02,
      Math.cos(spec.yaw) * 0.76
    );
    hipPivot.rotation.y = spec.yaw;
    chassisGroup.add(hipPivot);

    // Rotary hip drum + brass pivot bolt
    const hipDrum = makeMesh(
      sharedGeo('s89_s_hip_drum', () => new THREE.CylinderGeometry(0.23, 0.23, 0.4, 10)),
      darkJointMat
    );
    hipDrum.rotation.z = Math.PI / 2;
    hipPivot.add(hipDrum);

    const hipBolt = makeMesh(
      sharedGeo('s89_s_hip_bolt', () => new THREE.CylinderGeometry(0.11, 0.11, 0.45, 8)),
      brassTrimMat,
      false,
      false
    );
    hipBolt.rotation.z = Math.PI / 2;
    hipPivot.add(hipBolt);

    // Industrial truss femur + top beveled armor + twin exposed hydraulic pistons
    const femurTruss = makeMesh(
      sharedGeo('s89_s_femur_truss', () => new THREE.BoxGeometry(0.28, 0.26, 1.12)),
      steelMat
    );
    femurTruss.position.set(0, 0.18, 0.54);
    femurTruss.rotation.x = -0.32;
    hipPivot.add(femurTruss);

    const femurArmor = makeMesh(femurArmorGeo, darkFrameMat);
    femurArmor.position.set(0, 0.2, 0.54);
    femurArmor.rotation.x = -0.32;
    hipPivot.add(femurArmor);

    attachRemakeHydraulicPiston(
      hipPivot,
      's89_s_femur_hyd',
      0,
      0.38,
      0.52,
      0.88,
      Math.PI / 2 - 0.32,
      0,
      1.05
    );
    attachRemakeHydraulicPiston(
      hipPivot,
      's89_s_femur_sub_hyd',
      0,
      0.01,
      0.56,
      0.72,
      Math.PI / 2 - 0.24,
      0,
      0.82
    );

    // Articulated Knee Hub (`y = +0.36, z = +1.06`)
    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, 0.36, 1.06);
    hipPivot.add(kneePivot);

    const kneeDrum = makeMesh(
      sharedGeo('s89_s_knee_drum', () => new THREE.CylinderGeometry(0.25, 0.25, 0.44, 10)),
      darkJointMat
    );
    kneeDrum.rotation.z = Math.PI / 2;
    kneePivot.add(kneeDrum);

    const kneeCapBolt = makeMesh(
      sharedGeo('s89_s_knee_bolt', () => new THREE.CylinderGeometry(0.12, 0.12, 0.48, 8)),
      brassTrimMat,
      false,
      false
    );
    kneeCapBolt.rotation.z = Math.PI / 2;
    kneePivot.add(kneeCapBolt);

    // Thick Outer Sloped Armored Carapace Shield (Metal Rage Phantom Leg Signature)
    const shieldMain = makeMesh(outerLegArmorGeo, primaryArmorMat);
    shieldMain.position.set(0, -0.36, 0.28);
    shieldMain.rotation.x = -0.18;
    kneePivot.add(shieldMain);

    const shieldCenterSpine = makeMesh(
      sharedGeo('s89_s_leg_spine', () => new THREE.BoxGeometry(0.18, 1.12, 0.34)),
      darkFrameMat
    );
    shieldCenterSpine.position.set(0, -0.44, 0.34);
    shieldCenterSpine.rotation.x = -0.18;
    kneePivot.add(shieldCenterSpine);

    // Dual Horizontal Steel Clamp Brackets & Terracotta Applique
    for (const cy of [-0.14, -0.52]) {
      const clamp = makeMesh(
        sharedGeo('s89_s_leg_clamp', () => new THREE.BoxGeometry(0.58, 0.12, 0.38)),
        steelMat
      );
      clamp.position.set(0, cy, 0.32);
      clamp.rotation.x = -0.18;
      kneePivot.add(clamp);
    }

    const innerShieldPlate = makeMesh(
      sharedGeo('s89_s_inner_leg', () => new THREE.BoxGeometry(0.36, 0.84, 0.2)),
      darkTerracottaMat
    );
    innerShieldPlate.position.set(0, -0.42, 0.12);
    innerShieldPlate.rotation.x = -0.18;
    kneePivot.add(innerShieldPlate);

    // Exposed Inner Hydraulic Recoil-Anchor Shock Absorber Cylinder
    attachRemakeHydraulicPiston(
      kneePivot,
      's89_s_knee_hyd',
      0,
      -0.46,
      -0.12,
      0.82,
      0.2,
      0,
      1.05
    );

    // Ground-Anchoring Heavy Spike Foot (`Anchor Foot`) resting accurately at Y = 0.00 (1.18 - 0.02 + 0.36 - 1.52 = 0.00)
    const spikeAnchor = makeMesh(anchorSpikeGeo, darkFrameMat);
    spikeAnchor.rotation.x = Math.PI;
    spikeAnchor.rotation.y = Math.PI / 4;
    spikeAnchor.position.set(0, -1.1, 0.26);
    kneePivot.add(spikeAnchor);

    for (const side of [-1, 1] as const) {
      const talon = makeMesh(anchorTalonGeo, steelMat, false, false);
      talon.position.set(side * 0.19, -1.24, 0.34);
      talon.rotation.set(0.24, 0, -side * 0.22);
      kneePivot.add(talon);
    }

    spiderLegs.push({
      hipPivot,
      kneePivot,
      baseYaw: spec.yaw,
      phaseOffset: spec.phase,
    });
  }

  // ── 3. Low-Profile Polygonal Sloped Turret, Blue Precision Optical Sensor & Large Rear Counterweight ──
  const turretGroup = new THREE.Group();
  turretGroup.position.set(0, 0.3, 0);
  chassisGroup.add(turretGroup);

  const turretBase = makeMesh(
    sharedGeo('s89_s_turret_base', () => new THREE.BoxGeometry(1.28, 0.44, 1.76)),
    darkFrameMat
  );
  turretBase.position.set(0, 0.16, -0.02);
  turretGroup.add(turretBase);

  // Polygonal Beveled Split Carapace Halves + Central Spine Channel + Bolted Latches
  const carapacePlateGeo = sharedExtrudedShape(
    's89_s_carapace_poly',
    [
      [-0.28, -0.14],
      [0.26, -0.16],
      [0.22, 0.18],
      [-0.18, 0.22],
    ],
    1.62,
    0.02,
    0.02
  );
  const latchGeo = sharedGeo('s89_s_latch', () => new THREE.BoxGeometry(0.18, 0.09, 0.15));
  for (const side of [-1, 1] as const) {
    const half = makeMesh(carapacePlateGeo, primaryArmorMat);
    half.position.set(side * 0.36, 0.38, 0.04);
    half.rotation.set(0.16, 0, -side * 0.18);
    turretGroup.add(half);

    for (let r = 0; r < 4; r++) {
      const latch = makeMesh(latchGeo, steelMat, false, false);
      latch.position.set(side * 0.2, 0.54 - r * 0.03, -0.44 + r * 0.3);
      latch.rotation.x = 0.16;
      turretGroup.add(latch);
    }
  }

  // Front Precision Optical Targeting Sensor Pod (Glowing Blue Lens + Laser Rangefinder)
  const sensorHousing = makeMesh(
    sharedGeo('s89_s_sensor_housing', () => new THREE.BoxGeometry(0.7, 0.28, 0.44)),
    darkFrameMat
  );
  sensorHousing.position.set(0, 0.22, 0.9);
  turretGroup.add(sensorHousing);

  const sensorBrow = makeMesh(
    sharedExtrudedShape(
      's89_s_sensor_brow',
      [
        [-0.38, -0.06],
        [0.38, -0.06],
        [0.3, 0.08],
        [-0.3, 0.08],
      ],
      0.48,
      0.012,
      0.012
    ),
    primaryArmorMat
  );
  sensorBrow.position.set(0, 0.38, 0.92);
  sensorBrow.rotation.x = 0.18;
  turretGroup.add(sensorBrow);

  // Main Glowing Blue Optical Targeting Visor + Circular Precision Objective Lens
  const blueVisorBar = makeMesh(
    sharedGeo('s89_s_blue_visor', () => new THREE.BoxGeometry(0.56, 0.1, 0.12)),
    blueSensorMat,
    false,
    false
  );
  blueVisorBar.position.set(0, 0.22, 1.09);
  turretGroup.add(blueVisorBar);

  const mainOpticLens = makeMesh(
    sharedGeo('s89_s_main_lens', () => {
      const g = new THREE.CylinderGeometry(0.095, 0.095, 0.14, 12);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    blueSensorMat,
    false,
    false
  );
  mainOpticLens.position.set(0, 0.22, 1.1);
  turretGroup.add(mainOpticLens);

  // Large Rear Recoil-Stabilizing Counterweight Bustle & Heat Radiator Exhaust Grille
  const rearCounterweight = makeMesh(
    sharedGeo('s89_s_rear_cw', () => new THREE.BoxGeometry(1.12, 0.48, 0.56)),
    steelMat
  );
  rearCounterweight.position.set(0, 0.24, -1.14);
  turretGroup.add(rearCounterweight);

  const rearCwCap = makeMesh(
    sharedGeo('s89_s_rear_cw_cap', () => new THREE.BoxGeometry(1.16, 0.14, 0.52)),
    darkTerracottaMat
  );
  rearCwCap.position.set(0, 0.5, -1.12);
  turretGroup.add(rearCwCap);

  const rearGrilleFinGeo = sharedGeo('s89_s_rear_fin', () => new THREE.BoxGeometry(0.92, 0.045, 0.08));
  for (let g = 0; g < 4; g++) {
    const fin = makeMesh(rearGrilleFinGeo, darkJointMat, false, false);
    fin.position.set(0, 0.08 + g * 0.1, -1.44);
    turretGroup.add(fin);
  }

  // Twin Rear Telemetry / Wind-Sensor Antenna Masts
  for (const side of [-1, 1] as const) {
    const mast = makeMesh(
      sharedGeo('s89_s_mast', () => new THREE.CylinderGeometry(0.025, 0.038, 0.64, 6)),
      steelMat,
      false,
      false
    );
    mast.position.set(side * 0.42, 0.78, -1.16);
    mast.rotation.x = -0.22;
    turretGroup.add(mast);
  }

  // Reinforced Side Outrigger Trunnions + Exact Phase 86 Twin Precision Sniper Cannons
  for (const side of [-1, 1] as const) {
    const outrigger = makeMesh(
      sharedGeo('s89_s_outrigger', () => new THREE.BoxGeometry(0.48, 0.28, 0.52)),
      darkJointMat
    );
    outrigger.position.set(side * 0.78, 0.24, 0.04);
    turretGroup.add(outrigger);

    const outriggerHub = makeMesh(
      sharedGeo('s89_s_out_hub', () => new THREE.CylinderGeometry(0.15, 0.15, 0.28, 10)),
      brassTrimMat,
      false,
      false
    );
    outriggerHub.rotation.z = Math.PI / 2;
    outriggerHub.position.set(side * 0.96, 0.28, 0.06);
    turretGroup.add(outriggerHub);
  }

  const leftCannon = buildLongSniperCannon(-1, primaryArmorMat, blueSensorMat);
  leftCannon.pivot.position.set(-1.04, 0.28, 0.06);
  turretGroup.add(leftCannon.pivot);

  const rightCannon = buildLongSniperCannon(1, primaryArmorMat, blueSensorMat);
  rightCannon.pivot.position.set(1.04, 0.28, 0.06);
  turretGroup.add(rightCannon.pivot);

  return {
    group,
    chassisGroup,
    turretGroup,
    leftCannonPivot: leftCannon.pivot,
    rightCannonPivot: rightCannon.pivot,
    leftMuzzlePoint: leftCannon.muzzlePoint,
    rightMuzzlePoint: rightCannon.muzzlePoint,
    spiderLegs,
    leapThrusterGroup,
    leapPreheatRing,
    leapFlameGroup,
    emissiveMaterials: [primaryArmorMat, blueSensorMat],
    instanceMaterials: [primaryArmorMat, blueSensorMat],
  };
}

// ============================================================================
// 3. HEAVY CLUSTER ARTILLERY REMAKE (`buildArtilleryRemakeModel` / `SIEGE-ARTILLERY`)
//    Armless heavy bipedal/hovering siege artillery mech with massive multi-layered
//    sloped side shields (ERA reactive blocks + bolt/rivet studs), upper ballistic
//    radar antenna fin, reinforced dorsal gantry + hydraulic lift cylinders for
//    Phase 86 twin 4-barrel cluster cannon pods, recessed under-chassis Leg Bay,
//    oversized hover thruster nozzle, and heavy shock-absorber reverse-joint legs.
// ============================================================================

export function buildArtilleryRemakeModel(): ClusterArtilleryModelRig {
  const group = new THREE.Group();
  group.name = 'SurvivalArtilleryRemakeModel_Phase89';

  const primaryArmorMat = new THREE.MeshStandardMaterial({
    color: 0xa08c68, // Weathered heavy siege khaki-olive armor
    metalness: 0.52,
    roughness: 0.46,
    emissive: 0x141008,
    emissiveIntensity: 0.16,
    flatShading: true,
  });
  const opticGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 2.35,
    roughness: 0.18,
    metalness: 0.1,
  });
  const hoverRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const hoverOuterAuraMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.64,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const darkFrameMat = sharedStdMat('s89_dark_frame', {
    color: 0x1e242e,
    metalness: 0.82,
    roughness: 0.36,
    flatShading: true,
  });
  const darkBronzeMat = sharedStdMat('s89_art_bronze', {
    color: 0x574c39,
    metalness: 0.58,
    roughness: 0.46,
    flatShading: true,
  });
  const steelMat = sharedStdMat('s89_sniper_steel', {
    color: 0x64748b,
    metalness: 0.8,
    roughness: 0.3,
    flatShading: true,
  });
  const darkJointMat = sharedStdMat('s89_dark_joint', {
    color: 0x161b22,
    metalness: 0.84,
    roughness: 0.34,
    flatShading: true,
  });
  const brassTrimMat = sharedStdMat('s89_brass_trim', {
    color: 0xc28e3a,
    metalness: 0.88,
    roughness: 0.26,
  });

  // ── 1. Heavy Armored Core Hull, Recessed Under-Chassis Leg Bay & Ballistic Radar Antenna Fin ──
  const hullGroup = new THREE.Group();
  hullGroup.position.set(0, 1.38, 0);
  group.add(hullGroup);

  // Lower Undercarriage Core + Recessed Armored Leg Storage Bay Walls (`Leg Bay`)
  const lowerChassis = makeMesh(
    sharedGeo('s89_a_lower_chassis', () => new THREE.BoxGeometry(1.18, 0.52, 1.44)),
    darkFrameMat
  );
  lowerChassis.position.set(0, -0.06, -0.04);
  hullGroup.add(lowerChassis);

  // Left & Right Leg Storage Bay Guide Rails & Recess Hoods (where legs fold in cleanly during Hover Mode)
  for (const side of [-1, 1] as const) {
    const legBayHood = makeMesh(
      sharedGeo('s89_a_leg_bay_hood', () => new THREE.BoxGeometry(0.32, 0.16, 1.24)),
      darkJointMat
    );
    legBayHood.position.set(side * 0.78, 0.14, -0.12);
    hullGroup.add(legBayHood);

    const bayRail = makeMesh(
      sharedGeo('s89_a_bay_rail', () => new THREE.BoxGeometry(0.08, 0.22, 1.12)),
      steelMat,
      false,
      false
    );
    bayRail.position.set(side * 0.62, -0.06, -0.14);
    hullGroup.add(bayRail);
  }

  // Front Belly Intake Grille + Sloped Heavy Core Block
  const bellyGrille = makeMesh(
    sharedGeo('s89_a_belly_grille', () => new THREE.BoxGeometry(0.68, 0.36, 0.36)),
    darkBronzeMat
  );
  bellyGrille.position.set(0, -0.1, 0.64);
  bellyGrille.rotation.x = -0.18;
  hullGroup.add(bellyGrille);

  const upperCoreGeo = sharedExtrudedShape(
    's89_a_upper_core',
    [
      [-0.74, -0.36],
      [0.74, -0.36],
      [0.64, 0.44],
      [-0.64, 0.44],
    ],
    1.56,
    0.028,
    0.028
  );
  const upperHull = makeMesh(upperCoreGeo, primaryArmorMat);
  upperHull.position.set(0, 0.48, 0.06);
  upperHull.rotation.x = 0.08;
  hullGroup.add(upperHull);

  // Heavy Central Glacis Spine & Sloped Armored Nose Hood
  const glacisSpine = makeMesh(
    sharedGeo('s89_a_glacis_spine', () => new THREE.BoxGeometry(0.38, 0.24, 1.38)),
    darkFrameMat
  );
  glacisSpine.position.set(0, 0.86, 0.22);
  glacisSpine.rotation.x = 0.16;
  hullGroup.add(glacisSpine);

  const frontNose = makeMesh(
    sharedGeo('s89_a_front_nose', () => new THREE.BoxGeometry(1.18, 0.42, 0.74)),
    primaryArmorMat
  );
  frontNose.position.set(0, 0.52, 0.94);
  frontNose.rotation.x = 0.26;
  hullGroup.add(frontNose);

  const frontChin = makeMesh(
    sharedGeo('s89_a_front_chin', () => new THREE.BoxGeometry(0.8, 0.32, 0.54)),
    darkBronzeMat
  );
  frontChin.position.set(0, 0.16, 0.92);
  frontChin.rotation.x = -0.18;
  hullGroup.add(frontChin);

  // Twin Recessed Glowing Tactical Optical Visors
  for (const side of [-1, 1] as const) {
    const bezel = makeMesh(
      sharedGeo('s89_a_visor_bezel', () => new THREE.BoxGeometry(0.36, 0.18, 0.2)),
      darkJointMat
    );
    bezel.position.set(side * 0.38, 0.5, 1.2);
    hullGroup.add(bezel);

    const optic = makeMesh(
      sharedGeo('s89_a_optic', () => new THREE.BoxGeometry(0.28, 0.1, 0.14)),
      opticGlowMat,
      false,
      false
    );
    optic.position.set(side * 0.38, 0.5, 1.26);
    hullGroup.add(optic);
  }

  // Upper Ballistic Radar / Fire-Control Antenna Fin & Sensor Pod (Mounted cleanly between dorsal pods!)
  const radarMastBase = makeMesh(
    sharedGeo('s89_a_radar_base', () => new THREE.BoxGeometry(0.24, 0.2, 0.44)),
    darkJointMat
  );
  radarMastBase.position.set(0, 0.96, 0.12);
  hullGroup.add(radarMastBase);

  const radarBladeFin = makeMesh(
    sharedExtrudedShape(
      's89_a_radar_fin',
      [
        [-0.22, -0.02],
        [0.18, -0.02],
        [0.06, 0.62],
        [-0.26, 0.48],
      ],
      0.065,
      0.01,
      0.01,
      (g) => g.rotateY(-Math.PI / 2)
    ),
    steelMat
  );
  radarBladeFin.position.set(0, 1.04, 0.08);
  hullGroup.add(radarBladeFin);

  const radarDishTip = makeMesh(
    sharedGeo('s89_a_radar_tip', () => new THREE.BoxGeometry(0.18, 0.1, 0.16)),
    opticGlowMat,
    false,
    false
  );
  radarDishTip.position.set(0, 1.48, 0.16);
  hullGroup.add(radarDishTip);

  // Rear Reactor Deck + Louvered Radiator Vents
  const rearDeck = makeMesh(
    sharedGeo('s89_a_rear_deck', () => new THREE.BoxGeometry(1.26, 0.64, 0.52)),
    darkJointMat
  );
  rearDeck.position.set(0, 0.4, -0.84);
  hullGroup.add(rearDeck);

  // ── 2. Massive Multi-Layered Sloped Shield Side Armor Plates (ERA Blocks + Bolt/Rivet Studs) ──
  const sideShieldGeo = sharedExtrudedShape(
    's89_a_side_shield_ext',
    [
      [-0.86, -0.52],
      [0.86, -0.44],
      [0.74, 0.56],
      [-0.78, 0.52],
    ],
    0.26,
    0.024,
    0.024,
    (g) => g.rotateY(-Math.PI / 2)
  );
  const eraTileGeo = sharedGeo('s89_a_era_tile', () => new THREE.BoxGeometry(0.12, 0.24, 0.28));
  const rivetStudGeo = sharedGeo('s89_a_rivet', () => new THREE.CylinderGeometry(0.032, 0.032, 0.08, 6));
  const exhaustPipeGeo = sharedGeo('s89_a_exhaust', () => new THREE.CylinderGeometry(0.095, 0.115, 0.58, 8));

  for (const side of [-1, 1] as const) {
    const shieldPivot = new THREE.Group();
    shieldPivot.position.set(side * 1.04, 0.5, 0.04);
    shieldPivot.rotation.z = -side * 0.22;
    shieldPivot.rotation.y = side * 0.1;
    hullGroup.add(shieldPivot);

    // Primary beveled outer shield plate + secondary armor backing layer
    const mainPlate = makeMesh(sideShieldGeo, primaryArmorMat);
    shieldPivot.add(mainPlate);

    const innerBackPlate = makeMesh(
      sharedGeo('s89_a_shield_back', () => new THREE.BoxGeometry(0.16, 0.88, 1.48)),
      darkFrameMat
    );
    innerBackPlate.position.set(-side * 0.14, 0, 0);
    shieldPivot.add(innerBackPlate);

    const lowerSkirt = makeMesh(
      sharedGeo('s89_a_lower_skirt', () => new THREE.BoxGeometry(0.24, 0.46, 1.44)),
      darkBronzeMat
    );
    lowerSkirt.position.set(side * 0.06, -0.56, -0.02);
    lowerSkirt.rotation.z = side * 0.18;
    shieldPivot.add(lowerSkirt);

    // Heavy Hydraulic Brace Strut connecting side shield firmly to core hull
    attachRemakeHydraulicPiston(
      shieldPivot,
      's89_a_shield_hyd',
      -side * 0.24,
      -0.14,
      0,
      0.54,
      0,
      side * 0.72,
      1.0
    );

    // Staggered Reactive ERA Armor Blocks + Metallic Bolt/Rivet Points across Outer Shield Face
    for (let s = 0; s < 5; s++) {
      const ez = -0.56 + s * 0.28;
      const ey = s % 2 === 0 ? 0.18 : -0.12;
      const eraBlock = makeMesh(eraTileGeo, darkBronzeMat);
      eraBlock.position.set(side * 0.19, ey, ez);
      eraBlock.rotation.x = Math.PI / 4;
      shieldPivot.add(eraBlock);

      const rivet = makeMesh(rivetStudGeo, brassTrimMat, false, false);
      rivet.rotation.z = Math.PI / 2;
      rivet.position.set(side * 0.18, s % 2 === 0 ? -0.34 : 0.36, ez);
      shieldPivot.add(rivet);
    }

    // Twin Rear Angled Exhaust Stacks beneath side shield
    for (const ez of [-0.74, -0.94]) {
      const pipe = makeMesh(exhaustPipeGeo, steelMat);
      pipe.position.set(side * 0.04, -0.46, ez);
      pipe.rotation.x = 0.52;
      shieldPivot.add(pipe);
    }
  }

  // ── 3. Reinforced Dorsal Gantry Frame + Dual Hydraulic Lift Cylinders + Exact Phase 86 Quad Cluster Pods ──
  const gantryCrossbar = makeMesh(
    sharedGeo('s89_a_gantry_bar', () => new THREE.BoxGeometry(1.48, 0.18, 0.42)),
    darkFrameMat
  );
  gantryCrossbar.position.set(0, 0.84, -0.32);
  hullGroup.add(gantryCrossbar);

  for (const side of [-1, 1] as const) {
    const cradle = makeMesh(
      sharedGeo('s89_a_cradle', () => new THREE.BoxGeometry(0.54, 0.26, 0.6)),
      darkJointMat
    );
    cradle.position.set(side * 0.62, 0.84, -0.32);
    hullGroup.add(cradle);

    const axle = makeMesh(
      sharedGeo('s89_a_axle', () => {
        const g = new THREE.CylinderGeometry(0.12, 0.12, 0.72, 10);
        g.rotateZ(Math.PI / 2);
        return g;
      }),
      steelMat
    );
    axle.position.set(side * 0.62, 0.88, -0.32);
    hullGroup.add(axle);

    const axleCap = makeMesh(
      sharedGeo('s89_a_axle_cap', () => {
        const g = new THREE.CylinderGeometry(0.08, 0.08, 0.78, 8);
        g.rotateZ(Math.PI / 2);
        return g;
      }),
      brassTrimMat,
      false,
      false
    );
    axleCap.position.set(side * 0.62, 0.88, -0.32);
    hullGroup.add(axleCap);

    // Front & Rear Reinforced Hydraulic Elevation Lift Cylinders supporting the 57° dorsal cluster pods
    attachRemakeHydraulicPiston(
      hullGroup,
      's89_a_lift_front',
      side * 0.62,
      1.04,
      0.16,
      0.68,
      -0.36,
      0,
      1.15
    );
    attachRemakeHydraulicPiston(
      hullGroup,
      's89_a_lift_rear',
      side * 0.62,
      0.92,
      -0.76,
      0.56,
      0.42,
      0,
      0.95
    );
  }

  const leftPod = buildQuadBarrelClusterPod(-1, primaryArmorMat, opticGlowMat);
  leftPod.podPivot.position.set(-0.62, 0.88, -0.32);
  leftPod.podPivot.rotation.x = 0.58;
  hullGroup.add(leftPod.podPivot);

  const rightPod = buildQuadBarrelClusterPod(1, primaryArmorMat, opticGlowMat);
  rightPod.podPivot.position.set(0.62, 0.88, -0.32);
  rightPod.podPivot.rotation.x = 0.58;
  hullGroup.add(rightPod.podPivot);

  // ── 4. Oversized Ventral Hover Thruster Nozzle & Animated Hover Glow Ring ──
  const permanentHoverBell = makeMesh(
    sharedGeo('s89_a_perm_hover_bell', () => new THREE.CylinderGeometry(0.68, 0.86, 0.24, 16)),
    darkJointMat,
    false,
    false
  );
  permanentHoverBell.position.set(0, -0.36, -0.02);
  hullGroup.add(permanentHoverBell);

  const hoverThrusterGroup = new THREE.Group();
  hoverThrusterGroup.position.set(0, -0.38, 0);
  hullGroup.add(hoverThrusterGroup);

  const hoverShroud = makeMesh(
    sharedGeo('s89_a_hover_shroud', () => new THREE.CylinderGeometry(0.76, 0.94, 0.22, 16)),
    darkFrameMat,
    false,
    false
  );
  hoverThrusterGroup.add(hoverShroud);

  const hoverRing = makeMesh(
    sharedGeo('s89_a_hover_ring', () => {
      const g = new THREE.TorusGeometry(0.78, 0.12, 8, 22);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    hoverRingMat,
    false,
    false
  );
  hoverRing.position.set(0, -0.12, 0);
  hoverThrusterGroup.add(hoverRing);

  const hoverCoreCone = makeMesh(
    sharedGeo('s89_a_hover_cone', () => new THREE.ConeGeometry(0.86, 1.2, 14, 1, true)),
    hoverOuterAuraMat,
    false,
    false
  );
  hoverCoreCone.rotation.x = Math.PI;
  hoverCoreCone.position.set(0, -0.64, 0);
  hoverThrusterGroup.add(hoverCoreCone);
  hoverThrusterGroup.visible = false;

  const hoverGroundHalo = makeMesh(
    sharedGeo('s89_a_hover_ground_halo', () => {
      const g = new THREE.RingGeometry(0.78, 1.58, 24);
      g.rotateX(-Math.PI / 2);
      return g;
    }),
    hoverRingMat,
    false,
    false
  );
  hoverGroundHalo.position.set(0, 0.06, 0);
  hoverGroundHalo.visible = false;
  group.add(hoverGroundHalo);

  // ── 5. Retractable Heavy Reverse-Joint Bipedal Legs with Hydraulic Shock Absorbers ──
  const artThighArmorGeo = sharedExtrudedShape(
    's89_a_thigh_ext',
    [
      [-0.26, 0.32],
      [0.26, 0.32],
      [0.22, -0.32],
      [-0.22, -0.32],
    ],
    0.58,
    0.02,
    0.02
  );
  const artShinArmorGeo = sharedExtrudedShape(
    's89_a_shin_ext',
    [
      [-0.24, 0.36],
      [0.24, 0.36],
      [0.19, -0.34],
      [-0.19, -0.34],
    ],
    0.42,
    0.018,
    0.018
  );

  const buildRemakeArtilleryLeg = (sideSign: -1 | 1) => {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(sideSign * 0.78, -0.12, 0.02);
    hullGroup.add(hipPivot);

    // Oversized Rotary Hip Drum + Brass Cap
    const hipDrum = makeMesh(
      sharedGeo('s89_a_hip_drum', () => new THREE.CylinderGeometry(0.32, 0.32, 0.42, 12)),
      darkJointMat
    );
    hipDrum.rotation.z = Math.PI / 2;
    hipPivot.add(hipDrum);

    const hipCap = makeMesh(
      sharedGeo('s89_a_hip_cap', () => new THREE.CylinderGeometry(0.16, 0.16, 0.46, 8)),
      brassTrimMat,
      false,
      false
    );
    hipCap.rotation.z = Math.PI / 2;
    hipPivot.add(hipCap);

    // Heavy Beveled Thigh Armor + Outer Cheek Plate + Hydraulic Shock Absorber
    const thigh = makeMesh(artThighArmorGeo, primaryArmorMat);
    thigh.position.set(sideSign * 0.06, -0.24, 0.22);
    thigh.rotation.x = -0.35;
    hipPivot.add(thigh);

    const thighGuard = makeMesh(
      sharedGeo('s89_a_thigh_guard', () => new THREE.BoxGeometry(0.12, 0.46, 0.48)),
      darkBronzeMat
    );
    thighGuard.position.set(sideSign * 0.32, -0.24, 0.22);
    thighGuard.rotation.x = -0.35;
    hipPivot.add(thighGuard);

    attachRemakeHydraulicPiston(
      hipPivot,
      's89_a_thigh_shock',
      sideSign * 0.08,
      -0.38,
      0.02,
      0.58,
      -0.35,
      0,
      1.15
    );

    // Reverse Knee Pivot (`±0.06, -0.56, +0.38`)
    const kneePivot = new THREE.Group();
    kneePivot.position.set(sideSign * 0.06, -0.56, 0.38);
    hipPivot.add(kneePivot);

    const kneeDrum = makeMesh(
      sharedGeo('s89_a_knee_drum', () => new THREE.CylinderGeometry(0.22, 0.22, 0.42, 10)),
      darkJointMat
    );
    kneeDrum.rotation.z = Math.PI / 2;
    kneePivot.add(kneeDrum);

    const kneeLink = makeMesh(
      sharedGeo('s89_a_knee_link', () => new THREE.BoxGeometry(0.36, 0.44, 0.34)),
      darkFrameMat
    );
    kneeLink.position.set(0, -0.16, -0.2);
    kneeLink.rotation.x = 0.58;
    kneePivot.add(kneeLink);

    // Armored Vertical Shin Pillar + Front Shield + Twin Heavy Hydraulic Shock Absorbers
    const shin = makeMesh(artShinArmorGeo, primaryArmorMat);
    shin.position.set(0, -0.4, -0.36);
    shin.rotation.x = 0.14;
    kneePivot.add(shin);

    const shinFrontGuard = makeMesh(
      sharedGeo('s89_a_shin_front', () => new THREE.BoxGeometry(0.32, 0.54, 0.14)),
      darkBronzeMat
    );
    shinFrontGuard.position.set(0, -0.38, -0.14);
    shinFrontGuard.rotation.x = 0.14;
    kneePivot.add(shinFrontGuard);

    attachRemakeHydraulicPiston(
      kneePivot,
      's89_a_shin_shock',
      0,
      -0.34,
      -0.1,
      0.6,
      0.32,
      0,
      1.18
    );

    // Wide Siege Wedge Foot planted cleanly at Y = 0.00 (1.38 - 0.12 - 0.56 - 0.70 = 0.00)
    const footPivot = new THREE.Group();
    footPivot.position.set(0, -0.7, -0.38);
    kneePivot.add(footPivot);

    const footBase = makeMesh(
      sharedGeo('s89_a_foot_base', () => new THREE.BoxGeometry(0.58, 0.24, 0.88)),
      darkBronzeMat
    );
    footBase.position.set(0, 0.12, 0.16);
    footPivot.add(footBase);

    const toeArmor = makeMesh(
      sharedGeo('s89_a_toe_armor', () => new THREE.BoxGeometry(0.48, 0.18, 0.38)),
      primaryArmorMat
    );
    toeArmor.position.set(0, 0.11, 0.56);
    toeArmor.rotation.x = 0.26;
    footPivot.add(toeArmor);

    // Front recoil spade anchor & rear heel brace
    const rearBrace = makeMesh(
      sharedGeo('s89_a_heel_brace', () => new THREE.BoxGeometry(0.38, 0.16, 0.28)),
      darkFrameMat
    );
    rearBrace.position.set(0, 0.08, -0.32);
    rearBrace.rotation.x = -0.22;
    footPivot.add(rearBrace);

    return { hipPivot, kneePivot, footPivot };
  };

  const leftLeg = buildRemakeArtilleryLeg(-1);
  const rightLeg = buildRemakeArtilleryLeg(1);

  const legsRig: SurvivalBipedalLegsRig = {
    leftHip: leftLeg.hipPivot,
    leftKnee: leftLeg.kneePivot,
    leftFoot: leftLeg.footPivot,
    rightHip: rightLeg.hipPivot,
    rightKnee: rightLeg.kneePivot,
    rightFoot: rightLeg.footPivot,
  };

  return {
    group,
    hullGroup,
    leftPodPivot: leftPod.podPivot,
    rightPodPivot: rightPod.podPivot,
    leftBarrels: leftPod.barrels,
    rightBarrels: rightPod.barrels,
    leftMuzzles: leftPod.muzzles,
    rightMuzzles: rightPod.muzzles,
    legsRig,
    hoverThrusterGroup,
    hoverGroundHalo,
    hoverRingMat,
    emissiveMaterials: [primaryArmorMat, opticGlowMat],
    instanceMaterials: [
      primaryArmorMat,
      opticGlowMat,
      hoverRingMat,
      hoverOuterAuraMat,
    ],
  };
}
