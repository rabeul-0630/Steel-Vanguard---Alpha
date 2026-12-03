/**
 * @file DominationManager.ts
 * @description [Phase 77] PvP Domination (거점 점령전) Control Point Manager:
 * - Places 3 symmetrical capture zones A (Top), B (Center), C (Bottom) along the
 *   battlefield centerline (`x = z`) equidistant from Corporate (-92, 92) and Mercenary (92, -92) spawns.
 * - Renders 3D tactical capture pads: 8.5m outer ring, 24-segment radial progress gauge,
 *   central beacon spire with rotating radar halo, ground & elevated A/B/C markers,
 *   and heavy Lockdown containment rings.
 * - Executes capture/neutralization/contested logic (5s solo capture, multi-unit boost),
 *   immediate +1 capture bonus, 12s holding score tick (+1 per owned zone),
 *   and second-half Outer Sector Lockdown (at 5:00 elapsed OR either team >= 30 pts),
 *   locking A for Corporate (Blue) and C for Mercenary (Red) to force an all-out clash at B.
 */

import * as THREE from 'three';
import { SCENE_CONFIG, TeamId } from '../config/SceneConfig';
import { CoreMech } from '../entities/CoreMech';
import { Enemy } from '../entities/enemies/Enemy';
import { ParticlePoolManager } from '../entities/effects/ParticlePoolManager';
import { disposeObject3D } from '../core/ObjectPool';

export type DominationZoneId = 'A' | 'B' | 'C';
export type DominationOwner = 'neutral' | 'blue' | 'red';

export const DOMINATION_TARGET_SCORE = 60;
export const DOMINATION_CAPTURE_RADIUS = 8.5;
export const DOMINATION_CAPTURE_BASE_RATE = 20.0; // 100 / 20 = 5.0 seconds solo capture
export const DOMINATION_NEUTRALIZE_BASE_RATE = 25.0; // 4.0 seconds solo neutralization
export const DOMINATION_SCORE_TICK_INTERVAL = 12.0; // +1 point per owned zone every 12 seconds
export const DOMINATION_LOCKDOWN_ELAPSED_SEC = 300.0; // 5 minutes into 10-minute match
export const DOMINATION_LOCKDOWN_SCORE_THRESHOLD = 30; // Halfway to 60 target score
export const DOMINATION_LOCKDOWN_BANNER_DURATION = 4.0;

const PROGRESS_SEGMENTS = 24;

export interface DominationZoneCoordinate {
  readonly id: DominationZoneId;
  readonly x: number;
  readonly z: number;
}

export interface DominationZoneSnapshot {
  readonly id: DominationZoneId;
  readonly x: number;
  readonly z: number;
  readonly owner: DominationOwner;
  /** Signed capture progress in [-100, +100]: +100 = Blue (Corporate), -100 = Red (Mercenary), 0 = Neutral */
  readonly progress: number;
  readonly isContested: boolean;
  readonly isLocked: boolean;
  readonly capturingTeam: TeamId | null;
}

export interface DominationZoneEntity {
  readonly id: DominationZoneId;
  readonly x: number;
  readonly z: number;
  readonly position: THREE.Vector3;
  readonly rootGroup: THREE.Group;
  readonly outerRingMesh: THREE.Mesh;
  readonly floorFillMesh: THREE.Mesh;
  readonly beaconCoreMesh: THREE.Mesh;
  readonly beaconHaloGroup: THREE.Group;
  readonly beaconHaloMesh: THREE.Mesh;
  readonly progressSegmentMeshes: readonly THREE.Mesh[];
  readonly lockdownRingGroup: THREE.Group;
  readonly groundLabelMesh: THREE.Mesh;
  readonly markerSprite: THREE.Sprite;
  readonly outerRingMat: THREE.MeshStandardMaterial;
  readonly floorFillMat: THREE.MeshBasicMaterial;
  readonly beaconCoreMat: THREE.MeshStandardMaterial;
  readonly groundLabelMat: THREE.MeshBasicMaterial;
  readonly spriteMat: THREE.SpriteMaterial;
  readonly spriteUnlockedTexture: THREE.CanvasTexture;
  readonly spriteLockedBlueTexture: THREE.CanvasTexture;
  readonly spriteLockedRedTexture: THREE.CanvasTexture;
  owner: DominationOwner;
  progress: number;
  isContested: boolean;
  isLocked: boolean;
  capturingTeam: TeamId | null;
  blueCountInZone: number;
  redCountInZone: number;
}

