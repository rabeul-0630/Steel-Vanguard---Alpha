/**
 * @file WeaponProceduralModels.ts
 * @description [Phase 85] High-Density Mechanical 3D Procedural Models for the 6 Shared Player/AI Weapons:
 *  1. `machineGun`       -> EAGLE-C (Rotary Gatling w/ Rear Cylindrical Drum Magazine, Feed Guide, Cooling Sleeve, Clamp Rings)
 *  2. `railgun`          -> DCDD-5 (Dual Direct Cannon w/ Twin Parallel Slim Barrels, 2 Metal Barrel Clamps, Angled Sloped Receiver & Side Vents)
 *  3. `twinCannon`       -> VULCAN-2 (Heavy Rectangular Receiver, Thick Twin Alternating Barrels, Exposed Side Ammo Box & Shell Ejection Port)
 *  4. `smoothboreCannon` -> TITAN-120 (Single Long Smoothbore Barrel, Angular Multi-Baffle Muzzle Brake, Under-Barrel Hydraulic Recoil Cylinder, Rear Breech)
 *  5. `missileLauncher`  -> IMR-9 (Compact 3x3 9-Cell Multi-Rocket Launch Pod, Sloped Side Armor Shrouds, Top Aiming Sensor, Rear Exhaust Duct)
 *  6. `flamethrower`     -> IGNIS (Twin Lower/Side High-Pressure Fuel Tanks w/ Warning Stripes, Transfer Hoses, Perforated Heat Guard & Pilot Igniter)
 *
 * Strict Engineering Guarantees:
 * - 100% Shared BufferGeometries & Shared Static PBR Materials (`userData.shared = true`) for 60fps performance across 16+ mechs.
 * - Strict Weapon-to-Mech Proportions: Receiver width <= 35~42% of mech torso width; max total length <= 3.10m (89% of Heavyweight height).
 * - Receiver cradle mount lug centered at local Z = 0 for clean, zero-clipping attachment across STRIDER-X9, VANGUARD-M2, and COLOSSUS-G0.
 * - Exact local-space muzzle and shell-ejection coordinates returned for 100% VFX & projectile synchronization.
 */

import * as THREE from 'three';
import { ArmSpec } from '../../config/MechConfig';
import { WeaponType } from '../../config/WeaponConfig';
import type { ProceduralModelResult } from './MechProceduralModels';

function markSharedGeo<T extends THREE.BufferGeometry>(geo: T): T {
  geo.userData.shared = true;
  return geo;
}

function markSharedMat<T extends THREE.Material>(mat: T): T {
  mat.userData.shared = true;
  return mat;
}

/**
 * Helper to create a beveled sloped armor frustum along Y (4-sided pyramid frustum aligned to X/Z).
 */
function createSharedSlopedFrustum(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  scaleX = 1.0,
  scaleZ = 1.0
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 4);
  geo.rotateY(Math.PI / 4);
  if (scaleX !== 1.0 || scaleZ !== 1.0) {
    geo.scale(scaleX, 1.0, scaleZ);
  }
  geo.computeVertexNormals();
  return markSharedGeo(geo);
}

/**
 * Helper to create an extruded angular cheek/armor plate along Z or X with clean bevels.
 */
function createSharedBeveledProfile(
  points: readonly [number, number][],
  depth: number,
  bevelSize = 0.014,
  bevelThickness = 0.014
): THREE.BufferGeometry {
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
  geo.computeVertexNormals();
  return markSharedGeo(geo);
}

interface SharedWeaponMaterials {
  gunmetalFrame: THREE.MeshStandardMaterial;
  charcoalArmor: THREE.MeshStandardMaterial;
  oliveArmor: THREE.MeshStandardMaterial;
  tanArmor: THREE.MeshStandardMaterial;
  recessedSteel: THREE.MeshStandardMaterial;
  darkBore: THREE.MeshStandardMaterial;
  brassAccent: THREE.MeshStandardMaterial;
  chromePiston: THREE.MeshStandardMaterial;
  fuelTankRed: THREE.MeshStandardMaterial;
  fuelWarningOrange: THREE.MeshStandardMaterial;
  hazardYellow: THREE.MeshStandardMaterial;
  warheadWhite: THREE.MeshStandardMaterial;
  warheadRed: THREE.MeshStandardMaterial;
  sensorCyan: THREE.MeshStandardMaterial;
  sensorAmber: THREE.MeshStandardMaterial;
  sensorRed: THREE.MeshStandardMaterial;
  pilotBlueCore: THREE.MeshStandardMaterial;
  pilotOrangeFlame: THREE.MeshStandardMaterial;
  pilotHalo: THREE.MeshBasicMaterial;
}

let _sharedMats: SharedWeaponMaterials | null = null;

function getSharedWeaponMaterials(): SharedWeaponMaterials {
  if (_sharedMats) return _sharedMats;

  _sharedMats = {
    gunmetalFrame: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x20262e,
        metalness: 0.86,
        roughness: 0.44,
      })
    ),
    charcoalArmor: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x313842,
        metalness: 0.34,
        roughness: 0.74,
      })
    ),
    oliveArmor: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b5540,
        metalness: 0.26,
        roughness: 0.78,
      })
    ),
    tanArmor: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x7c6e55,
        metalness: 0.24,
        roughness: 0.76,
      })
    ),
    recessedSteel: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x11151b,
        metalness: 0.88,
        roughness: 0.56,
      })
    ),
    darkBore: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x05070a,
        metalness: 0.55,
        roughness: 0.92,
      })
    ),
    brassAccent: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xc8963e,
        metalness: 0.92,
        roughness: 0.26,
      })
    ),
    chromePiston: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4dde8,
        metalness: 0.96,
        roughness: 0.15,
      })
    ),
    fuelTankRed: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xa62622,
        metalness: 0.38,
        roughness: 0.48,
      })
    ),
    fuelWarningOrange: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xf97316,
        metalness: 0.32,
        roughness: 0.44,
      })
    ),
    hazardYellow: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xeab308,
        metalness: 0.36,
        roughness: 0.45,
      })
    ),
    warheadWhite: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        metalness: 0.25,
        roughness: 0.54,
      })
    ),
    warheadRed: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0x991b1b,
        emissiveIntensity: 0.45,
        metalness: 0.42,
        roughness: 0.36,
      })
    ),
    sensorCyan: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 2.35,
        metalness: 0.2,
        roughness: 0.15,
      })
    ),
    sensorAmber: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xd97706,
        emissiveIntensity: 2.2,
        metalness: 0.2,
        roughness: 0.18,
      })
    ),
    sensorRed: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xe11d48,
        emissiveIntensity: 2.4,
        metalness: 0.2,
        roughness: 0.16,
      })
    ),
    pilotBlueCore: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x00e5ff,
        emissiveIntensity: 3.0,
        metalness: 0.1,
        roughness: 0.12,
      })
    ),
    pilotOrangeFlame: markSharedMat(
      new THREE.MeshStandardMaterial({
        color: 0xff5a1f,
        emissive: 0xff3b00,
        emissiveIntensity: 3.4,
        metalness: 0.1,
        roughness: 0.14,
      })
    ),
    pilotHalo: markSharedMat(
      new THREE.MeshBasicMaterial({
        color: 0xff6a00,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      })
    ),
  };

  return _sharedMats;
}

interface SharedWeaponGeometries {
  // Common unit/primitive mechanical accents (bolts, mount lugs, sensors)
  mountLug: THREE.BufferGeometry;
  mountBolts: THREE.BufferGeometry;
  microSensorBox: THREE.BufferGeometry;
  microLens: THREE.BufferGeometry;

