/**
 * @file RepairStationManager.ts
 * @description [Phase 72] Industrial Mecha Field Repair Dock System (`RepairStationManager`):
 * 1. Spawns 6 symmetrical Field Repair Stations around the outer sectors (11, 1, 9, 3, 7, 5 o'clock)
 *    scaled relative to `mapSize` (`SCENE_CONFIG.ground.arenaSize = 300`).
 * 2. 3D Visuals (Industrial Mecha Repair Dock — No Hologram Pillar):
 *    - Heavy metallic octagonal Base Pad with industrial Yellow/Black Hazard Trim around the perimeter.
 *    - Central Floor Emblem rendered via high-contrast `THREE.CanvasTexture` featuring a Gear (톱니바퀴) & Wrench (스패너) symbol.
 *    - 4 Multi-Jointed Robotic Repair Arms (Base Pedestal + Lower Arm + Upper Arm + Welder/Sensor Nozzle)
 *      mounted symmetrically along the pad perimeter, leaning inward toward the center with subtle idle animation.
 *    - Emissive Status LEDs on the robotic arm joints, nozzle tips, and floor emblem rim (Green/Cyan when active,
 *      dim grey/amber standby when on cooldown).
 * 3. Hybrid Repair Mechanism (30% Instant + 20% Heal-over-Time) & Cooldown Animation:
 *    - Stepping within `triggerRadius` (`4.6m`) when `hp < maxHp` immediately restores 30% of `maxHp`
 *      and activates a continuous `Repairing` state on the Mech that restores an additional 20% of `maxHp` over 8.0 seconds.
 *    - During the 20~30s cooldown, the 4 robotic arms fold backward/outward into standby position, LEDs & floor emblem dim,
 *      and the minimap green marker is hidden until reactivation.
 */

import * as THREE from 'three';
import { SCENE_CONFIG } from '../config/SceneConfig';
import { CoreMech } from '../entities/CoreMech';
import { Enemy, TdmBot } from '../entities/enemies/Enemy';
import { ParticlePoolManager } from '../entities/effects/ParticlePoolManager';
import { disposeObject3D } from '../core/ObjectPool';

export interface RepairStationClockPosition {
  readonly id: string;
  readonly clockLabel: string;
  readonly x: number;
  readonly z: number;
}

export interface RoboticRepairArmRig {
  readonly mountGroup: THREE.Group;
  readonly turretSwivel: THREE.Group;
  readonly shoulderPivot: THREE.Group;
  readonly elbowPivot: THREE.Group;
  readonly wristPivot: THREE.Group;
  readonly phaseOffset: number;
}

export interface RepairStationEntity {
  readonly id: number;
  readonly clockLabel: string;
  x: number;
  z: number;
  readonly position: THREE.Vector3;
  readonly rootGroup: THREE.Group;
  readonly basePadGroup: THREE.Group;
  readonly armRigs: readonly RoboticRepairArmRig[];
  readonly ledMeshes: readonly THREE.Mesh[];
  readonly nozzleLedMeshes: readonly THREE.Mesh[];
  readonly emblemMesh: THREE.Mesh;
  isActive: boolean;
  cooldownTimer: number;
  pulsePhase: number;
  /** 1.0 = deployed inward (active), 0.0 = folded backward (cooldown standby) */
  deployBlend: number;
}

/**
 * [Phase 77 Requirement 2 — 필드 정비소 진영 스폰 기점 재배치 (TDM & 도미네이션 공통)]:
 * - 기업(Corporate) 스폰(-92, +92) 기준 전방 및 좌·우(상단·중앙·하단 라인 진입로 부근) 3곳 분포
 * - 용병(Mercenary) 스폰(+92, -92) 기준 기업 측과 완벽한 점대칭(-x, -z)으로 3곳 분포
 * - 중앙선 거점 A(-64, -64), B(0, 0), C(+64, +64) 및 스폰 앵커와 겹치지 않도록 배치
 */