export interface DominationScoreCallbacks {
  onZoneCaptured?: (
    zoneId: DominationZoneId,
    team: TeamId,
    capturerCallsigns: readonly string[]
  ) => void;
  onHoldingScoreTick?: (bluePoints: number, redPoints: number) => void;
  onLockdownTriggered?: () => void;
}

/**
 * Computes the 3 symmetrical Domination capture zone coordinates along the
 * battlefield centerline (`x = z`), equidistant from Corporate (-92, +92) and Mercenary (+92, -92):
 * - A (Top): (-64, -64)
 * - B (Center): (0, 0)
 * - C (Bottom): (+64, +64)
 */
export function getDominationZoneCoordinates(
  mapSize = SCENE_CONFIG.ground.arenaSize
): readonly DominationZoneCoordinate[] {
  const offset = Math.round(mapSize * 0.2133); // 64 for mapSize=300
  return [
    { id: 'A', x: -offset, z: -offset },
    { id: 'B', x: 0, z: 0 },
    { id: 'C', x: offset, z: offset },
  ];
}

// Color constants matching Phase 77 visual specification
const COLOR_NEUTRAL = new THREE.Color(0xcbd5e1);
const COLOR_BLUE = new THREE.Color(0x38bdf8);
const COLOR_RED = new THREE.Color(0xef4444);
const COLOR_CONTESTED = new THREE.Color(0xfacc15);
const COLOR_LOCKED_BLUE = new THREE.Color(0x1d4ed8);
const COLOR_LOCKED_RED = new THREE.Color(0x991b1b);

const _burstPos = new THREE.Vector3();
// [Phase 87 Requirement 1 & 4] Pre-allocated scratch array for zone capture attribution (zero GC)
const _capturerCallsigns: string[] = [];