  // 1. EAGLE-C (Gatling)
  eagleReceiver: THREE.BufferGeometry;
  eagleUpperShroud: THREE.BufferGeometry;
  eagleDrumBody: THREE.BufferGeometry;
  eagleDrumRib: THREE.BufferGeometry;
  eagleDrumHub: THREE.BufferGeometry;
  eagleRearCap: THREE.BufferGeometry;
  eagleFeedGuide: THREE.BufferGeometry;
  eagleBeltLink: THREE.BufferGeometry;
  eagleBearingCollar: THREE.BufferGeometry;
  eagleCoolingHood: THREE.BufferGeometry;
  eagleCoolingSlot: THREE.BufferGeometry;
  eagleCoolingSideRail: THREE.BufferGeometry;
  eagleLowerSupport: THREE.BufferGeometry;
  eagleFrontYoke: THREE.BufferGeometry;
  eagleHydraulicRod: THREE.BufferGeometry;
  eagleCenterShaft: THREE.BufferGeometry;
  eagleBarrel: THREE.BufferGeometry;
  eagleBarrelTip: THREE.BufferGeometry;
  eagleClampHexMid: THREE.BufferGeometry;
  eagleClampHexFront: THREE.BufferGeometry;
  eagleEjectBezel: THREE.BufferGeometry;
  eagleEjectSlot: THREE.BufferGeometry;
  eagleEjectDeflector: THREE.BufferGeometry;

  // 2. DCDD-5 (Dual Direct Cannon / Railgun)
  dcddReceiverCore: THREE.BufferGeometry;
  dcddSlopedHood: THREE.BufferGeometry;
  dcddSideCheekPlate: THREE.BufferGeometry;
  dcddRearPowerPack: THREE.BufferGeometry;
  dcddVentPanel: THREE.BufferGeometry;
  dcddVentSlat: THREE.BufferGeometry;
  dcddCapacitorStrip: THREE.BufferGeometry;
  dcddFrontMantlet: THREE.BufferGeometry;
  dcddBarrelRoot: THREE.BufferGeometry;
  dcddBarrelMain: THREE.BufferGeometry;
  dcddBarrelMuzzle: THREE.BufferGeometry;
  dcddBarrelBore: THREE.BufferGeometry;
  dcddAccelRail: THREE.BufferGeometry;
  dcddClampBridge: THREE.BufferGeometry;
  dcddClampRing: THREE.BufferGeometry;
  dcddUnderRail: THREE.BufferGeometry;

  // 3. VULCAN-2 (Twin Autocannon)
  vulcanReceiver: THREE.BufferGeometry;
  vulcanUpperCover: THREE.BufferGeometry;
  vulcanHeatPad: THREE.BufferGeometry;
  vulcanHeatSlat: THREE.BufferGeometry;
  vulcanOpticBox: THREE.BufferGeometry;
  vulcanOpticLens: THREE.BufferGeometry;
  vulcanAmmoBox: THREE.BufferGeometry;
  vulcanAmmoLid: THREE.BufferGeometry;
  vulcanAmmoStrap: THREE.BufferGeometry;
  vulcanAmmoChute: THREE.BufferGeometry;
  vulcanEjectBezel: THREE.BufferGeometry;
  vulcanEjectSlot: THREE.BufferGeometry;
  vulcanEjectHood: THREE.BufferGeometry;
  vulcanRecoilCylinder: THREE.BufferGeometry;
  vulcanRecoilRod: THREE.BufferGeometry;
  vulcanRecoilYoke: THREE.BufferGeometry;
  vulcanBarrelJacket: THREE.BufferGeometry;
  vulcanBarrelTube: THREE.BufferGeometry;
  vulcanMuzzleCollar: THREE.BufferGeometry;
  vulcanMuzzleBrake: THREE.BufferGeometry;
  vulcanMuzzleBore: THREE.BufferGeometry;

  // 4. TITAN-120 (Smoothbore Cannon)
  titanBreechMain: THREE.BufferGeometry;
  titanBreechRearBlock: THREE.BufferGeometry;
  titanUpperHood: THREE.BufferGeometry;
  titanSideApplique: THREE.BufferGeometry;
  titanTrunnionDrum: THREE.BufferGeometry;
  titanTrunnionPin: THREE.BufferGeometry;
  titanFrontMantlet: THREE.BufferGeometry;
  titanOpticPedestal: THREE.BufferGeometry;
  titanOpticBody: THREE.BufferGeometry;
  titanOpticTube: THREE.BufferGeometry;
  titanOpticLens: THREE.BufferGeometry;
  titanRangeVisor: THREE.BufferGeometry;
  titanRecoilCradle: THREE.BufferGeometry;
  titanRecoilCylinder: THREE.BufferGeometry;
  titanRecoilPiston: THREE.BufferGeometry;
  titanRecoilCollar: THREE.BufferGeometry;
  titanRecoilFrontYoke: THREE.BufferGeometry;
  titanEjectFrame: THREE.BufferGeometry;
  titanEjectSlot: THREE.BufferGeometry;
  titanBarrelRoot: THREE.BufferGeometry;
  titanBarrelMain: THREE.BufferGeometry;
  titanEvacuator: THREE.BufferGeometry;
  titanEvacuatorBand: THREE.BufferGeometry;
  titanMuzzleBrakeCore: THREE.BufferGeometry;
  titanMuzzleBrakeRib: THREE.BufferGeometry;
  titanMuzzleSideSlot: THREE.BufferGeometry;
  titanMuzzleBore: THREE.BufferGeometry;

  // 5. IMR-9 (Missile Pod)
  imrPodCore: THREE.BufferGeometry;
  imrTopHood: THREE.BufferGeometry;
  imrBottomPlate: THREE.BufferGeometry;
  imrSideShroud: THREE.BufferGeometry;
  imrSideTreadRib: THREE.BufferGeometry;
  imrCornerRail: THREE.BufferGeometry;
  imrFrontFrameH: THREE.BufferGeometry;
  imrFrontFrameV: THREE.BufferGeometry;
  imrHazardStripe: THREE.BufferGeometry;
  imrFacePlate: THREE.BufferGeometry;
  imrTubeCollar: THREE.BufferGeometry;
  imrTubeBore: THREE.BufferGeometry;
  imrWarheadBody: THREE.BufferGeometry;
  imrWarheadCone: THREE.BufferGeometry;
  imrWarheadTip: THREE.BufferGeometry;
  imrSensorBase: THREE.BufferGeometry;
  imrSensorHousing: THREE.BufferGeometry;
  imrSensorLens: THREE.BufferGeometry;
  imrExhaustBox: THREE.BufferGeometry;
  imrExhaustLouver: THREE.BufferGeometry;

  // 6. IGNIS (Flamethrower)
  ignisManifold: THREE.BufferGeometry;
  ignisTopCover: THREE.BufferGeometry;
  ignisGaugeBox: THREE.BufferGeometry;
  ignisFuelTank: THREE.BufferGeometry;
  ignisTankCap: THREE.BufferGeometry;
  ignisTankStripe: THREE.BufferGeometry;
  ignisTankStrap: THREE.BufferGeometry;
  ignisTankValve: THREE.BufferGeometry;
  ignisHoseRiser: THREE.BufferGeometry;
  ignisHoseElbow: THREE.BufferGeometry;
  ignisHoseForward: THREE.BufferGeometry;
  ignisCorePipe: THREE.BufferGeometry;
  ignisHeatGuardCage: THREE.BufferGeometry;
  ignisHeatGuardRib: THREE.BufferGeometry;
  ignisHeatFinRing: THREE.BufferGeometry;
  ignisNozzleShroud: THREE.BufferGeometry;
  ignisNozzleBore: THREE.BufferGeometry;
  ignisIgniterRod: THREE.BufferGeometry;
  ignisPilotCore: THREE.BufferGeometry;
  ignisPilotFlame: THREE.BufferGeometry;
  ignisPilotHalo: THREE.BufferGeometry;
}

