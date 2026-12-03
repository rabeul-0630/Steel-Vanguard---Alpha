/**
 * @file BossHazardEffects.ts
 * @description [Phase 88] Pooled & Shared-Geometry Battlefield Hazard Systems for Boss `ANNIHILATOR`:
 * 1. `NapalmStrikePool`:
 *    - Stage A (1.0s Warning): Ground red/orange impact warning ring + inner expanding fill disc +
 *      incandescent falling napalm warhead streaking from overhead (`Y = +46m -> 0`).
 *    - Stage B (4.0s Flame Pool, radius 4.5m): Burning fiery ground pool with animated flickering
 *      flame tongues, scorched ember ring, throttled rising fire particles, and periodic burn damage
 *      dealt to the player while standing inside the pool.
 * 2. `BossShockwaveEffect`:
 *    - Stage A (1.5s Warning): Large red/amber concentric landing shockwave warning ring (radius 13.0m)
 *      with radial fill disc and rotating hazard markers.
 *    - Stage B (0.7s Blast): Expanding high-energy orange-red shockwave torus ring & ground flash on slam touchdown.
 *
 * Optimization & Scene Cleanup:
 * - All geometries are shared module-scope singletons (zero runtime allocation / zero GC spikes).
 * - `releaseAll()` / `reset()` immediately hide all active hazards on boss death, reset, and `cleanupBattleScene()`.
 */

import * as THREE from 'three';
import type { CoreMech } from '../CoreMech';
import type { ParticlePoolManager } from './ParticlePoolManager';

// ============================================================================
// Shared Unit Geometries (radius = 1.0, Y-up ground aligned)
// ============================================================================

const _sharedDiscGeo = (() => {
  const g = new THREE.CircleGeometry(1.0, 24);
  g.rotateX(-Math.PI * 0.5);
  g.userData.shared = true;
  return g;
})();

const _sharedOuterRingGeo = (() => {
  const g = new THREE.RingGeometry(0.92, 1.0, 28);
  g.rotateX(-Math.PI * 0.5);
  g.userData.shared = true;
  return g;
})();

const _sharedInnerRingGeo = (() => {
  const g = new THREE.RingGeometry(0.56, 0.62, 24);
  g.rotateX(-Math.PI * 0.5);
  g.userData.shared = true;
  return g;
})();

const _sharedCrossBarHGeo = (() => {
  const g = new THREE.PlaneGeometry(1.88, 0.035);
  g.rotateX(-Math.PI * 0.5);
  g.userData.shared = true;
  return g;
})();

const _sharedCrossBarVGeo = (() => {
  const g = new THREE.PlaneGeometry(0.035, 1.88);
  g.rotateX(-Math.PI * 0.5);
  g.userData.shared = true;
  return g;
})();

// Tapered napalm warhead: narrow nose at -Y (points straight down at rotX=0, straight up at rotX=PI)
const _sharedNapalmCanisterGeo = (() => {
  const g = new THREE.CylinderGeometry(0.34, 0.14, 1.65, 8);
  g.userData.shared = true;
  return g;
})();

// Elongated fiery vertical trail streaming along +Y behind a downward-plunging warhead (and -Y when flipped PI for ascent)
const _sharedNapalmTrailGeo = (() => {
  const g = new THREE.ConeGeometry(0.52, 5.2, 8, 1, true);
  g.translate(0, 2.6, 0);
  g.userData.shared = true;
  return g;
})();

const _sharedFlameTongueGeo = (() => {
  const g = new THREE.ConeGeometry(0.32, 1.35, 6, 1, true);
  g.translate(0, 0.675, 0);
  g.userData.shared = true;
  return g;
})();

const _sharedShockwaveTorusGeo = (() => {
  const g = new THREE.TorusGeometry(1.0, 0.085, 8, 32);
  g.rotateX(Math.PI * 0.5);
  g.userData.shared = true;
  return g;
})();

const _emberPos = new THREE.Vector3();
const _playerHitPos = new THREE.Vector3();
const _napalmTrailPos = new THREE.Vector3();

