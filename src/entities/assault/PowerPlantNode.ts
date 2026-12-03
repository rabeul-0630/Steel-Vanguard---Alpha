/**
 * @file PowerPlantNode.ts
 * @description Phase 100-A 3D Power Plant Capture Landmark (Node A / B / C) for Domination: Assault.
 *
 * Features:
 * - Outer circular capture zone ground ring (`captureRadius = 9.5m`) + 24-segment radial
 *   capture progress arc (zero text, Z-fighting safe).
 * - Central vertical cylindrical plasma generator core & protective cage (`coreCollisionRadius = 2.4m`).
 * - Counter-rotating upper & lower dual turbine rings with angled rotor blades.
 * - 3 angled power-transmission antenna pylons (120° apart) + top transmission beacon crown.
 * - `setOwnerState(owner, isLocked, captureProgress)` driving faction colors, turbine RPM,
 *   beacon intensity, capture arc segments, and translucent red lock shield deployment.
 * - Shared geometry/material reuse + strict instance-only `dispose()`.
 */

import * as THREE from 'three';
import {
  ASSAULT_FACTION_PALETTES,
  NEUTRAL_NODE_COLORS,
  PowerPlantOwner,
  enableShadowsRecursive,
  getAssaultSharedAssets,
} from './AssaultStructureShared';

export type PowerPlantNodeId = 'A' | 'B' | 'C';

export interface PowerPlantNodeOptions {
  nodeId: PowerPlantNodeId;
  position?: THREE.Vector3;
  initialOwner?: PowerPlantOwner;
}

const CAPTURE_ARC_SEGMENTS = 24;

// Pre-allocated scratch color targets (Zero GC in update loops)
const _targetCoreColor = new THREE.Color();
const _targetBrightColor = new THREE.Color();

export class PowerPlantNode {
  public readonly nodeId: PowerPlantNodeId;
  public readonly captureRadius = 9.5;
  public readonly coreCollisionRadius = 2.4;
  public readonly group = new THREE.Group();

  public owner: PowerPlantOwner;
  public isLocked = false;
  public captureProgress = 0;

  private readonly ownedMaterials: THREE.Material[] = [];

  // Instance-specific dynamic materials (isolated per node, cleanly disposed)
  private readonly plasmaCoreMat: THREE.MeshStandardMaterial;
  private readonly beaconMat: THREE.MeshStandardMaterial;
  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly innerRingMat: THREE.MeshBasicMaterial;
  private readonly captureSegActiveMat: THREE.MeshBasicMaterial;
  private readonly captureSegIdleMat: THREE.MeshBasicMaterial;
  private readonly lockShieldWallMat: THREE.MeshBasicMaterial;
  private readonly lockShieldRingMat: THREE.MeshBasicMaterial;

  // Animated 3D sub-assemblies
  private readonly lowerTurbineGroup = new THREE.Group();
  private readonly upperTurbineGroup = new THREE.Group();
  private readonly beaconSpireMesh: THREE.Mesh;
  private readonly beaconOrbMesh: THREE.Mesh;
  private readonly beaconAnchor = new THREE.Object3D();
  private readonly lockShieldGroup = new THREE.Group();
  private readonly captureSegMeshes: THREE.Mesh[] = [];

  // Smooth runtime animation state
  private elapsedTime = 0;
  private currentSpinSpeed = 0.65;
  private targetSpinSpeed = 0.65;
  private currentLockFactor = 0;
  private targetBeaconIntensity = 0.4;
  private currentBeaconIntensity = 0.4;
  private targetCoreIntensity = 0.9;
  private currentCoreIntensity = 0.9;

