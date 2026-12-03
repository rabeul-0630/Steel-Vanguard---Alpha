/**
 * @file AnnihilatorRemakeModel.ts
 * @description [Phase 88 & Phase 90] High-Detail 2-Tier Heavy Industrial Remake Model for Boss Unit `ANNIHILATOR` (섬멸형):
 * - Tier 1 (Lower Quadruped Pelvis Chassis — `hullGroup` at Y = 1.52):
 *   · Heavy octagonal armored pelvis hub, ventral keel, leg mounting sockets, lower stabilizer thrusters,
 *     and 4 massive armored quadruped legs with exposed hydraulic pistons, rotary joint hubs, and 3-pronged claw feet (`Y = 0.00`).
 * - Tier 2 (Independent Hydraulic Waist Turret Pivot — `waistPivot` at Y = +0.58 -> `upperTorsoGroup` at Y = +0.96, world Y ≈ 3.06):
 *   · Heavy armored hydraulic waist turret ring & piston struts lifting the entire upper torso ~1.4m clear above all 4 quadruped knees.
 *   · Multi-layered sloped angular armor carapace, recessed glowing central chest core slit, rotating reactor core,
 *     armored command sensor head with glowing crimson visor, dorsal thermal louvers, and ERA reactive blocks.
 *   · Raised Heavy Shoulder Mounts (`world Y ≈ 3.45`) completely separating Right Arm (Quad-Cluster 8-Barrel Heavy Gatling)
 *     and Left Arm (Dual-Layer Counter-Rotating Circular Saw) from the 4 quadruped legs (zero clipping during walking/aiming/flight).
 *   · High-mounted Dorsal Backpack (`world Y ≈ 3.70`) carrying the angled-upward 6-Tube Napalm Artillery Launcher
 *     (`world Y ≈ 4.32`) and dual main downward flight nozzles.
 *
 * Optimization:
 * - 100% of static geometries and static structural materials are cached at module scope (`userData.shared = true`).
 * - Only per-instance primary armor, core glow, and flight thruster flame materials are instantiated per boss.
 */

import * as THREE from 'three';

export interface AnnihilatorRemakeLegJoint {
  readonly hipPivot: THREE.Group;
  readonly kneePivot: THREE.Group;
  readonly anklePivot: THREE.Group;
  readonly footTipPoint: THREE.Object3D;
  readonly baseYaw: number;
  readonly side: -1 | 1;
  readonly isFront: boolean;
  /** Diagonal gait coupling: `0` = FL + BR, `1` = FR + BL */
  readonly diagPair: 0 | 1;
}

export interface AnnihilatorRemakeModelRig {
  readonly group: THREE.Group;
  /** Lower quadruped pelvis chassis (absorbs walking stomp dip & lateral roll) */
  readonly hullGroup: THREE.Group;
  /** [Phase 90] Independent hydraulic waist turret pivot (rotates around Y to aim upper torso toward target) */
  readonly waistPivot: THREE.Group;
  /** [Phase 90] Raised independent upper torso block mounted atop waistPivot */
  readonly upperTorsoGroup: THREE.Group;
  readonly legs: AnnihilatorRemakeLegJoint[];
  readonly rightArmPivot: THREE.Group;
  /** [Phase 92] Articulated right hydraulic elbow joint carrying forearm + remade quad gatling */
  readonly rightElbowPivot: THREE.Group;
  /** [Phase 92] Recoiling forward gatling barrel/shroud sub-assembly */
  readonly rightGatlingBarrelAssembly: THREE.Group;
  readonly gatlingClusters: THREE.Group[];
  readonly gatlingMuzzle: THREE.Object3D;
  readonly leftArmPivot: THREE.Group;
  /** [Phase 92] Articulated left hydraulic elbow joint carrying extended forearm + dual circular saw */
  readonly leftElbowPivot: THREE.Group;
  readonly sawBladeOuter: THREE.Group;
  readonly sawBladeInner: THREE.Group;
  readonly sawTipPoint: THREE.Object3D;
  /** [Phase 92] Glowing sweeping melee slash crescent indicator for intuitive cleave-range readability */
  readonly sawSlashArcMesh: THREE.Mesh;
  readonly sawSlashArcMat: THREE.MeshBasicMaterial;
  readonly backpackGroup: THREE.Group;
  readonly napalmLauncherPivot: THREE.Group;
  readonly napalmMuzzlePoints: THREE.Object3D[];
  readonly flightThrusterGroup: THREE.Group;
  readonly upperFlightThrusterGroup: THREE.Group;
  readonly flightFlameCones: THREE.Mesh[];
  readonly flightFlameMat: THREE.MeshBasicMaterial;
  readonly coreGlowMat: THREE.MeshStandardMaterial;
  readonly reactorCoreMesh: THREE.Mesh;
  readonly emissiveMaterials: THREE.MeshStandardMaterial[];
  readonly instanceMaterials: THREE.Material[];
}

// ============================================================================
// Module-Scope Shared Geometry & Material Cache (userData.shared = true)
// ============================================================================

const _geoCache = new Map<string, THREE.BufferGeometry>();
const _matCache = new Map<string, THREE.Material>();

function sharedGeo<T extends THREE.BufferGeometry>(
  key: string,
  factory: () => T
): T {
  const existing = _geoCache.get(key);
  if (existing) return existing as T;
  const created = factory();
  created.userData.shared = true;
  _geoCache.set(key, created);
  return created;
}

function sharedStdMat(
  key: string,
  params: THREE.MeshStandardMaterialParameters
): THREE.MeshStandardMaterial {
  const existing = _matCache.get(key);
  if (existing) return existing as THREE.MeshStandardMaterial;
  const mat = new THREE.MeshStandardMaterial(params);
  mat.userData.shared = true;
  _matCache.set(key, mat);
  return mat;
}