// ============================================================================
// 1. Pooled Vertical-Launch & Vertical-Plunge Napalm Strike (`NapalmStrikePool`)
// ============================================================================

class NapalmHazardUnit {
  public readonly group = new THREE.Group();
  public active = false;
  private state: 'ASCENDING' | 'WARNING' | 'BURNING' = 'WARNING';

  private readonly position = new THREE.Vector3();
  private readonly launchOrigin = new THREE.Vector3();
  private readonly ascentDuration = 0.42;
  private radius = 4.5;
  private warningDuration = 1.0;
  private burnDuration = 4.0;
  private elapsed = 0;
  private burnTickDamage = 18;
  private burnTickInterval = 0.45;
  private burnTickTimer = 0;
  private emberParticleTimer = 0;
  private trailParticleTimer = 0;
  private attackerCallsign = 'ANNIHILATOR';

  // Warning sub-meshes
  private readonly warningGroup = new THREE.Group();
  private readonly warnFillMesh: THREE.Mesh;
  private readonly warnOuterRing: THREE.Mesh;
  private readonly warnFillMat: THREE.MeshBasicMaterial;
  private readonly warnRingMat: THREE.MeshBasicMaterial;

  // Vertical ascending / plunging napalm warhead
  private readonly warheadGroup = new THREE.Group();
  private readonly warheadMat: THREE.MeshBasicMaterial;

  // Burning flame pool sub-meshes
  private readonly burnGroup = new THREE.Group();
  private readonly burnCoreDisc: THREE.Mesh;
  private readonly burnPerimeterRing: THREE.Mesh;
  private readonly burnCoreMat: THREE.MeshBasicMaterial;
  private readonly burnRingMat: THREE.MeshBasicMaterial;
  private readonly flameTongues: THREE.Mesh[] = [];
  private readonly flameTongueMat: THREE.MeshBasicMaterial;