  constructor(options: PowerPlantNodeOptions) {
    this.nodeId = options.nodeId;
    this.owner = options.initialOwner ?? 'neutral';

    this.group.name = `PowerPlantNode_${this.nodeId}`;
    if (options.position) {
      this.group.position.copy(options.position);
    }

    const assets = getAssaultSharedAssets();

    // Instance dynamic materials
    this.plasmaCoreMat = new THREE.MeshStandardMaterial({
      color: NEUTRAL_NODE_COLORS.core,
      emissive: NEUTRAL_NODE_COLORS.core,
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.15,
    });
    this.beaconMat = new THREE.MeshStandardMaterial({
      color: NEUTRAL_NODE_COLORS.bright,
      emissive: NEUTRAL_NODE_COLORS.core,
      emissiveIntensity: 0.4,
      roughness: 0.16,
      metalness: 0.12,
    });
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_NODE_COLORS.ring,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.innerRingMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_NODE_COLORS.ring,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.captureSegActiveMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_NODE_COLORS.bright,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.captureSegIdleMat = new THREE.MeshBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.lockShieldWallMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_NODE_COLORS.lockShield,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.lockShieldRingMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_NODE_COLORS.lockTrim,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });

    this.ownedMaterials.push(
      this.plasmaCoreMat,
      this.beaconMat,
      this.outerRingMat,
      this.innerRingMat,
      this.captureSegActiveMat,
      this.captureSegIdleMat,
      this.lockShieldWallMat,
      this.lockShieldRingMat
    );

    // ------------------------------------------------------------------
    // 1. Outer Circular Capture Zone Ground Ring (Radius 9.5m)
    // ------------------------------------------------------------------
    const groundZoneGroup = new THREE.Group();
    groundZoneGroup.name = 'CaptureZoneRings';

    const outerRing = new THREE.Mesh(assets.plantCaptureOuterRingGeo, this.outerRingMat);
    outerRing.position.y = 0.045;
    groundZoneGroup.add(outerRing);

    const innerRing = new THREE.Mesh(assets.plantCaptureInnerRingGeo, this.innerRingMat);
    innerRing.position.y = 0.045;
    groundZoneGroup.add(innerRing);

    const segStep = (Math.PI * 2) / CAPTURE_ARC_SEGMENTS;
    for (let i = 0; i < CAPTURE_ARC_SEGMENTS; i++) {
      const seg = new THREE.Mesh(assets.plantCaptureSegGeo, this.captureSegIdleMat);
      seg.rotation.y = i * segStep;
      seg.position.y = 0.055;
      groundZoneGroup.add(seg);
      this.captureSegMeshes.push(seg);
    }

    // 6 radial floor energy conduit strips connecting perimeter ring to central plinth
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const conduit = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      conduit.scale.set(0.32, 0.06, 6.2);
      conduit.position.set(Math.sin(angle) * 5.4, 0.03, Math.cos(angle) * 5.4);
      conduit.rotation.y = angle;
      groundZoneGroup.add(conduit);
    }

    this.group.add(groundZoneGroup);

    // ------------------------------------------------------------------
    // 2. Central Plinth (coreCollisionRadius = 2.4m) & Plasma Core Cage
    // ------------------------------------------------------------------
    const coreStructure = new THREE.Group();
    coreStructure.name = 'PowerPlantCoreStructure';

    const plinth = new THREE.Mesh(assets.plantPlinthGeo, assets.matConcretePlinth);
    plinth.position.y = 0.475;
    plinth.rotation.y = Math.PI / 8;
    coreStructure.add(plinth);

    const baseCollar = new THREE.Mesh(assets.unitOctagonGeo, assets.matDarkFrame);
    baseCollar.scale.set(1.85, 0.42, 1.85);
    baseCollar.position.y = 1.12;
    coreStructure.add(baseCollar);

    // Glowing vertical cylindrical plasma generator core
    const plasmaCore = new THREE.Mesh(assets.plantCoreColumnGeo, this.plasmaCoreMat);
    plasmaCore.position.y = 3.85;
    coreStructure.add(plasmaCore);

    // Upper heavy collector crown cap
    const upperCap = new THREE.Mesh(assets.unitOctagonGeo, assets.matDarkFrame);
    upperCap.scale.set(1.75, 0.56, 1.75);
    upperCap.position.y = 6.55;
    coreStructure.add(upperCap);

    // 6 vertical protective cage ribs around plasma column
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const rib = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
      rib.scale.set(0.18, 5.3, 0.24);
      rib.position.set(Math.cos(angle) * 1.24, 3.82, Math.sin(angle) * 1.24);
      rib.rotation.y = -angle;
      coreStructure.add(rib);
    }

    // Horizontal mid-core stabilizer collar
    const midCollar = new THREE.Mesh(assets.unitOctagonGeo, assets.matGunmetal);
    midCollar.scale.set(1.42, 0.28, 1.42);
    midCollar.position.y = 3.35;
    coreStructure.add(midCollar);

    // ------------------------------------------------------------------
    // 3. Counter-Rotating Upper & Lower Dual Turbine Rings
    // ------------------------------------------------------------------
    const populateTurbineRing = (turbineGroup: THREE.Group, bladePitch: number): void => {
      const shroud = new THREE.Mesh(assets.plantTurbineRingGeo, assets.matGunmetal);
      turbineGroup.add(shroud);

      // 8 angled heavy turbine rotor blades
      for (let b = 0; b < 8; b++) {
        const angle = (b / 8) * Math.PI * 2;
        const blade = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
        blade.scale.set(0.56, 0.14, 0.88);
        blade.position.set(Math.cos(angle) * 1.56, 0, Math.sin(angle) * 1.56);
        blade.rotation.y = -angle;
        blade.rotation.z = bladePitch;
        turbineGroup.add(blade);
      }

      // 4 glowing induction coil nodes around the turbine ring perimeter
      for (let c = 0; c < 4; c++) {
        const angle = (c / 4) * Math.PI * 2 + Math.PI / 4;
        const coil = new THREE.Mesh(assets.unitBoxGeo, this.plasmaCoreMat);
        coil.scale.set(0.32, 0.24, 0.32);
        coil.position.set(Math.cos(angle) * 2.02, 0, Math.sin(angle) * 2.02);
        coil.rotation.y = -angle;
        turbineGroup.add(coil);
      }
    };

    this.lowerTurbineGroup.name = 'LowerTurbineRing';
    this.lowerTurbineGroup.position.y = 2.28;
    populateTurbineRing(this.lowerTurbineGroup, 0.38);
    coreStructure.add(this.lowerTurbineGroup);

    this.upperTurbineGroup.name = 'UpperTurbineRing';
    this.upperTurbineGroup.position.y = 4.48;
    populateTurbineRing(this.upperTurbineGroup, -0.38);
    coreStructure.add(this.upperTurbineGroup);

    // ------------------------------------------------------------------
    // 4. 3-Way Angled Power-Transmission Antenna Pylons (120° Spacing)
    // ------------------------------------------------------------------
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2;
      const pylonGroup = new THREE.Group();
      pylonGroup.rotation.y = angle;

      // Ground concrete footing block
      const foot = new THREE.Mesh(assets.unitBoxGeo, assets.matConcretePlinth);
      foot.scale.set(0.86, 0.65, 1.05);
      foot.position.set(0, 0.325, 2.28);
      pylonGroup.add(foot);

      // Sloped structural pylon mast leaning slightly outward then crowning inward
      const lowerMast = new THREE.Mesh(assets.unitBoxGeo, assets.matDarkFrame);
      lowerMast.scale.set(0.46, 4.1, 0.56);
      lowerMast.position.set(0, 2.35, 2.38);
      lowerMast.rotation.x = 0.12;
      pylonGroup.add(lowerMast);

      const upperMast = new THREE.Mesh(assets.unitBoxGeo, assets.matGunmetal);
      upperMast.scale.set(0.36, 3.6, 0.42);
      upperMast.position.set(0, 5.72, 2.15);
      upperMast.rotation.x = -0.28;
      pylonGroup.add(upperMast);

      // Capacitor glowing coil fins along pylon spine
      for (let k = 0; k < 2; k++) {
        const fin = new THREE.Mesh(assets.unitBoxGeo, this.plasmaCoreMat);
        fin.scale.set(0.56, 0.22, 0.52);
        fin.position.set(0, 4.65 + k * 1.15, 2.38 - k * 0.28);
        pylonGroup.add(fin);
      }

      // Upper transmission antenna tip rod
      const tipRod = new THREE.Mesh(assets.unitCylinderGeo, assets.matGunmetal);
      tipRod.scale.set(0.07, 1.55, 0.07);
      tipRod.position.set(0, 7.8, 1.52);
      tipRod.rotation.x = -0.18;
      pylonGroup.add(tipRod);

      coreStructure.add(pylonGroup);
    }

    // ------------------------------------------------------------------
    // 5. Top Transmission Beacon Crown & Vertical Energy Spire
    // ------------------------------------------------------------------
    const beaconPedestal = new THREE.Mesh(assets.unitCylinderGeo, assets.matGunmetal);
    beaconPedestal.scale.set(0.75, 0.52, 0.75);
    beaconPedestal.position.y = 7.02;
    coreStructure.add(beaconPedestal);

    this.beaconOrbMesh = new THREE.Mesh(assets.unitSphereGeo, this.beaconMat);
    this.beaconOrbMesh.scale.setScalar(1.32);
    this.beaconOrbMesh.position.y = 7.72;
    coreStructure.add(this.beaconOrbMesh);

    this.beaconSpireMesh = new THREE.Mesh(assets.unitCylinderGeo, this.beaconMat);
    this.beaconSpireMesh.scale.set(0.12, 3.4, 0.12);
    this.beaconSpireMesh.position.y = 9.55;
    coreStructure.add(this.beaconSpireMesh);

    this.beaconAnchor.position.set(0, 7.72, 0);
    coreStructure.add(this.beaconAnchor);

    enableShadowsRecursive(coreStructure, true, true);
    this.group.add(coreStructure);

    // ------------------------------------------------------------------
    // 6. Translucent Red Overcharge Lock Shield Ring (`isLocked === true`)
    // ------------------------------------------------------------------
    this.lockShieldGroup.name = 'OverchargeLockShield';
    this.lockShieldGroup.visible = false;

    const shieldCyl = new THREE.Mesh(assets.plantLockShieldCylGeo, this.lockShieldWallMat);
    shieldCyl.position.y = 3.15;
    shieldCyl.renderOrder = 14;
    this.lockShieldGroup.add(shieldCyl);

    const shieldBottomRing = new THREE.Mesh(
      assets.plantLockShieldRingGeo,
      this.lockShieldRingMat
    );
    shieldBottomRing.position.y = 0.25;
    shieldBottomRing.renderOrder = 15;
    this.lockShieldGroup.add(shieldBottomRing);

    const shieldMidRing = new THREE.Mesh(
      assets.plantLockShieldRingGeo,
      this.lockShieldRingMat
    );
    shieldMidRing.position.y = 3.15;
    shieldMidRing.scale.setScalar(0.98);
    shieldMidRing.renderOrder = 15;
    this.lockShieldGroup.add(shieldMidRing);

    const shieldTopRing = new THREE.Mesh(
      assets.plantLockShieldRingGeo,
      this.lockShieldRingMat
    );
    shieldTopRing.position.y = 6.15;
    shieldTopRing.scale.setScalar(0.94);
    shieldTopRing.renderOrder = 15;
    this.lockShieldGroup.add(shieldTopRing);

    // 6 vertical holographic lock barrier ribs around the shield perimeter
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const bar = new THREE.Mesh(assets.unitBoxGeo, this.lockShieldRingMat);
      bar.scale.set(0.14, 6.0, 0.14);
      bar.position.set(Math.cos(angle) * 4.55, 3.15, Math.sin(angle) * 4.55);
      bar.renderOrder = 15;
      this.lockShieldGroup.add(bar);
    }

    this.group.add(this.lockShieldGroup);

    // Apply initial visual state
    this.setOwnerState(this.owner, false, 0);
    this.applyImmediateColors();
  }

  public setPosition(x: number, y: number, z: number): void {
    this.group.position.set(x, y, z);
  }

  /**
   * Returns world-space top transmission beacon coordinates (useful for Phase 100-B/C
   * power transmission beams linking captured Power Plants to CommandBase).
   */
  public getTransmissionBeaconWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateWorldMatrix(true, true);
    return this.beaconAnchor.getWorldPosition(out);
  }

  /**
   * Synchronizes visual ownership, Tier-3 lock shield state, and capture progress (`0 ~ 1`).
   */
  public setOwnerState(
    owner: PowerPlantOwner,
    isLocked: boolean,
    captureProgress: number
  ): void {
    this.owner = owner;
    this.isLocked = isLocked;
    this.captureProgress = THREE.MathUtils.clamp(captureProgress, 0, 1);

    if (owner === 'neutral') {
      this.targetSpinSpeed = 0.65;
      this.targetCoreIntensity = 0.85;
      this.targetBeaconIntensity = 0.35;
    } else {
      this.targetSpinSpeed = 3.25;
      this.targetCoreIntensity = 2.15;
      this.targetBeaconIntensity = 3.1;
    }

    this.syncCaptureSegments();
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsedTime += safeDt;

    // 1. Smooth turbine RPM & counter-rotation (lower CW, upper CCW)
    const lockSpeedMultiplier = this.isLocked ? 1.45 : 1.0;
    this.currentSpinSpeed = THREE.MathUtils.damp(
      this.currentSpinSpeed,
      this.targetSpinSpeed * lockSpeedMultiplier,
      3.5,
      safeDt
    );
    this.lowerTurbineGroup.rotation.y += this.currentSpinSpeed * safeDt;
    this.upperTurbineGroup.rotation.y -= this.currentSpinSpeed * 1.15 * safeDt;

    // 2. Smooth faction color transition & emissive pulse
    this.resolveOwnerTargetColors(_targetCoreColor, _targetBrightColor);
    const colorLerp = 1 - Math.exp(-6.5 * safeDt);
    this.plasmaCoreMat.color.lerp(_targetCoreColor, colorLerp);
    this.plasmaCoreMat.emissive.lerp(_targetCoreColor, colorLerp);
    this.beaconMat.color.lerp(_targetBrightColor, colorLerp);
    this.beaconMat.emissive.lerp(_targetCoreColor, colorLerp);
    this.outerRingMat.color.lerp(_targetCoreColor, colorLerp);
    this.innerRingMat.color.lerp(_targetCoreColor, colorLerp);
    this.captureSegActiveMat.color.lerp(_targetBrightColor, colorLerp);

    this.currentCoreIntensity = THREE.MathUtils.damp(
      this.currentCoreIntensity,
      this.targetCoreIntensity,
      5.0,
      safeDt
    );
    this.currentBeaconIntensity = THREE.MathUtils.damp(
      this.currentBeaconIntensity,
      this.targetBeaconIntensity,
      5.0,
      safeDt
    );

    const pulse = Math.sin(this.elapsedTime * (this.owner === 'neutral' ? 2.2 : 5.4));
    this.plasmaCoreMat.emissiveIntensity =
      this.currentCoreIntensity + pulse * (this.owner === 'neutral' ? 0.12 : 0.35);
    this.beaconMat.emissiveIntensity =
      this.currentBeaconIntensity + pulse * (this.owner === 'neutral' ? 0.08 : 0.65);

    // Top beacon orb breathing & spire visibility when owned
    const isOwned = this.owner !== 'neutral';
    this.beaconOrbMesh.scale.setScalar(isOwned ? 1.38 + pulse * 0.1 : 1.15);
    this.beaconSpireMesh.visible = isOwned;
    if (isOwned) {
      const spireScale = 0.85 + 0.15 * Math.sin(this.elapsedTime * 8.0);
      this.beaconSpireMesh.scale.set(0.12 * spireScale, 3.4, 0.12 * spireScale);
    }

    // 3. Smooth Overcharge Lock Shield Deployment (`isLocked === true`)
    this.currentLockFactor = THREE.MathUtils.damp(
      this.currentLockFactor,
      this.isLocked ? 1 : 0,
      6.0,
      safeDt
    );
    const showLock = this.currentLockFactor > 0.015;
    this.lockShieldGroup.visible = showLock;
    if (showLock) {
      const lockPulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * 7.5);
      this.lockShieldGroup.scale.set(
        THREE.MathUtils.lerp(0.88, 1.0, this.currentLockFactor),
        Math.max(0.05, this.currentLockFactor),
        THREE.MathUtils.lerp(0.88, 1.0, this.currentLockFactor)
      );
      this.lockShieldGroup.rotation.y += 0.45 * safeDt;
      this.lockShieldWallMat.opacity = this.currentLockFactor * (0.16 + lockPulse * 0.09);
      this.lockShieldRingMat.opacity = this.currentLockFactor * (0.58 + lockPulse * 0.28);
    }
  }

  public reset(): void {
    this.setOwnerState('neutral', false, 0);
    this.currentSpinSpeed = 0.65;
    this.currentLockFactor = 0;
    this.lockShieldGroup.visible = false;
    this.applyImmediateColors();
  }

  public dispose(): void {
    for (let i = 0; i < this.ownedMaterials.length; i++) {
      this.ownedMaterials[i].dispose();
    }
    this.ownedMaterials.length = 0;
    this.captureSegMeshes.length = 0;
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
    this.group.clear();
  }

  private resolveOwnerTargetColors(outCore: THREE.Color, outBright: THREE.Color): void {
    if (this.owner === 'corporate') {
      const p = ASSAULT_FACTION_PALETTES.corporate;
      outCore.setHex(p.emissiveCore);
      outBright.setHex(p.emissiveBright);
    } else if (this.owner === 'mercenary') {
      const p = ASSAULT_FACTION_PALETTES.mercenary;
      outCore.setHex(p.emissiveCore);
      outBright.setHex(p.emissiveBright);
    } else {
      outCore.setHex(NEUTRAL_NODE_COLORS.core);
      outBright.setHex(NEUTRAL_NODE_COLORS.bright);
    }
  }

  private applyImmediateColors(): void {
    this.resolveOwnerTargetColors(_targetCoreColor, _targetBrightColor);
    this.plasmaCoreMat.color.copy(_targetCoreColor);
    this.plasmaCoreMat.emissive.copy(_targetCoreColor);
    this.beaconMat.color.copy(_targetBrightColor);
    this.beaconMat.emissive.copy(_targetCoreColor);
    this.outerRingMat.color.copy(_targetCoreColor);
    this.innerRingMat.color.copy(_targetCoreColor);
    this.captureSegActiveMat.color.copy(_targetBrightColor);
  }

  private syncCaptureSegments(): void {
    const litCount = Math.round(this.captureProgress * CAPTURE_ARC_SEGMENTS);
    for (let i = 0; i < this.captureSegMeshes.length; i++) {
      this.captureSegMeshes[i].material =
        i < litCount ? this.captureSegActiveMat : this.captureSegIdleMat;
    }
  }
}