export function getRepairStationCoordinates(
  mapSize = SCENE_CONFIG.ground.arenaSize
): readonly RepairStationClockPosition[] {
  const flankFar = Math.round(mapSize * 0.2867);  // 86 for mapSize=300
  const flankNear = Math.round(mapSize * 0.08);   // 24 for mapSize=300
  const frontMid = Math.round(mapSize * 0.1733);  // 52 for mapSize=300

  return [
    // Corporate (Blue, spawn SW [-92, +92]) 3 symmetrical approach docks: Top / Mid / Bottom entry lanes
    { id: 'station_corp_top', clockLabel: 'CORP_TOP', x: -flankFar, z: flankNear },
    { id: 'station_corp_mid', clockLabel: 'CORP_MID', x: -frontMid, z: frontMid },
    { id: 'station_corp_bot', clockLabel: 'CORP_BOT', x: -flankNear, z: flankFar },
    // Mercenary (Red, spawn NE [+92, -92]) 3 exact mirror approach docks: Top / Mid / Bottom entry lanes
    { id: 'station_merc_top', clockLabel: 'MERC_TOP', x: flankNear, z: -flankFar },
    { id: 'station_merc_mid', clockLabel: 'MERC_MID', x: frontMid, z: -frontMid },
    { id: 'station_merc_bot', clockLabel: 'MERC_BOT', x: flankFar, z: -flankNear },
  ];
}

export const REPAIR_STATION_TRIGGER_RADIUS = 4.6;
export const REPAIR_STATION_MIN_COOLDOWN_SEC = 20.0;
export const REPAIR_STATION_MAX_COOLDOWN_SEC = 30.0;

const _burstPos = new THREE.Vector3();

/**
 * Creates a crisp 512x512 procedural CanvasTexture depicting an industrial
 * Gear (톱니바퀴) + Wrench (스패너) floor emblem for the Field Repair Dock.
 */
function createGearAndWrenchEmblemTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const cx = 256;
  const cy = 256;

  ctx.clearRect(0, 0, 512, 512);

  // Dark metallic circular recessed plate background
  ctx.fillStyle = '#0b121c';
  ctx.beginPath();
  ctx.arc(cx, cy, 244, 0, Math.PI * 2);
  ctx.fill();

  // Outer industrial segmented technical ring
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cx, cy, 228, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 4;
  ctx.setLineDash([22, 14]);
  ctx.beginPath();
  ctx.arc(cx, cy, 206, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 1. Draw 12-Tooth Industrial Gear (톱니바퀴)
  const teethCount = 12;
  const outerToothR = 166;
  const innerRootR = 136;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#10b981';
  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 5;

  ctx.beginPath();
  for (let i = 0; i < teethCount; i++) {
    const a0 = (i / teethCount) * Math.PI * 2;
    const step = (Math.PI * 2) / teethCount;
    const a1 = a0 + step * 0.18;
    const a2 = a0 + step * 0.32;
    const a3 = a0 + step * 0.68;
    const a4 = a0 + step * 0.82;
    const a5 = a0 + step;

    if (i === 0) {
      ctx.moveTo(Math.cos(a0) * innerRootR, Math.sin(a0) * innerRootR);
    }
    ctx.lineTo(Math.cos(a1) * innerRootR, Math.sin(a1) * innerRootR);
    ctx.lineTo(Math.cos(a2) * outerToothR, Math.sin(a2) * outerToothR);
    ctx.lineTo(Math.cos(a3) * outerToothR, Math.sin(a3) * outerToothR);
    ctx.lineTo(Math.cos(a4) * innerRootR, Math.sin(a4) * innerRootR);
    ctx.lineTo(Math.cos(a5) * innerRootR, Math.sin(a5) * innerRootR);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner Gear Hub Cutout
  ctx.fillStyle = '#0b121c';
  ctx.beginPath();
  ctx.arc(0, 0, 98, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 5;
  ctx.stroke();

  // 2. Draw Bold Double-Ended Spanner / Wrench (스패너) rotated at -45 deg
  ctx.rotate(-Math.PI / 4);

  ctx.fillStyle = '#e2f8f0';
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 6;

  // Wrench central shaft
  ctx.beginPath();
  ctx.roundRect(-22, -96, 44, 192, 10);
  ctx.fill();
  ctx.stroke();

  // Grip grooves on shaft
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-10, -52, 20, 104);

  // Top Open-Jaw Wrench Head
  ctx.fillStyle = '#e2f8f0';
  ctx.beginPath();
  ctx.arc(0, -108, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Top U-shaped Wrench Jaw Cutout
  ctx.fillStyle = '#0b121c';
  ctx.beginPath();
  ctx.roundRect(-22, -162, 44, 58, 8);
  ctx.fill();

  // Bottom Open-Jaw Wrench Head
  ctx.fillStyle = '#e2f8f0';
  ctx.beginPath();
  ctx.arc(0, 108, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Bottom U-shaped Wrench Jaw Cutout
  ctx.fillStyle = '#0b121c';
  ctx.beginPath();
  ctx.roundRect(-22, 104, 44, 58, 8);
  ctx.fill();

  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Creates a procedural Yellow/Black diagonal hazard stripe CanvasTexture for the base pad border.
 */
function createHazardStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = '#eab308';
  const stripeW = 32;
  for (let x = -64; x < 320; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + stripeW, 64);
    ctx.lineTo(x + stripeW + 32, 0);
    ctx.lineTo(x + 32, 0);
    ctx.closePath();
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export class RepairStationManager {
  public readonly group = new THREE.Group();
  public readonly stations: RepairStationEntity[] = [];
  public readonly mapSize: number;
  public readonly triggerRadius = REPAIR_STATION_TRIGGER_RADIUS;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private activeLedMat!: THREE.MeshStandardMaterial;
  private activeNozzleLedMat!: THREE.MeshStandardMaterial;
  private activeEmblemMat!: THREE.MeshStandardMaterial;
  private standbyLedMat!: THREE.MeshStandardMaterial;
  private standbyNozzleLedMat!: THREE.MeshStandardMaterial;
  private standbyEmblemMat!: THREE.MeshStandardMaterial;
  private globalPulseTime = 0;

  constructor(
    scene: THREE.Scene,
    mapSize = SCENE_CONFIG.ground.arenaSize
  ) {
    this.mapSize = mapSize;
    this.group.name = 'FieldRepairStationsLayer';
    scene.add(this.group);

    this.buildStations();
  }

  private buildStations(): void {
    this.clearStations();

    const coords = getRepairStationCoordinates(this.mapSize);

    // 1. Procedural Textures (Gear+Wrench Emblem & Yellow/Black Hazard Trim)
    const emblemTexture = createGearAndWrenchEmblemTexture();
    const hazardTexture = createHazardStripeTexture();
    this.textures.push(emblemTexture, hazardTexture);

    // 2. Shared Base Pad Geometries (Octagonal Industrial Dock Platform)
    const outerOctagonGeo = new THREE.CylinderGeometry(4.6, 4.95, 0.28, 8);
    outerOctagonGeo.rotateY(Math.PI / 8);
    outerOctagonGeo.translate(0, 0.14, 0);

    const innerOctagonDeckGeo = new THREE.CylinderGeometry(3.75, 3.9, 0.34, 8);
    innerOctagonDeckGeo.rotateY(Math.PI / 8);
    innerOctagonDeckGeo.translate(0, 0.17, 0);

    // 8 Perimeter Hazard Curb Blocks along the octagon edges
    const hazardCurbGeo = new THREE.BoxGeometry(3.15, 0.32, 0.38);
    hazardCurbGeo.translate(0, 0.17, 0);

    // Central Floor Emblem Disc & LED Status Border Ring
    const emblemDiscGeo = new THREE.CircleGeometry(2.35, 32);
    emblemDiscGeo.rotateX(-Math.PI / 2);
    emblemDiscGeo.translate(0, 0.355, 0);

    const outerLedRingGeo = new THREE.RingGeometry(2.38, 2.62, 32);
    outerLedRingGeo.rotateX(-Math.PI / 2);
    outerLedRingGeo.translate(0, 0.356, 0);

    const outerTrackRingGeo = new THREE.RingGeometry(3.25, 3.38, 8);
    outerTrackRingGeo.rotateX(-Math.PI / 2);
    outerTrackRingGeo.rotateY(Math.PI / 8);
    outerTrackRingGeo.translate(0, 0.352, 0);

    // 3. Shared Multi-Jointed Robotic Repair Arm Geometries
    // (a) Base Pedestal & Turret Housing
    const armPedestalGeo = new THREE.CylinderGeometry(0.54, 0.68, 0.48, 8);
    armPedestalGeo.translate(0, 0.24, 0);
    const armTurretBoxGeo = new THREE.BoxGeometry(0.68, 0.44, 0.74);
    armTurretBoxGeo.translate(0, 0.62, 0);
    const shoulderJointPinGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.82, 12);
    shoulderJointPinGeo.rotateZ(Math.PI / 2);

    // (b) Lower Arm Boom + Hydraulic Strut
    const lowerArmBoomGeo = new THREE.BoxGeometry(0.36, 1.55, 0.42);
    lowerArmBoomGeo.translate(0, 0.775, 0);
    const hydraulicPistonGeo = new THREE.CylinderGeometry(0.11, 0.14, 1.25, 8);
    hydraulicPistonGeo.translate(0, 0.68, -0.28);
    const elbowJointPinGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.72, 12);
    elbowJointPinGeo.rotateZ(Math.PI / 2);

    // (c) Upper Forearm Boom
    const upperArmBoomGeo = new THREE.BoxGeometry(0.28, 1.32, 0.32);
    upperArmBoomGeo.translate(0, 0.66, 0);
    const upperSideRailGeo = new THREE.BoxGeometry(0.44, 0.92, 0.16);
    upperSideRailGeo.translate(0, 0.58, 0.08);
    const wristJointLedGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.52, 10);
    wristJointLedGeo.rotateZ(Math.PI / 2);

    // (d) End Effector: Welder / Optical Sensor Nozzle & Clamp Jaws
    const nozzleHeadBoxGeo = new THREE.BoxGeometry(0.34, 0.32, 0.46);
    nozzleHeadBoxGeo.translate(0, 0.16, 0.08);
    const welderTorchGeo = new THREE.CylinderGeometry(0.05, 0.12, 0.52, 8);
    welderTorchGeo.translate(0, 0.46, 0.12);
    const welderTipBeadGeo = new THREE.SphereGeometry(0.09, 10, 8);
    welderTipBeadGeo.translate(0, 0.74, 0.12);
    const clampJawGeo = new THREE.BoxGeometry(0.08, 0.34, 0.14);

    this.geometries.push(
      outerOctagonGeo,
      innerOctagonDeckGeo,
      hazardCurbGeo,
      emblemDiscGeo,
      outerLedRingGeo,
      outerTrackRingGeo,
      armPedestalGeo,
      armTurretBoxGeo,
      shoulderJointPinGeo,
      lowerArmBoomGeo,
      hydraulicPistonGeo,
      elbowJointPinGeo,
      upperArmBoomGeo,
      upperSideRailGeo,
      wristJointLedGeo,
      nozzleHeadBoxGeo,
      welderTorchGeo,
      welderTipBeadGeo,
      clampJawGeo
    );

    // 4. [Phase 73 Requirement 2] Shared PBR Metallic & Status Materials across all 6 Repair Stations
    const outerPadMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.62,
      metalness: 0.78,
    });
    const innerDeckMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.48,
      metalness: 0.85,
    });
    const hazardCurbMat = new THREE.MeshStandardMaterial({
      map: hazardTexture,
      roughness: 0.52,
      metalness: 0.45,
    });
    const armHeavySteelMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.46,
      metalness: 0.82,
    });
    const armIndustrialYellowMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.42,
      metalness: 0.65,
    });
    const armDarkAlloyMat = new THREE.MeshStandardMaterial({
      color: 0x1e242d,
      roughness: 0.55,
      metalness: 0.78,
    });

    // Shared Active State Status Materials (Green/Cyan Emissive LEDs & Illuminated Floor Emblem)
    this.activeLedMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x00ff88,
      emissiveIntensity: 2.2,
      roughness: 0.25,
      metalness: 0.4,
    });
    this.activeNozzleLedMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x00ffff,
      emissiveIntensity: 2.8,
      roughness: 0.2,
      metalness: 0.3,
    });
    this.activeEmblemMat = new THREE.MeshStandardMaterial({
      map: emblemTexture,
      emissive: 0x10b981,
      emissiveMap: emblemTexture,
      emissiveIntensity: 0.95,
      roughness: 0.38,
      metalness: 0.55,
    });

    // Shared Cooldown Standby Status Materials (Dim Slate-Grey Floor Emblem & Standby Amber-Grey LEDs)
    this.standbyLedMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      emissive: 0xd97706,
      emissiveIntensity: 0.22,
      roughness: 0.4,
      metalness: 0.4,
    });
    this.standbyNozzleLedMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x1e293b,
      emissiveIntensity: 0.1,
      roughness: 0.4,
      metalness: 0.3,
    });
    this.standbyEmblemMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      map: emblemTexture,
      emissive: 0x0f172a,
      emissiveMap: emblemTexture,
      emissiveIntensity: 0.12,
      roughness: 0.5,
      metalness: 0.5,
    });

    this.materials.push(
      outerPadMat,
      innerDeckMat,
      hazardCurbMat,
      armHeavySteelMat,
      armIndustrialYellowMat,
      armDarkAlloyMat,
      this.activeLedMat,
      this.activeNozzleLedMat,
      this.activeEmblemMat,
      this.standbyLedMat,
      this.standbyNozzleLedMat,
      this.standbyEmblemMat
    );

    coords.forEach((coord, idx) => {
      const rootGroup = new THREE.Group();
      rootGroup.name = `RepairStation_${coord.clockLabel}_${idx}`;
      rootGroup.position.set(coord.x, 0, coord.z);

      const ledMeshes: THREE.Mesh[] = [];
      const nozzleLedMeshes: THREE.Mesh[] = [];

      // 1. Industrial Octagonal Base Pad + Hazard Trim + Floor Gear/Wrench Emblem
      const basePadGroup = new THREE.Group();
      basePadGroup.name = 'RepairBasePad';

      const outerPadMesh = new THREE.Mesh(outerOctagonGeo, outerPadMat);
      outerPadMesh.receiveShadow = true;
      basePadGroup.add(outerPadMesh);

      const innerDeckMesh = new THREE.Mesh(innerOctagonDeckGeo, innerDeckMat);
      innerDeckMesh.receiveShadow = true;
      basePadGroup.add(innerDeckMesh);

      // 8 Yellow/Black Hazard Warning Curbs around the octagon sides
      for (let side = 0; side < 8; side++) {
        const angle = (side * Math.PI) / 4;
        const curbMesh = new THREE.Mesh(hazardCurbGeo, hazardCurbMat);
        const radius = 4.22;
        curbMesh.position.set(
          Math.sin(angle) * radius,
          0,
          Math.cos(angle) * radius
        );
        curbMesh.rotation.y = angle;
        curbMesh.castShadow = true;
        curbMesh.receiveShadow = true;
        basePadGroup.add(curbMesh);
      }

      // Central Gear & Wrench Floor Emblem + Emissive Status LED Rings
      const emblemMesh = new THREE.Mesh(emblemDiscGeo, this.activeEmblemMat);
      emblemMesh.receiveShadow = true;
      basePadGroup.add(emblemMesh);

      const outerLedRingMesh = new THREE.Mesh(
        outerLedRingGeo,
        this.activeLedMat
      );
      basePadGroup.add(outerLedRingMesh);
      ledMeshes.push(outerLedRingMesh);

      const outerTrackRingMesh = new THREE.Mesh(
        outerTrackRingGeo,
        this.activeLedMat
      );
      basePadGroup.add(outerTrackRingMesh);
      ledMeshes.push(outerTrackRingMesh);

      rootGroup.add(basePadGroup);

      // 2. Build 4 Symmetrical Multi-Jointed Robotic Repair Arms around the Pad Perimeter
      const armRigs: RoboticRepairArmRig[] = [];
      const armRadius = 4.08;
      for (let a = 0; a < 4; a++) {
        const mountAngle = (a * Math.PI) / 2 + Math.PI / 4;
        const mountGroup = new THREE.Group();
        mountGroup.name = `RoboticRepairArm_${a}`;
        mountGroup.position.set(
          Math.sin(mountAngle) * armRadius,
          0.18,
          Math.cos(mountAngle) * armRadius
        );
        // Orient arm local +Z to face directly inward toward the pad center (0, 0, 0)
        mountGroup.rotation.y = mountAngle + Math.PI;

        const pedestalMesh = new THREE.Mesh(armPedestalGeo, armDarkAlloyMat);
        pedestalMesh.castShadow = true;
        pedestalMesh.receiveShadow = true;
        mountGroup.add(pedestalMesh);

        const turretSwivel = new THREE.Group();
        const turretBoxMesh = new THREE.Mesh(armTurretBoxGeo, armHeavySteelMat);
        turretBoxMesh.castShadow = true;
        turretSwivel.add(turretBoxMesh);
        mountGroup.add(turretSwivel);

        // Shoulder Pivot (at Y = 0.76m above pad)
        const shoulderPivot = new THREE.Group();
        shoulderPivot.position.set(0, 0.76, 0);

        const shoulderLedMesh = new THREE.Mesh(
          shoulderJointPinGeo,
          this.activeLedMat
        );
        shoulderPivot.add(shoulderLedMesh);
        ledMeshes.push(shoulderLedMesh);

        const lowerBoomMesh = new THREE.Mesh(
          lowerArmBoomGeo,
          armIndustrialYellowMat
        );
        lowerBoomMesh.castShadow = true;
        shoulderPivot.add(lowerBoomMesh);

        const pistonMesh = new THREE.Mesh(hydraulicPistonGeo, armDarkAlloyMat);
        shoulderPivot.add(pistonMesh);

        // Elbow Pivot (at top of Lower Arm Y = 1.52m)
        const elbowPivot = new THREE.Group();
        elbowPivot.position.set(0, 1.52, 0);

        const elbowLedMesh = new THREE.Mesh(
          elbowJointPinGeo,
          this.activeLedMat
        );
        elbowPivot.add(elbowLedMesh);
        ledMeshes.push(elbowLedMesh);

        const upperBoomMesh = new THREE.Mesh(upperArmBoomGeo, armHeavySteelMat);
        upperBoomMesh.castShadow = true;
        elbowPivot.add(upperBoomMesh);

        const upperRailMesh = new THREE.Mesh(
          upperSideRailGeo,
          armIndustrialYellowMat
        );
        elbowPivot.add(upperRailMesh);

        // Wrist Pivot (at top of Upper Arm Y = 1.30m) — Welder & Optical Sensor Nozzle
        const wristPivot = new THREE.Group();
        wristPivot.position.set(0, 1.3, 0);

        const wristLedMesh = new THREE.Mesh(
          wristJointLedGeo,
          this.activeLedMat
        );
        wristPivot.add(wristLedMesh);
        ledMeshes.push(wristLedMesh);

        const nozzleHeadMesh = new THREE.Mesh(
          nozzleHeadBoxGeo,
          armDarkAlloyMat
        );
        wristPivot.add(nozzleHeadMesh);

        const torchMesh = new THREE.Mesh(welderTorchGeo, armHeavySteelMat);
        wristPivot.add(torchMesh);

        const tipBeadMesh = new THREE.Mesh(
          welderTipBeadGeo,
          this.activeNozzleLedMat
        );
        wristPivot.add(tipBeadMesh);
        nozzleLedMeshes.push(tipBeadMesh);

        const leftJawMesh = new THREE.Mesh(clampJawGeo, armHeavySteelMat);
        leftJawMesh.position.set(-0.18, 0.34, 0.12);
        leftJawMesh.rotation.z = -0.18;
        const rightJawMesh = new THREE.Mesh(clampJawGeo, armHeavySteelMat);
        rightJawMesh.position.set(0.18, 0.34, 0.12);
        rightJawMesh.rotation.z = 0.18;
        wristPivot.add(leftJawMesh, rightJawMesh);

        elbowPivot.add(wristPivot);
        shoulderPivot.add(elbowPivot);
        turretSwivel.add(shoulderPivot);
        rootGroup.add(mountGroup);

        // Set initial active deployed inward pose
        shoulderPivot.rotation.x = 0.32;
        elbowPivot.rotation.x = 0.88;
        wristPivot.rotation.x = 0.36;

        armRigs.push({
          mountGroup,
          turretSwivel,
          shoulderPivot,
          elbowPivot,
          wristPivot,
          phaseOffset: a * (Math.PI * 0.5),
        });
      }

      this.group.add(rootGroup);

      this.stations.push({
        id: idx,
        clockLabel: coord.clockLabel,
        x: coord.x,
        z: coord.z,
        position: new THREE.Vector3(coord.x, 0, coord.z),
        rootGroup,
        basePadGroup,
        armRigs,
        ledMeshes,
        nozzleLedMeshes,
        emblemMesh,
        isActive: true,
        cooldownTimer: 0,
        pulsePhase: idx * 1.1,
        deployBlend: 1.0,
      });
    });
  }

  private applyStationVisualStatus(
    st: RepairStationEntity,
    active: boolean
  ): void {
    const ledMat = active ? this.activeLedMat : this.standbyLedMat;
    const nozzleMat = active
      ? this.activeNozzleLedMat
      : this.standbyNozzleLedMat;
    const emblemMat = active ? this.activeEmblemMat : this.standbyEmblemMat;

    for (let i = 0; i < st.ledMeshes.length; i++) {
      st.ledMeshes[i].material = ledMat;
    }
    for (let i = 0; i < st.nozzleLedMeshes.length; i++) {
      st.nozzleLedMeshes[i].material = nozzleMat;
    }
    st.emblemMesh.material = emblemMat;
  }

  /**
   * Resets all 6 Field Repair Stations to active status (used on match start / reset).
   */
  public resetAll(): void {
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      st.isActive = true;
      st.cooldownTimer = 0;
      st.deployBlend = 1.0;
      this.applyStationVisualStatus(st, true);
    }
  }

  /**
   * Offsets the center-lane repair pads laterally (±8.5m perpendicular to the Command Base
   * forward axis) exclusively for Domination: Assault so 2x3 launching squads never snag on them.
   */
  public applyAssaultLaunchCorridorOffset(lateralOffset = 8.5): void {
    const sq = Math.SQRT1_2;
    const baseCoords = getRepairStationCoordinates(this.mapSize);
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      const base = baseCoords[i];
      if (!base) continue;

      let nx = base.x;
      let nz = base.z;
      if (st.clockLabel === 'CORP_MID') {
        // Corporate forward is (+sq, -sq); lateral right perpendicular is (+sq, +sq)
        nx = base.x + sq * lateralOffset;
        nz = base.z + sq * lateralOffset;
      } else if (st.clockLabel === 'MERC_MID') {
        // Mercenary forward is (-sq, +sq); symmetrical lateral perpendicular is (-sq, -sq)
        nx = base.x - sq * lateralOffset;
        nz = base.z - sq * lateralOffset;
      }
      st.x = nx;
      st.z = nz;
      st.position.set(nx, 0, nz);
      st.rootGroup.position.set(nx, 0, nz);
    }
  }

  /**
   * [Phase 72 Requirement 3] Returns the nearest currently active (`isActive === true`) Repair Station
   * for a low-HP TDM Bot (`hp <= maxHp * 0.3`).
   */
  public findNearestActiveStation(
    worldX: number,
    worldZ: number
  ): RepairStationEntity | null {
    let bestStation: RepairStationEntity | null = null;
    let bestDistSq = Infinity;

    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      if (!st.isActive) continue;
      const dx = st.x - worldX;
      const dz = st.z - worldZ;
      const distSq = dx * dx + dz * dz;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestStation = st;
      }
    }

    return bestStation;
  }

  /**
   * [Phase 72 Requirement 1 & 2] Updates station cooldowns, robotic repair arm animations
   * (inward idle servo scanning when active vs folded outward standby when on cooldown),
   * and evaluates proximity collision (`<= 4.6m`) for both Player Mech and TDM Bots (`TdmBot`).
   */
  public update(
    dt: number,
    playerMech: CoreMech,
    enemies: readonly Enemy[],
    particles?: ParticlePoolManager
  ): void {
    const triggerRadiusSq = this.triggerRadius * this.triggerRadius;

    // Pulse shared active LED emissive intensity once per frame
    this.globalPulseTime += dt * 3.3;
    const ledPulse = 2.0 + Math.sin(this.globalPulseTime) * 0.45;
    this.activeLedMat.emissiveIntensity = ledPulse;
    this.activeNozzleLedMat.emissiveIntensity = ledPulse + 0.65;

    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];

      // 1. Tick cooldown timer if inactive
      if (!st.isActive) {
        st.cooldownTimer -= dt;
        if (st.cooldownTimer <= 0) {
          st.cooldownTimer = 0;
          st.isActive = true;
          this.applyStationVisualStatus(st, true);
        }
      } else {
        st.pulsePhase += dt * 2.2;
      }

      // 2. Animate Multi-Jointed Robotic Repair Arms:
      //    - Active (`deployBlend -> 1.0`): Arms reach inward toward pad center with subtle servo scanning motion
      //    - Cooldown (`deployBlend -> 0.0`): Arms fold backward/outward away from pad center and lock still
      const targetBlend = st.isActive ? 1.0 : 0.0;
      const blendLerp = 1 - Math.exp(-5.5 * dt);
      st.deployBlend = THREE.MathUtils.lerp(
        st.deployBlend,
        targetBlend,
        blendLerp
      );

      for (let a = 0; a < st.armRigs.length; a++) {
        const arm = st.armRigs[a];
        const phase = st.pulsePhase + arm.phaseOffset;
        const idleWave = st.isActive ? Math.sin(phase) : 0;
        const idleScanYaw = st.isActive ? Math.cos(phase * 0.75) * 0.14 : 0;

        // Folded backward angles vs Deployed inward angles
        const foldedShoulderX = -0.58;
        const activeShoulderX = 0.34 + idleWave * 0.08;

        const foldedElbowX = -0.82;
        const activeElbowX = 0.86 - idleWave * 0.11;

        const foldedWristX = -0.35;
        const activeWristX = 0.38 + Math.sin(phase * 1.6) * 0.12;

        arm.turretSwivel.rotation.y = idleScanYaw * st.deployBlend;
        arm.shoulderPivot.rotation.x = THREE.MathUtils.lerp(
          foldedShoulderX,
          activeShoulderX,
          st.deployBlend
        );
        arm.elbowPivot.rotation.x = THREE.MathUtils.lerp(
          foldedElbowX,
          activeElbowX,
          st.deployBlend
        );
        arm.wristPivot.rotation.x = THREE.MathUtils.lerp(
          foldedWristX,
          activeWristX,
          st.deployBlend
        );
      }

      if (!st.isActive) {
        continue;
      }

      // 3. Check if Player Mech steps onto the active Repair Station platform
      if (
        playerMech.hp > 0 &&
        playerMech.rootGroup.visible &&
        playerMech.hp < playerMech.maxHp
      ) {
        const dx = playerMech.rootGroup.position.x - st.x;
        const dz = playerMech.rootGroup.position.z - st.z;
        if (dx * dx + dz * dz <= triggerRadiusSq) {
          this.consumeStationAndTriggerRepair(st, playerMech, particles);
          continue;
        }
      }

      // 5. Check if any TDM Bot (`TdmBot`) steps onto the active Repair Station platform
      for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
        const unit = enemies[eIdx];
        if (unit.isDead) continue;
        if (unit instanceof TdmBot) {
          const botMech = unit.botMech;
          if (botMech.hp > 0 && botMech.hp < botMech.maxHp) {
            const dx = unit.mesh.position.x - st.x;
            const dz = unit.mesh.position.z - st.z;
            if (dx * dx + dz * dz <= triggerRadiusSq) {
              this.consumeStationAndTriggerRepair(st, botMech, particles);
              unit.hp = botMech.hp;
              unit.maxHp = botMech.maxHp;
              break;
            }
          }
        }
      }
    }
  }

  private consumeStationAndTriggerRepair(
    station: RepairStationEntity,
    targetMech: CoreMech,
    particles?: ParticlePoolManager
  ): void {
    // Trigger 30% Instant Emergency Repair + 20% Continuous Repair (HoT over 8.0s)
    targetMech.triggerRepairStationHeal(0.3, 0.2, 8.0);

    // Deactivate Station: fold robotic arms outward, dim LEDs & floor emblem, hide minimap dot, and start 20~30s cooldown
    station.isActive = false;
    station.cooldownTimer =
      REPAIR_STATION_MIN_COOLDOWN_SEC +
      Math.random() *
        (REPAIR_STATION_MAX_COOLDOWN_SEC - REPAIR_STATION_MIN_COOLDOWN_SEC);

    this.applyStationVisualStatus(station, false);

    if (particles) {
      _burstPos.set(station.x, 1.5, station.z);
      particles.spawnImpactBurst(_burstPos, 0x10b981, 6, 2.1);
    }
  }

  public clearStations(): void {
    disposeObject3D(this.group);
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
    this.stations.length = 0;
  }

  public dispose(): void {
    this.clearStations();
    this.group.removeFromParent();
  }
}