  constructor() {
    this.group.visible = false;

    // ── Warning Phase Visuals ──
    this.warnFillMat = new THREE.MeshBasicMaterial({
      color: 0xff3b1d,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.warnRingMat = new THREE.MeshBasicMaterial({
      color: 0xff6b00,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.warnFillMesh = new THREE.Mesh(_sharedDiscGeo, this.warnFillMat);
    this.warnFillMesh.position.y = 0.08;
    this.warnOuterRing = new THREE.Mesh(_sharedOuterRingGeo, this.warnRingMat);
    this.warnOuterRing.position.y = 0.1;

    const crossH = new THREE.Mesh(_sharedCrossBarHGeo, this.warnRingMat);
    crossH.position.y = 0.11;
    const crossV = new THREE.Mesh(_sharedCrossBarVGeo, this.warnRingMat);
    crossV.position.y = 0.11;

    this.warningGroup.add(this.warnFillMesh, this.warnOuterRing, crossH, crossV);
    this.group.add(this.warningGroup);

    // ── Vertical Napalm Warhead ──
    this.warheadMat = new THREE.MeshBasicMaterial({
      color: 0xff922b,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const canister = new THREE.Mesh(_sharedNapalmCanisterGeo, this.warheadMat);
    const trail = new THREE.Mesh(_sharedNapalmTrailGeo, this.warheadMat);
    trail.position.y = 0.65;
    this.warheadGroup.add(canister, trail);
    this.warheadGroup.visible = false;
    this.group.add(this.warheadGroup);

    // ── Burning Napalm Flame Pool Visuals ──
    this.burnCoreMat = new THREE.MeshBasicMaterial({
      color: 0xea3800,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.burnRingMat = new THREE.MeshBasicMaterial({
      color: 0xff9900,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flameTongueMat = new THREE.MeshBasicMaterial({
      color: 0xff6a00,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.burnCoreDisc = new THREE.Mesh(_sharedDiscGeo, this.burnCoreMat);
    this.burnCoreDisc.position.y = 0.09;
    this.burnPerimeterRing = new THREE.Mesh(
      _sharedOuterRingGeo,
      this.burnRingMat
    );
    this.burnPerimeterRing.position.y = 0.12;
    this.burnGroup.add(this.burnCoreDisc, this.burnPerimeterRing);

    // 6 distributed flickering flame tongues inside the unit radius
    const flameOffsets: readonly [number, number][] = [
      [0, 0],
      [0.48, 0.26],
      [-0.46, 0.3],
      [0.34, -0.44],
      [-0.38, -0.38],
      [0.06, 0.56],
    ];
    for (let i = 0; i < flameOffsets.length; i++) {
      const [fx, fz] = flameOffsets[i];
      const tongue = new THREE.Mesh(_sharedFlameTongueGeo, this.flameTongueMat);
      tongue.position.set(fx, 0.06, fz);
      this.burnGroup.add(tongue);
      this.flameTongues.push(tongue);
    }

    this.burnGroup.visible = false;
    this.group.add(this.burnGroup);
  }

  public spawn(
    targetPos: THREE.Vector3,
    warningDuration: number,
    burnDuration: number,
    radius: number,
    burnTickDamage: number,
    burnTickInterval: number,
    attackerCallsign: string,
    launchOrigin?: THREE.Vector3
  ): void {
    this.active = true;
    this.position.set(targetPos.x, 0, targetPos.z);
    this.warningDuration = Math.max(0.2, warningDuration);
    this.burnDuration = Math.max(0.5, burnDuration);
    this.radius = radius;
    this.burnTickDamage = burnTickDamage;
    this.burnTickInterval = burnTickInterval;
    this.attackerCallsign = attackerCallsign;
    this.elapsed = 0;
    this.burnTickTimer = 0.05; // Immediate burn check on impact
    this.emberParticleTimer = 0;
    this.trailParticleTimer = 0;

    this.group.position.copy(this.position);
    this.group.visible = true;

    this.warningGroup.scale.set(radius, 1, radius);
    this.warnFillMesh.scale.set(0.05, 1, 0.05);
    this.warnFillMat.opacity = 0.24;
    this.warnRingMat.opacity = 0.92;

    if (launchOrigin) {
      // [Phase 93] Ground Barrage Stage 1: Rocket straight UP (+Y) out of camera view (Y >= 50m)
      this.state = 'ASCENDING';
      this.launchOrigin.copy(launchOrigin);
      this.warningGroup.visible = false;
      this.warheadGroup.visible = true;
      this.warheadGroup.position.set(
        launchOrigin.x - this.position.x,
        launchOrigin.y,
        launchOrigin.z - this.position.z
      );
      this.warheadGroup.rotation.set(Math.PI, 0, 0); // Nose pointing straight UP (+Y)
      this.warheadGroup.scale.set(1.0, 1.0, 1.0);
    } else {
      // [Phase 93] Airborne Flight Barrage: Skip ascent, show ground warning ring -> 90° vertical plunge (-Y)
      this.state = 'WARNING';
      this.warningGroup.visible = true;
      this.warheadGroup.visible = false;
      this.warheadGroup.position.set(0, 50.0, 0);
      this.warheadGroup.rotation.set(0, 0, 0); // Nose pointing straight DOWN (-Y)
      this.warheadGroup.scale.set(1.15, 1.35, 1.15);
    }

    this.burnGroup.visible = false;
    this.burnGroup.scale.set(radius, 1, radius);
  }

  public deactivate(): void {
    this.active = false;
    this.state = 'WARNING';
    this.elapsed = 0;
    this.group.visible = false;
    this.warningGroup.visible = false;
    this.warheadGroup.visible = false;
    this.burnGroup.visible = false;
  }

  /** Returns `true` when the full ascent/warning + burning lifecycle completes. */
  public update(
    dt: number,
    playerMech: CoreMech,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): boolean {
    if (!this.active) return false;
    this.elapsed += dt;

    // ── STAGE 1: VERTICAL ASCENT (+Y out of camera view, Ground Barrage only) ──
    if (this.state === 'ASCENDING') {
      const ascentT = Math.min(1.0, this.elapsed / this.ascentDuration);
      const relX = this.launchOrigin.x - this.position.x;
      const relZ = this.launchOrigin.z - this.position.z;
      const curY = THREE.MathUtils.lerp(
        this.launchOrigin.y,
        52.0,
        Math.pow(ascentT, 1.3)
      );
      this.warheadGroup.visible = true;
      this.warheadGroup.position.set(relX, curY, relZ);
      this.warheadGroup.rotation.set(Math.PI, 0, 0);

      // Vertical white & orange rocket smoke trail during skyward climb
      this.trailParticleTimer += dt;
      if (this.trailParticleTimer >= 0.032) {
        this.trailParticleTimer = 0;
        _napalmTrailPos.set(this.launchOrigin.x, Math.max(0.5, curY - 1.1), this.launchOrigin.z);
        particles.spawnImpactBurst(
          _napalmTrailPos,
          Math.random() > 0.42 ? 0xe2e8f0 : 0xff6b00,
          2,
          1.35
        );
      }

      if (this.elapsed >= this.ascentDuration) {
        // Warhead has exited upper viewport — display 1.0s ground impact warning ring
        this.state = 'WARNING';
        this.elapsed = 0;
        this.trailParticleTimer = 0;
        this.warheadGroup.visible = false;
        this.warheadGroup.rotation.set(0, 0, 0);
        this.warheadGroup.position.set(0, 50.0, 0);
        this.warningGroup.visible = true;
        this.warnFillMesh.scale.set(0.05, 1, 0.05);
      }
      return false;
    }

    // ── STAGE 2: GROUND IMPACT WARNING RING + UNIFIED 90° VERTICAL PLUNGE (-Y) ──
    if (this.state === 'WARNING') {
      const progress = Math.min(1, this.elapsed / this.warningDuration);
      const fillScale = Math.max(0.05, progress);
      this.warnFillMesh.scale.set(fillScale, 1, fillScale);
      const pulse = 0.72 + Math.sin(this.elapsed * 24.0) * 0.25;
      this.warnRingMat.opacity = pulse;
      this.warnFillMat.opacity = 0.2 + progress * 0.24;

      // Final 0.34s: 90° vertical terminal plunge from Y = 50.0m straight down into ring center
      const dropWindow = Math.min(0.34, this.warningDuration * 0.55);
      const timeLeft = this.warningDuration - this.elapsed;
      if (timeLeft <= dropWindow) {
        const dropT = Math.min(1, Math.max(0, 1 - timeLeft / dropWindow));
        const yPos = THREE.MathUtils.lerp(50.0, 0.4, dropT * dropT);
        this.warheadGroup.visible = true;
        this.warheadGroup.rotation.set(0, 0, 0); // Nose pointing 90° straight DOWN (-Y)
        this.warheadGroup.scale.set(1.15, 1.35, 1.15);
        this.warheadGroup.position.set(0, yPos, 0);

        this.trailParticleTimer += dt;
        if (this.trailParticleTimer >= 0.028) {
          this.trailParticleTimer = 0;
          _napalmTrailPos.set(this.position.x, yPos + 1.4, this.position.z);
          particles.spawnImpactBurst(
            _napalmTrailPos,
            Math.random() > 0.35 ? 0xff6b00 : 0xfef08a,
            2,
            1.45
          );
        }
      } else {
        this.warheadGroup.visible = false;
      }

      if (this.elapsed >= this.warningDuration) {
        // Detonate Napalm impact & ignite Burning Pool!
        this.state = 'BURNING';
        this.elapsed = 0;
        this.warningGroup.visible = false;
        this.warheadGroup.visible = false;
        this.burnGroup.visible = true;
        this.burnCoreMat.opacity = 0.56;
        this.burnRingMat.opacity = 0.88;
        this.flameTongueMat.opacity = 0.82;

        particles.spawnMissileExplosion(this.position, this.radius * 1.15);
        onCameraShake?.(0.32, 0.2);

        // Apply initial impact splash damage if player didn't evacuate in time
        if (playerMech.hp > 0 && playerMech.rootGroup.visible) {
          const dx = playerMech.rootGroup.position.x - this.position.x;
          const dz = playerMech.rootGroup.position.z - this.position.z;
          if (dx * dx + dz * dz <= (this.radius + 0.65) * (this.radius + 0.65)) {
            playerMech.applyDamage(32, false, this.attackerCallsign);
          }
        }
      }
      return false;
    }

    // ── BURNING FLAME POOL PHASE (4.0s) ──
    const timeRemaining = this.burnDuration - this.elapsed;
    if (timeRemaining <= 0) {
      this.deactivate();
      return true;
    }

    const fade = timeRemaining < 0.65 ? Math.max(0, timeRemaining / 0.65) : 1.0;
    const flicker = 0.85 + Math.sin(this.elapsed * 18.0) * 0.15;
    this.burnCoreMat.opacity = 0.52 * fade * flicker;
    this.burnRingMat.opacity = 0.85 * fade;
    this.flameTongueMat.opacity = 0.78 * fade;

    // Animate flickering flame tongues (compensating parent X/Z scale so cones stay natural)
    const invR = 1.0 / Math.max(1.0, this.radius);
    for (let i = 0; i < this.flameTongues.length; i++) {
      const tMesh = this.flameTongues[i];
      const wave = 0.75 + Math.sin(this.elapsed * 14.0 + i * 1.7) * 0.35;
      tMesh.scale.set(
        (0.7 + (i % 2) * 0.25) * invR * 2.1,
        wave * (1.05 + (i % 3) * 0.28) * fade,
        (0.7 + (i % 2) * 0.25) * invR * 2.1
      );
      tMesh.rotation.y = this.elapsed * (i % 2 === 0 ? 2.4 : -2.1) + i;
    }

    // Throttled rising ember particles
    this.emberParticleTimer -= dt;
    if (this.emberParticleTimer <= 0 && fade > 0.25) {
      this.emberParticleTimer = 0.17;
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * (this.radius * 0.82);
      _emberPos.set(
        this.position.x + Math.cos(ang) * rad,
        0.35,
        this.position.z + Math.sin(ang) * rad
      );
      particles.spawnImpactBurst(
        _emberPos,
        Math.random() > 0.45 ? 0xff5500 : 0xfbbf24,
        2,
        1.5
      );
    }

    // Periodic burn DoT tick when player stands inside the burning Napalm pool
    this.burnTickTimer -= dt;
    if (this.burnTickTimer <= 0) {
      this.burnTickTimer = this.burnTickInterval;
      if (playerMech.hp > 0 && playerMech.rootGroup.visible) {
        const dx = playerMech.rootGroup.position.x - this.position.x;
        const dz = playerMech.rootGroup.position.z - this.position.z;
        const hitR = this.radius + 0.65;
        if (dx * dx + dz * dz <= hitR * hitR) {
          playerMech.applyDamage(
            this.burnTickDamage,
            false,
            this.attackerCallsign
          );
          _playerHitPos.copy(playerMech.rootGroup.position);
          _playerHitPos.y += 1.25;
          particles.spawnImpactBurst(_playerHitPos, 0xff6b00, 3, 1.3);
        }
      }
    }

    return false;
  }

  public dispose(): void {
    this.warnFillMat.dispose();
    this.warnRingMat.dispose();
    this.warheadMat.dispose();
    this.burnCoreMat.dispose();
    this.burnRingMat.dispose();
    this.flameTongueMat.dispose();
  }
}

export class NapalmStrikePool {
  private readonly scene: THREE.Scene;
  private readonly units: NapalmHazardUnit[] = [];

  constructor(scene: THREE.Scene, poolSize = 10) {
    this.scene = scene;
    for (let i = 0; i < poolSize; i++) {
      const unit = new NapalmHazardUnit();
      this.scene.add(unit.group);
      this.units.push(unit);
    }
  }

  public spawnStrike(
    targetPos: THREE.Vector3,
    warningDuration = 1.0,
    burnDuration = 4.0,
    radius = 4.5,
    burnTickDamage = 18,
    burnTickInterval = 0.45,
    attackerCallsign = 'ANNIHILATOR',
    launchOrigin?: THREE.Vector3
  ): void {
    let slot = this.units.find((u) => !u.active);
    if (!slot) {
      slot = this.units[0];
    }
    slot.spawn(
      targetPos,
      warningDuration,
      burnDuration,
      radius,
      burnTickDamage,
      burnTickInterval,
      attackerCallsign,
      launchOrigin
    );
  }

  public update(
    dt: number,
    playerMech: CoreMech,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.active) {
        u.update(dt, playerMech, particles, onCameraShake);
      }
    }
  }

  public releaseAll(): void {
    for (let i = 0; i < this.units.length; i++) {
      this.units[i].deactivate();
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.units.length; i++) {
      this.units[i].deactivate();
      this.scene.remove(this.units[i].group);
      this.units[i].dispose();
    }
    this.units.length = 0;
  }
}

// ============================================================================
// 2. Boss Slam Landing Shockwave Warning & Expanding Blast Wave
// ============================================================================

export class BossShockwaveEffect {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();

  private mode: 'IDLE' | 'WARNING' | 'BLAST' = 'IDLE';
  private elapsed = 0;
  private duration = 1.5;
  private radius = 17.0;

  // Warning visuals
  private readonly warnGroup = new THREE.Group();
  private readonly warnFillDisc: THREE.Mesh;
  private readonly warnOuterRing: THREE.Mesh;
  private readonly warnInnerRing: THREE.Mesh;
  private readonly warnFillMat: THREE.MeshBasicMaterial;
  private readonly warnRingMat: THREE.MeshBasicMaterial;

  // Expanding blast shockwave visuals
  private readonly blastGroup = new THREE.Group();
  private readonly blastWaveTorus: THREE.Mesh;
  private readonly blastGroundDisc: THREE.Mesh;
  private readonly blastWaveMat: THREE.MeshBasicMaterial;
  private readonly blastGroundMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.visible = false;

    this.warnFillMat = new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.warnRingMat = new THREE.MeshBasicMaterial({
      color: 0xff3b1d,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.warnFillDisc = new THREE.Mesh(_sharedDiscGeo, this.warnFillMat);
    this.warnFillDisc.position.y = 0.09;

    this.warnOuterRing = new THREE.Mesh(_sharedOuterRingGeo, this.warnRingMat);
    this.warnOuterRing.position.y = 0.12;

    this.warnInnerRing = new THREE.Mesh(_sharedInnerRingGeo, this.warnRingMat);
    this.warnInnerRing.position.y = 0.13;

    const crossH = new THREE.Mesh(_sharedCrossBarHGeo, this.warnRingMat);
    crossH.position.y = 0.13;
    const crossV = new THREE.Mesh(_sharedCrossBarVGeo, this.warnRingMat);
    crossV.position.y = 0.13;

    this.warnGroup.add(
      this.warnFillDisc,
      this.warnOuterRing,
      this.warnInnerRing,
      crossH,
      crossV
    );
    this.root.add(this.warnGroup);

    // Blast visuals
    this.blastWaveMat = new THREE.MeshBasicMaterial({
      color: 0xff6a00,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.blastGroundMat = new THREE.MeshBasicMaterial({
      color: 0xff3b1d,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.blastWaveTorus = new THREE.Mesh(
      _sharedShockwaveTorusGeo,
      this.blastWaveMat
    );
    this.blastWaveTorus.position.y = 0.65;

    this.blastGroundDisc = new THREE.Mesh(_sharedDiscGeo, this.blastGroundMat);
    this.blastGroundDisc.position.y = 0.14;

    this.blastGroup.add(this.blastWaveTorus, this.blastGroundDisc);
    this.blastGroup.visible = false;
    this.root.add(this.blastGroup);

    this.scene.add(this.root);
  }

  public startWarning(
    targetPos: THREE.Vector3,
    radius = 17.0,
    duration = 1.5
  ): void {
    this.mode = 'WARNING';
    this.elapsed = 0;
    this.duration = Math.max(0.3, duration);
    this.radius = radius;

    this.root.position.set(targetPos.x, 0, targetPos.z);
    this.root.visible = true;

    this.warnGroup.visible = true;
    this.warnGroup.scale.set(radius, 1, radius);
    this.warnFillDisc.scale.set(0.06, 1, 0.06);
    this.warnFillMat.opacity = 0.22;
    this.warnRingMat.opacity = 0.95;

    this.blastGroup.visible = false;
  }

  public triggerBlast(
    targetPos: THREE.Vector3,
    radius = 17.0,
    blastDuration = 0.8
  ): void {
    this.mode = 'BLAST';
    this.elapsed = 0;
    this.duration = Math.max(0.35, blastDuration);
    this.radius = radius;

    this.root.position.set(targetPos.x, 0, targetPos.z);
    this.root.visible = true;

    this.warnGroup.visible = false;
    this.warnFillMat.opacity = 0;
    this.warnRingMat.opacity = 0;

    this.blastGroup.visible = true;
    this.blastWaveTorus.scale.set(0.15 * radius, 0.85, 0.15 * radius);
    this.blastGroundDisc.scale.set(radius, 1, radius);
    this.blastWaveMat.opacity = 0.96;
    this.blastGroundMat.opacity = 0.62;
  }

  public update(dt: number): void {
    if (this.mode === 'IDLE') return;
    this.elapsed += dt;

    if (this.mode === 'WARNING') {
      // [Phase 97 Req 1] Safety auto-expire so warning rings can never remain stuck on the floor
      // if an intro cutscene is skipped or interrupted before triggerBlast() fires.
      if (this.elapsed >= this.duration + 0.15) {
        this.reset();
        return;
      }
      const progress = Math.min(1, this.elapsed / this.duration);
      const fill = Math.max(0.06, progress);
      this.warnFillDisc.scale.set(fill, 1, fill);
      this.warnInnerRing.rotation.y += dt * 2.2;
      const pulse = 0.72 + Math.sin(this.elapsed * 22.0) * 0.26;
      this.warnRingMat.opacity = pulse;
      this.warnFillMat.opacity = 0.18 + progress * 0.28;
      return;
    }

    // BLAST mode: rapidly expand shockwave ring & fade ground scorch cleanly to 0, then immediately hide
    const t = Math.min(1, this.elapsed / this.duration);
    const easeOut = 1 - Math.pow(1 - t, 3);
    const waveR = this.radius * (0.18 + easeOut * 1.12);
    this.blastWaveTorus.scale.set(waveR, 1.0 + easeOut * 1.4, waveR);
    this.blastWaveTorus.position.y = 0.55 + easeOut * 1.65;
    this.blastWaveMat.opacity = Math.max(0, (1 - t) * 0.95);
    this.blastGroundMat.opacity = Math.max(0, (1 - t) * 0.55);

    if (t >= 1) {
      this.reset();
    }
  }

  public reset(): void {
    this.mode = 'IDLE';
    this.elapsed = 0;
    this.root.visible = false;
    this.warnGroup.visible = false;
    this.blastGroup.visible = false;
    this.warnFillMat.opacity = 0;
    this.warnRingMat.opacity = 0;
    this.blastWaveMat.opacity = 0;
    this.blastGroundMat.opacity = 0;
  }

  public dispose(): void {
    this.reset();
    this.scene.remove(this.root);
    this.warnFillMat.dispose();
    this.warnRingMat.dispose();
    this.blastWaveMat.dispose();
    this.blastGroundMat.dispose();
  }
}