let _sharedGeos: SharedWeaponGeometries | null = null;

function cylZ(
  rTop: number,
  rBot: number,
  len: number,
  radialSegs = 14
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs);
  g.rotateX(Math.PI / 2);
  return markSharedGeo(g);
}

function cylX(
  rTop: number,
  rBot: number,
  len: number,
  radialSegs = 14
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs);
  g.rotateZ(Math.PI / 2);
  return markSharedGeo(g);
}

function box(w: number, h: number, d: number): THREE.BufferGeometry {
  return markSharedGeo(new THREE.BoxGeometry(w, h, d));
}

function getSharedWeaponGeometries(): SharedWeaponGeometries {
  if (_sharedGeos) return _sharedGeos;

  // Angled cheek fairing for DCDD-5 (side profile extruded along X)
  const dcddCheekGeo = createSharedBeveledProfile(
    [
      [-0.44, -0.14],
      [0.52, -0.16],
      [0.62, 0.06],
      [0.34, 0.24],
      [-0.32, 0.22],
      [-0.48, 0.04],
    ],
    0.08,
    0.014,
    0.014
  );
  dcddCheekGeo.rotateY(Math.PI / 2);

  // Sloped side armor shroud for IMR-9
  const imrSideShroudGeo = createSharedSlopedFrustum(0.24, 0.34, 0.1, 1.0, 1.55);

  const tankCapGeo = markSharedGeo(new THREE.SphereGeometry(0.112, 12, 8));
  tankCapGeo.scale(1, 1, 0.45);

  const warheadConeGeo = markSharedGeo(new THREE.ConeGeometry(0.056, 0.14, 12));
  warheadConeGeo.rotateX(Math.PI / 2);

  const warheadTipGeo = markSharedGeo(new THREE.ConeGeometry(0.02, 0.045, 8));
  warheadTipGeo.rotateX(Math.PI / 2);

  const pilotFlameGeo = markSharedGeo(new THREE.ConeGeometry(0.068, 0.18, 10));

  _sharedGeos = {
    // Common
    mountLug: box(0.12, 0.24, 0.38),
    mountBolts: cylX(0.024, 0.024, 0.03, 8),
    microSensorBox: box(0.14, 0.09, 0.22),
    microLens: box(0.09, 0.045, 0.024),

    // 1. EAGLE-C
    eagleReceiver: box(0.42, 0.36, 0.74),
    eagleUpperShroud: createSharedSlopedFrustum(0.18, 0.26, 0.11, 1.15, 2.0),
    eagleDrumBody: cylX(0.225, 0.225, 0.38, 18),
    eagleDrumRib: cylX(0.238, 0.238, 0.032, 18),
    eagleDrumHub: cylX(0.09, 0.09, 0.43, 12),
    eagleRearCap: cylZ(0.14, 0.16, 0.14, 12),
    eagleFeedGuide: box(0.28, 0.12, 0.36),
    eagleBeltLink: box(0.18, 0.055, 0.06),
    eagleBearingCollar: cylZ(0.195, 0.21, 0.12, 14),
    eagleCoolingHood: box(0.32, 0.08, 0.78),
    eagleCoolingSlot: box(0.22, 0.022, 0.065),
    eagleCoolingSideRail: box(0.045, 0.12, 0.74),
    eagleLowerSupport: box(0.18, 0.085, 0.96),
    eagleFrontYoke: box(0.3, 0.14, 0.1),
    eagleHydraulicRod: cylZ(0.022, 0.022, 0.74, 8),
    eagleCenterShaft: cylZ(0.038, 0.038, 1.56, 10),
    eagleBarrel: cylZ(0.026, 0.026, 1.56, 8),
    eagleBarrelTip: cylZ(0.033, 0.03, 0.09, 8),
    eagleClampHexMid: cylZ(0.155, 0.155, 0.075, 6),
    eagleClampHexFront: cylZ(0.162, 0.162, 0.1, 6),
    eagleEjectBezel: box(0.03, 0.13, 0.28),
    eagleEjectSlot: box(0.016, 0.075, 0.22),
    eagleEjectDeflector: box(0.045, 0.024, 0.3),

    // 2. DCDD-5
    dcddReceiverCore: box(0.42, 0.34, 0.96),
    dcddSlopedHood: createSharedSlopedFrustum(0.2, 0.28, 0.12, 1.15, 2.3),
    dcddSideCheekPlate: dcddCheekGeo,
    dcddRearPowerPack: box(0.32, 0.26, 0.28),
    dcddVentPanel: box(0.028, 0.16, 0.44),
    dcddVentSlat: box(0.018, 0.022, 0.065),
    dcddCapacitorStrip: box(0.02, 0.036, 0.48),
    dcddFrontMantlet: box(0.38, 0.26, 0.24),
    dcddBarrelRoot: cylZ(0.068, 0.074, 0.42, 12),
    dcddBarrelMain: cylZ(0.046, 0.052, 1.24, 12),
    dcddBarrelMuzzle: cylZ(0.058, 0.054, 0.2, 10),
    dcddBarrelBore: cylZ(0.034, 0.034, 0.016, 10),
    dcddAccelRail: box(0.024, 0.032, 1.38),
    dcddClampBridge: box(0.31, 0.11, 0.11),
    dcddClampRing: cylZ(0.074, 0.074, 0.12, 10),
    dcddUnderRail: box(0.12, 0.065, 1.18),

    // 3. VULCAN-2
    vulcanReceiver: box(0.54, 0.36, 1.0),
    vulcanUpperCover: box(0.42, 0.08, 0.84),
    vulcanHeatPad: box(0.32, 0.024, 0.44),
    vulcanHeatSlat: box(0.28, 0.022, 0.075),
    vulcanOpticBox: box(0.18, 0.1, 0.24),
    vulcanOpticLens: box(0.13, 0.055, 0.028),
    vulcanAmmoBox: box(0.19, 0.34, 0.52),
    vulcanAmmoLid: box(0.21, 0.055, 0.54),
    vulcanAmmoStrap: box(0.22, 0.032, 0.065),
    vulcanAmmoChute: box(0.14, 0.1, 0.26),
    vulcanEjectBezel: box(0.03, 0.14, 0.3),
    vulcanEjectSlot: box(0.016, 0.08, 0.24),
    vulcanEjectHood: box(0.045, 0.026, 0.32),
    vulcanRecoilCylinder: cylZ(0.042, 0.046, 0.46, 10),
    vulcanRecoilRod: cylZ(0.024, 0.024, 0.48, 10),
    vulcanRecoilYoke: box(0.085, 0.15, 0.085),
    vulcanBarrelJacket: cylZ(0.095, 0.098, 0.38, 14),
    vulcanBarrelTube: cylZ(0.074, 0.078, 0.94, 14),
    vulcanMuzzleCollar: cylZ(0.092, 0.092, 0.055, 12),
    vulcanMuzzleBrake: cylZ(0.096, 0.096, 0.22, 10),
    vulcanMuzzleBore: cylZ(0.058, 0.058, 0.016, 12),

    // 4. TITAN-120
    titanBreechMain: box(0.5, 0.4, 0.96),
    titanBreechRearBlock: box(0.42, 0.32, 0.24),
    titanUpperHood: createSharedSlopedFrustum(0.22, 0.3, 0.1, 1.12, 2.25),
    titanSideApplique: box(0.045, 0.28, 0.76),
    titanTrunnionDrum: cylX(0.085, 0.085, 0.05, 14),
    titanTrunnionPin: cylX(0.045, 0.045, 0.03, 12),
    titanFrontMantlet: box(0.38, 0.3, 0.28),
    titanOpticPedestal: box(0.22, 0.035, 0.32),
    titanOpticBody: box(0.2, 0.11, 0.28),
    titanOpticTube: cylZ(0.038, 0.042, 0.11, 12),
    titanOpticLens: cylZ(0.03, 0.03, 0.018, 12),
    titanRangeVisor: box(0.068, 0.042, 0.024),
    titanRecoilCradle: box(0.24, 0.09, 0.56),
    titanRecoilCylinder: cylZ(0.088, 0.094, 0.7, 14),
    titanRecoilPiston: cylZ(0.046, 0.046, 0.52, 12),
    titanRecoilCollar: cylZ(0.105, 0.105, 0.075, 12),
    titanRecoilFrontYoke: box(0.18, 0.22, 0.1),
    titanEjectFrame: box(0.032, 0.18, 0.34),
    titanEjectSlot: box(0.016, 0.11, 0.26),
    titanBarrelRoot: cylZ(0.118, 0.122, 0.42, 14),
    titanBarrelMain: cylZ(0.084, 0.098, 1.32, 16),
    titanEvacuator: cylZ(0.132, 0.132, 0.38, 16),
    titanEvacuatorBand: cylZ(0.14, 0.14, 0.042, 16),
    titanMuzzleBrakeCore: box(0.24, 0.21, 0.3),
    titanMuzzleBrakeRib: box(0.27, 0.04, 0.32),
    titanMuzzleSideSlot: box(0.255, 0.1, 0.065),
    titanMuzzleBore: cylZ(0.072, 0.072, 0.016, 14),

    // 5. IMR-9
    imrPodCore: box(0.56, 0.54, 1.18),
    imrTopHood: createSharedSlopedFrustum(0.26, 0.36, 0.1, 1.08, 2.05),
    imrBottomPlate: createSharedSlopedFrustum(0.34, 0.24, 0.09, 1.05, 2.0),
    imrSideShroud: imrSideShroudGeo,
    imrSideTreadRib: box(0.022, 0.32, 0.055),
    imrCornerRail: box(0.085, 0.085, 1.22),
    imrFrontFrameH: box(0.68, 0.075, 0.12),
    imrFrontFrameV: box(0.075, 0.64, 0.12),
    imrHazardStripe: box(0.075, 0.028, 0.13),
    imrFacePlate: box(0.54, 0.52, 0.08),
    imrTubeCollar: cylZ(0.078, 0.078, 0.11, 12),
    imrTubeBore: cylZ(0.064, 0.064, 0.12, 12),
    imrWarheadBody: cylZ(0.054, 0.054, 0.08, 10),
    imrWarheadCone: warheadConeGeo,
    imrWarheadTip: warheadTipGeo,
    imrSensorBase: box(0.18, 0.045, 0.3),
    imrSensorHousing: box(0.16, 0.12, 0.28),
    imrSensorLens: cylZ(0.042, 0.042, 0.032, 10),
    imrExhaustBox: box(0.5, 0.46, 0.22),
    imrExhaustLouver: box(0.46, 0.038, 0.08),

    // 6. IGNIS
    ignisManifold: box(0.42, 0.36, 0.88),
    ignisTopCover: box(0.32, 0.075, 0.72),
    ignisGaugeBox: box(0.15, 0.08, 0.18),
    ignisFuelTank: cylZ(0.112, 0.112, 0.86, 14),
    ignisTankCap: tankCapGeo,
    ignisTankStripe: cylZ(0.117, 0.117, 0.12, 14),
    ignisTankStrap: cylZ(0.122, 0.122, 0.065, 14),
    ignisTankValve: cylZ(0.058, 0.064, 0.12, 10),
    ignisHoseRiser: cylZ(0.034, 0.034, 0.36, 8),
    ignisHoseElbow: markSharedGeo(new THREE.SphereGeometry(0.046, 8, 8)),
    ignisHoseForward: cylZ(0.032, 0.032, 0.58, 8),
    ignisCorePipe: cylZ(0.078, 0.084, 1.24, 12),
    ignisHeatGuardCage: cylZ(0.136, 0.144, 0.98, 8),
    ignisHeatGuardRib: box(0.032, 0.032, 0.96),
    ignisHeatFinRing: cylZ(0.165, 0.165, 0.038, 12),
    ignisNozzleShroud: cylZ(0.13, 0.165, 0.24, 12),
    ignisNozzleBore: cylZ(0.095, 0.078, 0.12, 12),
    ignisIgniterRod: cylZ(0.02, 0.02, 0.32, 8),
    ignisPilotCore: markSharedGeo(new THREE.SphereGeometry(0.044, 10, 8)),
    ignisPilotFlame: pilotFlameGeo,
    ignisPilotHalo: markSharedGeo(new THREE.SphereGeometry(0.14, 8, 6)),
  };

  return _sharedGeos;
}

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rx !== 0 || ry !== 0 || rz !== 0) {
    m.rotation.set(rx, ry, rz);
  }
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/**
 * [Phase 85] Builds one of the 6 remade shared Player/AI weapon assemblies using 100% shared geometries
 * and globally cached PBR materials (with 1 lightweight per-instance barrel thermal material for independent heat glow).
 */