function sharedExtrudedShape(
  key: string,
  points: readonly [number, number][],
  depth: number,
  bevelSize = 0.018,
  bevelThickness = 0.018,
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
      bevelEnabled: true,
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

/** Reusable industrial hydraulic cylinder + chrome piston rod */
function attachHydraulicPiston(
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
  const cylMat = sharedStdMat('s88_dark_joint', {
    color: 0x161b22,
    metalness: 0.84,
    roughness: 0.34,
    flatShading: true,
  });
  const rodMat = sharedStdMat('s88_chrome_rod', {
    color: 0xd1dae6,
    metalness: 0.94,
    roughness: 0.16,
  });

  const cylGeo = sharedGeo(
    `${keyPrefix}_cyl_${length.toFixed(2)}_${radiusScale.toFixed(2)}`,
    () =>
      new THREE.CylinderGeometry(
        0.068 * radiusScale,
        0.072 * radiusScale,
        length * 0.58,
        8
      )
  );
  const rodGeo = sharedGeo(
    `${keyPrefix}_rod_${length.toFixed(2)}_${radiusScale.toFixed(2)}`,
    () =>
      new THREE.CylinderGeometry(
        0.04 * radiusScale,
        0.04 * radiusScale,
        length * 0.96,
        8
      )
  );

  const holder = new THREE.Group();
  holder.position.set(x, y, z);
  holder.rotation.set(rotX, 0, rotZ);

  const cyl = makeMesh(cylGeo, cylMat, false, false);
  cyl.position.y = length * 0.17;
  const rod = makeMesh(rodGeo, rodMat, false, false);
  rod.position.y = -length * 0.06;

  holder.add(cyl, rod);
  parent.add(holder);
}

/** Builds a high-detail serrated circular saw disc (shared tooth & disc geometry) */
function buildSerratedSawDisc(
  keyPrefix: string,
  radius: number,
  thickness: number,
  toothCount: number,
  toothDirection: 1 | -1,
  steelMat: THREE.Material,
  darkMat: THREE.Material,
  accentMat: THREE.Material,
  glowMat: THREE.Material
): THREE.Group {
  const discGroup = new THREE.Group();

  const plateGeo = sharedGeo(`${keyPrefix}_plate`, () => {
    const g = new THREE.CylinderGeometry(radius, radius, thickness, 20);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  discGroup.add(makeMesh(plateGeo, steelMat, true, false));

  const innerHubGeo = sharedGeo(`${keyPrefix}_hub`, () => {
    const g = new THREE.CylinderGeometry(
      radius * 0.42,
      radius * 0.46,
      thickness * 1.9,
      10
    );
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  discGroup.add(makeMesh(innerHubGeo, darkMat, false, false));

  const glowRingGeo = sharedGeo(`${keyPrefix}_glow`, () => {
    const g = new THREE.TorusGeometry(radius * 0.62, thickness * 0.42, 6, 16);
    g.rotateY(Math.PI * 0.5);
    return g;
  });
  discGroup.add(makeMesh(glowRingGeo, glowMat, false, false));

  const boltGeo = sharedGeo(`${keyPrefix}_bolt`, () => {
    const g = new THREE.CylinderGeometry(0.032, 0.032, thickness * 2.2, 6);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  for (let b = 0; b < 6; b++) {
    const ang = (b / 6) * Math.PI * 2;
    const bolt = makeMesh(boltGeo, accentMat, false, false);
    bolt.position.set(
      0,
      Math.cos(ang) * radius * 0.3,
      Math.sin(ang) * radius * 0.3
    );
    discGroup.add(bolt);
  }

  const toothGeo = sharedExtrudedShape(
    `${keyPrefix}_tooth_${toothDirection}`,
    [
      [-0.06, -0.05],
      [0.08 * toothDirection, -0.03],
      [0.14 * toothDirection, 0.14],
      [-0.03 * toothDirection, 0.12],
    ],
    thickness * 0.92,
    0.008,
    0.008,
    (g) => g.rotateY(Math.PI * 0.5)
  );

  for (let i = 0; i < toothCount; i++) {
    const ang = (i / toothCount) * Math.PI * 2;
    const tooth = makeMesh(toothGeo, steelMat, false, false);
    tooth.position.set(
      0,
      Math.cos(ang) * (radius - 0.02),
      Math.sin(ang) * (radius - 0.02)
    );
    tooth.rotation.x = ang;
    discGroup.add(tooth);
  }

  return discGroup;
}

/**
 * [Phase 88 & Phase 90] Builds the 2-tier heavy industrial remake of Boss `ANNIHILATOR` (섬멸형).
 * Local ground contact rests exactly at `Y = 0.00`.
 */
export function buildAnnihilatorRemakeModel(): AnnihilatorRemakeModelRig {
  const group = new THREE.Group();
  group.name = 'AnnihilatorRemakeModel_Phase90';

  // ── Per-Instance Materials (Hit-flash & animated opacity isolated to this boss) ──
  const primaryGunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x2c323b,
    roughness: 0.48,
    metalness: 0.72,
    flatShading: true,
  });

  const coreGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff4d1f,
    emissive: 0xff2e00,
    emissiveIntensity: 3.4,
    roughness: 0.22,
    metalness: 0.18,
  });

  const flightFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff7a1a,
    transparent: true,
    opacity: 0.86,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const sawSlashArcMat = new THREE.MeshBasicMaterial({
    color: 0xff4d14,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // ── Shared Static Industrial Materials (userData.shared = true) ──
  const weatheredSteelMat = sharedStdMat('s88_weathered_steel', {
    color: 0x4b5563,
    roughness: 0.5,
    metalness: 0.66,
    flatShading: true,
  });

  const crimsonOxideMat = sharedStdMat('s88_crimson_oxide', {
    color: 0x8f1d1d,
    roughness: 0.46,
    metalness: 0.58,
    flatShading: true,
  });

  const darkChassisMat = sharedStdMat('s88_dark_chassis', {
    color: 0x161a20,
    roughness: 0.54,
    metalness: 0.8,
    flatShading: true,
  });

  const gunmetalBarrelMat = sharedStdMat('s88_barrel_steel', {
    color: 0x222832,
    roughness: 0.28,
    metalness: 0.9,
    flatShading: true,
  });

  const warningOchreMat = sharedStdMat('s88_warning_ochre', {
    color: 0xb45309,
    roughness: 0.52,
    metalness: 0.45,
    flatShading: true,
  });

  const chromeMat = sharedStdMat('s88_chrome_rod', {
    color: 0xd1dae6,
    metalness: 0.94,
    roughness: 0.16,
  });

  const sawSteelMat = sharedStdMat('s88_saw_steel', {
    color: 0xdce4ee,
    roughness: 0.18,
    metalness: 0.96,
    flatShading: true,
  });

  const heatVentGlowMat = sharedStdMat('s88_vent_glow', {
    color: 0xd9480f,
    emissive: 0xea3c00,
    emissiveIntensity: 1.65,
    roughness: 0.3,
    metalness: 0.2,
  });

  const thrusterInnerMat = sharedStdMat('s88_thruster_core', {
    color: 0xfff7ed,
    emissive: 0xffb703,
    emissiveIntensity: 3.5,
    roughness: 0.1,
    metalness: 0.1,
  });

  // ============================================================================
  // 1. TIER 1 — LOWER QUADRUPED PELVIS CHASSIS (`hullGroup` at Y = 1.52)
  // ============================================================================
  const hullGroup = new THREE.Group();
  hullGroup.position.set(0, 1.52, 0);
  group.add(hullGroup);

  // Heavy lower octagonal pelvis carrier hub
  const pelvisHub = makeMesh(
    sharedGeo(
      's90_pelvis_hub',
      () => new THREE.CylinderGeometry(1.26, 1.4, 0.62, 8)
    ),
    darkChassisMat
  );
  pelvisHub.position.set(0, -0.14, 0);
  hullGroup.add(pelvisHub);

  // Armored pelvis deck plate & front/rear skirt glacis
  const pelvisDeck = makeMesh(
    sharedGeo('s90_pelvis_deck', () => new THREE.BoxGeometry(2.18, 0.34, 2.26)),
    primaryGunmetalMat
  );
  pelvisDeck.position.set(0, 0.18, 0);
  hullGroup.add(pelvisDeck);

  const pelvisFrontApron = makeMesh(
    sharedGeo('s90_pelvis_front', () => new THREE.BoxGeometry(1.48, 0.44, 0.42)),
    crimsonOxideMat
  );
  pelvisFrontApron.position.set(0, 0.08, 1.18);
  pelvisFrontApron.rotation.x = 0.24;
  hullGroup.add(pelvisFrontApron);

  const pelvisRearApron = makeMesh(
    sharedGeo('s90_pelvis_rear', () => new THREE.BoxGeometry(1.56, 0.42, 0.38)),
    weatheredSteelMat
  );
  pelvisRearApron.position.set(0, 0.1, -1.16);
  pelvisRearApron.rotation.x = -0.22;
  hullGroup.add(pelvisRearApron);

  const ventralKeel = makeMesh(
    sharedGeo('s88_ventral_keel', () => new THREE.BoxGeometry(1.42, 0.26, 2.02)),
    weatheredSteelMat
  );
  ventralKeel.position.set(0, -0.46, 0.04);
  hullGroup.add(ventralKeel);

  // ============================================================================
  // 2. [Phase 90] HEAVY HYDRAULIC WAIST TURRET PIVOT (`waistPivot` at Y = +0.58)
  //    Lifts the independent Upper Torso clearly above all 4 quadruped spider knees!
  // ============================================================================
  const waistPivot = new THREE.Group();
  waistPivot.position.set(0, 0.58, 0); // World Y = 2.10
  hullGroup.add(waistPivot);

  // Lower bearing gear ring
  const waistBearingRing = makeMesh(
    sharedGeo(
      's90_waist_ring',
      () => new THREE.CylinderGeometry(0.96, 1.12, 0.34, 12)
    ),
    weatheredSteelMat
  );
  waistBearingRing.position.set(0, 0.02, 0);
  waistPivot.add(waistBearingRing);

  // Heavy central armored hydraulic waist column (lifts upper torso by +0.96m -> world Y = 3.06)
  const waistColumnCore = makeMesh(
    sharedGeo(
      's90_waist_column',
      () => new THREE.CylinderGeometry(0.68, 0.78, 0.84, 10)
    ),
    darkChassisMat
  );
  waistColumnCore.position.set(0, 0.46, 0);
  waistPivot.add(waistColumnCore);

  // Upper waist stabilizer collar with amber trim
  const waistUpperCollar = makeMesh(
    sharedGeo(
      's90_waist_collar',
      () => new THREE.CylinderGeometry(0.88, 0.74, 0.22, 8)
    ),
    warningOchreMat
  );
  waistUpperCollar.position.set(0, 0.78, 0);
  waistPivot.add(waistUpperCollar);

  // 4 Exposed Vertical Hydraulic Stabilizer Pistons surrounding the waist column
  const waistPistonCoords: readonly [number, number][] = [
    [-0.64, 0.44],
    [0.64, 0.44],
    [-0.64, -0.44],
    [0.64, -0.44],
  ];
  for (const [wx, wz] of waistPistonCoords) {
    attachHydraulicPiston(
      waistPivot,
      's90_waist_piston',
      wx,
      0.44,
      wz,
      0.78,
      0,
      wx < 0 ? 0.14 : -0.14,
      1.25
    );
  }

  // Front armored abdominal guard plate on waist
  const waistFrontShield = makeMesh(
    sharedGeo('s90_waist_front_shield', () => new THREE.BoxGeometry(0.96, 0.56, 0.32)),
    primaryGunmetalMat
  );
  waistFrontShield.position.set(0, 0.46, 0.72);
  waistFrontShield.rotation.x = 0.14;
  waistPivot.add(waistFrontShield);

  // ============================================================================
  // 3. TIER 2 — INDEPENDENT HEAVY UPPER TORSO (`upperTorsoGroup` at world Y ≈ 3.06)
  // ============================================================================
  const upperTorsoGroup = new THREE.Group();
  upperTorsoGroup.position.set(0, 0.96, 0); // World Y = 1.52 + 0.58 + 0.96 = 3.06
  waistPivot.add(upperTorsoGroup);

  // Main upper carapace core block (massive sculpted armored chest)
  const mainHullBlock = makeMesh(
    sharedGeo('s90_upper_hull', () => new THREE.BoxGeometry(2.38, 1.04, 2.36)),
    primaryGunmetalMat
  );
  mainHullBlock.position.set(0, 0.36, -0.02);
  upperTorsoGroup.add(mainHullBlock);

  // Sculpted beveled dorsal roof carapace
  const dorsalCarapaceGeo = sharedExtrudedShape(
    's88_dorsal_carapace',
    [
      [-1.08, -0.18],
      [1.08, -0.18],
      [0.86, 0.34],
      [-0.86, 0.34],
    ],
    2.18,
    0.04,
    0.04
  );
  const dorsalCarapace = makeMesh(dorsalCarapaceGeo, weatheredSteelMat);
  dorsalCarapace.position.set(0, 0.88, -0.06);
  upperTorsoGroup.add(dorsalCarapace);

  // Sloped Left/Right Layered Cheek Armor Plates + Reactive ERA Blocks + Bolts
  const cheekPlateGeo = sharedExtrudedShape(
    's88_cheek_plate',
    [
      [-0.24, -0.42],
      [0.24, -0.34],
      [0.18, 0.42],
      [-0.18, 0.36],
    ],
    2.04,
    0.03,
    0.03
  );
  const eraBlockGeo = sharedGeo(
    's88_era_block',
    () => new THREE.BoxGeometry(0.14, 0.22, 0.32)
  );
  const ribBoltGeo = sharedGeo(
    's88_rib_bolt',
    () => new THREE.BoxGeometry(0.12, 0.07, 0.14)
  );

  for (const side of [-1, 1] as const) {
    const cheekArmor = makeMesh(cheekPlateGeo, crimsonOxideMat);
    cheekArmor.position.set(side * 1.22, 0.42, 0.08);
    cheekArmor.rotation.z = -side * 0.2;
    cheekArmor.rotation.y = side * 0.08;
    upperTorsoGroup.add(cheekArmor);

    // [Phase 90] Heavy Raised Shoulder Mount Pylon Block extending outward for arms
    const shoulderMountPylon = makeMesh(
      sharedGeo('s90_shoulder_pylon', () => new THREE.BoxGeometry(0.68, 0.72, 1.32)),
      primaryGunmetalMat
    );
    shoulderMountPylon.position.set(side * 1.48, 0.56, 0.08);
    upperTorsoGroup.add(shoulderMountPylon);

    const shoulderArmorPauldron = makeMesh(
      sharedGeo('s90_shoulder_pauldron', () => new THREE.BoxGeometry(0.76, 0.28, 1.56)),
      crimsonOxideMat
    );
    shoulderArmorPauldron.position.set(side * 1.56, 0.98, 0.06);
    shoulderArmorPauldron.rotation.z = -side * 0.24;
    upperTorsoGroup.add(shoulderArmorPauldron);

    // 4 Reactive ERA Armor Blocks along upper shoulder flank
    for (let e = 0; e < 4; e++) {
      const era = makeMesh(eraBlockGeo, weatheredSteelMat, false, false);
      era.position.set(side * 1.88, 0.84, -0.48 + e * 0.34);
      era.rotation.z = -side * 0.24;
      upperTorsoGroup.add(era);
    }

    // Structural rib bolts along upper dorsal ridge
    for (let r = 0; r < 3; r++) {
      const rib = makeMesh(ribBoltGeo, warningOchreMat, false, false);
      rib.position.set(side * 0.94, 1.12, -0.45 + r * 0.45);
      upperTorsoGroup.add(rib);
    }
  }

  // Front Sloped Glacis Beak & Recessed Glowing Central Chest Core Slit
  const frontGlacis = makeMesh(
    sharedGeo('s88_front_glacis', () => new THREE.BoxGeometry(1.56, 0.74, 0.82)),
    primaryGunmetalMat
  );
  frontGlacis.position.set(0, 0.38, 1.2);
  frontGlacis.rotation.x = 0.26;
  upperTorsoGroup.add(frontGlacis);

  const chestBezel = makeMesh(
    sharedGeo('s88_chest_bezel', () => new THREE.BoxGeometry(1.12, 0.48, 0.34)),
    darkChassisMat
  );
  chestBezel.position.set(0, 0.42, 1.52);
  chestBezel.rotation.x = 0.2;
  upperTorsoGroup.add(chestBezel);

  const chestCoreSlit = makeMesh(
    sharedGeo('s88_chest_slit', () => new THREE.BoxGeometry(0.88, 0.15, 0.16)),
    coreGlowMat
  );
  chestCoreSlit.position.set(0, 0.42, 1.63);
  upperTorsoGroup.add(chestCoreSlit);

  const reactorCoreMesh = makeMesh(
    sharedGeo(
      's88_reactor_core',
      () => new THREE.CylinderGeometry(0.26, 0.26, 0.24, 12)
    ),
    coreGlowMat
  );
  reactorCoreMesh.rotation.x = Math.PI * 0.5;
  reactorCoreMesh.position.set(0, 0.42, 1.58);
  upperTorsoGroup.add(reactorCoreMesh);

  for (const bx of [-0.26, 0, 0.26]) {
    const coreBar = makeMesh(
      sharedGeo('s88_core_bar', () => new THREE.BoxGeometry(0.05, 0.38, 0.08)),
      weatheredSteelMat,
      false,
      false
    );
    coreBar.position.set(bx, 0.42, 1.69);
    upperTorsoGroup.add(coreBar);
  }

  // Armored Command Sensor Head Turret (Elevated menacing military optics)
  const headBase = makeMesh(
    sharedGeo('s88_head_base', () => new THREE.BoxGeometry(0.96, 0.38, 0.88)),
    darkChassisMat
  );
  headBase.position.set(0, 1.24, 0.56);
  upperTorsoGroup.add(headBase);

  const headBrow = makeMesh(
    sharedGeo('s88_head_brow', () => new THREE.BoxGeometry(1.06, 0.17, 0.98)),
    crimsonOxideMat
  );
  headBrow.position.set(0, 1.43, 0.54);
  headBrow.rotation.x = 0.12;
  upperTorsoGroup.add(headBrow);

  const headVisor = makeMesh(
    sharedGeo('s88_head_visor', () => new THREE.BoxGeometry(0.82, 0.12, 0.1)),
    coreGlowMat
  );
  headVisor.position.set(0, 1.24, 0.98);
  upperTorsoGroup.add(headVisor);

  for (const side of [-1, 1] as const) {
    const mast = makeMesh(
      sharedGeo(
        's88_comms_mast',
        () => new THREE.CylinderGeometry(0.02, 0.032, 0.56, 6)
      ),
      chromeMat,
      false,
      false
    );
    mast.position.set(side * 0.44, 1.62, 0.22);
    mast.rotation.x = -0.22;
    upperTorsoGroup.add(mast);
  }

  // Top Dorsal Heat Radiator Louvers
  for (let i = 0; i < 4; i++) {
    const fin = makeMesh(
      sharedGeo('s88_dorsal_vent', () => new THREE.BoxGeometry(1.28, 0.07, 0.16)),
      i % 2 === 0 ? heatVentGlowMat : darkChassisMat,
      false,
      false
    );
    fin.position.set(0, 1.23, -0.05 - i * 0.22);
    fin.rotation.x = -0.28;
    upperTorsoGroup.add(fin);
  }

  // ============================================================================
  // 4. HIGH-MOUNTED DORSAL BACKPACK — NAPALM ARTILLERY LAUNCHER & MAIN THRUSTERS
  // ============================================================================
  const backpackGroup = new THREE.Group();
  backpackGroup.position.set(0, 0.64, -1.36); // World Y ≈ 3.70
  upperTorsoGroup.add(backpackGroup);

  const packChassis = makeMesh(
    sharedGeo('s88_pack_chassis', () => new THREE.BoxGeometry(1.82, 0.9, 0.96)),
    darkChassisMat
  );
  backpackGroup.add(packChassis);

  const packArmorCover = makeMesh(
    sharedGeo('s88_pack_cover', () => new THREE.BoxGeometry(1.92, 0.44, 0.88)),
    primaryGunmetalMat
  );
  packArmorCover.position.set(0, 0.28, 0.04);
  backpackGroup.add(packArmorCover);

  for (const side of [-1, 1] as const) {
    const exhaustPod = makeMesh(
      sharedGeo('s88_exhaust_pod', () => new THREE.BoxGeometry(0.32, 0.64, 0.68)),
      weatheredSteelMat
    );
    exhaustPod.position.set(side * 1.04, 0.04, -0.04);
    backpackGroup.add(exhaustPod);

    const exhaustGrille = makeMesh(
      sharedGeo('s88_exhaust_grille', () => new THREE.BoxGeometry(0.12, 0.42, 0.48)),
      heatVentGlowMat,
      false,
      false
    );
    exhaustGrille.position.set(side * 1.17, 0.04, -0.04);
    backpackGroup.add(exhaustGrille);
  }

  // Elevated Angled-Upward 6-Tube Napalm Artillery Launcher (`포격형 네이팜 런처`)
  const napalmLauncherPivot = new THREE.Group();
  napalmLauncherPivot.position.set(0, 0.64, -0.02); // World Y ≈ 4.34
  napalmLauncherPivot.rotation.x = -0.88; // ~50° upward high-arc artillery elevation
  backpackGroup.add(napalmLauncherPivot);

  const launcherHousing = makeMesh(
    sharedGeo('s88_napalm_housing', () => new THREE.BoxGeometry(1.38, 0.6, 0.96)),
    crimsonOxideMat
  );
  napalmLauncherPivot.add(launcherHousing);

  const launcherHood = makeMesh(
    sharedGeo('s88_napalm_hood', () => new THREE.BoxGeometry(1.44, 0.14, 1.02)),
    warningOchreMat
  );
  launcherHood.position.set(0, 0.34, 0);
  napalmLauncherPivot.add(launcherHood);

  const napalmTubeGeo = sharedGeo('s88_napalm_tube', () => {
    const g = new THREE.CylinderGeometry(0.115, 0.125, 0.98, 8);
    g.rotateX(Math.PI * 0.5);
    return g;
  });
  const napalmTipGeo = sharedGeo('s88_napalm_tip', () => {
    const g = new THREE.CylinderGeometry(0.085, 0.085, 0.06, 8);
    g.rotateX(Math.PI * 0.5);
    return g;
  });

  const napalmMuzzlePoints: THREE.Object3D[] = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      const tx = (col - 1) * 0.35;
      const ty = row === 0 ? -0.11 : 0.12;
      const tube = makeMesh(napalmTubeGeo, gunmetalBarrelMat);
      tube.position.set(tx, ty, 0.08);
      napalmLauncherPivot.add(tube);

      const glowTip = makeMesh(napalmTipGeo, heatVentGlowMat, false, false);
      glowTip.position.set(tx, ty, 0.56);
      napalmLauncherPivot.add(glowTip);

      if (row === 1) {
        const mp = new THREE.Object3D();
        mp.position.set(tx, ty, 0.64);
        napalmLauncherPivot.add(mp);
        napalmMuzzlePoints.push(mp);
      }
    }
  }

  // Downward High-Thrust Flight Nozzles:
  // - 2 Ventral Stabilizer Nozzles on Lower Pelvis (`hullGroup`)
  // - 2 High-Thrust Main Flight Nozzles on Upper Backpack (`backpackGroup`)
  const flightThrusterGroup = new THREE.Group();
  hullGroup.add(flightThrusterGroup);

  const upperFlightThrusterGroup = new THREE.Group();
  backpackGroup.add(upperFlightThrusterGroup);

  const nozzleBellGeo = sharedGeo(
    's88_thruster_bell',
    () => new THREE.CylinderGeometry(0.22, 0.36, 0.42, 10)
  );
  const flameOuterGeo = sharedGeo('s88_flame_outer', () => {
    const g = new THREE.ConeGeometry(0.4, 2.55, 10, 1, true);
    g.rotateX(Math.PI);
    g.translate(0, -1.28, 0);
    return g;
  });
  const flameInnerGeo = sharedGeo('s88_flame_inner', () => {
    const g = new THREE.ConeGeometry(0.22, 1.65, 8, 1, true);
    g.rotateX(Math.PI);
    g.translate(0, -0.82, 0);
    return g;
  });

  const flightFlameCones: THREE.Mesh[] = [];

  const lowerThrusterOffsets: readonly [number, number, number][] = [
    [-0.8, -0.44, 0.46],
    [0.8, -0.44, 0.46],
  ];
  for (const [tx, ty, tz] of lowerThrusterOffsets) {
    const bell = makeMesh(nozzleBellGeo, darkChassisMat, false, false);
    bell.position.set(tx, ty, tz);
    hullGroup.add(bell);

    const outerFlame = new THREE.Mesh(flameOuterGeo, flightFlameMat);
    outerFlame.position.set(tx, ty - 0.18, tz);
    flightThrusterGroup.add(outerFlame);
    flightFlameCones.push(outerFlame);

    const innerFlame = new THREE.Mesh(flameInnerGeo, thrusterInnerMat);
    innerFlame.position.set(tx, ty - 0.16, tz);
    flightThrusterGroup.add(innerFlame);
  }

  const upperThrusterOffsets: readonly [number, number, number][] = [
    [-0.66, -0.48, -0.14],
    [0.66, -0.48, -0.14],
  ];
  for (const [tx, ty, tz] of upperThrusterOffsets) {
    const bell = makeMesh(nozzleBellGeo, darkChassisMat, false, false);
    bell.position.set(tx, ty, tz);
    backpackGroup.add(bell);

    const outerFlame = new THREE.Mesh(flameOuterGeo, flightFlameMat);
    outerFlame.position.set(tx, ty - 0.18, tz);
    upperFlightThrusterGroup.add(outerFlame);
    flightFlameCones.push(outerFlame);

    const innerFlame = new THREE.Mesh(flameInnerGeo, thrusterInnerMat);
    innerFlame.position.set(tx, ty - 0.16, tz);
    upperFlightThrusterGroup.add(innerFlame);
  }

  flightThrusterGroup.visible = false;
  upperFlightThrusterGroup.visible = false;

  // ============================================================================
  // 5. [Phase 92] RIGHT ARM — ARTICULATED UPPER ARM -> HYDRAULIC ELBOW ->
  //    REMADE LONG-BARREL QUAD-CLUSTER HEAVY GATLING CANNON
  //    Widened shoulder mount (`x = -2.10, y = +0.46, z = +0.16`, world Y = 3.52)
  //    Elbow rests at world Y = 2.84 (~0.84m clear above all 4 quadruped knees!)
  // ============================================================================
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(-2.1, 0.46, 0.16);
  upperTorsoGroup.add(rightArmPivot);

  // Heavy rotary shoulder axle & crimson outer shoulder armor shield
  const shoulderAxleGeo = sharedGeo('s92_arm_shoulder_axle', () => {
    const g = new THREE.CylinderGeometry(0.34, 0.36, 0.62, 10);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const shoulderCollarGeo = sharedGeo('s92_arm_shoulder_collar', () => {
    const g = new THREE.CylinderGeometry(0.24, 0.24, 0.68, 8);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const shoulderShieldGeo = sharedGeo(
    's92_arm_shoulder_shield',
    () => new THREE.BoxGeometry(0.22, 0.78, 1.06)
  );
  const upperArmCoreGeo = sharedGeo(
    's92_upper_arm_core',
    () => new THREE.BoxGeometry(0.46, 0.84, 0.52)
  );
  const upperArmArmorGeo = sharedGeo(
    's92_upper_arm_armor',
    () => new THREE.BoxGeometry(0.24, 0.72, 0.64)
  );
  const elbowDrumGeo = sharedGeo('s92_elbow_drum', () => {
    const g = new THREE.CylinderGeometry(0.32, 0.32, 0.64, 10);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const elbowCapGeo = sharedGeo('s92_elbow_cap', () => {
    const g = new THREE.CylinderGeometry(0.18, 0.18, 0.72, 8);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const elbowGuardGeo = sharedGeo(
    's92_elbow_guard',
    () => new THREE.BoxGeometry(0.54, 0.44, 0.36)
  );

  rightArmPivot.add(makeMesh(shoulderAxleGeo, darkChassisMat));
  rightArmPivot.add(makeMesh(shoulderCollarGeo, warningOchreMat, false, false));

  const rightShoulderShield = makeMesh(shoulderShieldGeo, crimsonOxideMat);
  rightShoulderShield.position.set(-0.34, 0.04, 0.04);
  rightShoulderShield.rotation.z = 0.16;
  rightArmPivot.add(rightShoulderShield);

  // Distinct Upper Arm (Humerus) connecting shoulder -> hydraulic elbow joint
  const rightUpperArmCore = makeMesh(upperArmCoreGeo, darkChassisMat);
  rightUpperArmCore.position.set(-0.14, -0.36, 0.1);
  rightUpperArmCore.rotation.set(-0.24, 0, -0.22);
  rightArmPivot.add(rightUpperArmCore);

  const rightUpperArmPlate = makeMesh(upperArmArmorGeo, primaryGunmetalMat);
  rightUpperArmPlate.position.set(-0.34, -0.34, 0.1);
  rightUpperArmPlate.rotation.set(-0.24, 0, -0.22);
  rightArmPivot.add(rightUpperArmPlate);

  // Twin exposed hydraulic actuators flanking the right upper arm
  attachHydraulicPiston(
    rightArmPivot,
    's92_upper_arm_piston',
    -0.06,
    -0.36,
    0.34,
    0.72,
    -0.22,
    -0.18,
    1.1
  );
  attachHydraulicPiston(
    rightArmPivot,
    's92_upper_arm_piston',
    -0.24,
    -0.36,
    -0.16,
    0.72,
    -0.22,
    -0.18,
    1.1
  );

  // Articulated Right Hydraulic Elbow Pivot (`rightElbowPivot`) carrying Forearm + Heavy Quad Gatling
  const rightElbowPivot = new THREE.Group();
  rightElbowPivot.position.set(-0.24, -0.7, 0.22);
  rightArmPivot.add(rightElbowPivot);

  rightElbowPivot.add(makeMesh(elbowDrumGeo, darkChassisMat));
  rightElbowPivot.add(makeMesh(elbowCapGeo, warningOchreMat, false, false));

  const rightElbowGuard = makeMesh(elbowGuardGeo, weatheredSteelMat);
  rightElbowGuard.position.set(0, -0.06, -0.28);
  rightElbowPivot.add(rightElbowGuard);

  // Heavy Forearm Mounting Cradle
  const rightForearmChassis = makeMesh(
    sharedGeo('s92_r_forearm_chassis', () => new THREE.BoxGeometry(0.62, 0.52, 0.96)),
    darkChassisMat
  );
  rightForearmChassis.position.set(0, -0.04, 0.42);
  rightElbowPivot.add(rightForearmChassis);

  // ── Remade Heavy Industrial Quad-Cluster Gatling Cannon Body ──
  // Massive Breech Receiver Block
  const gatlingReceiver = makeMesh(
    sharedGeo('s92_gat_receiver', () => new THREE.BoxGeometry(0.84, 0.76, 1.34)),
    primaryGunmetalMat
  );
  gatlingReceiver.position.set(0, 0.02, 0.64);
  rightElbowPivot.add(gatlingReceiver);

  // Large Sloped Heavy Armor Top Cover over Receiver (`리시버 상단 대형 장갑 커버`)
  const gatTopCoverGeo = sharedExtrudedShape(
    's92_gat_top_cover',
    [
      [-0.46, -0.08],
      [0.46, -0.08],
      [0.34, 0.24],
      [-0.34, 0.24],
    ],
    1.44,
    0.025,
    0.025
  );
  const gatTopCover = makeMesh(gatTopCoverGeo, crimsonOxideMat);
  gatTopCover.position.set(0, 0.44, 0.68);
  rightElbowPivot.add(gatTopCover);

  // Top Receiver Cooling Spine & Targeting Sensor Box
  const gatTopSpine = makeMesh(
    sharedGeo('s92_gat_top_spine', () => new THREE.BoxGeometry(0.28, 0.14, 1.18)),
    weatheredSteelMat,
    false,
    false
  );
  gatTopSpine.position.set(0, 0.66, 0.68);
  rightElbowPivot.add(gatTopSpine);

  const gatOpticBox = makeMesh(
    sharedGeo('s92_gat_optic_box', () => new THREE.BoxGeometry(0.24, 0.22, 0.42)),
    darkChassisMat,
    false,
    false
  );
  gatOpticBox.position.set(-0.46, 0.34, 0.92);
  rightElbowPivot.add(gatOpticBox);

  const gatOpticLens = makeMesh(
    sharedGeo('s92_gat_optic_lens', () => new THREE.BoxGeometry(0.16, 0.1, 0.06)),
    coreGlowMat,
    false,
    false
  );
  gatOpticLens.position.set(-0.46, 0.34, 1.14);
  rightElbowPivot.add(gatOpticLens);

  // Rear Heavy Counterweight Block
  const gatRearBreech = makeMesh(
    sharedGeo('s92_gat_rear_breech', () => new THREE.BoxGeometry(0.68, 0.56, 0.48)),
    weatheredSteelMat
  );
  gatRearBreech.position.set(0, 0.06, -0.22);
  rightElbowPivot.add(gatRearBreech);

  // Large Underslung Rotary Drum Magazine (`하단 대형 회전 드럼 탄창`) + Rear Auxiliary Drum
  const mainDrumGeo = sharedGeo('s92_gat_main_drum', () => {
    const g = new THREE.CylinderGeometry(0.42, 0.42, 0.68, 12);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const mainDrumCapGeo = sharedGeo('s92_gat_main_drum_cap', () => {
    const g = new THREE.CylinderGeometry(0.26, 0.26, 0.74, 10);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const mainDrum = makeMesh(mainDrumGeo, weatheredSteelMat);
  mainDrum.position.set(-0.08, -0.58, 0.44);
  rightElbowPivot.add(mainDrum);

  const mainDrumCap = makeMesh(mainDrumCapGeo, warningOchreMat, false, false);
  mainDrumCap.position.set(-0.08, -0.58, 0.44);
  rightElbowPivot.add(mainDrumCap);

  const auxDrumGeo = sharedGeo('s92_gat_aux_drum', () => {
    const g = new THREE.CylinderGeometry(0.3, 0.3, 0.48, 10);
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const auxDrum = makeMesh(auxDrumGeo, primaryGunmetalMat);
  auxDrum.position.set(-0.44, -0.14, -0.14);
  rightElbowPivot.add(auxDrum);

  // Armored Belt-Feed Chute with Brass-Ochre Ammunition Belt Segments (`탄띠 급탄 슈트`)
  const feedChuteFrame = makeMesh(
    sharedGeo('s92_gat_feed_chute', () => new THREE.BoxGeometry(0.26, 0.58, 0.42)),
    darkChassisMat
  );
  feedChuteFrame.position.set(-0.44, -0.26, 0.5);
  feedChuteFrame.rotation.z = -0.32;
  rightElbowPivot.add(feedChuteFrame);

  const ammoBeltLinkGeo = sharedGeo(
    's92_gat_ammo_link',
    () => new THREE.BoxGeometry(0.1, 0.06, 0.28)
  );
  for (let l = 0; l < 4; l++) {
    const link = makeMesh(ammoBeltLinkGeo, warningOchreMat, false, false);
    link.position.set(-0.54 + l * 0.03, -0.42 + l * 0.11, 0.5);
    link.rotation.z = -0.32;
    rightElbowPivot.add(link);
  }

  // Twin Side Hydraulic Support Arms (`측면 유압 지지 암`) bridging receiver forward to shroud
  const sideSupportStrutGeo = sharedGeo(
    's92_gat_side_strut',
    () => new THREE.BoxGeometry(0.14, 0.22, 1.12)
  );
  for (const sSide of [-1, 1] as const) {
    const strut = makeMesh(sideSupportStrutGeo, weatheredSteelMat);
    strut.position.set(sSide * 0.49, -0.02, 1.32);
    rightElbowPivot.add(strut);

    attachHydraulicPiston(
      rightElbowPivot,
      's92_gat_side_piston',
      sSide * 0.49,
      -0.2,
      1.18,
      0.84,
      Math.PI * 0.5,
      0,
      0.95
    );
  }

  // ── Recoiling Forward Barrel & Perforated Cooling Shroud Assembly ──
  const rightGatlingBarrelAssembly = new THREE.Group();
  rightGatlingBarrelAssembly.position.set(0, 0.02, 1.28);
  rightElbowPivot.add(rightGatlingBarrelAssembly);

  // Heavy Front Perforated Cooling Shroud (`전방 천공 방열 슈라우드`)
  const coolingShroudOuter = makeMesh(
    sharedGeo('s92_gat_cooling_shroud', () => {
      const g = new THREE.CylinderGeometry(0.47, 0.5, 0.88, 12);
      g.rotateX(Math.PI * 0.5);
      return g;
    }),
    darkChassisMat
  );
  coolingShroudOuter.position.z = 0.44;
  rightGatlingBarrelAssembly.add(coolingShroudOuter);

  const shroudFrontCollar = makeMesh(
    sharedGeo('s92_gat_shroud_collar', () => {
      const g = new THREE.CylinderGeometry(0.51, 0.51, 0.14, 12);
      g.rotateX(Math.PI * 0.5);
      return g;
    }),
    weatheredSteelMat,
    false,
    false
  );
  shroudFrontCollar.position.z = 0.86;
  rightGatlingBarrelAssembly.add(shroudFrontCollar);

  // 8 Glowing Perforated Thermal Vent Slots around Cooling Shroud
  const shroudPerfSlotGeo = sharedGeo(
    's92_gat_shroud_perf_slot',
    () => new THREE.BoxGeometry(0.08, 0.06, 0.56)
  );
  for (let s = 0; s < 8; s++) {
    const ang = (s / 8) * Math.PI * 2;
    const slot = makeMesh(shroudPerfSlotGeo, heatVentGlowMat, false, false);
    slot.position.set(Math.cos(ang) * 0.48, Math.sin(ang) * 0.48, 0.42);
    slot.rotation.z = ang;
    rightGatlingBarrelAssembly.add(slot);
  }

  // 4 Elongated Multi-Barrel Rotating Gatling Clusters (~1.73x longer: 2.28m barrels!)
  const gatlingClusters: THREE.Group[] = [];
  const subBarrelGeo = sharedGeo('s92_gat_sub_barrel', () => {
    const g = new THREE.CylinderGeometry(0.022, 0.024, 2.28, 6);
    g.rotateX(Math.PI * 0.5);
    return g;
  });
  const subClampGeo = sharedGeo('s92_gat_sub_clamp', () => {
    const g = new THREE.CylinderGeometry(0.125, 0.125, 0.08, 8);
    g.rotateX(Math.PI * 0.5);
    return g;
  });
  const subCoreShaftGeo = sharedGeo('s92_gat_sub_shaft', () => {
    const g = new THREE.CylinderGeometry(0.042, 0.042, 2.32, 6);
    g.rotateX(Math.PI * 0.5);
    return g;
  });

  const quadOffsets: readonly [number, number][] = [
    [-0.19, 0.18],
    [0.19, 0.18],
    [-0.19, -0.18],
    [0.19, -0.18],
  ];

  for (const [qx, qy] of quadOffsets) {
    const cluster = new THREE.Group();
    cluster.position.set(qx, qy, 0.06);
    rightGatlingBarrelAssembly.add(cluster);

    const coreShaft = makeMesh(subCoreShaftGeo, darkChassisMat, false, false);
    coreShaft.position.z = 1.14;
    cluster.add(coreShaft);

    for (let b = 0; b < 8; b++) {
      const ang = (b / 8) * Math.PI * 2;
      const barrel = makeMesh(subBarrelGeo, gunmetalBarrelMat, true, false);
      barrel.position.set(Math.cos(ang) * 0.082, Math.sin(ang) * 0.082, 1.14);
      cluster.add(barrel);
    }

    // 3 Individual Cluster Metal Clamp Rings along the extended barrel length
    for (const cz of [0.68, 1.38, 1.98]) {
      const clamp = makeMesh(subClampGeo, chromeMat, false, false);
      clamp.position.z = cz;
      cluster.add(clamp);
    }

    // Glowing Superheated Muzzle Crown Ring at Tip
    const muzzleTipRing = makeMesh(subClampGeo, coreGlowMat, false, false);
    muzzleTipRing.scale.set(0.98, 0.98, 0.68);
    muzzleTipRing.position.z = 2.24;
    cluster.add(muzzleTipRing);

    gatlingClusters.push(cluster);
  }

  // Dual Heavy Outer Quad-Barrel Metal Clamp Yokes (`다중 메탈 클램프 링`) binding all 4 clusters
  const quadClampRingGeo = sharedGeo(
    's92_gat_quad_clamp',
    () => new THREE.BoxGeometry(0.76, 0.74, 0.14)
  );
  const quadClampBandGeo = sharedGeo(
    's92_gat_quad_clamp_band',
    () => new THREE.BoxGeometry(0.82, 0.16, 0.16)
  );
  for (const clampZ of [1.22, 1.94]) {
    const clampYoke = makeMesh(quadClampRingGeo, weatheredSteelMat, false, false);
    clampYoke.position.z = clampZ;
    rightGatlingBarrelAssembly.add(clampYoke);

    const clampBand = makeMesh(quadClampBandGeo, crimsonOxideMat, false, false);
    clampBand.position.z = clampZ;
    rightGatlingBarrelAssembly.add(clampBand);
  }

  // Synchronized Muzzle Flash & Tracer Origin right at the extended 4-cluster tip!
  const gatlingMuzzle = new THREE.Object3D();
  gatlingMuzzle.position.set(0, 0, 2.38);
  rightGatlingBarrelAssembly.add(gatlingMuzzle);

  // ============================================================================
  // 6. [Phase 92] LEFT ARM — EXTENDED ARTICULATED UPPER ARM -> HYDRAULIC ELBOW ->
  //    EXTENDED FOREARM -> HEAVY DUAL-LAYER COUNTER-ROTATING CIRCULAR SAW
  //    Widened shoulder mount (`x = +2.10, y = +0.46, z = +0.16`, world Y = 3.52)
  // ============================================================================
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(2.1, 0.46, 0.16);
  upperTorsoGroup.add(leftArmPivot);

  leftArmPivot.add(makeMesh(shoulderAxleGeo, darkChassisMat));
  leftArmPivot.add(makeMesh(shoulderCollarGeo, warningOchreMat, false, false));

  const leftShoulderShield = makeMesh(shoulderShieldGeo, crimsonOxideMat);
  leftShoulderShield.position.set(0.34, 0.04, 0.04);
  leftShoulderShield.rotation.z = -0.16;
  leftArmPivot.add(leftShoulderShield);

  // Distinct Left Upper Arm (Humerus) connecting shoulder -> hydraulic elbow joint
  const leftUpperArmCore = makeMesh(upperArmCoreGeo, darkChassisMat);
  leftUpperArmCore.position.set(0.14, -0.36, 0.1);
  leftUpperArmCore.rotation.set(-0.24, 0, 0.22);
  leftArmPivot.add(leftUpperArmCore);

  const leftUpperArmPlate = makeMesh(upperArmArmorGeo, primaryGunmetalMat);
  leftUpperArmPlate.position.set(0.34, -0.34, 0.1);
  leftUpperArmPlate.rotation.set(-0.24, 0, 0.22);
  leftArmPivot.add(leftUpperArmPlate);

  // Twin exposed hydraulic actuators flanking the left upper arm
  attachHydraulicPiston(
    leftArmPivot,
    's92_upper_arm_piston',
    0.06,
    -0.36,
    0.34,
    0.72,
    -0.22,
    0.18,
    1.1
  );
  attachHydraulicPiston(
    leftArmPivot,
    's92_upper_arm_piston',
    0.24,
    -0.36,
    -0.16,
    0.72,
    -0.22,
    0.18,
    1.1
  );

  // Articulated Left Hydraulic Elbow Pivot (`leftElbowPivot`) carrying Extended Forearm + Dual Saw
  const leftElbowPivot = new THREE.Group();
  leftElbowPivot.position.set(0.24, -0.7, 0.22);
  leftArmPivot.add(leftElbowPivot);

  leftElbowPivot.add(makeMesh(elbowDrumGeo, darkChassisMat));
  leftElbowPivot.add(makeMesh(elbowCapGeo, warningOchreMat, false, false));

  const leftElbowGuard = makeMesh(elbowGuardGeo, weatheredSteelMat);
  leftElbowGuard.position.set(0, -0.06, -0.28);
  leftElbowPivot.add(leftElbowGuard);

  // Extended Heavy Armored Saw Forearm Boom (length 1.56m)
  const sawArmBoom = makeMesh(
    sharedGeo('s92_saw_forearm_boom', () => new THREE.BoxGeometry(0.52, 0.54, 1.56)),
    primaryGunmetalMat
  );
  sawArmBoom.position.set(0.02, -0.02, 0.76);
  leftElbowPivot.add(sawArmBoom);

  const sawSideArmor = makeMesh(
    sharedGeo('s92_saw_side_armor', () => new THREE.BoxGeometry(0.18, 0.62, 1.32)),
    crimsonOxideMat
  );
  sawSideArmor.position.set(0.31, 0.02, 0.78);
  leftElbowPivot.add(sawSideArmor);

  const sawTopRail = makeMesh(
    sharedGeo('s92_saw_top_rail', () => new THREE.BoxGeometry(0.36, 0.14, 1.24)),
    weatheredSteelMat,
    false,
    false
  );
  sawTopRail.position.set(0.02, 0.3, 0.74);
  leftElbowPivot.add(sawTopRail);

  // Twin Hydraulic Drive Pistons powering the dual-saw forearm
  attachHydraulicPiston(
    leftElbowPivot,
    's92_saw_forearm_piston',
    0.02,
    0.34,
    0.66,
    0.92,
    Math.PI * 0.48,
    0,
    1.05
  );
  attachHydraulicPiston(
    leftElbowPivot,
    's92_saw_forearm_piston',
    -0.26,
    -0.02,
    0.72,
    0.92,
    Math.PI * 0.5,
    0,
    0.95
  );

  // Extended Heavy Dual-Layer Counter-Rotating Circular Saw Head (`z = 1.94`)
  const sawAssembly = new THREE.Group();
  sawAssembly.position.set(0.02, -0.04, 1.94);
  sawAssembly.rotation.z = -0.52;
  leftElbowPivot.add(sawAssembly);

  const sawMotorHub = makeMesh(
    sharedGeo('s92_saw_motor_hub', () => {
      const g = new THREE.CylinderGeometry(0.38, 0.38, 0.54, 10);
      g.rotateZ(Math.PI * 0.5);
      return g;
    }),
    darkChassisMat
  );
  sawAssembly.add(sawMotorHub);

  const sawGuardGeo = sharedGeo('s92_saw_guard', () => {
    const g = new THREE.CylinderGeometry(
      0.96,
      0.96,
      0.46,
      14,
      1,
      true,
      -Math.PI * 0.85,
      Math.PI * 1.05
    );
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const sawGuardMesh = makeMesh(sawGuardGeo, crimsonOxideMat, true, false);
  sawAssembly.add(sawGuardMesh);

  const sawGuardRimGeo = sharedGeo('s92_saw_guard_rim', () => {
    const g = new THREE.CylinderGeometry(
      1.0,
      1.0,
      0.11,
      14,
      1,
      false,
      -Math.PI * 0.85,
      Math.PI * 1.05
    );
    g.rotateZ(Math.PI * 0.5);
    return g;
  });
  const sawGuardRim = makeMesh(sawGuardRimGeo, warningOchreMat, false, false);
  sawGuardRim.position.x = 0.18;
  sawAssembly.add(sawGuardRim);

  const sawBladeOuter = buildSerratedSawDisc(
    's92_saw_outer',
    0.86,
    0.058,
    16,
    1,
    sawSteelMat,
    darkChassisMat,
    warningOchreMat,
    coreGlowMat
  );
  sawBladeOuter.position.x = 0.12;
  sawAssembly.add(sawBladeOuter);

  const sawBladeInner = buildSerratedSawDisc(
    's92_saw_inner',
    0.74,
    0.052,
    14,
    -1,
    sawSteelMat,
    weatheredSteelMat,
    crimsonOxideMat,
    coreGlowMat
  );
  sawBladeInner.position.x = -0.12;
  sawAssembly.add(sawBladeInner);

  const sawTipPoint = new THREE.Object3D();
  sawTipPoint.position.set(0.02, -0.04, 2.84);
  leftElbowPivot.add(sawTipPoint);

  // [Phase 92] Sweeping Crimson-Orange Melee Slash Arc Visual (attached to upperTorsoGroup, hidden when idle)
  const sawSlashArcGeo = sharedGeo('s92_saw_slash_arc', () => {
    const g = new THREE.RingGeometry(2.4, 5.1, 22, 1, -Math.PI * 0.36, Math.PI * 0.86);
    g.rotateX(-Math.PI * 0.5);
    return g;
  });
  const sawSlashArcMesh = new THREE.Mesh(sawSlashArcGeo, sawSlashArcMat);
  sawSlashArcMesh.position.set(0.55, -0.35, 0.9);
  sawSlashArcMesh.rotation.z = -0.14;
  sawSlashArcMesh.visible = false;
  upperTorsoGroup.add(sawSlashArcMesh);

  // ============================================================================
  // 7. FOUR HEAVY ARMORED QUADRUPED LEGS (유압 실린더 · 관절 허브 · 3발 갈퀴 발)
  //    Exact ground plane alignment:
  //    hipPivot.y (1.32) + kneePivot.y (+0.38) + anklePivot.y (-1.52) + claw bottom (-0.18) = 0.00!
  // ============================================================================
  const legs: AnnihilatorRemakeLegJoint[] = [];

  const legSpecs: ReadonlyArray<{
    readonly side: -1 | 1;
    readonly isFront: boolean;
    readonly diagPair: 0 | 1;
    readonly mountX: number;
    readonly mountZ: number;
    readonly baseYaw: number;
  }> = [
    { side: -1, isFront: true, diagPair: 0, mountX: -1.16, mountZ: 0.88, baseYaw: -0.68 },
    { side: 1, isFront: true, diagPair: 1, mountX: 1.16, mountZ: 0.88, baseYaw: 0.68 },
    { side: -1, isFront: false, diagPair: 1, mountX: -1.16, mountZ: -0.92, baseYaw: -2.44 },
    { side: 1, isFront: false, diagPair: 0, mountX: 1.16, mountZ: -0.92, baseYaw: 2.44 },
  ];

  const femurArmorGeo = sharedExtrudedShape(
    's88_femur_armor',
    [
      [-0.26, -0.22],
      [0.26, -0.22],
      [0.22, 0.28],
      [-0.22, 0.28],
    ],
    1.28,
    0.025,
    0.025
  );

  const tibiaMainGeo = sharedExtrudedShape(
    's88_tibia_main',
    [
      [-0.32, 0.14],
      [0.32, 0.14],
      [0.22, -1.48],
      [-0.22, -1.48],
    ],
    0.58,
    0.028,
    0.028
  );

  const clawProngGeo = sharedExtrudedShape(
    's88_claw_prong',
    [
      [-0.08, 0.14],
      [0.08, 0.14],
      [0.05, -0.18],
      [-0.05, -0.18],
    ],
    0.46,
    0.014,
    0.014
  );

  for (const cfg of legSpecs) {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(cfg.mountX, 1.32, cfg.mountZ);
    hipPivot.rotation.y = cfg.baseYaw;
    group.add(hipPivot);

    const coxaHub = makeMesh(
      sharedGeo(
        's88_coxa_hub',
        () => new THREE.CylinderGeometry(0.32, 0.34, 0.5, 10)
      ),
      darkChassisMat
    );
    coxaHub.rotation.z = Math.PI * 0.5;
    hipPivot.add(coxaHub);

    const coxaFlange = makeMesh(
      sharedGeo(
        's88_coxa_flange',
        () => new THREE.CylinderGeometry(0.22, 0.22, 0.56, 8)
      ),
      warningOchreMat,
      false,
      false
    );
    coxaFlange.rotation.z = Math.PI * 0.5;
    hipPivot.add(coxaFlange);

    const femurFrame = makeMesh(
      sharedGeo('s88_femur_frame', () => new THREE.BoxGeometry(0.32, 0.32, 1.44)),
      darkChassisMat
    );
    femurFrame.position.set(0, 0.2, 0.68);
    femurFrame.rotation.x = -0.28;
    hipPivot.add(femurFrame);

    const femurArmor = makeMesh(femurArmorGeo, primaryGunmetalMat);
    femurArmor.position.set(0, 0.28, 0.66);
    femurArmor.rotation.x = -0.28;
    hipPivot.add(femurArmor);

    const femurAccent = makeMesh(
      sharedGeo('s88_femur_accent', () => new THREE.BoxGeometry(0.56, 0.16, 0.86)),
      crimsonOxideMat,
      false,
      false
    );
    femurAccent.position.set(0, 0.44, 0.66);
    femurAccent.rotation.x = -0.28;
    hipPivot.add(femurAccent);

    attachHydraulicPiston(
      femurFrame,
      's88_femur_piston',
      -0.14,
      -0.22,
      0.04,
      0.78,
      Math.PI * 0.5,
      0,
      1.05
    );
    attachHydraulicPiston(
      femurFrame,
      's88_femur_piston',
      0.14,
      -0.22,
      0.04,
      0.78,
      Math.PI * 0.5,
      0,
      1.05
    );

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, 0.38, 1.36);
    hipPivot.add(kneePivot);

    const kneeDrum = makeMesh(
      sharedGeo(
        's88_knee_drum',
        () => new THREE.CylinderGeometry(0.32, 0.32, 0.58, 10)
      ),
      darkChassisMat
    );
    kneeDrum.rotation.z = Math.PI * 0.5;
    kneePivot.add(kneeDrum);

    const kneeCapShield = makeMesh(
      sharedGeo('s88_knee_cap', () => new THREE.BoxGeometry(0.54, 0.42, 0.34)),
      crimsonOxideMat
    );
    kneeCapShield.position.set(0, 0.08, 0.28);
    kneeCapShield.rotation.x = -0.25;
    kneePivot.add(kneeCapShield);

    const tibiaPillar = makeMesh(tibiaMainGeo, primaryGunmetalMat);
    tibiaPillar.position.set(0, -0.06, 0.22);
    tibiaPillar.rotation.x = 0.16;
    kneePivot.add(tibiaPillar);

    const tibiaFrontPlate = makeMesh(
      sharedGeo('s88_tibia_front', () => new THREE.BoxGeometry(0.44, 1.05, 0.22)),
      crimsonOxideMat
    );
    tibiaFrontPlate.position.set(0, -0.68, 0.48);
    tibiaFrontPlate.rotation.x = 0.16;
    kneePivot.add(tibiaFrontPlate);

    const tibiaCenterSpine = makeMesh(
      sharedGeo('s88_tibia_spine', () => new THREE.BoxGeometry(0.18, 1.18, 0.26)),
      weatheredSteelMat,
      false,
      false
    );
    tibiaCenterSpine.position.set(0, -0.72, 0.54);
    tibiaCenterSpine.rotation.x = 0.16;
    kneePivot.add(tibiaCenterSpine);

    attachHydraulicPiston(
      kneePivot,
      's88_tibia_piston',
      0,
      -0.78,
      -0.16,
      0.98,
      0.18,
      0,
      1.15
    );

    const anklePivot = new THREE.Group();
    anklePivot.position.set(0, -1.52, 0.36);
    kneePivot.add(anklePivot);

    const ankleDrum = makeMesh(
      sharedGeo(
        's88_ankle_drum',
        () => new THREE.CylinderGeometry(0.22, 0.26, 0.36, 8)
      ),
      darkChassisMat
    );
    ankleDrum.rotation.z = Math.PI * 0.5;
    anklePivot.add(ankleDrum);

    const footBasePad = makeMesh(
      sharedGeo(
        's88_foot_pad',
        () => new THREE.CylinderGeometry(0.32, 0.42, 0.22, 8)
      ),
      darkChassisMat
    );
    footBasePad.position.set(0, -0.07, 0);
    anklePivot.add(footBasePad);

    const clawAngles = [-0.52, 0.52, Math.PI];
    for (const cAng of clawAngles) {
      const claw = makeMesh(clawProngGeo, weatheredSteelMat);
      claw.position.set(Math.sin(cAng) * 0.34, 0, Math.cos(cAng) * 0.34);
      claw.rotation.y = cAng;
      anklePivot.add(claw);
    }

    const footTipPoint = new THREE.Object3D();
    footTipPoint.position.set(0, -0.18, 0.12);
    anklePivot.add(footTipPoint);

    legs.push({
      hipPivot,
      kneePivot,
      anklePivot,
      footTipPoint,
      baseYaw: cfg.baseYaw,
      side: cfg.side,
      isFront: cfg.isFront,
      diagPair: cfg.diagPair,
    });
  }

  return {
    group,
    hullGroup,
    waistPivot,
    upperTorsoGroup,
    legs,
    rightArmPivot,
    rightElbowPivot,
    rightGatlingBarrelAssembly,
    gatlingClusters,
    gatlingMuzzle,
    leftArmPivot,
    leftElbowPivot,
    sawBladeOuter,
    sawBladeInner,
    sawTipPoint,
    sawSlashArcMesh,
    sawSlashArcMat,
    backpackGroup,
    napalmLauncherPivot,
    napalmMuzzlePoints,
    flightThrusterGroup,
    upperFlightThrusterGroup,
    flightFlameCones,
    flightFlameMat,
    coreGlowMat,
    reactorCoreMesh,
    emissiveMaterials: [primaryGunmetalMat, coreGlowMat],
    instanceMaterials: [
      primaryGunmetalMat,
      coreGlowMat,
      flightFlameMat,
      sawSlashArcMat,
    ],
  };
}
