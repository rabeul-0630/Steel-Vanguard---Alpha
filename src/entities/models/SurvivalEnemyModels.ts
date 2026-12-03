/**
 * @file SurvivalEnemyModels.ts
 * @description [Phase 86 & Phase 91] Shared Survival Enemy Rig Interfaces & High-Detail Phase 86 Weapon Sub-Assemblies
 * reused by `SurvivalEnemyRemakeModels.ts` (`STRIKE-UNIT`, `SNIPER-UNIT`, `SIEGE-ARTILLERY`) and `Enemy.ts`.
 *
 * [Phase 91 Dead-Code Cleanup]:
 * Legacy pre-remake body builders (`buildSurvivalMeleeStrikerModel`, `buildSurvivalQuadSniperModel`,
 * `buildSurvivalClusterArtilleryModel`, `buildSurvivalAnnihilatorBossModel`) superseded in Phases 88–90
 * have been removed to shrink the production JS bundle and memory footprint.
 */

import * as THREE from 'three';

export interface SurvivalBipedalLegsRig {
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  leftFoot: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  rightFoot: THREE.Group;
}

// ============================================================================
// Shared Geometry & Static Material Registry (userData.shared = true)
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

function createMesh(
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

/** Shared beveled extruded polygon helper for sculpted blades, armor cheek fairings, and pod wings */
function sharedExtrudedShape(
  key: string,
  points: readonly [number, number][],
  depth: number,
  bevelSize = 0.012,
  bevelThickness = 0.012,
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

// ============================================================================
// 1. MELEE STRIKER (`STRIKE-UNIT`) — Rig Interface & Phase 86 Vibro-Blade Gauntlet
// ============================================================================

export interface MeleeStrikerModelRig {
  group: THREE.Group;
  torsoGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  legsRig: SurvivalBipedalLegsRig;
  /** [Phase 91] Twin dorsal backpack + twin calf booster thruster flame cone groups */
  boosterFlames: readonly THREE.Group[];
  /** Per-instance materials driven by hit-flash (`takeDamage`) */
  emissiveMaterials: THREE.MeshStandardMaterial[];
  /** Per-instance materials owned & disposed exclusively by this enemy instance */
  instanceMaterials: THREE.Material[];
}

/**
 * [Phase 86 Req 1] Exported Forearm Vibro-Blade Gauntlet Sub-Assembly used by
 * the Phase 89 remake Melee model (`STRIKE-UNIT`).
 */
export function attachPhase86MeleeVibroGauntlet(
  armPivot: THREE.Group,
  sideSign: -1 | 1,
  primaryArmorMat: THREE.MeshStandardMaterial,
  bladeGlowMat: THREE.MeshStandardMaterial
): void {
  const darkFrameMat = sharedStdMat('s82_dark_frame', {
    color: 0x202630,
    metalness: 0.8,
    roughness: 0.34,
  });
  const gunmetalMat = sharedStdMat('s82_gunmetal', {
    color: 0x3b4554,
    metalness: 0.76,
    roughness: 0.36,
  });
  const bladeSteelMat = sharedStdMat('s82_blade_steel', {
    color: 0xa1acb8,
    metalness: 0.9,
    roughness: 0.2,
  });
  const darkCrimsonMat = sharedStdMat('s82_melee_dark_crimson', {
    color: 0x6b141a,
    metalness: 0.64,
    roughness: 0.38,
  });
  const boltSteelMat = sharedStdMat('s82_bolt_steel', {
    color: 0x94a3b8,
    metalness: 0.88,
    roughness: 0.25,
  });
  const darkJointMat = sharedStdMat('s82_dark_joint', {
    color: 0x161b22,
    metalness: 0.82,
    roughness: 0.34,
  });
  const brassAccentMat = sharedStdMat('s86_brass_accent', {
    color: 0xc8963e,
    metalness: 0.9,
    roughness: 0.26,
  });
  const chromeRodMat = sharedStdMat('s82_chrome_rod', {
    color: 0xcbd5e1,
    metalness: 0.94,
    roughness: 0.16,
  });
  const darkRecessMat = sharedStdMat('s86_dark_recess', {
    color: 0x0a0d12,
    metalness: 0.65,
    roughness: 0.85,
  });

  // 1. Armored Forearm Gauntlet Chassis (Z = 0.14 .. 0.90)
  const gauntletCore = createMesh(
    sharedGeo('s86_m_gauntlet_core', () => new THREE.BoxGeometry(0.3, 0.28, 0.76)),
    darkFrameMat
  );
  gauntletCore.position.set(sideSign * 0.16, -0.46, 0.52);
  armPivot.add(gauntletCore);

  // Sloped Beveled Forearm Armor Cowl (Outer & Upper)
  const gauntletCowl = createMesh(
    sharedExtrudedShape(
      's86_m_gauntlet_cowl',
      [
        [-0.36, -0.11],
        [0.36, -0.13],
        [0.44, 0.04],
        [0.24, 0.17],
        [-0.28, 0.16],
        [-0.4, 0.02],
      ],
      0.24,
      0.012,
      0.012,
      (g) => g.rotateY(-Math.PI / 2)
    ),
    primaryArmorMat
  );
  gauntletCowl.position.set(sideSign * 0.18, -0.43, 0.54);
  armPivot.add(gauntletCowl);

  // Outer Dark-Crimson Cheek Guard Plate + Dorsal Cooling Fins
  const cheekGuard = createMesh(
    sharedGeo('s86_m_cheek_guard', () => new THREE.BoxGeometry(0.08, 0.2, 0.64)),
    darkCrimsonMat
  );
  cheekGuard.position.set(sideSign * 0.34, -0.45, 0.56);
  armPivot.add(cheekGuard);

  const ventFinGeo = sharedGeo('s86_m_vent_fin', () => new THREE.BoxGeometry(0.16, 0.032, 0.055));
  for (let v = 0; v < 3; v++) {
    const fin = createMesh(ventFinGeo, gunmetalMat, false, false);
    fin.position.set(sideSign * 0.18, -0.26, 0.34 + v * 0.14);
    armPivot.add(fin);
  }

  // Structural Brass Pivot Bolts on Gauntlet
  const boltGeo = sharedGeo('s86_m_bolt', () => new THREE.CylinderGeometry(0.026, 0.026, 0.36, 8));
  for (const bz of [0.3, 0.72]) {
    const bolt = createMesh(boltGeo, brassAccentMat, false, false);
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(sideSign * 0.18, -0.44, bz);
    armPivot.add(bolt);
  }

  // 2. Forearm Hydraulic Actuation Cylinders (Driving the Vibro-Blade Emitter Block)
  const hydCylGeo = sharedGeo('s86_m_hyd_cyl', () => {
    const g = new THREE.CylinderGeometry(0.044, 0.048, 0.34, 10);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const hydCollarGeo = sharedGeo('s86_m_hyd_collar', () => {
    const g = new THREE.CylinderGeometry(0.056, 0.056, 0.048, 10);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const hydRodGeo = sharedGeo('s86_m_hyd_rod', () => {
    const g = new THREE.CylinderGeometry(0.024, 0.024, 0.44, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });

  // Upper-outboard & lower-inboard twin hydraulic actuators
  const hydOffsets: readonly [number, number][] = [
    [sideSign * 0.33, -0.34],
    [sideSign * 0.04, -0.57],
  ];
  for (const [hx, hy] of hydOffsets) {
    const cyl = createMesh(hydCylGeo, darkJointMat, false, false);
    cyl.position.set(hx, hy, 0.42);
    armPivot.add(cyl);

    const collar = createMesh(hydCollarGeo, brassAccentMat, false, false);
    collar.position.set(hx, hy, 0.6);
    armPivot.add(collar);

    const rod = createMesh(hydRodGeo, chromeRodMat, false, false);
    rod.position.set(hx, hy, 0.78);
    armPivot.add(rod);
  }

  // Front Piezo High-Frequency Oscillator Housing & Serrated Blade Clamping Yoke (Z = 0.82 .. 1.06)
  const emitterBlock = createMesh(
    sharedGeo('s86_m_emitter', () => new THREE.BoxGeometry(0.36, 0.24, 0.26)),
    darkJointMat
  );
  emitterBlock.position.set(sideSign * 0.18, -0.47, 0.92);
  armPivot.add(emitterBlock);

  const oscillatorCore = createMesh(
    sharedGeo('s86_m_oscillator', () => new THREE.BoxGeometry(0.28, 0.1, 0.16)),
    brassAccentMat,
    false,
    false
  );
  oscillatorCore.position.set(sideSign * 0.18, -0.34, 0.92);
  armPivot.add(oscillatorCore);

  // 3. DUAL LAYERED ANGLED HIGH-FREQUENCY VIBRO-BLADES
  // Blade 1 (Outer/Upper Primary Angled Vibro-Blade, reaches Z = 2.02)
  const outerBladeGroup = new THREE.Group();
  outerBladeGroup.position.set(sideSign * 0.28, -0.42, 0.92);
  outerBladeGroup.rotation.set(0.04, -sideSign * 0.03, sideSign * 0.16);
  armPivot.add(outerBladeGroup);

  const outerBladeBody = createMesh(
    sharedExtrudedShape(
      's86_m_vblade_outer_body',
      [
        [0.0, 0.085],
        [0.74, 0.125],
        [1.08, -0.025],
        [0.86, -0.095],
        [0.0, -0.055],
      ],
      0.036,
      0.008,
      0.008,
      (g) => g.rotateY(-Math.PI / 2)
    ),
    bladeSteelMat
  );
  outerBladeGroup.add(outerBladeBody);

  const outerSpineRib = createMesh(
    sharedGeo('s86_m_vblade_outer_spine', () => new THREE.BoxGeometry(0.056, 0.052, 0.72)),
    darkFrameMat
  );
  outerSpineRib.position.set(0, 0.09, 0.36);
  outerSpineRib.rotation.x = -0.045;
  outerBladeGroup.add(outerSpineRib);

  const outerFuller = createMesh(
    sharedGeo('s86_m_vblade_outer_fuller', () => new THREE.BoxGeometry(0.052, 0.022, 0.62)),
    darkRecessMat,
    false,
    false
  );
  outerFuller.position.set(0, 0.02, 0.42);
  outerBladeGroup.add(outerFuller);

  const outerGlowEdge = createMesh(
    sharedExtrudedShape(
      's86_m_vblade_outer_edge',
      [
        [0.02, -0.045],
        [0.86, -0.085],
        [1.14, -0.025],
        [0.88, -0.135],
        [0.02, -0.088],
      ],
      0.022,
      0.004,
      0.004,
      (g) => g.rotateY(-Math.PI / 2)
    ),
    bladeGlowMat,
    false,
    false
  );
  outerBladeGroup.add(outerGlowEdge);

  // Blade 2 (Inner/Lower Overlapping Secondary Vibro-Blade, staggered & counter-canted, reaches Z = 1.82)
  const innerBladeGroup = new THREE.Group();
  innerBladeGroup.position.set(sideSign * 0.08, -0.54, 0.86);
  innerBladeGroup.rotation.set(0.05, sideSign * 0.04, -sideSign * 0.14);
  armPivot.add(innerBladeGroup);

  const innerBladeBody = createMesh(
    sharedExtrudedShape(
      's86_m_vblade_inner_body',
      [
        [0.0, 0.072],
        [0.62, 0.095],
        [0.94, -0.032],
        [0.72, -0.088],
        [0.0, -0.048],
      ],
      0.032,
      0.007,
      0.007,
      (g) => g.rotateY(-Math.PI / 2)
    ),
    darkCrimsonMat
  );
  innerBladeGroup.add(innerBladeBody);

  const innerSpineRib = createMesh(
    sharedGeo('s86_m_vblade_inner_spine', () => new THREE.BoxGeometry(0.05, 0.044, 0.56)),
    boltSteelMat
  );
  innerSpineRib.position.set(0, 0.074, 0.28);
  innerSpineRib.rotation.x = -0.035;
  innerBladeGroup.add(innerSpineRib);

  const innerGlowEdge = createMesh(
    sharedExtrudedShape(
      's86_m_vblade_inner_edge',
      [
        [0.02, -0.04],
        [0.72, -0.078],
        [0.99, -0.03],
        [0.74, -0.12],
        [0.02, -0.076],
      ],
      0.02,
      0.004,
      0.004,
      (g) => g.rotateY(-Math.PI / 2)
    ),
    bladeGlowMat,
    false,
    false
  );
  innerBladeGroup.add(innerGlowEdge);
}

// ============================================================================
// 2. QUADRUPEDAL MECHANICAL SNIPER (`SNIPER-UNIT`) — Rig Interface & Phase 86 Cannon
// ============================================================================

export interface SpiderLegJoint {
  hipPivot: THREE.Group;
  kneePivot: THREE.Group;
  baseYaw: number;
  phaseOffset: number;
  side?: -1 | 1;
}

export interface QuadSniperModelRig {
  group: THREE.Group;
  chassisGroup: THREE.Group;
  turretGroup: THREE.Group;
  leftCannonPivot: THREE.Group;
  rightCannonPivot: THREE.Group;
  leftMuzzlePoint: THREE.Object3D;
  rightMuzzlePoint: THREE.Object3D;
  spiderLegs: SpiderLegJoint[];
  leapThrusterGroup: THREE.Group;
  leapPreheatRing: THREE.Mesh;
  leapFlameGroup: THREE.Group;
  emissiveMaterials: THREE.MeshStandardMaterial[];
  instanceMaterials: THREE.Material[];
}

export function buildLongSniperCannon(
  sideSign: -1 | 1,
  primaryArmorMat: THREE.MeshStandardMaterial,
  blueSensorMat: THREE.MeshStandardMaterial
): { pivot: THREE.Group; muzzlePoint: THREE.Object3D } {
  const darkFrameMat = sharedStdMat('s82_dark_frame', {
    color: 0x202630,
    metalness: 0.8,
    roughness: 0.34,
  });
  const barrelMat = sharedStdMat('s82_sniper_barrel', {
    color: 0x1c232d,
    metalness: 0.88,
    roughness: 0.22,
  });
  const steelMat = sharedStdMat('s82_sniper_steel', {
    color: 0x64748b,
    metalness: 0.8,
    roughness: 0.3,
  });
  const darkJointMat = sharedStdMat('s82_dark_joint', {
    color: 0x161b22,
    metalness: 0.82,
    roughness: 0.34,
  });
  const darkTerracottaMat = sharedStdMat('s82_dark_terracotta', {
    color: 0x7c2d12,
    metalness: 0.58,
    roughness: 0.44,
  });
  const brassAccentMat = sharedStdMat('s86_brass_accent', {
    color: 0xc8963e,
    metalness: 0.9,
    roughness: 0.26,
  });
  const chromeRodMat = sharedStdMat('s82_chrome_rod', {
    color: 0xcbd5e1,
    metalness: 0.94,
    roughness: 0.16,
  });
  const darkRecessMat = sharedStdMat('s86_dark_recess', {
    color: 0x0a0d12,
    metalness: 0.65,
    roughness: 0.85,
  });

  const pivot = new THREE.Group();

  // 1. Main Angular Receiver Housing (Z = -0.34 .. +0.62)
  const receiverCore = createMesh(
    sharedGeo('s86_s_receiver', () => new THREE.BoxGeometry(0.36, 0.36, 0.96)),
    darkFrameMat
  );
  receiverCore.position.set(0, 0.06, 0.14);
  pivot.add(receiverCore);

  // Sloped Beveled Side Armor Cheek Shrouds on Receiver
  const cheekShroudGeo = sharedExtrudedShape(
    's86_s_cheek_shroud',
    [
      [-0.48, -0.14],
      [0.48, -0.12],
      [0.56, 0.04],
      [0.34, 0.18],
      [-0.38, 0.18],
      [-0.52, 0.02],
    ],
    0.075,
    0.012,
    0.012,
    (g) => g.rotateY(-Math.PI / 2)
  );
  const outerCheek = createMesh(cheekShroudGeo, primaryArmorMat);
  outerCheek.position.set(sideSign * 0.21, 0.07, 0.12);
  pivot.add(outerCheek);

  const innerCheek = createMesh(cheekShroudGeo, darkTerracottaMat);
  innerCheek.position.set(-sideSign * 0.19, 0.06, 0.12);
  pivot.add(innerCheek);

  const ventBack = createMesh(
    sharedGeo('s86_s_vent_back', () => new THREE.BoxGeometry(0.024, 0.14, 0.42)),
    darkRecessMat,
    false,
    false
  );
  ventBack.position.set(sideSign * 0.255, 0.07, 0.12);
  pivot.add(ventBack);

  const ventSlatGeo = sharedGeo('s86_s_vent_slat', () => new THREE.BoxGeometry(0.02, 0.022, 0.06));
  for (let v = 0; v < 4; v++) {
    const slat = createMesh(ventSlatGeo, steelMat, false, false);
    slat.position.set(sideSign * 0.265, 0.09, -0.02 + v * 0.095);
    pivot.add(slat);
  }

  // Forward Barrel Mantlet Collar (Z = 0.62 .. 0.88)
  const mantlet = createMesh(
    sharedGeo('s86_s_mantlet', () => new THREE.BoxGeometry(0.32, 0.28, 0.26)),
    steelMat
  );
  mantlet.position.set(0, 0.06, 0.72);
  pivot.add(mantlet);

  // 2. Rear Recoil-Absorbing Counterweight Block (Z = -1.00 .. -0.34)
  const counterweightNeck = createMesh(
    sharedGeo('s86_s_cw_neck', () => new THREE.BoxGeometry(0.28, 0.26, 0.28)),
    darkJointMat
  );
  counterweightNeck.position.set(0, 0.06, -0.46);
  pivot.add(counterweightNeck);

  const counterweightMain = createMesh(
    sharedGeo('s86_s_cw_main', () => new THREE.BoxGeometry(0.38, 0.5, 0.34)),
    steelMat
  );
  counterweightMain.position.set(0, 0.16, -0.76);
  pivot.add(counterweightMain);

  const counterweightCap = createMesh(
    sharedGeo('s86_s_cw_cap', () => new THREE.BoxGeometry(0.42, 0.16, 0.38)),
    primaryArmorMat
  );
  counterweightCap.position.set(0, 0.36, -0.78);
  pivot.add(counterweightCap);

  const cwCylGeo = sharedGeo('s86_s_cw_cyl', () => {
    const g = new THREE.CylinderGeometry(0.042, 0.045, 0.34, 10);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const cwRodGeo = sharedGeo('s86_s_cw_rod', () => {
    const g = new THREE.CylinderGeometry(0.022, 0.022, 0.38, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  for (const sx of [-0.14, 0.14]) {
    const bufCyl = createMesh(cwCylGeo, darkJointMat, false, false);
    bufCyl.position.set(sx, -0.09, -0.52);
    pivot.add(bufCyl);

    const bufRod = createMesh(cwRodGeo, chromeRodMat, false, false);
    bufRod.position.set(sx, -0.09, -0.76);
    pivot.add(bufRod);
  }

  const cwButtPlate = createMesh(
    sharedGeo('s86_s_cw_butt', () => new THREE.BoxGeometry(0.32, 0.42, 0.09)),
    darkFrameMat
  );
  cwButtPlate.position.set(0, 0.14, -0.96);
  pivot.add(cwButtPlate);

  // 3. Large Top-Mounted Optical Sniper Scope Assembly with Glowing Cyan Lens
  const scopeRiser = createMesh(
    sharedGeo('s86_s_scope_riser', () => new THREE.BoxGeometry(0.18, 0.12, 0.54)),
    darkJointMat
  );
  scopeRiser.position.set(0, 0.29, 0.16);
  pivot.add(scopeRiser);

  const scopeTube = createMesh(
    sharedGeo('s86_s_scope_tube', () => {
      const g = new THREE.CylinderGeometry(0.088, 0.076, 0.72, 12);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    darkFrameMat
  );
  scopeTube.position.set(0, 0.42, 0.18);
  pivot.add(scopeTube);

  const scopeHood = createMesh(
    sharedGeo('s86_s_scope_hood', () => new THREE.BoxGeometry(0.24, 0.14, 0.56)),
    primaryArmorMat
  );
  scopeHood.position.set(0, 0.47, 0.22);
  pivot.add(scopeHood);

  const scopeBell = createMesh(
    sharedGeo('s86_s_scope_bell', () => {
      const g = new THREE.CylinderGeometry(0.112, 0.092, 0.18, 12);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    steelMat
  );
  scopeBell.position.set(0, 0.42, 0.56);
  pivot.add(scopeBell);

  const scopeGlowingLens = createMesh(
    sharedGeo('s86_s_scope_lens', () => {
      const g = new THREE.CylinderGeometry(0.088, 0.088, 0.036, 12);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    blueSensorMat,
    false,
    false
  );
  scopeGlowingLens.position.set(0, 0.42, 0.65);
  pivot.add(scopeGlowingLens);

  const turretKnobGeo = sharedGeo('s86_s_knob', () => new THREE.CylinderGeometry(0.036, 0.036, 0.06, 8));
  const topKnob = createMesh(turretKnobGeo, brassAccentMat, false, false);
  topKnob.position.set(0, 0.56, 0.12);
  pivot.add(topKnob);

  const sideKnob = createMesh(turretKnobGeo, brassAccentMat, false, false);
  sideKnob.rotation.z = Math.PI / 2;
  sideKnob.position.set(sideSign * 0.13, 0.42, 0.12);
  pivot.add(sideKnob);

  const eyepiece = createMesh(
    sharedGeo('s86_s_eyepiece', () => {
      const g = new THREE.CylinderGeometry(0.082, 0.068, 0.14, 10);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    darkJointMat
  );
  eyepiece.position.set(0, 0.42, -0.2);
  pivot.add(eyepiece);

  // 4. Long Slim Precision Sniper Barrel + Stabilizer Rail + 3 Intermediate Cooling Clamp Rings
  const barrelBreechSleeve = createMesh(
    sharedGeo('s86_s_barrel_sleeve', () => {
      const g = new THREE.CylinderGeometry(0.098, 0.112, 0.46, 12);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    steelMat
  );
  barrelBreechSleeve.position.set(0, 0.06, 1.02);
  pivot.add(barrelBreechSleeve);

  const mainSlimBarrel = createMesh(
    sharedGeo('s86_s_slim_barrel', () => {
      const g = new THREE.CylinderGeometry(0.056, 0.072, 1.88, 12);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    barrelMat
  );
  mainSlimBarrel.position.set(0, 0.06, 2.02);
  pivot.add(mainSlimBarrel);

  const underStabilizer = createMesh(
    sharedGeo('s86_s_under_stab', () => new THREE.BoxGeometry(0.064, 0.082, 1.72)),
    darkFrameMat
  );
  underStabilizer.position.set(0, -0.075, 1.66);
  pivot.add(underStabilizer);

  const guideRod = createMesh(
    sharedGeo('s86_s_guide_rod', () => {
      const g = new THREE.CylinderGeometry(0.022, 0.022, 1.44, 8);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    chromeRodMat,
    false,
    false
  );
  guideRod.position.set(0, -0.02, 1.54);
  pivot.add(guideRod);

  const clampCollarGeo = sharedGeo('s86_s_cool_collar', () => {
    const g = new THREE.CylinderGeometry(0.118, 0.118, 0.12, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const clampBrassBandGeo = sharedGeo('s86_s_cool_brass', () => {
    const g = new THREE.CylinderGeometry(0.128, 0.128, 0.036, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const clampYokeGeo = sharedGeo('s86_s_cool_yoke', () => new THREE.BoxGeometry(0.15, 0.22, 0.1));
  for (const cz of [1.28, 1.86, 2.44]) {
    const collar = createMesh(clampCollarGeo, darkJointMat);
    collar.position.set(0, 0.06, cz);
    pivot.add(collar);

    const brassBand = createMesh(clampBrassBandGeo, brassAccentMat, false, false);
    brassBand.position.set(0, 0.06, cz);
    pivot.add(brassBand);

    const yoke = createMesh(clampYokeGeo, steelMat, false, false);
    yoke.position.set(0, 0.0, cz);
    pivot.add(yoke);
  }

  const chargeStrip = createMesh(
    sharedGeo('s86_s_charge_strip', () => new THREE.BoxGeometry(0.03, 0.032, 1.12)),
    blueSensorMat,
    false,
    false
  );
  chargeStrip.position.set(sideSign * 0.072, 0.095, 1.86);
  pivot.add(chargeStrip);

  const muzzleCore = createMesh(
    sharedGeo('s86_s_muzzle_core', () => new THREE.BoxGeometry(0.18, 0.16, 0.3)),
    darkFrameMat
  );
  muzzleCore.position.set(0, 0.06, 3.09);
  pivot.add(muzzleCore);

  const muzzleRibGeo = sharedGeo('s86_s_muzzle_rib', () => new THREE.BoxGeometry(0.21, 0.032, 0.32));
  for (const ry of [0.14, -0.02]) {
    const rib = createMesh(muzzleRibGeo, steelMat, false, false);
    rib.position.set(0, ry, 3.09);
    pivot.add(rib);
  }

  const muzzleSlotGeo = sharedGeo('s86_s_muzzle_slot', () => new THREE.BoxGeometry(0.195, 0.075, 0.06));
  for (const sz of [3.02, 3.14]) {
    const slot = createMesh(muzzleSlotGeo, darkRecessMat, false, false);
    slot.position.set(0, 0.06, sz);
    pivot.add(slot);
  }

  const muzzleBore = createMesh(
    sharedGeo('s86_s_muzzle_bore', () => {
      const g = new THREE.CylinderGeometry(0.048, 0.048, 0.02, 10);
      g.rotateX(Math.PI / 2);
      return g;
    }),
    darkRecessMat,
    false,
    false
  );
  muzzleBore.position.set(0, 0.06, 3.245);
  pivot.add(muzzleBore);

  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.position.set(0, 0.06, 3.26);
  pivot.add(muzzlePoint);

  return { pivot, muzzlePoint };
}

// ============================================================================
// 3. HEAVY CLUSTER ARTILLERY (`SIEGE-ARTILLERY`) — Rig Interface & Phase 86 Pod
// ============================================================================

export interface ClusterArtilleryModelRig {
  group: THREE.Group;
  hullGroup: THREE.Group;
  leftPodPivot: THREE.Group;
  rightPodPivot: THREE.Group;
  /** 4 individual recoil-animated barrel groups on Left Dorsal Pod */
  leftBarrels: THREE.Group[];
  /** 4 individual recoil-animated barrel groups on Right Dorsal Pod */
  rightBarrels: THREE.Group[];
  /** 4 individual muzzle world-origin anchors on Left Dorsal Pod */
  leftMuzzles: THREE.Object3D[];
  /** 4 individual muzzle world-origin anchors on Right Dorsal Pod */
  rightMuzzles: THREE.Object3D[];
  legsRig: SurvivalBipedalLegsRig;
  hoverThrusterGroup: THREE.Group;
  hoverGroundHalo: THREE.Mesh;
  hoverRingMat: THREE.MeshBasicMaterial;
  emissiveMaterials: THREE.MeshStandardMaterial[];
  instanceMaterials: THREE.Material[];
}

export function buildQuadBarrelClusterPod(
  sideSign: -1 | 1,
  primaryArmorMat: THREE.MeshStandardMaterial,
  opticGlowMat: THREE.MeshStandardMaterial
): {
  podPivot: THREE.Group;
  barrels: THREE.Group[];
  muzzles: THREE.Object3D[];
} {
  const darkFrameMat = sharedStdMat('s82_dark_frame', {
    color: 0x202630,
    metalness: 0.8,
    roughness: 0.34,
  });
  const barrelSteelMat = sharedStdMat('s82_art_barrel', {
    color: 0x64748b,
    metalness: 0.86,
    roughness: 0.24,
  });
  const darkBronzeMat = sharedStdMat('s82_art_bronze', {
    color: 0x5c503c,
    metalness: 0.56,
    roughness: 0.46,
  });
  const darkJointMat = sharedStdMat('s82_dark_joint', {
    color: 0x161b22,
    metalness: 0.82,
    roughness: 0.34,
  });
  const brassAccentMat = sharedStdMat('s86_brass_accent', {
    color: 0xc8963e,
    metalness: 0.9,
    roughness: 0.26,
  });
  const chromeRodMat = sharedStdMat('s82_chrome_rod', {
    color: 0xcbd5e1,
    metalness: 0.94,
    roughness: 0.16,
  });
  const darkRecessMat = sharedStdMat('s86_dark_recess', {
    color: 0x0a0d12,
    metalness: 0.65,
    roughness: 0.85,
  });

  const podPivot = new THREE.Group();

  // 1. Heavy Armored Dorsal Pod Breech Housing
  const breechHousing = createMesh(
    sharedGeo('s86_a_pod_base', () => new THREE.BoxGeometry(0.6, 0.56, 0.72)),
    primaryArmorMat
  );
  breechHousing.position.set(0, 0.14, 0);
  podPivot.add(breechHousing);

  const breechCap = createMesh(
    sharedGeo('s86_a_pod_cap', () => new THREE.BoxGeometry(0.56, 0.16, 0.66)),
    darkBronzeMat
  );
  breechCap.position.set(0, 0.46, 0);
  podPivot.add(breechCap);

  const exhaustBox = createMesh(
    sharedGeo('s86_a_exhaust_box', () => new THREE.BoxGeometry(0.46, 0.38, 0.14)),
    darkJointMat
  );
  exhaustBox.position.set(0, 0.1, -0.4);
  podPivot.add(exhaustBox);

  const louverGeo = sharedGeo('s86_a_louver', () => new THREE.BoxGeometry(0.4, 0.04, 0.05));
  for (const ly of [-0.02, 0.1, 0.22]) {
    const louver = createMesh(louverGeo, darkFrameMat, false, false);
    louver.position.set(0, ly, -0.48);
    podPivot.add(louver);
  }

  const sensorBox = createMesh(
    sharedGeo('s86_a_sensor_box', () => new THREE.BoxGeometry(0.18, 0.14, 0.14)),
    darkJointMat,
    false,
    false
  );
  sensorBox.position.set(sideSign * 0.14, 0.34, 0.38);
  podPivot.add(sensorBox);

  const sensorLens = createMesh(
    sharedGeo('s86_a_sensor_lens', () => new THREE.BoxGeometry(0.11, 0.055, 0.04)),
    opticGlowMat,
    false,
    false
  );
  sensorLens.position.set(sideSign * 0.14, 0.34, 0.46);
  podPivot.add(sensorLens);

  // 2. Heavy Quad-Barrel Binding Cage & Dual Clamp Frames
  const clampPlateGeo = sharedGeo(
    's86_a_quad_clamp',
    () => new THREE.BoxGeometry(0.56, 0.12, 0.56)
  );
  const clampTrimGeo = sharedGeo(
    's86_a_quad_trim',
    () => new THREE.BoxGeometry(0.6, 0.036, 0.6)
  );
  for (const cy of [0.74, 1.14]) {
    const clamp = createMesh(clampPlateGeo, cy < 1.0 ? darkFrameMat : darkJointMat);
    clamp.position.set(0, cy, 0);
    podPivot.add(clamp);

    const trim = createMesh(clampTrimGeo, brassAccentMat, false, false);
    trim.position.set(0, cy, 0);
    podPivot.add(trim);
  }

  const tieRodGeo = sharedGeo(
    's86_a_tie_rod',
    () => new THREE.CylinderGeometry(0.024, 0.024, 0.82, 6)
  );
  for (const [rx, rz] of [
    [-0.25, 0.25],
    [0.25, 0.25],
    [-0.25, -0.25],
    [0.25, -0.25],
  ] as const) {
    const rod = createMesh(tieRodGeo, darkJointMat, false, false);
    rod.position.set(rx, 0.84, rz);
    podPivot.add(rod);
  }

  // 3. Swept Angled Side Armor Wings
  const outerWingGeo = sharedExtrudedShape(
    's86_a_outer_wing',
    [
      [-0.36, -0.32],
      [0.36, -0.26],
      [0.26, 0.48],
      [-0.26, 0.42],
    ],
    0.075,
    0.012,
    0.012,
    (g) => g.rotateY(-Math.PI / 2)
  );
  const outerWingAppliqueGeo = sharedGeo(
    's86_a_outer_wing_ap',
    () => new THREE.BoxGeometry(0.045, 0.52, 0.48)
  );
  const wingRibGeo = sharedGeo(
    's86_a_wing_rib',
    () => new THREE.BoxGeometry(0.032, 0.055, 0.42)
  );

  const outerWingGroup = new THREE.Group();
  outerWingGroup.position.set(sideSign * 0.37, 0.58, 0.0);
  outerWingGroup.rotation.z = -sideSign * 0.22;
  podPivot.add(outerWingGroup);

  outerWingGroup.add(createMesh(outerWingGeo, primaryArmorMat));
  const outerWingApp = createMesh(outerWingAppliqueGeo, darkBronzeMat);
  outerWingApp.position.set(sideSign * 0.05, 0.04, 0);
  outerWingGroup.add(outerWingApp);
  for (const wy of [-0.14, 0.04, 0.22]) {
    const rib = createMesh(wingRibGeo, darkFrameMat, false, false);
    rib.position.set(sideSign * 0.075, wy, 0);
    outerWingGroup.add(rib);
  }

  const innerWing = createMesh(
    sharedGeo('s86_a_inner_wing', () => new THREE.BoxGeometry(0.06, 0.62, 0.52)),
    darkBronzeMat
  );
  innerWing.position.set(-sideSign * 0.33, 0.54, 0);
  innerWing.rotation.z = sideSign * 0.1;
  podPivot.add(innerWing);

  // 4. Pod-Side Hydraulic Recoil / Elevation Stabilizer Cylinders
  const podHydCylGeo = sharedGeo(
    's86_a_pod_hyd_cyl',
    () => new THREE.CylinderGeometry(0.046, 0.05, 0.42, 10)
  );
  const podHydCollarGeo = sharedGeo(
    's86_a_pod_hyd_col',
    () => new THREE.CylinderGeometry(0.06, 0.06, 0.05, 10)
  );
  const podHydRodGeo = sharedGeo(
    's86_a_pod_hyd_rod',
    () => new THREE.CylinderGeometry(0.025, 0.025, 0.54, 8)
  );
  for (const hz of [-0.24, 0.24]) {
    const hCyl = createMesh(podHydCylGeo, darkJointMat, false, false);
    hCyl.position.set(sideSign * 0.33, 0.36, hz);
    podPivot.add(hCyl);

    const hCol = createMesh(podHydCollarGeo, brassAccentMat, false, false);
    hCol.position.set(sideSign * 0.33, 0.58, hz);
    podPivot.add(hCol);

    const hRod = createMesh(podHydRodGeo, chromeRodMat, false, false);
    hRod.position.set(sideSign * 0.33, 0.86, hz);
    podPivot.add(hRod);
  }

  // 5. 2x2 Quad Cluster Barrels
  const barrelGeo = sharedGeo(
    's86_a_quad_barrel',
    () => new THREE.CylinderGeometry(0.092, 0.106, 1.32, 10)
  );
  const jacketGeo = sharedGeo(
    's86_a_quad_jacket',
    () => new THREE.CylinderGeometry(0.126, 0.126, 0.44, 10)
  );
  const midRingGeo = sharedGeo(
    's86_a_quad_midring',
    () => new THREE.CylinderGeometry(0.114, 0.114, 0.06, 10)
  );
  const muzzleCollarGeo = sharedGeo(
    's86_a_quad_muzzle',
    () => new THREE.CylinderGeometry(0.124, 0.112, 0.22, 10)
  );
  const muzzleBoreGeo = sharedGeo(
    's86_a_quad_bore',
    () => new THREE.CylinderGeometry(0.08, 0.08, 0.024, 10)
  );

  const offsets: readonly [number, number][] = [
    [-0.145, 0.145],
    [0.145, 0.145],
    [-0.145, -0.145],
    [0.145, -0.145],
  ];
  const barrels: THREE.Group[] = [];
  const muzzles: THREE.Object3D[] = [];

  for (let i = 0; i < offsets.length; i++) {
    const [ox, oz] = offsets[i];
    const barrelGroup = new THREE.Group();
    barrelGroup.position.set(ox, 0.38, oz);
    podPivot.add(barrelGroup);

    const jacket = createMesh(jacketGeo, darkBronzeMat);
    jacket.position.set(0, 0.26, 0);
    barrelGroup.add(jacket);

    const barrel = createMesh(barrelGeo, barrelSteelMat);
    barrel.position.set(0, 0.66, 0);
    barrelGroup.add(barrel);

    const midRing = createMesh(midRingGeo, brassAccentMat, false, false);
    midRing.position.set(0, 0.98, 0);
    barrelGroup.add(midRing);

    const muzzle = createMesh(muzzleCollarGeo, darkFrameMat);
    muzzle.position.set(0, 1.29, 0);
    barrelGroup.add(muzzle);

    const bore = createMesh(muzzleBoreGeo, darkRecessMat, false, false);
    bore.position.set(0, 1.402, 0);
    barrelGroup.add(bore);

    const muzzleOrigin = new THREE.Object3D();
    muzzleOrigin.position.set(0, 1.42, 0);
    barrelGroup.add(muzzleOrigin);

    barrels.push(barrelGroup);
    muzzles.push(muzzleOrigin);
  }

  return { podPivot, barrels, muzzles };
}

// ============================================================================
// 4. ANNIHILATOR BOSS (`ANNIHILATOR`) — Rig Interface
// ============================================================================

export interface AnnihilatorBossModelRig {
  readonly group: THREE.Group;
  readonly hullGroup: THREE.Group;
  readonly spiderLegs: SpiderLegJoint[];
  readonly leftGatlingPivot: THREE.Group;
  readonly rightGatlingPivot: THREE.Group;
  readonly leftGatlingBarrels: THREE.Group;
  readonly rightGatlingBarrels: THREE.Group;
  readonly leftGatlingMuzzle: THREE.Object3D;
  readonly rightGatlingMuzzle: THREE.Object3D;
  readonly leftSawArmPivot: THREE.Group;
  readonly rightSawArmPivot: THREE.Group;
  readonly leftChainSawOuter: THREE.Group;
  readonly leftChainSawInner: THREE.Group;
  readonly rightChainSawOuter: THREE.Group;
  readonly rightChainSawInner: THREE.Group;
  readonly leftSawTipPoint: THREE.Object3D;
  readonly rightSawTipPoint: THREE.Object3D;
  readonly reactorCoreMesh: THREE.Mesh;
  readonly emissiveMaterials: THREE.MeshStandardMaterial[];
  readonly instanceMaterials: THREE.Material[];
}