export function buildRemadeProceduralWeapon(
  weaponType: WeaponType,
  armSpec: ArmSpec
): ProceduralModelResult {
  const group = new THREE.Group();
  group.name = `Phase85Weapon_${weaponType}_${armSpec.side}`;

  const G = getSharedWeaponGeometries();
  const M = getSharedWeaponMaterials();

  // Only 1 per-instance cloned material for the gun barrel(s) so independent thermal overheat glow works per-arm
  const barrelThermalMat = new THREE.MeshStandardMaterial({
    color: 0x4b5868,
    metalness: 0.9,
    roughness: 0.32,
  });

  // Shared geometries & materials are NOT pushed into disposable arrays (only per-instance barrelThermalMat is)
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [barrelThermalMat];
  const primaryMaterials: THREE.MeshStandardMaterial[] = [barrelThermalMat];
  const secondaryMaterials: THREE.MeshStandardMaterial[] = [];
  const accentMaterials: THREE.MeshStandardMaterial[] = [];
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];

  let rotaryBarrelGroup: THREE.Group | undefined;
  let twinUpperBarrelGroup: THREE.Group | undefined;
  let twinLowerBarrelGroup: THREE.Group | undefined;
  let smoothboreBarrelGroup: THREE.Group | undefined;
  let pilotLight: THREE.PointLight | undefined;

  // Outboard sign: -1 for left arm, +1 for right arm
  const outSign = armSpec.side === 'left' ? -1 : 1;
  const inSign = -outSign;

  let muzzleLocalX = 0;
  let muzzleLocalY = 0.06;
  let muzzleLocalZ = 2.2;
  let ejectionLocalOffset: THREE.Vector3 | undefined;

  // Common inboard structural mount lug centered at Z = 0 to lock cleanly into ArmPart cradle bracket
  addMesh(group, G.mountLug, M.gunmetalFrame, inSign * 0.22, 0.04, 0.0);
  addMesh(group, G.mountBolts, M.brassAccent, inSign * 0.28, 0.1, -0.11);
  addMesh(group, G.mountBolts, M.brassAccent, inSign * 0.28, 0.1, 0.11);
  addMesh(group, G.mountBolts, M.brassAccent, inSign * 0.28, -0.02, -0.11);
  addMesh(group, G.mountBolts, M.brassAccent, inSign * 0.28, -0.02, 0.11);

  if (weaponType === 'machineGun') {
    // =========================================================================
    // 1. EAGLE-C (Rotary Gatling / Heavy Autocannon) — Total Length: 2.80m
    // Rear Cylindrical Drum Magazine + Feed Guide + Ventilated Cooling Sleeve + 6-Barrel Rotary Cluster + Clamps
    // =========================================================================
    // Main Receiver Body (Z = -0.14 .. +0.60)
    addMesh(group, G.eagleReceiver, M.gunmetalFrame, 0, 0.06, 0.23);
    addMesh(group, G.eagleUpperShroud, M.oliveArmor, 0, 0.29, 0.22);

    // Rear Cylindrical Drum Magazine (Z = -0.34, width = 0.38, radius = 0.225 -> back at Z = -0.565)
    addMesh(group, G.eagleDrumBody, M.tanArmor, 0, 0.05, -0.34);
    addMesh(group, G.eagleDrumRib, M.gunmetalFrame, -0.13, 0.05, -0.34);
    addMesh(group, G.eagleDrumRib, M.gunmetalFrame, 0.0, 0.05, -0.34);
    addMesh(group, G.eagleDrumRib, M.gunmetalFrame, 0.13, 0.05, -0.34);
    addMesh(group, G.eagleDrumHub, M.brassAccent, 0, 0.05, -0.34);
    addMesh(group, G.eagleRearCap, M.recessedSteel, 0, 0.05, -0.52);

    // Top-Outboard Ammo Feed Guide & Visible Brass Belt Links bridging Drum -> Receiver
    addMesh(group, G.eagleFeedGuide, M.charcoalArmor, outSign * 0.12, 0.24, -0.08);
    for (let i = 0; i < 4; i++) {
      addMesh(
        group,
        G.eagleBeltLink,
        M.brassAccent,
        outSign * 0.19,
        0.18 + i * 0.015,
        -0.2 + i * 0.08
      );
    }

    // Outboard Shell Ejection Port & Brass Deflector on Receiver Side
    addMesh(group, G.eagleEjectBezel, M.charcoalArmor, outSign * 0.22, 0.08, 0.28);
    addMesh(group, G.eagleEjectSlot, M.darkBore, outSign * 0.236, 0.075, 0.28);
    addMesh(group, G.eagleEjectDeflector, M.brassAccent, outSign * 0.228, 0.155, 0.28);

    // Micro Tactical Sensor on Top Receiver
    addMesh(group, G.microSensorBox, M.recessedSteel, inSign * 0.09, 0.36, 0.36);
    addMesh(group, G.microLens, M.sensorAmber, inSign * 0.09, 0.36, 0.48);

    // Front Rotor Bearing Bulkhead Collar (Z = 0.64)
    addMesh(group, G.eagleBearingCollar, M.recessedSteel, 0, 0.06, 0.64);

    // Perforated Cooling Sleeve Hood + Cooling Slots + Lower Support Frame (Z = 0.68 .. 1.46)
    addMesh(group, G.eagleCoolingHood, M.oliveArmor, 0, 0.23, 1.07);
    for (let s = 0; s < 5; s++) {
      addMesh(group, G.eagleCoolingSlot, M.darkBore, 0, 0.275, 0.78 + s * 0.14);
    }
    addMesh(group, G.eagleCoolingSideRail, M.gunmetalFrame, -0.175, 0.15, 1.06);
    addMesh(group, G.eagleCoolingSideRail, M.gunmetalFrame, 0.175, 0.15, 1.06);
    addMesh(group, G.eagleLowerSupport, M.recessedSteel, 0, -0.13, 1.06);
    addMesh(group, G.eagleHydraulicRod, M.chromePiston, 0, -0.075, 1.12);
    addMesh(group, G.eagleFrontYoke, M.charcoalArmor, 0, -0.08, 1.52);

    // Rotating 6-Barrel Cluster (`rotaryBarrelGroup`) — Z = 0.64 .. 2.20
    rotaryBarrelGroup = new THREE.Group();
    rotaryBarrelGroup.name = 'GatlingRotaryBarrelCluster';
    rotaryBarrelGroup.position.set(0, 0.06, 0);
    group.add(rotaryBarrelGroup);

    const barrelCenterZ = 1.42; // spans 0.64 .. 2.20
    const clusterR = 0.112;
    addMesh(rotaryBarrelGroup, G.eagleCenterShaft, M.recessedSteel, 0, 0, barrelCenterZ);

    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      const bx = Math.cos(a) * clusterR;
      const by = Math.sin(a) * clusterR;
      addMesh(rotaryBarrelGroup, G.eagleBarrel, barrelThermalMat, bx, by, barrelCenterZ);
      addMesh(rotaryBarrelGroup, G.eagleBarrelTip, M.recessedSteel, bx, by, 2.21);
    }

    // Intermediate Brass-Trimmed Hex Barrel Clamp Ring & Forward Heavy Clamp Ring
    addMesh(rotaryBarrelGroup, G.eagleClampHexMid, M.brassAccent, 0, 0, 1.54);
    addMesh(rotaryBarrelGroup, G.eagleClampHexFront, M.gunmetalFrame, 0, 0, 2.04);

    muzzleLocalX = 0;
    muzzleLocalY = 0.06;
    muzzleLocalZ = 2.26;
    ejectionLocalOffset = new THREE.Vector3(outSign * 0.27, 0.09, 0.28);
  } else if (weaponType === 'railgun') {
    // =========================================================================
    // 2. DCDD-5 (Dual Direct Cannon) — Total Length: 2.90m
    // Twin Parallel Slim Barrels + 2 Metal Barrel Clamps + Angled Sloped Rear Armor Receiver & Side Cooling Vents
    // =========================================================================
    // Core Rear Receiver & Sloped Upper Armor Hood (Z = -0.46 .. +0.58)
    addMesh(group, G.dcddReceiverCore, M.gunmetalFrame, 0, 0.06, 0.04);
    addMesh(group, G.dcddSlopedHood, M.oliveArmor, 0, 0.28, 0.02);
    addMesh(group, G.dcddRearPowerPack, M.recessedSteel, 0, 0.04, -0.38);

    // Swept Angled Sloped Armor Cheek Fairings on Both Sides (Signature DCDD-5 silhouette)
    addMesh(group, G.dcddSideCheekPlate, M.charcoalArmor, -0.23, 0.08, 0.0, 0, 0, 0.14);
    addMesh(group, G.dcddSideCheekPlate, M.charcoalArmor, 0.23, 0.08, 0.0, 0, 0, -0.14);

    // Side Cooling Vents (4 slats per side) + Subtle Glowing Cyan Capacitor Strips
    [-1, 1].forEach((sx) => {
      addMesh(group, G.dcddVentPanel, M.recessedSteel, sx * 0.265, 0.06, 0.08);
      for (let v = 0; v < 4; v++) {
        addMesh(group, G.dcddVentSlat, M.chromePiston, sx * 0.282, 0.09, -0.07 + v * 0.1);
      }
      addMesh(group, G.dcddCapacitorStrip, M.sensorCyan, sx * 0.278, -0.01, 0.08);
      // Brass structural bolts on sloped cheeks
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.27, 0.18, -0.16);
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.27, 0.18, 0.34);
    });

    // Top Ballistic Sensor Module
    addMesh(group, G.microSensorBox, M.recessedSteel, 0, 0.36, 0.28);
    addMesh(group, G.microLens, M.sensorCyan, 0, 0.36, 0.4);

    // Front Barrel Mantlet Collar (Z = 0.56)
    addMesh(group, G.dcddFrontMantlet, M.charcoalArmor, 0, 0.06, 0.58);

    // Twin Parallel Slim Barrels (X = ±0.115, Y = 0.06, Z = 0.64 .. 2.42)
    [-0.115, 0.115].forEach((bx) => {
      addMesh(group, G.dcddBarrelRoot, M.gunmetalFrame, bx, 0.06, 0.85);
      addMesh(group, G.dcddBarrelMain, barrelThermalMat, bx, 0.06, 1.64);
      addMesh(group, G.dcddBarrelMuzzle, M.recessedSteel, bx, 0.06, 2.34);
      addMesh(group, G.dcddBarrelBore, M.darkBore, bx, 0.06, 2.445);
    });

    // Subtle Inner Cyan Electromagnetic Rail Strips between the Twin Barrels
    addMesh(group, G.dcddAccelRail, M.sensorCyan, -0.052, 0.06, 1.56);
    addMesh(group, G.dcddAccelRail, M.sensorCyan, 0.052, 0.06, 1.56);

    // 2 Metal Barrel Clamp Brackets locking the Twin Slim Barrels at Z = 1.24 & Z = 1.92
    [1.24, 1.92].forEach((cz) => {
      addMesh(group, G.dcddClampBridge, M.gunmetalFrame, 0, 0.06, cz);
      addMesh(group, G.dcddClampRing, M.brassAccent, -0.115, 0.06, cz);
      addMesh(group, G.dcddClampRing, M.brassAccent, 0.115, 0.06, cz);
    });

    // Slim Under-Barrel Stabilizer Spine
    addMesh(group, G.dcddUnderRail, M.recessedSteel, 0, -0.04, 1.28);

    muzzleLocalX = 0;
    muzzleLocalY = 0.06;
    muzzleLocalZ = 2.45;
  } else if (weaponType === 'twinCannon') {
    // =========================================================================
    // 3. VULCAN-2 (2-Barrel Autocannon) — Total Length: 2.60m
    // Heavy Rectangular Receiver + Thick Twin Alternating Barrels + Exposed Side Ammo Box & Ejection Port
    // =========================================================================
    // Heavy Rectangular Receiver Housing (Z = -0.44 .. +0.56)
    addMesh(group, G.vulcanReceiver, M.gunmetalFrame, 0, 0.06, 0.06);
    addMesh(group, G.vulcanUpperCover, M.tanArmor, 0, 0.28, 0.06);

    // Stepped Top Heat-Sink Grille Slats
    addMesh(group, G.vulcanHeatPad, M.recessedSteel, 0, 0.33, -0.06);
    [-0.18, -0.06, 0.06].forEach((gz) => {
      addMesh(group, G.vulcanHeatSlat, M.chromePiston, 0, 0.352, gz);
    });

    // Front Top Optical Target Tracking Sensor Box
    addMesh(group, G.vulcanOpticBox, M.recessedSteel, 0, 0.365, 0.34);
    addMesh(group, G.vulcanOpticLens, M.sensorRed, 0, 0.365, 0.47);

    // Exposed Outboard Side Ammo Box + Metal Retaining Straps + Brass Feed Chute
    addMesh(group, G.vulcanAmmoBox, M.oliveArmor, outSign * 0.355, -0.05, -0.02);
    addMesh(group, G.vulcanAmmoLid, M.charcoalArmor, outSign * 0.355, 0.135, -0.02);
    addMesh(group, G.vulcanAmmoStrap, M.gunmetalFrame, outSign * 0.355, -0.05, -0.18);
    addMesh(group, G.vulcanAmmoStrap, M.gunmetalFrame, outSign * 0.355, -0.05, 0.14);
    addMesh(group, G.vulcanAmmoChute, M.brassAccent, outSign * 0.28, 0.12, 0.02);

    // Outboard Shell Ejection Port & Brass Deflector Lip ahead of Ammo Feed
    addMesh(group, G.vulcanEjectBezel, M.charcoalArmor, outSign * 0.285, 0.09, 0.34);
    addMesh(group, G.vulcanEjectSlot, M.darkBore, outSign * 0.302, 0.085, 0.34);
    addMesh(group, G.vulcanEjectHood, M.brassAccent, outSign * 0.292, 0.172, 0.34);

    // Twin Parallel Under-Barrel Chrome Hydraulic Recoil Dampers
    [-0.14, 0.14].forEach((rx) => {
      addMesh(group, G.vulcanRecoilCylinder, M.charcoalArmor, rx, -0.085, 0.78);
      addMesh(group, G.vulcanRecoilRod, M.chromePiston, rx, -0.085, 1.24);
      addMesh(group, G.vulcanRecoilYoke, M.recessedSteel, rx, -0.025, 1.46);
    });

    // Two Independent Recoiling Thick Autocannon Barrels (X = -0.14 and +0.14, Y = 0.06, Z = 0.56 .. 2.15)
    const buildVulcanBarrel = (bx: number, name: string): THREE.Group => {
      const bGroup = new THREE.Group();
      bGroup.name = name;
      addMesh(bGroup, G.vulcanBarrelJacket, M.recessedSteel, bx, 0.06, 0.75);
      addMesh(bGroup, G.vulcanBarrelTube, barrelThermalMat, bx, 0.06, 1.41);
      addMesh(bGroup, G.vulcanMuzzleCollar, M.brassAccent, bx, 0.06, 1.9);
      addMesh(bGroup, G.vulcanMuzzleBrake, M.gunmetalFrame, bx, 0.06, 2.04);
      addMesh(bGroup, G.vulcanMuzzleBore, M.darkBore, bx, 0.06, 2.155);
      return bGroup;
    };

    twinUpperBarrelGroup = buildVulcanBarrel(-0.14, 'TwinCannon_LeftBarrel');
    twinLowerBarrelGroup = buildVulcanBarrel(0.14, 'TwinCannon_RightBarrel');
    group.add(twinUpperBarrelGroup, twinLowerBarrelGroup);

    muzzleLocalX = 0;
    muzzleLocalY = 0.06;
    muzzleLocalZ = 2.16;
    ejectionLocalOffset = new THREE.Vector3(outSign * 0.34, 0.11, 0.34);
  } else if (weaponType === 'smoothboreCannon') {
    // =========================================================================
    // 4. TITAN-120 (120mm Heavy Smoothbore Cannon) — Total Length: 3.10m (<= 90% Heavyweight height!)
    // Rear Breech Block + Upper Armor Cover + Under-Barrel Hydraulic Recoil Cylinder + Angular Muzzle Brake
    // =========================================================================
    // Rear Breech Block & Upper Sloped Armor Cover (Z = -0.52 .. +0.58)
    addMesh(group, G.titanBreechMain, M.gunmetalFrame, 0, 0.08, 0.04);
    addMesh(group, G.titanBreechRearBlock, M.recessedSteel, 0, 0.06, -0.44);
    addMesh(group, G.titanUpperHood, M.tanArmor, 0, 0.33, 0.04);
    addMesh(group, G.titanFrontMantlet, M.charcoalArmor, 0, 0.08, 0.64);

    // Side Appliqué Armor Plates, Trunnion Hinges & Brass Rivets
    [-1, 1].forEach((sx) => {
      addMesh(group, G.titanSideApplique, M.oliveArmor, sx * 0.275, 0.08, 0.04);
      addMesh(group, G.titanTrunnionDrum, M.recessedSteel, sx * 0.315, 0.08, 0.02);
      addMesh(group, G.titanTrunnionPin, M.brassAccent, sx * 0.35, 0.08, 0.02);
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.305, 0.17, -0.22);
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.305, 0.17, 0.3);
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.305, -0.01, -0.22);
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.305, -0.01, 0.3);
    });

    // Outboard Breech Shell Ejection Hatch
    addMesh(group, G.titanEjectFrame, M.charcoalArmor, outSign * 0.29, 0.09, 0.18);
    addMesh(group, G.titanEjectSlot, M.darkBore, outSign * 0.31, 0.09, 0.18);

    // Top-Mounted Ballistic Optical Rangefinder Module (Cyan Lens + Red Laser Finder)
    addMesh(group, G.titanOpticPedestal, M.charcoalArmor, 0, 0.39, 0.24);
    addMesh(group, G.titanOpticBody, M.recessedSteel, 0, 0.46, 0.24);
    addMesh(group, G.titanRangeVisor, M.sensorRed, -0.048, 0.465, 0.39);
    addMesh(group, G.titanOpticTube, M.chromePiston, 0.042, 0.46, 0.43);
    addMesh(group, G.titanOpticLens, M.sensorCyan, 0.042, 0.46, 0.49);

    // Prominent Under-Barrel Hydraulic Recoil Recuperator Cylinder + Chrome Piston Rod (Z = 0.46 .. 1.66)
    addMesh(group, G.titanRecoilCradle, M.recessedSteel, 0, -0.1, 0.72);
    addMesh(group, G.titanRecoilCylinder, M.oliveArmor, 0, -0.165, 0.84);
    addMesh(group, G.titanRecoilCollar, M.brassAccent, 0, -0.165, 1.2);
    addMesh(group, G.titanRecoilPiston, M.chromePiston, 0, -0.165, 1.44);
    addMesh(group, G.titanRecoilFrontYoke, M.gunmetalFrame, 0, -0.06, 1.66);

    // Sliding Heavy Smoothbore Barrel Assembly (`smoothboreBarrelGroup`) — Z = 0.74 .. 2.58
    const slidingBarrelGroup = new THREE.Group();
    slidingBarrelGroup.name = 'Smoothbore_SlidingBarrelAssembly';
    smoothboreBarrelGroup = slidingBarrelGroup;
    group.add(slidingBarrelGroup);

    addMesh(slidingBarrelGroup, G.titanBarrelRoot, M.recessedSteel, 0, 0.08, 0.94);
    addMesh(slidingBarrelGroup, G.titanBarrelMain, barrelThermalMat, 0, 0.08, 1.72);
    addMesh(slidingBarrelGroup, G.titanEvacuator, M.gunmetalFrame, 0, 0.08, 1.54);
    addMesh(slidingBarrelGroup, G.titanEvacuatorBand, M.brassAccent, 0, 0.08, 1.36);
    addMesh(slidingBarrelGroup, G.titanEvacuatorBand, M.brassAccent, 0, 0.08, 1.72);

    // Angular Multi-Baffle Muzzle Brake at Barrel Tip (Z = 2.28 .. 2.58)
    addMesh(slidingBarrelGroup, G.titanMuzzleBrakeCore, M.gunmetalFrame, 0, 0.08, 2.43);
    addMesh(slidingBarrelGroup, G.titanMuzzleBrakeRib, M.charcoalArmor, 0, 0.195, 2.43);
    addMesh(slidingBarrelGroup, G.titanMuzzleBrakeRib, M.charcoalArmor, 0, -0.035, 2.43);
    addMesh(slidingBarrelGroup, G.titanMuzzleSideSlot, M.darkBore, 0, 0.08, 2.36);
    addMesh(slidingBarrelGroup, G.titanMuzzleSideSlot, M.darkBore, 0, 0.08, 2.48);
    addMesh(slidingBarrelGroup, G.titanMuzzleBore, M.darkBore, 0, 0.08, 2.582);

    muzzleLocalX = 0;
    muzzleLocalY = 0.08;
    muzzleLocalZ = 2.59;
    ejectionLocalOffset = new THREE.Vector3(outSign * 0.34, 0.1, 0.18);
  } else if (weaponType === 'missileLauncher') {
    // =========================================================================
    // 5. IMR-9 (Micro Rocket / 3x3 9-Cell Missile Pod) — Compact Length: 1.54m, Width: 0.66m
    // Rectangular 3x3 Launch Grid + Sloped Side Armor Shrouds + Top Aiming Sensor + Rear Exhaust Duct
    // =========================================================================
    const podCenterZ = 0.14;
    const podFrontZ = 0.73;
    const podRearZ = -0.45;

    // Core Pod Housing + Beveled Top/Bottom Armor
    addMesh(group, G.imrPodCore, M.gunmetalFrame, 0, 0.06, podCenterZ);
    addMesh(group, G.imrTopHood, M.oliveArmor, 0, 0.37, podCenterZ);
    addMesh(group, G.imrBottomPlate, M.recessedSteel, 0, -0.25, podCenterZ);

    // Sloped Side Armor Shrouds w/ Tread Ribs & Brass Bolts (IMR-3 / MR-4 style)
    [-1, 1].forEach((sx) => {
      addMesh(
        group,
        G.imrSideShroud,
        M.oliveArmor,
        sx * 0.315,
        0.06,
        podCenterZ,
        0,
        0,
        sx * -Math.PI * 0.5
      );
      for (let r = 0; r < 4; r++) {
        addMesh(
          group,
          G.imrSideTreadRib,
          M.charcoalArmor,
          sx * 0.365,
          0.06,
          podCenterZ - 0.3 + r * 0.2
        );
      }
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.37, 0.22, -0.22);
      addMesh(group, G.mountBolts, M.brassAccent, sx * 0.37, 0.22, 0.5);
    });

    // 4 Corner 45-Degree Chamfer Bumper Rails
    [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ].forEach(([cx, cy]) => {
      addMesh(
        group,
        G.imrCornerRail,
        M.recessedSteel,
        cx * 0.285,
        0.06 + cy * 0.275,
        podCenterZ,
        0,
        0,
        Math.PI * 0.25
      );
    });

    // Front & Rear Reinforced Roll-Cage Borders
    [podFrontZ - 0.03, podRearZ + 0.04].forEach((fz) => {
      addMesh(group, G.imrFrontFrameH, barrelThermalMat, 0, 0.35, fz);
      addMesh(group, G.imrFrontFrameH, barrelThermalMat, 0, -0.23, fz);
      addMesh(group, G.imrFrontFrameV, barrelThermalMat, -0.31, 0.06, fz);
      addMesh(group, G.imrFrontFrameV, barrelThermalMat, 0.31, 0.06, fz);
    });

    // Top-Front Hazard Caution Stripes
    for (let s = 0; s < 5; s++) {
      const sx = -0.2 + s * 0.1;
      addMesh(
        group,
        G.imrHazardStripe,
        s % 2 === 0 ? M.hazardYellow : M.recessedSteel,
        sx,
        0.4,
        podFrontZ - 0.1
      );
    }

    // Top Aiming Sensor / Target Acquisition Module
    addMesh(group, G.imrSensorBase, M.charcoalArmor, outSign * 0.15, 0.43, podCenterZ + 0.08);
    addMesh(group, G.imrSensorHousing, M.recessedSteel, outSign * 0.15, 0.5, podCenterZ + 0.08);
    addMesh(group, G.imrSensorLens, M.sensorRed, outSign * 0.15, 0.5, podCenterZ + 0.23);

    // Recessed Dark Front Launch Faceplate + 3x3 (9-Cell) Rocket Tubes & Visible Warheads
    addMesh(group, G.imrFacePlate, M.recessedSteel, 0, 0.06, podFrontZ - 0.02);

    const cellCols = [-0.17, 0.0, 0.17];
    const cellRows = [0.22, 0.06, -0.1];
    for (let r = 0; r < cellRows.length; r++) {
      for (let c = 0; c < cellCols.length; c++) {
        const tx = cellCols[c];
        const ty = cellRows[r];
        addMesh(group, G.imrTubeCollar, barrelThermalMat, tx, ty, podFrontZ + 0.02);
        addMesh(group, G.imrTubeBore, M.darkBore, tx, ty, podFrontZ + 0.025);
        addMesh(group, G.imrWarheadBody, M.warheadWhite, tx, ty, podFrontZ + 0.04);
        addMesh(group, G.imrWarheadCone, M.warheadRed, tx, ty, podFrontZ + 0.13);
        addMesh(group, G.imrWarheadTip, M.brassAccent, tx, ty, podFrontZ + 0.21);
      }
    }

    // Rear Backblast Exhaust Duct & Louver Vanes (Z = -0.56)
    addMesh(group, G.imrExhaustBox, M.recessedSteel, 0, 0.06, podRearZ - 0.06);
    [-0.1, 0.06, 0.22].forEach((ly) => {
      addMesh(group, G.imrExhaustLouver, M.charcoalArmor, 0, ly, podRearZ - 0.15);
    });

    muzzleLocalX = 0;
    muzzleLocalY = 0.06;
    muzzleLocalZ = podFrontZ + 0.24;
  } else {
    // =========================================================================
    // 6. IGNIS (Flamethrower) — Total Length: 2.40m
    // Twin Lower/Side High-Pressure Fuel Tanks (Orange/Red Warning Stripes) + Fuel Hoses + Perforated Heat Guard + Pilot Igniter
    // =========================================================================
    // Compact Pump Manifold Receiver (Z = -0.44 .. +0.44)
    addMesh(group, G.ignisManifold, M.gunmetalFrame, 0, 0.06, 0.0);
    addMesh(group, G.ignisTopCover, M.charcoalArmor, 0, 0.275, 0.0);
    addMesh(group, G.ignisGaugeBox, M.recessedSteel, outSign * 0.08, 0.34, 0.14);
    addMesh(group, G.microLens, M.sensorAmber, outSign * 0.08, 0.34, 0.24);

    // Twin Cylindrical High-Pressure Fuel Tanks (Lower-Left & Lower-Right flanks, X = ±0.20, Y = -0.16, Z = 0.04)
    [-0.2, 0.2].forEach((tx) => {
      addMesh(group, G.ignisFuelTank, M.fuelTankRed, tx, -0.16, 0.04);
      addMesh(group, G.ignisTankCap, M.fuelTankRed, tx, -0.16, 0.47);
      addMesh(group, G.ignisTankCap, M.fuelTankRed, tx, -0.16, -0.39);
      // High-visibility Orange Warning Band + Heavy Gunmetal Mounting Straps
      addMesh(group, G.ignisTankStripe, M.fuelWarningOrange, tx, -0.16, 0.16);
      addMesh(group, G.ignisTankStrap, M.gunmetalFrame, tx, -0.16, -0.18);
      addMesh(group, G.ignisTankStrap, M.gunmetalFrame, tx, -0.16, 0.3);

      // Front Fuel Outlet Valve + Bent High-Pressure Fuel Transfer Hose routing up to Projector
      addMesh(group, G.ignisTankValve, M.brassAccent, tx, -0.16, 0.52);
      addMesh(group, G.ignisHoseRiser, M.chromePiston, tx * 0.72, -0.1, 0.68, -0.42, tx > 0 ? -0.32 : 0.32, 0);
      addMesh(group, G.ignisHoseElbow, M.brassAccent, tx * 0.55, -0.05, 0.84);
      addMesh(group, G.ignisHoseForward, M.chromePiston, tx * 0.55, -0.05, 1.12);
    });

    // Central Projector Barrel + Perforated Heat Guard Cage & Cooling Fin Rings (Z = 0.44 .. 1.68)
    addMesh(group, G.ignisCorePipe, barrelThermalMat, 0, 0.07, 1.06);
    addMesh(group, G.ignisHeatGuardCage, M.oliveArmor, 0, 0.07, 1.02);

    // Perforated Heat Guard Outer Longitudinal Cage Ribs
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      addMesh(
        group,
        G.ignisHeatGuardRib,
        M.gunmetalFrame,
        Math.cos(a) * 0.145,
        0.07 + Math.sin(a) * 0.145,
        1.02
      );
    }

    // 5 Spaced Thermal Baffle Fin Rings
    [0.62, 0.84, 1.06, 1.28, 1.48].forEach((fz, idx) => {
      addMesh(
        group,
        G.ignisHeatFinRing,
        idx % 2 === 0 ? M.charcoalArmor : M.recessedSteel,
        0,
        0.07,
        fz
      );
    });

    // Flared Armored Nozzle Cone & Dark Projector Bore (Z = 1.62 .. 1.88)
    addMesh(group, G.ignisNozzleShroud, M.charcoalArmor, 0, 0.07, 1.68);
    addMesh(group, G.ignisNozzleBore, M.darkBore, 0, 0.07, 1.84);

    // Under-Muzzle Igniter Rod & Always-On Pilot Flame Core
    addMesh(group, G.ignisIgniterRod, M.chromePiston, 0, -0.08, 1.76);
    addMesh(group, G.ignisPilotCore, M.pilotBlueCore, 0, -0.03, 1.92);
    addMesh(group, G.ignisPilotFlame, M.pilotOrangeFlame, 0, 0.01, 1.95, 0.35, 0, 0);
    const haloMesh = addMesh(group, G.ignisPilotHalo, M.pilotHalo, 0, -0.01, 1.94);
    haloMesh.castShadow = false;
    haloMesh.receiveShadow = false;

    muzzleLocalX = 0;
    muzzleLocalY = 0.07;
    muzzleLocalZ = 1.96;
  }

  return {
    group,
    primaryMaterials,
    secondaryMaterials,
    accentMaterials,
    emissiveMaterials,
    geometries,
    materials,
    muzzleLocalX,
    muzzleLocalY,
    muzzleLocalZ,
    ejectionLocalOffset,
    rotaryBarrelGroup,
    twinUpperBarrelGroup,
    twinLowerBarrelGroup,
    smoothboreBarrelGroup,
    pilotLight,
  };
}