function createGroundLetterTexture(letter: DominationZoneId): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 256, 256);

  // Subtle octagonal/circular tactical ring stencil
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.beginPath();
  ctx.arc(128, 128, 102, 0, Math.PI * 2);
  ctx.fill();

  // Bold stencil letter rotated -45deg to face the isometric camera cleanly
  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(Math.PI / 4);
  ctx.font = '900 132px "Orbitron", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(letter, 0, 8);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFloatingBadgeTexture(
  letter: DominationZoneId,
  lockedMode: 'none' | 'blue' | 'red'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 256, 256);

  const cx = 128;
  const cy = 128;

  // Tactical diamond badge frame
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, 22);
  ctx.lineTo(234, cy);
  ctx.lineTo(cx, 234);
  ctx.lineTo(22, cy);
  ctx.closePath();

  if (lockedMode === 'blue') {
    ctx.fillStyle = 'rgba(15, 32, 68, 0.92)';
    ctx.strokeStyle = '#60a5fa';
  } else if (lockedMode === 'red') {
    ctx.fillStyle = 'rgba(69, 15, 24, 0.92)';
    ctx.strokeStyle = '#f87171';
  } else {
    ctx.fillStyle = 'rgba(8, 15, 28, 0.88)';
    ctx.strokeStyle = '#ffffff';
  }
  ctx.lineWidth = 10;
  ctx.fill();
  ctx.stroke();

  // Inner subtle rim
  ctx.beginPath();
  ctx.moveTo(cx, 40);
  ctx.lineTo(216, cy);
  ctx.lineTo(cx, 216);
  ctx.lineTo(40, cy);
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Bold Sector Letter
  ctx.font = '900 104px "Orbitron", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(letter, cx, lockedMode === 'none' ? cy + 4 : cy - 10);

  // Lock emblem bar at bottom of diamond when locked
  if (lockedMode !== 'none') {
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 6;
    // Padlock shackle
    ctx.beginPath();
    ctx.arc(cx, 178, 11, Math.PI, 0);
    ctx.stroke();
    // Padlock body
    ctx.fillRect(cx - 16, 178, 32, 22);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class DominationManager {
  public readonly group = new THREE.Group();
  public readonly zones: DominationZoneEntity[] = [];
  /** [Phase 87 Requirement 4] Pre-allocated telemetry snapshot array updated in-place (zero per-frame allocations) */
  private readonly cachedZoneSnapshots: {
    -readonly [K in keyof DominationZoneSnapshot]: DominationZoneSnapshot[K];
  }[] = [];
  public readonly mapSize: number;
  public readonly captureRadius = DOMINATION_CAPTURE_RADIUS;

  public isLockdownActive = false;
  public lockdownBannerTimer = 0;

  private scoreTickTimer = 0;
  private pulseClock = 0;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private sharedProgressInactiveMat!: THREE.MeshBasicMaterial;
  private sharedProgressBlueMat!: THREE.MeshBasicMaterial;
  private sharedProgressRedMat!: THREE.MeshBasicMaterial;
  private sharedProgressContestedMat!: THREE.MeshBasicMaterial;
  private sharedProgressLockedBlueMat!: THREE.MeshBasicMaterial;
  private sharedProgressLockedRedMat!: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, mapSize = SCENE_CONFIG.ground.arenaSize) {
    this.mapSize = mapSize;
    this.group.name = 'DominationControlPointsLayer';
    this.group.visible = false;
    scene.add(this.group);

    this.buildZones();
  }

  private buildZones(): void {
    this.clearZones();

    const coords = getDominationZoneCoordinates(this.mapSize);
    const R = this.captureRadius; // 8.5m

    // Shared structural geometries
    const outerRingGeo = new THREE.RingGeometry(R - 0.38, R + 0.08, 48);
    outerRingGeo.rotateX(-Math.PI / 2);
    outerRingGeo.translate(0, 0.08, 0);

    const floorFillGeo = new THREE.CircleGeometry(R - 0.38, 48);
    floorFillGeo.rotateX(-Math.PI / 2);
    floorFillGeo.translate(0, 0.05, 0);

    const tickGeo = new THREE.BoxGeometry(0.32, 0.14, 1.05);
    tickGeo.translate(0, 0.1, 0);

    // Central Beacon Plinth & Spire (non-colliding compact pylon at zone center)
    const plinthBaseGeo = new THREE.CylinderGeometry(1.45, 1.72, 0.34, 6);
    plinthBaseGeo.translate(0, 0.17, 0);

    const plinthCollarGeo = new THREE.CylinderGeometry(0.95, 1.25, 0.28, 6);
    plinthCollarGeo.translate(0, 0.48, 0);

    const spireMastGeo = new THREE.CylinderGeometry(0.18, 0.32, 3.6, 8);
    spireMastGeo.translate(0, 2.35, 0);

    const beaconCoreGeo = new THREE.OctahedronGeometry(0.46, 0);
    beaconCoreGeo.translate(0, 4.35, 0);

    const beaconHaloGeo = new THREE.TorusGeometry(0.92, 0.08, 8, 24);
    beaconHaloGeo.rotateX(Math.PI / 2);

    const groundLabelGeo = new THREE.PlaneGeometry(3.8, 3.8);
    groundLabelGeo.rotateX(-Math.PI / 2);
    groundLabelGeo.translate(0, 0.09, 0);

    // Lockdown heavy armored perimeter clamps & inner lock ring
    const lockClampGeo = new THREE.BoxGeometry(2.1, 0.42, 0.52);
    lockClampGeo.translate(0, 0.24, 0);

    const lockInnerRingGeo = new THREE.TorusGeometry(R + 0.25, 0.14, 8, 36);
    lockInnerRingGeo.rotateX(Math.PI / 2);
    lockInnerRingGeo.translate(0, 0.22, 0);

    const lockBeaconCageGeo = new THREE.TorusGeometry(1.38, 0.1, 6, 6);
    lockBeaconCageGeo.rotateX(Math.PI / 2);
    lockBeaconCageGeo.translate(0, 3.55, 0);

    // 24 radial progress wedge segments
    const segSpan = (Math.PI * 2) / PROGRESS_SEGMENTS;
    const progressSegGeos: THREE.RingGeometry[] = [];
    for (let s = 0; s < PROGRESS_SEGMENTS; s++) {
      const startAngle = s * segSpan + 0.03;
      const arcLen = Math.max(0.05, segSpan - 0.06);
      const segGeo = new THREE.RingGeometry(
        R - 1.45,
        R - 0.85,
        3,
        1,
        startAngle,
        arcLen
      );
      segGeo.rotateX(-Math.PI / 2);
      segGeo.translate(0, 0.085, 0);
      progressSegGeos.push(segGeo);
      this.geometries.push(segGeo);
    }

    this.geometries.push(
      outerRingGeo,
      floorFillGeo,
      tickGeo,
      plinthBaseGeo,
      plinthCollarGeo,
      spireMastGeo,
      beaconCoreGeo,
      beaconHaloGeo,
      groundLabelGeo,
      lockClampGeo,
      lockInnerRingGeo,
      lockBeaconCageGeo
    );

    // Shared heavy metallic & progress segment materials
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.5,
      metalness: 0.82,
    });
    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.78,
    });
    const lockRingSteelMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: 0xd97706,
      emissiveIntensity: 0.55,
      roughness: 0.42,
      metalness: 0.88,
    });

    this.sharedProgressInactiveMat = new THREE.MeshBasicMaterial({
      color: 0x475569,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.sharedProgressBlueMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.sharedProgressRedMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.sharedProgressContestedMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.sharedProgressLockedBlueMat = new THREE.MeshBasicMaterial({
      color: 0x1e3a8a,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.sharedProgressLockedRedMat = new THREE.MeshBasicMaterial({
      color: 0x7f1d1d,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    this.materials.push(
      darkMetalMat,
      gunmetalMat,
      lockRingSteelMat,
      this.sharedProgressInactiveMat,
      this.sharedProgressBlueMat,
      this.sharedProgressRedMat,
      this.sharedProgressContestedMat,
      this.sharedProgressLockedBlueMat,
      this.sharedProgressLockedRedMat
    );

    coords.forEach((coord) => {
      const rootGroup = new THREE.Group();
      rootGroup.name = `DominationZone_${coord.id}`;
      rootGroup.position.set(coord.x, 0, coord.z);

      // Per-zone dynamic state materials
      const outerRingMat = new THREE.MeshStandardMaterial({
        color: COLOR_NEUTRAL.clone(),
        emissive: COLOR_NEUTRAL.clone(),
        emissiveIntensity: 1.4,
        roughness: 0.3,
        metalness: 0.5,
      });
      const floorFillMat = new THREE.MeshBasicMaterial({
        color: COLOR_NEUTRAL.clone(),
        transparent: true,
        opacity: 0.11,
        depthWrite: false,
      });
      const beaconCoreMat = new THREE.MeshStandardMaterial({
        color: COLOR_NEUTRAL.clone(),
        emissive: COLOR_NEUTRAL.clone(),
        emissiveIntensity: 2.2,
        roughness: 0.2,
        metalness: 0.3,
      });

      const groundLabelTex = createGroundLetterTexture(coord.id);
      const groundLabelMat = new THREE.MeshBasicMaterial({
        map: groundLabelTex,
        color: COLOR_NEUTRAL.clone(),
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });

      const spriteUnlockedTex = createFloatingBadgeTexture(coord.id, 'none');
      const spriteLockedBlueTex = createFloatingBadgeTexture(coord.id, 'blue');
      const spriteLockedRedTex = createFloatingBadgeTexture(coord.id, 'red');
      const spriteMat = new THREE.SpriteMaterial({
        map: spriteUnlockedTex,
        color: 0xffffff,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });

      this.textures.push(
        groundLabelTex,
        spriteUnlockedTex,
        spriteLockedBlueTex,
        spriteLockedRedTex
      );
      this.materials.push(
        outerRingMat,
        floorFillMat,
        beaconCoreMat,
        groundLabelMat,
        spriteMat
      );

      // 1. Boundary Ring & Subtle Inner Floor Tint Disc
      const outerRingMesh = new THREE.Mesh(outerRingGeo, outerRingMat);
      rootGroup.add(outerRingMesh);

      const floorFillMesh = new THREE.Mesh(floorFillGeo, floorFillMat);
      rootGroup.add(floorFillMesh);

      // 8 perimeter structural anchor ticks around the 8.5m ring
      for (let t = 0; t < 8; t++) {
        const angle = (t * Math.PI) / 4;
        const tickMesh = new THREE.Mesh(tickGeo, darkMetalMat);
        tickMesh.position.set(
          Math.sin(angle) * (R + 0.15),
          0,
          Math.cos(angle) * (R + 0.15)
        );
        tickMesh.rotation.y = angle;
        rootGroup.add(tickMesh);
      }

      // 2. 24-Segment Radial Capture Progress Ring
      const progressSegmentMeshes: THREE.Mesh[] = [];
      for (let s = 0; s < PROGRESS_SEGMENTS; s++) {
        const segMesh = new THREE.Mesh(
          progressSegGeos[s],
          this.sharedProgressInactiveMat
        );
        rootGroup.add(segMesh);
        progressSegmentMeshes.push(segMesh);
      }

      // 3. Central Capture Beacon Spire + Rotating Radar Halo
      const plinthBase = new THREE.Mesh(plinthBaseGeo, darkMetalMat);
      plinthBase.receiveShadow = true;
      rootGroup.add(plinthBase);

      const plinthCollar = new THREE.Mesh(plinthCollarGeo, gunmetalMat);
      rootGroup.add(plinthCollar);

      const spireMast = new THREE.Mesh(spireMastGeo, gunmetalMat);
      spireMast.castShadow = true;
      rootGroup.add(spireMast);

      const beaconCoreMesh = new THREE.Mesh(beaconCoreGeo, beaconCoreMat);
      rootGroup.add(beaconCoreMesh);

      const beaconHaloGroup = new THREE.Group();
      beaconHaloGroup.position.set(0, 3.25, 0);
      const beaconHaloMesh = new THREE.Mesh(beaconHaloGeo, outerRingMat);
      beaconHaloGroup.add(beaconHaloMesh);
      rootGroup.add(beaconHaloGroup);

      // 4. Ground Stencil Decal (`A / B / C`) offset toward camera-facing edge for clean visibility
      const groundLabelMesh = new THREE.Mesh(groundLabelGeo, groundLabelMat);
      groundLabelMesh.position.set(3.2, 0, 3.2);
      rootGroup.add(groundLabelMesh);

      // 5. Elevated Floating Marker Sprite (`A / B / C` + Lock icon when locked)
      const markerSprite = new THREE.Sprite(spriteMat);
      markerSprite.position.set(0, 6.2, 0);
      markerSprite.scale.set(3.15, 3.15, 1);
      markerSprite.renderOrder = 25;
      rootGroup.add(markerSprite);

      // 6. Lockdown Containment Ring (hidden until outer sector lockdown triggers)
      const lockdownRingGroup = new THREE.Group();
      lockdownRingGroup.visible = false;

      const lockPerimeterRing = new THREE.Mesh(
        lockInnerRingGeo,
        lockRingSteelMat
      );
      lockdownRingGroup.add(lockPerimeterRing);

      const lockBeaconCage = new THREE.Mesh(
        lockBeaconCageGeo,
        lockRingSteelMat
      );
      lockdownRingGroup.add(lockBeaconCage);

      for (let c = 0; c < 8; c++) {
        const angle = (c * Math.PI) / 4 + Math.PI / 8;
        const clampMesh = new THREE.Mesh(lockClampGeo, lockRingSteelMat);
        clampMesh.position.set(
          Math.sin(angle) * (R + 0.3),
          0,
          Math.cos(angle) * (R + 0.3)
        );
        clampMesh.rotation.y = angle;
        lockdownRingGroup.add(clampMesh);
      }

      rootGroup.add(lockdownRingGroup);
      this.group.add(rootGroup);

      this.zones.push({
        id: coord.id,
        x: coord.x,
        z: coord.z,
        position: new THREE.Vector3(coord.x, 0, coord.z),
        rootGroup,
        outerRingMesh,
        floorFillMesh,
        beaconCoreMesh,
        beaconHaloGroup,
        beaconHaloMesh,
        progressSegmentMeshes,
        lockdownRingGroup,
        groundLabelMesh,
        markerSprite,
        outerRingMat,
        floorFillMat,
        beaconCoreMat,
        groundLabelMat,
        spriteMat,
        spriteUnlockedTexture: spriteUnlockedTex,
        spriteLockedBlueTexture: spriteLockedBlueTex,
        spriteLockedRedTexture: spriteLockedRedTex,
        owner: 'neutral',
        progress: 0,
        isContested: false,
        isLocked: false,
        capturingTeam: null,
        blueCountInZone: 0,
        redCountInZone: 0,
      });

      this.cachedZoneSnapshots.push({
        id: coord.id,
        x: coord.x,
        z: coord.z,
        owner: 'neutral',
        progress: 0,
        isContested: false,
        isLocked: false,
        capturingTeam: null,
      });
    });
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public resetAll(): void {
    this.isLockdownActive = false;
    this.lockdownBannerTimer = 0;
    this.scoreTickTimer = 0;
    this.pulseClock = 0;

    for (let i = 0; i < this.zones.length; i++) {
      const z = this.zones[i];
      z.owner = 'neutral';
      z.progress = 0;
      z.isContested = false;
      z.isLocked = false;
      z.capturingTeam = null;
      z.blueCountInZone = 0;
      z.redCountInZone = 0;
      z.lockdownRingGroup.visible = false;
      z.spriteMat.map = z.spriteUnlockedTexture;
      z.spriteMat.needsUpdate = true;
      this.syncZoneVisuals(z, 0);
    }
  }

  public getZoneById(id: DominationZoneId): DominationZoneEntity | undefined {
    for (let i = 0; i < this.zones.length; i++) {
      if (this.zones[i].id === id) return this.zones[i];
    }
    return undefined;
  }

  /**
   * [Phase 87 Requirement 4] Zero-allocation in-place snapshot update.
   */
  public getZoneSnapshots(): readonly DominationZoneSnapshot[] {
    for (let i = 0; i < this.zones.length; i++) {
      const z = this.zones[i];
      const snap = this.cachedZoneSnapshots[i];
      snap.owner = z.owner;
      snap.progress = z.progress;
      snap.isContested = z.isContested;
      snap.isLocked = z.isLocked;
      snap.capturingTeam = z.capturingTeam;
    }
    return this.cachedZoneSnapshots;
  }

  /**
   * Updates capture progress, contested freezes, capture completion (+1),
   * 12-second holding score ticks, and second-half Outer Sector Lockdown (A -> Corporate, C -> Mercenary).
   */
  public update(
    dt: number,
    playerMech: CoreMech,
    playerAliveAndVisible: boolean,
    enemies: readonly Enemy[],
    matchElapsedSec: number,
    blueScore: number,
    redScore: number,
    callbacks: DominationScoreCallbacks,
    particles?: ParticlePoolManager
  ): void {
    this.pulseClock += dt;

    if (this.lockdownBannerTimer > 0) {
      this.lockdownBannerTimer = Math.max(0, this.lockdownBannerTimer - dt);
    }

    // 1. Check Second-Half Outer Sector Lockdown Trigger:
    //    Triggered at 5:00 elapsed (300s) OR when either faction reaches 30 points
    if (
      !this.isLockdownActive &&
      (matchElapsedSec >= DOMINATION_LOCKDOWN_ELAPSED_SEC ||
        blueScore >= DOMINATION_LOCKDOWN_SCORE_THRESHOLD ||
        redScore >= DOMINATION_LOCKDOWN_SCORE_THRESHOLD)
    ) {
      this.triggerOuterSectorLockdown(callbacks, particles);
    }

    const radiusSq = this.captureRadius * this.captureRadius;

    // 2. Evaluate Capture Logic per Zone
    for (let i = 0; i < this.zones.length; i++) {
      const zone = this.zones[i];

      if (zone.isLocked) {
        zone.blueCountInZone = 0;
        zone.redCountInZone = 0;
        zone.isContested = false;
        zone.capturingTeam = null;
        this.syncZoneVisuals(zone, dt);
        continue;
      }

      let blueCount = 0;
      let redCount = 0;

      // Check Player Mech inside capture zone
      if (playerAliveAndVisible && playerMech.hp > 0) {
        const dx = playerMech.rootGroup.position.x - zone.x;
        const dz = playerMech.rootGroup.position.z - zone.z;
        if (dx * dx + dz * dz <= radiusSq) {
          if (playerMech.team === 'blue') blueCount++;
          else redCount++;
        }
      }

      // Check all living Bots inside capture zone
      for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
        const unit = enemies[eIdx];
        if (unit.isDead || !unit.mesh.visible) continue;
        const dx = unit.mesh.position.x - zone.x;
        const dz = unit.mesh.position.z - zone.z;
        if (dx * dx + dz * dz <= radiusSq) {
          if (unit.team === 'blue') blueCount++;
          else redCount++;
        }
      }

      zone.blueCountInZone = blueCount;
      zone.redCountInZone = redCount;

      if (blueCount > 0 && redCount > 0) {
        // Both factions present -> Contested (progress frozen)
        zone.isContested = true;
        zone.capturingTeam = null;
      } else if (blueCount > 0) {
        zone.isContested = false;
        const accel = 1 + (blueCount - 1) * 0.45;
        if (zone.owner !== 'blue') {
          zone.capturingTeam = 'blue';
          const rate =
            zone.progress < 0
              ? DOMINATION_NEUTRALIZE_BASE_RATE
              : DOMINATION_CAPTURE_BASE_RATE;
          zone.progress = Math.min(100, zone.progress + rate * accel * dt);

          // Neutralize Red point first when crossing 0
          if (zone.owner === 'red' && zone.progress >= 0) {
            zone.owner = 'neutral';
          }

          // Capture complete at +100
          if (zone.progress >= 100) {
            zone.owner = 'blue';
            zone.capturingTeam = null;
            this.collectZoneCapturers(
              'blue',
              zone,
              radiusSq,
              playerMech,
              playerAliveAndVisible,
              enemies,
              _capturerCallsigns
            );
            callbacks.onZoneCaptured?.(zone.id, 'blue', _capturerCallsigns);
            if (particles) {
              _burstPos.set(zone.x, 2.2, zone.z);
              particles.spawnImpactBurst(_burstPos, 0x38bdf8, 8, 2.8);
            }
          }
        } else {
          // Already owned by Blue: stabilize progress back to 100
          zone.capturingTeam = null;
          if (zone.progress < 100) {
            zone.progress = Math.min(
              100,
              zone.progress + DOMINATION_CAPTURE_BASE_RATE * accel * dt
            );
          }
        }
      } else if (redCount > 0) {
        zone.isContested = false;
        const accel = 1 + (redCount - 1) * 0.45;
        if (zone.owner !== 'red') {
          zone.capturingTeam = 'red';
          const rate =
            zone.progress > 0
              ? DOMINATION_NEUTRALIZE_BASE_RATE
              : DOMINATION_CAPTURE_BASE_RATE;
          zone.progress = Math.max(-100, zone.progress - rate * accel * dt);

          // Neutralize Blue point first when crossing 0
          if (zone.owner === 'blue' && zone.progress <= 0) {
            zone.owner = 'neutral';
          }

          // Capture complete at -100
          if (zone.progress <= -100) {
            zone.owner = 'red';
            zone.capturingTeam = null;
            this.collectZoneCapturers(
              'red',
              zone,
              radiusSq,
              playerMech,
              playerAliveAndVisible,
              enemies,
              _capturerCallsigns
            );
            callbacks.onZoneCaptured?.(zone.id, 'red', _capturerCallsigns);
            if (particles) {
              _burstPos.set(zone.x, 2.2, zone.z);
              particles.spawnImpactBurst(_burstPos, 0xef4444, 8, 2.8);
            }
          }
        } else {
          // Already owned by Red: stabilize progress back to -100
          zone.capturingTeam = null;
          if (zone.progress > -100) {
            zone.progress = Math.max(
              -100,
              zone.progress - DOMINATION_CAPTURE_BASE_RATE * accel * dt
            );
          }
        }
      } else {
        // Empty zone: slowly return partial uncompleted progress toward settled owner state
        zone.isContested = false;
        zone.capturingTeam = null;
        if (zone.owner === 'blue' && zone.progress < 100) {
          zone.progress = Math.min(100, zone.progress + 10.0 * dt);
        } else if (zone.owner === 'red' && zone.progress > -100) {
          zone.progress = Math.max(-100, zone.progress - 10.0 * dt);
        } else if (zone.owner === 'neutral' && Math.abs(zone.progress) > 0.01) {
          const decay = 6.0 * dt;
          if (zone.progress > 0) {
            zone.progress = Math.max(0, zone.progress - decay);
          } else {
            zone.progress = Math.min(0, zone.progress + decay);
          }
        }
      }

      this.syncZoneVisuals(zone, dt);
    }

    // 3. Periodic Holding Score Tick (every 12.0s: +1 per zone currently owned by each faction)
    this.scoreTickTimer += dt;
    if (this.scoreTickTimer >= DOMINATION_SCORE_TICK_INTERVAL) {
      this.scoreTickTimer -= DOMINATION_SCORE_TICK_INTERVAL;
      let blueOwned = 0;
      let redOwned = 0;
      for (let i = 0; i < this.zones.length; i++) {
        if (this.zones[i].owner === 'blue') blueOwned++;
        else if (this.zones[i].owner === 'red') redOwned++;
      }
      if (blueOwned > 0 || redOwned > 0) {
        callbacks.onHoldingScoreTick?.(blueOwned, redOwned);
      }
    }
  }

  /**
   * [Phase 87 Requirement 1] Populates `out` with the callsigns of all living units
   * belonging to `team` currently inside the zone's capture radius.
   */
  private collectZoneCapturers(
    team: TeamId,
    zone: DominationZoneEntity,
    radiusSq: number,
    playerMech: CoreMech,
    playerAliveAndVisible: boolean,
    enemies: readonly Enemy[],
    out: string[]
  ): void {
    out.length = 0;
    if (
      playerAliveAndVisible &&
      playerMech.hp > 0 &&
      playerMech.team === team
    ) {
      const dx = playerMech.rootGroup.position.x - zone.x;
      const dz = playerMech.rootGroup.position.z - zone.z;
      if (dx * dx + dz * dz <= radiusSq) {
        out.push(playerMech.callsign);
      }
    }

    for (let i = 0; i < enemies.length; i++) {
      const unit = enemies[i];
      if (unit.isDead || !unit.mesh.visible || unit.team !== team) continue;
      const dx = unit.mesh.position.x - zone.x;
      const dz = unit.mesh.position.z - zone.z;
      if (dx * dx + dz * dz <= radiusSq) {
        out.push(unit.callsign);
      }
    }
  }

  private triggerOuterSectorLockdown(
    callbacks: DominationScoreCallbacks,
    particles?: ParticlePoolManager
  ): void {
    this.isLockdownActive = true;
    this.lockdownBannerTimer = DOMINATION_LOCKDOWN_BANNER_DURATION;

    for (let i = 0; i < this.zones.length; i++) {
      const z = this.zones[i];
      if (z.id === 'A') {
        z.owner = 'blue';
        z.progress = 100;
        z.isLocked = true;
        z.isContested = false;
        z.capturingTeam = null;
        z.lockdownRingGroup.visible = true;
        z.spriteMat.map = z.spriteLockedBlueTexture;
        z.spriteMat.needsUpdate = true;
        if (particles) {
          _burstPos.set(z.x, 2.5, z.z);
          particles.spawnImpactBurst(_burstPos, 0x1d4ed8, 8, 3.0);
        }
      } else if (z.id === 'C') {
        z.owner = 'red';
        z.progress = -100;
        z.isLocked = true;
        z.isContested = false;
        z.capturingTeam = null;
        z.lockdownRingGroup.visible = true;
        z.spriteMat.map = z.spriteLockedRedTexture;
        z.spriteMat.needsUpdate = true;
        if (particles) {
          _burstPos.set(z.x, 2.5, z.z);
          particles.spawnImpactBurst(_burstPos, 0x991b1b, 8, 3.0);
        }
      }
    }

    callbacks.onLockdownTriggered?.();
  }

  private syncZoneVisuals(zone: DominationZoneEntity, dt: number): void {
    const contestFlash = 0.5 + 0.5 * Math.sin(this.pulseClock * 11.0);
    const activePulse = 0.85 + 0.15 * Math.sin(this.pulseClock * 3.4);

    // Choose target color according to Phase 77 spec
    let baseColor = COLOR_NEUTRAL;
    let ringEmissiveIntensity = 1.25 * activePulse;
    let fillOpacity = 0.1;

    if (zone.isLocked) {
      baseColor = zone.owner === 'blue' ? COLOR_LOCKED_BLUE : COLOR_LOCKED_RED;
      ringEmissiveIntensity = 0.55;
      fillOpacity = 0.16;
    } else if (zone.isContested) {
      baseColor = COLOR_CONTESTED;
      ringEmissiveIntensity = 1.1 + contestFlash * 1.9;
      fillOpacity = 0.1 + contestFlash * 0.14;
    } else if (zone.owner === 'blue') {
      baseColor = COLOR_BLUE;
      ringEmissiveIntensity = 1.65 * activePulse;
      fillOpacity = 0.14;
    } else if (zone.owner === 'red') {
      baseColor = COLOR_RED;
      ringEmissiveIntensity = 1.65 * activePulse;
      fillOpacity = 0.14;
    }

    zone.outerRingMat.color.copy(baseColor);
    zone.outerRingMat.emissive.copy(baseColor);
    zone.outerRingMat.emissiveIntensity = ringEmissiveIntensity;

    zone.floorFillMat.color.copy(baseColor);
    zone.floorFillMat.opacity = fillOpacity;

    zone.beaconCoreMat.color.copy(baseColor);
    zone.beaconCoreMat.emissive.copy(baseColor);
    zone.beaconCoreMat.emissiveIntensity = zone.isLocked
      ? 0.75
      : ringEmissiveIntensity + 0.65;

    zone.groundLabelMat.color.copy(baseColor);
    zone.spriteMat.color.copy(zone.isLocked ? COLOR_NEUTRAL : baseColor);

    // Animate beacon radar halo & floating core (stops spinning when locked)
    if (!zone.isLocked) {
      const spinSpeed = zone.isContested
        ? 3.2
        : zone.capturingTeam !== null
        ? 2.1
        : 0.9;
      zone.beaconHaloGroup.rotation.y += dt * spinSpeed;
      zone.beaconCoreMesh.rotation.y -= dt * spinSpeed * 0.8;
    }

    // Update 24-segment radial capture progress ring (zero allocations)
    const filledSegments = Math.round(
      (Math.abs(zone.progress) / 100) * PROGRESS_SEGMENTS
    );
    let activeSegMat = this.sharedProgressInactiveMat;
    if (zone.isLocked) {
      activeSegMat =
        zone.owner === 'blue'
          ? this.sharedProgressLockedBlueMat
          : this.sharedProgressLockedRedMat;
    } else if (zone.isContested) {
      activeSegMat = this.sharedProgressContestedMat;
    } else if (zone.progress > 0) {
      activeSegMat = this.sharedProgressBlueMat;
    } else if (zone.progress < 0) {
      activeSegMat = this.sharedProgressRedMat;
    }

    for (let s = 0; s < PROGRESS_SEGMENTS; s++) {
      const segMesh = zone.progressSegmentMeshes[s];
      segMesh.material =
        s < filledSegments ? activeSegMat : this.sharedProgressInactiveMat;
    }
  }

  public clearZones(): void {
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
    this.zones.length = 0;
  }

  public dispose(): void {
    this.clearZones();
    this.group.removeFromParent();
  }
}
