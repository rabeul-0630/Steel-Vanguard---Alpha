/**
 * @file ParticlePoolManager.ts
 * @description Phase 9.2 High-Performance Object-Pooled Particle & Beam Effect System.
 * Supports:
 * 1. Railgun Instant Laser Beam Trail (`spawnRailgunBeam`):
 *    - Stretches a glowing `CylinderGeometry` (`MeshBasicMaterial`) from muzzle `startPos` to `endPos`
 *      (wall hit or enemy hit) and rapidly thins/fades over 0.24s.
 * 2. Missile Launcher Dedicated Explosion (`spawnMissileExplosion`):
 *    - Expanding glowing Fireball `SphereGeometry` at impact center + Shockwave Ring + 24 360-degree shrapnel particles.
 * 3. Flamethrower Expanding Cone Billboards (`spawnFlameConeBillboards`):
 *    - Semi-transparent orange/red `PlaneGeometry` sheets that start narrow at the muzzle and expand wide as they travel.
 */

import * as THREE from 'three';
import { ObjectPool, Poolable, disposeObject3D } from '../../core/ObjectPool';
import { WeaponType } from '../../config/WeaponConfig';

// Shared low-poly geometries across all pooled particles (4~8 segments, Zero runtime geometry allocation)
const _sharedBoxFragmentGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);

// [Phase 74 Req 3] Shared low-poly brass cylinder geometry & material for physical shell casing ejection pool
const _sharedBrassShellGeo = (() => {
  const geo = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 8, 1, false);
  geo.rotateX(Math.PI / 2);
  return geo;
})();

const _sharedBrassShellMat = new THREE.MeshStandardMaterial({
  color: 0xeab308,
  emissive: 0x713f12,
  emissiveIntensity: 0.35,
  roughness: 0.26,
  metalness: 0.88,
});

const _sharedRingGeo = (() => {
  const geo = new THREE.RingGeometry(0.35, 0.52, 8);
  geo.rotateX(-Math.PI / 2);
  return geo;
})();

// Unit-length low-poly cylinder along +Z (0..1) for Railgun Laser Beam Trails (6 segments)
const _sharedLaserBeamGeo = (() => {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, false);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, 0.5);
  return geo;
})();

// Low-poly Sphere geometry for Missile Explosion Expanding Fireball (6x5 segments)
const _sharedFireballSphereGeo = new THREE.SphereGeometry(1.0, 6, 5);

// Plane geometry for Flamethrower Expanding Cone Particles
const _sharedFlamePlaneGeo = new THREE.PlaneGeometry(0.9, 0.9);

// [Phase 21 Req 3] Shared Horizontal & Tilted Fake Light Flash Plane Geometry (MeshBasicMaterial, Zero PointLight overhead)
const _sharedFakeLightPlaneGeo = (() => {
  const geo = new THREE.PlaneGeometry(1.0, 1.0);
  geo.rotateX(-Math.PI / 2);
  return geo;
})();

// Elongated thruster wake prism geometry for Thruster Boost trailing particles
const _sharedHoverWakeGeo = new THREE.BoxGeometry(0.3, 0.12, 0.78);

const _tempVel = new THREE.Vector3();
const _jitterVec = new THREE.Vector3();
const _nozzleOffset = new THREE.Vector3();
const _nozzleWorldPos = new THREE.Vector3();
const _breechWorldPos = new THREE.Vector3();
const _ejectRightVec = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _skyOrigin = new THREE.Vector3();
const _groundTarget = new THREE.Vector3();
const _colorYellow = new THREE.Color(0xfef08a);
const _colorOrange = new THREE.Color(0xf97316);
const _colorCrimson = new THREE.Color(0xdc2626);
const _colorCyanCore = new THREE.Color(0xe0f2fe);
const _colorCyanPlasma = new THREE.Color(0x06b6d4);

type ParticleMode =
  | 'box'
  | 'ring'
  | 'beam'
  | 'sphere_fireball'
  | 'flame_plane'
  | 'hover_trail'
  | 'fake_light_plane';

export class PooledParticle implements Poolable {
  public active = false;
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.MeshBasicMaterial;
  public readonly velocity = new THREE.Vector3();
  public readonly angularVelocity = new THREE.Vector3();

  private mode: ParticleMode = 'box';
  private age = 0;
  private lifetime = 0.4;
  private initialScale = 1;
  private targetScale = 1;
  private beamLength = 1;

  constructor() {
    this.material = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(_sharedBoxFragmentGeo, this.material);
    // [Phase 45 Requirement 3] Explicitly exclude all particles from shadow map calculations
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
  }

  public initBoxFragment(
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex: number,
    scale: number,
    lifetime: number
  ): void {
    this.mode = 'box';
    this.mesh.geometry = _sharedBoxFragmentGeo;
    this.mesh.position.copy(origin);
    this.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    this.velocity.copy(vel);
    this.angularVelocity.set(
      (Math.random() - 0.5) * 15,
      (Math.random() - 0.5) * 15,
      (Math.random() - 0.5) * 15
    );
    this.material.color.setHex(colorHex);
    this.material.opacity = 1;
    this.initialScale = scale;
    this.mesh.scale.setScalar(scale);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  public initShockwaveRing(
    origin: THREE.Vector3,
    colorHex: number,
    maxScale: number,
    lifetime: number
  ): void {
    this.mode = 'ring';
    this.mesh.geometry = _sharedRingGeo;
    this.mesh.position.set(origin.x, Math.max(0.06, origin.y), origin.z);
    this.mesh.rotation.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.material.color.setHex(colorHex);
    this.material.opacity = 0.92;
    this.initialScale = 0.3;
    this.targetScale = maxScale;
    this.mesh.scale.setScalar(0.3);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  /**
   * Instant Linear Laser Beam Trail from `startPos` to `endPos`.
   */
  public initLaserBeam(
    startPos: THREE.Vector3,
    endPos: THREE.Vector3,
    thickness: number,
    length: number,
    colorHex: number,
    opacity: number,
    lifetime: number
  ): void {
    this.mode = 'beam';
    this.mesh.geometry = _sharedLaserBeamGeo;
    this.mesh.position.copy(startPos);
    this.mesh.lookAt(endPos);
    this.velocity.set(0, 0, 0);
    this.material.color.setHex(colorHex);
    this.material.opacity = opacity;
    this.initialScale = thickness;
    this.beamLength = Math.max(0.1, length);
    this.mesh.scale.set(thickness, thickness, this.beamLength);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  /**
   * Missile Explosion Expanding Fireball Sphere at impact point.
   */
  public initFireballSphere(
    origin: THREE.Vector3,
    startRadius: number,
    maxRadius: number,
    colorHex: number,
    lifetime: number
  ): void {
    this.mode = 'sphere_fireball';
    this.mesh.geometry = _sharedFireballSphereGeo;
    this.mesh.position.copy(origin);
    this.mesh.rotation.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.material.color.setHex(colorHex);
    this.material.opacity = 0.92;
    this.initialScale = startRadius;
    this.targetScale = maxRadius;
    this.mesh.scale.setScalar(startRadius);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  /**
   * Flamethrower Cone-Expanding Semi-Transparent Flame Plane.
   */
  public initFlamePlane(
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    startScale: number,
    endScale: number,
    lifetime: number
  ): void {
    this.mode = 'flame_plane';
    this.mesh.geometry = _sharedFlamePlaneGeo;
    this.mesh.position.copy(origin);
    this.mesh.rotation.set(
      -Math.PI / 2 + (Math.random() - 0.5) * 0.6,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2
    );
    this.velocity.copy(vel);
    this.angularVelocity.set(0, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 5);
    this.material.color.copy(_colorYellow);
    this.material.opacity = 0.78;
    this.initialScale = startScale;
    this.targetScale = endScale;
    this.mesh.scale.setScalar(startScale);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  /**
   * High-velocity Thruster Boost wake instance that stretches along the movement vector
   * and dissipates (thins + fades out).
   */
  public initHoverTrail(
    origin: THREE.Vector3,
    moveDirection: THREE.Vector3,
    driftVel: THREE.Vector3,
    scale: number,
    lengthScale: number,
    lifetime: number
  ): void {
    this.mode = 'hover_trail';
    this.mesh.geometry = _sharedHoverWakeGeo;
    this.mesh.position.copy(origin);
    _lookTarget.copy(origin).add(moveDirection);
    this.mesh.lookAt(_lookTarget);
    this.velocity.copy(driftVel);
    this.material.color.copy(_colorCyanCore);
    this.material.opacity = 0.86;
    this.initialScale = scale;
    this.targetScale = lengthScale;
    this.mesh.scale.set(scale, scale, lengthScale);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  /**
   * [Phase 21 Req 3] Fake Light VFX Plane (`MeshBasicMaterial` expanding semi-transparent plane):
   * Replaces expensive `PointLight` shader calculations on rapid-fire weapons (Twin Cannon, Missile Launcher, Gatling).
   */
  public initFakeLightPlane(
    origin: THREE.Vector3,
    colorHex: number,
    startScale: number,
    maxScale: number,
    initialOpacity: number,
    lifetime: number
  ): void {
    this.mode = 'fake_light_plane';
    this.mesh.geometry = _sharedFakeLightPlaneGeo;
    this.mesh.position.set(origin.x, Math.max(0.12, origin.y * 0.35), origin.z);
    this.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
    this.velocity.set(0, 0, 0);
    this.material.color.setHex(colorHex);
    this.material.opacity = initialOpacity;
    this.initialScale = startScale;
    this.targetScale = maxScale;
    this.mesh.scale.setScalar(startScale);
    this.age = 0;
    this.lifetime = lifetime;
    this.mesh.visible = true;
  }

  public update(dt: number): boolean {
    this.age += dt;
    if (this.age >= this.lifetime) {
      return false;
    }

    const progress = this.age / this.lifetime;

    if (this.mode === 'fake_light_plane') {
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const s = THREE.MathUtils.lerp(this.initialScale, this.targetScale, easeOut);
      this.mesh.scale.setScalar(s);
      this.material.opacity = (1 - progress) * (1 - progress) * 0.78;
    } else if (this.mode === 'ring') {
      const s = THREE.MathUtils.lerp(
        this.initialScale,
        this.targetScale,
        1 - Math.pow(1 - progress, 2)
      );
      this.mesh.scale.setScalar(s);
      this.material.opacity = (1 - progress) * 0.88;
    } else if (this.mode === 'beam') {
      const remaining = 1 - progress;
      const radius = this.initialScale * remaining;
      this.mesh.scale.set(radius, radius, this.beamLength);
      this.material.opacity = remaining;
    } else if (this.mode === 'sphere_fireball') {
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const currentRadius = THREE.MathUtils.lerp(this.initialScale, this.targetScale, easeOut);
      this.mesh.scale.setScalar(currentRadius);
      if (progress < 0.45) {
        this.material.color.lerpColors(_colorYellow, _colorOrange, progress / 0.45);
      } else {
        this.material.color.lerpColors(_colorOrange, _colorCrimson, (progress - 0.45) / 0.55);
      }
      this.material.opacity = (1 - progress) * 0.85;
    } else if (this.mode === 'flame_plane') {
      this.mesh.position.addScaledVector(this.velocity, dt);
      // [Phase 53 Req 3] Reduced flame drag (-1.7 vs -2.2) so spray particles carry 25~30% farther
      this.velocity.multiplyScalar(Math.exp(-1.7 * dt));
      this.mesh.rotation.z += this.angularVelocity.z * dt;

      const currentScale = THREE.MathUtils.lerp(this.initialScale, this.targetScale, progress);
      this.mesh.scale.setScalar(currentScale);

      if (progress < 0.35) {
        this.material.color.lerpColors(_colorYellow, _colorOrange, progress / 0.35);
      } else {
        this.material.color.lerpColors(_colorOrange, _colorCrimson, (progress - 0.35) / 0.65);
      }
      this.material.opacity = (1 - progress) * 0.72;
    } else if (this.mode === 'hover_trail') {
      this.mesh.position.addScaledVector(this.velocity, dt);
      this.velocity.multiplyScalar(Math.exp(-4.5 * dt));

      const remaining = Math.max(0.01, 1.0 - progress);
      this.material.color.lerpColors(_colorCyanCore, _colorCyanPlasma, progress);
      this.mesh.scale.set(
        this.initialScale * (0.4 + 0.6 * remaining),
        this.initialScale * remaining,
        this.targetScale * (0.55 + 0.45 * remaining)
      );
      this.material.opacity = remaining * 0.85;
    } else {
      this.mesh.position.addScaledVector(this.velocity, dt);
      this.mesh.rotation.x += this.angularVelocity.x * dt;
      this.mesh.rotation.y += this.angularVelocity.y * dt;
      this.mesh.rotation.z += this.angularVelocity.z * dt;

      this.velocity.y -= 16.0 * dt;
      this.velocity.multiplyScalar(Math.exp(-3.2 * dt));
      if (this.mesh.position.y < 0.08) {
        this.mesh.position.y = 0.08;
        this.velocity.y *= -0.5;
      }

      const remainingRatio = Math.max(0.01, 1.0 - progress);
      this.mesh.scale.setScalar(this.initialScale * remainingRatio);
      this.material.opacity = remainingRatio;
    }

    return true;
  }

  public reset(): void {
    this.mesh.visible = false;
    this.velocity.set(0, 0, 0);
    this.age = 0;
  }

  public dispose(): void {
    this.material.dispose();
  }
}

interface DynamicFlashLight {
  readonly light: THREE.PointLight;
  active: boolean;
  age: number;
  lifetime: number;
  maxIntensity: number;
}

/**
 * [Phase 74 Requirement 3] Reusable Physical Brass Shell Casing instance managed by a fixed-size Ring Buffer Pool.
 * Zero runtime allocations: shares `_sharedBrassShellGeo` and `_sharedBrassShellMat`, follows a parabolic arc
 * under gravity, bounces 1-2 times on the ground (`y = 0.08`), and despawns cleanly.
 */
class PooledShellCasing {
  public active = false;
  public readonly mesh: THREE.Mesh;
  public readonly velocity = new THREE.Vector3();
  public readonly angularVelocity = new THREE.Vector3();
  private age = 0;
  private lifetime = 1.2;
  private radiusScale = 0.08;
  private lengthScale = 0.4;
  private bounceCount = 0;

  constructor() {
    this.mesh = new THREE.Mesh(_sharedBrassShellGeo, _sharedBrassShellMat);
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
  }

  public spawn(
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    radius: number,
    length: number,
    lifetime: number
  ): void {
    this.active = true;
    this.age = 0;
    this.lifetime = lifetime;
    this.radiusScale = radius;
    this.lengthScale = length;
    this.bounceCount = 0;
    this.mesh.position.copy(origin);
    this.mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    this.mesh.scale.set(radius, radius, length);
    this.velocity.copy(vel);
    this.angularVelocity.set(
      (Math.random() - 0.5) * 18.0,
      (Math.random() - 0.5) * 16.0,
      (Math.random() - 0.5) * 20.0
    );
    this.mesh.visible = true;
  }

  public update(dt: number): void {
    if (!this.active) return;
    this.age += dt;
    if (this.age >= this.lifetime) {
      this.reset();
      return;
    }

    this.mesh.position.addScaledVector(this.velocity, dt);
    this.velocity.y -= 19.6 * dt;

    this.mesh.rotation.x += this.angularVelocity.x * dt;
    this.mesh.rotation.y += this.angularVelocity.y * dt;
    this.mesh.rotation.z += this.angularVelocity.z * dt;

    const groundY = Math.max(0.06, this.radiusScale * 1.1);
    if (this.mesh.position.y <= groundY) {
      this.mesh.position.y = groundY;
      if (this.bounceCount < 2 && Math.abs(this.velocity.y) > 1.1) {
        this.velocity.y = Math.abs(this.velocity.y) * 0.44;
        this.velocity.x *= 0.68;
        this.velocity.z *= 0.68;
        this.angularVelocity.multiplyScalar(0.65);
        this.bounceCount++;
      } else {
        this.velocity.y = 0;
        this.velocity.x *= Math.exp(-8.0 * dt);
        this.velocity.z *= Math.exp(-8.0 * dt);
        this.angularVelocity.multiplyScalar(Math.exp(-10.0 * dt));
      }
    }

    // Shrink smoothly over the final 25% of lifetime so despawn is seamless
    const progress = this.age / this.lifetime;
    if (progress > 0.75) {
      const shrink = Math.max(0.01, (1.0 - progress) / 0.25);
      this.mesh.scale.set(
        this.radiusScale * shrink,
        this.radiusScale * shrink,
        this.lengthScale * shrink
      );
    }
  }

  public reset(): void {
    this.active = false;
    this.mesh.visible = false;
    this.velocity.set(0, 0, 0);
    this.age = 0;
  }
}

const MAX_POOLED_SHELL_CASINGS = 50;

export class ParticlePoolManager {
  public readonly group = new THREE.Group();
  private readonly pool: ObjectPool<PooledParticle>;
  private readonly allParticles: PooledParticle[] = [];
  /**
   * [Phase 74 Requirement 3] Fixed-size Ring Buffer Object Pool for Physical Brass Shell Casings (Zero GC/Allocation).
   */
  private readonly shellCasings: PooledShellCasing[] = [];
  private shellCasingCursor = 0;
  /**
   * [Phase 21 Req 3] Anti-Lag Fake Light System:
   * Strictly ONLY 1 PointLight is permitted across all weapon VFX, reserved EXCLUSIVELY for Smoothbore Cannon firing!
   * All other weapons (Twin Cannon, Missile Launcher, Machine Gun, etc.) use `MeshBasicMaterial` Fake Light Planes.
   */
  private readonly smoothboreFlashLight: DynamicFlashLight;

  private isWarmedUp = false;

  constructor(scene: THREE.Scene, initialCapacity = 0) {
    this.group.name = 'PooledParticlesLayer';
    scene.add(this.group);

    this.pool = new ObjectPool<PooledParticle>(() => {
      const p = new PooledParticle();
      this.allParticles.push(p);
      this.group.add(p.mesh);
      return p;
    }, initialCapacity);

    // Strictly 1 reusable PointLight reserved exclusively for Smoothbore Cannon muzzle blast
    const light = new THREE.PointLight(0xff4d6d, 0, 26, 1.5);
    light.visible = false;
    this.group.add(light);
    this.smoothboreFlashLight = {
      light,
      active: false,
      age: 0,
      lifetime: 0.24,
      maxIntensity: 11.5,
    };
  }

  private ensureShellCasings(): void {
    if (this.shellCasings.length >= MAX_POOLED_SHELL_CASINGS) return;
    for (let i = this.shellCasings.length; i < MAX_POOLED_SHELL_CASINGS; i++) {
      const casing = new PooledShellCasing();
      this.shellCasings.push(casing);
      this.group.add(casing.mesh);
    }
  }

  /**
   * [Phase 91] Lazily pre-allocates VFX particles and brass shell casings once when deploying into battle
   * so Title/Hangar initial boot has zero VFX pool overhead.
   */
  public ensureWarmedUp(targetParticleCapacity = 220): void {
    if (this.isWarmedUp) return;
    this.pool.preallocate(targetParticleCapacity);
    this.ensureShellCasings();
    this.isWarmedUp = true;
  }

  /**
   * [Phase 74 Requirement 3] Ejects a pooled physical brass shell casing from the weapon's breech port:
   * - `smoothboreCannon` (TITAN-120): Ejects a heavy large-caliber brass shell casing (`radius: 0.13m, length: 0.64m`)
   *   from the rear/side breech in a high parabolic arc with 1-2 ground bounces + emits light-grey breech propellant smoke.
   * - `twinCannon` (VULCAN-2): Ejects a medium autocannon brass shell casing (`radius: 0.072m, length: 0.36m`) on every shot.
   * - `machineGun` (EAGLE-C Gatling): Ejects a compact brass shell casing (`radius: 0.048m, length: 0.24m`) every 3rd shot
   *   so high-RPM firing stays 100% lag-free.
   */
  public spawnShellCasing(
    muzzlePos: THREE.Vector3,
    shotDir: THREE.Vector3,
    armSide: 'left' | 'right',
    weaponId: WeaponType,
    shotNumber = 1,
    ejectionWorldPos?: THREE.Vector3
  ): void {
    if (
      weaponId !== 'smoothboreCannon' &&
      weaponId !== 'twinCannon' &&
      weaponId !== 'machineGun'
    ) {
      return;
    }
    this.ensureShellCasings();

    // Throttle Gatling shell ejection to 1 casing every 3rd round for rock-solid frame time
    if (weaponId === 'machineGun' && shotNumber % 3 !== 0) {
      return;
    }

    const sideSign = armSide === 'left' ? -1 : 1;
    // Right-hand perpendicular vector on XZ plane relative to shotDir: (-shotDir.z, 0, shotDir.x)
    _ejectRightVec.set(-shotDir.z * sideSign, 0, shotDir.x * sideSign);
    if (_ejectRightVec.lengthSq() < 0.001) {
      _ejectRightVec.set(sideSign, 0, 0);
    } else {
      _ejectRightVec.normalize();
    }

    if (ejectionWorldPos) {
      _breechWorldPos.copy(ejectionWorldPos);
      _breechWorldPos.y = Math.max(0.65, _breechWorldPos.y);
    } else {
      const breechBackOffset =
        weaponId === 'smoothboreCannon'
          ? 2.05
          : weaponId === 'twinCannon'
          ? 1.55
          : 1.65;
      const breechOutboardOffset =
        weaponId === 'smoothboreCannon' ? 0.3 : 0.24;

      _breechWorldPos
        .copy(muzzlePos)
        .addScaledVector(shotDir, -breechBackOffset)
        .addScaledVector(_ejectRightVec, breechOutboardOffset);
      _breechWorldPos.y = Math.max(0.65, muzzlePos.y + 0.04);
    }

    const lateralSpeed =
      weaponId === 'smoothboreCannon'
        ? 3.8 + Math.random() * 1.4
        : 3.1 + Math.random() * 1.6;
    const upSpeed =
      weaponId === 'smoothboreCannon'
        ? 5.2 + Math.random() * 1.4
        : 4.0 + Math.random() * 1.5;
    const backwardSpeed =
      weaponId === 'smoothboreCannon'
        ? 1.6 + Math.random() * 0.9
        : 0.8 + Math.random() * 0.8;

    _tempVel
      .copy(_ejectRightVec)
      .multiplyScalar(lateralSpeed)
      .addScaledVector(shotDir, -backwardSpeed);
    _tempVel.y = upSpeed;

    const casing = this.shellCasings[this.shellCasingCursor];
    this.shellCasingCursor =
      (this.shellCasingCursor + 1) % MAX_POOLED_SHELL_CASINGS;

    if (weaponId === 'smoothboreCannon') {
      casing.spawn(_breechWorldPos, _tempVel, 0.13, 0.64, 1.45);

      // Emit 2 subtle puffs of light-grey breech propellant smoke when the Smoothbore breech opens
      for (let i = 0; i < 2; i++) {
        const smoke = this.pool.acquire();
        _jitterVec
          .copy(_ejectRightVec)
          .multiplyScalar(1.4 + Math.random() * 1.2)
          .addScaledVector(shotDir, -0.7 - Math.random() * 0.6);
        _jitterVec.y = 1.8 + Math.random() * 1.4;
        smoke.initBoxFragment(
          _breechWorldPos,
          _jitterVec,
          i === 0 ? 0xcbd5e1 : 0x94a3b8,
          1.15 + Math.random() * 0.45,
          0.38 + Math.random() * 0.14
        );
      }
    } else if (weaponId === 'twinCannon') {
      casing.spawn(_breechWorldPos, _tempVel, 0.072, 0.36, 0.95);
    } else {
      casing.spawn(_breechWorldPos, _tempVel, 0.048, 0.24, 0.78);
    }
  }

  /**
   * [Phase 21 Req 3] Triggers the single permitted PointLight EXCLUSIVELY when the Smoothbore Cannon fires.
   */
  public triggerSmoothboreMuzzleLight(muzzlePos: THREE.Vector3): void {
    const slot = this.smoothboreFlashLight;
    slot.active = true;
    slot.age = 0;
    slot.lifetime = 0.24;
    slot.maxIntensity = 11.5;
    slot.light.color.setHex(0xffb4a2);
    slot.light.intensity = 11.5;
    slot.light.distance = 26.0;
    slot.light.position.set(muzzlePos.x, Math.max(1.2, muzzlePos.y), muzzlePos.z);
    slot.light.visible = true;
  }

  /**
   * Spawns a zero-cost `MeshBasicMaterial` Fake Light Flash Plane on the ground/target (No PointLight shader cost).
   */
  public spawnFakeLightFlash(
    pos: THREE.Vector3,
    colorHex: number,
    startScale: number,
    maxScale: number,
    lifetime = 0.22
  ): void {
    const fakeLight = this.pool.acquire();
    fakeLight.initFakeLightPlane(pos, colorHex, startScale, maxScale, 0.78, lifetime);
  }

  /**
   * Spawns a straight-line Railgun Laser Beam Trail.
   */
  public spawnRailgunBeam(startPos: THREE.Vector3, endPos: THREE.Vector3): void {
    const length = startPos.distanceTo(endPos);
    if (length < 0.05) return;

    // 1. Razor-Thin White-Cyan Inner Core Laser Beam (0.055m width)
    const coreBeam = this.pool.acquire();
    coreBeam.initLaserBeam(startPos, endPos, 0.055, length, 0xe0f2fe, 1.0, 0.22);

    // 2. Tight High-Voltage Cyan Outer Plasma Sheath (0.13m width)
    const outerBeam = this.pool.acquire();
    outerBeam.initLaserBeam(startPos, endPos, 0.13, length, 0x38bdf8, 0.65, 0.26);

    // 3. Optimized impact burst (4 sparks instead of 12)
    this.spawnImpactBurst(endPos, 0x38bdf8, 4, 1.8);
  }

  /**
   * [Phase 53 Req 3] Spawns expanding flame planes for the Flamethrower with +25~30% increased forward speed and lifetime.
   */
  public spawnFlameConeParticle(muzzlePos: THREE.Vector3, coneDirection: THREE.Vector3): void {
    const p = this.pool.acquire();
    _jitterVec.set(
      (Math.random() - 0.5) * 2.4,
      (Math.random() - 0.3) * 1.1,
      (Math.random() - 0.5) * 2.4
    );
    _tempVel
      .copy(coneDirection)
      .multiplyScalar(22.5 + Math.random() * 5.5)
      .add(_jitterVec);
    p.initFlamePlane(
      muzzlePos,
      _tempVel,
      0.34,
      2.65 + Math.random() * 0.7,
      0.42 + Math.random() * 0.1
    );
  }

  public spawnMuzzleFlash(
    muzzlePos: THREE.Vector3,
    fireDir: THREE.Vector3,
    colorHex: number,
    intensityScale = 1.0
  ): void {
    // [Phase 21 Req 3] Fake Light VFX Plane at muzzle instead of PointLight
    const fakeLight = this.pool.acquire();
    fakeLight.initFakeLightPlane(
      muzzlePos,
      colorHex,
      0.85 * intensityScale,
      3.4 * intensityScale,
      0.68,
      0.11
    );

    const count = Math.max(1, Math.round(1 * intensityScale));
    for (let i = 0; i < count; i++) {
      const p = this.pool.acquire();
      _jitterVec.set(
        (Math.random() - 0.5) * 5,
        (Math.random() - 0.3) * 3,
        (Math.random() - 0.5) * 5
      );
      _tempVel
        .copy(fireDir)
        .multiplyScalar(8 + Math.random() * 8)
        .add(_jitterVec);
      p.initBoxFragment(
        muzzlePos,
        _tempVel,
        colorHex,
        (0.65 + Math.random() * 0.4) * intensityScale,
        0.1 + Math.random() * 0.06
      );
    }
  }

  /**
   * [Phase 21 Req 3] Optimized Missile & Twin Cannon Micro-Splash Explosion Effect (Zero PointLight!):
   * - Uses `MeshBasicMaterial` expanding Fake Light Plane + Fireball Sphere + Shockwave Ring + Shrapnel
   */
  public spawnMissileExplosion(hitPos: THREE.Vector3, splashRadius = 5.2): void {
    const palette = [0xfef08a, 0xf97316, 0xef4444, 0xf59e0b];

    // 1. Expanding Blast Thermal Sphere (6x5 low-poly sphere, MeshBasicMaterial)
    const outerSphere = this.pool.acquire();
    outerSphere.initFireballSphere(hitPos, 0.45, splashRadius * 0.85, 0xf97316, 0.28);

    // 2. Ground Splash Radius Shockwave Ring & Fake Light Flash Plane (NO PointLight!)
    const ring = this.pool.acquire();
    ring.initShockwaveRing(hitPos, 0xf97316, splashRadius * 1.02, 0.3);

    const fakeFlash = this.pool.acquire();
    fakeFlash.initFakeLightPlane(
      hitPos,
      0xfef08a,
      splashRadius * 0.45,
      splashRadius * 2.15,
      0.82,
      0.24
    );

    // 3. Scaled radial shrapnel fragments (4 for Twin Cannon micro-splash, 7 for Missile Pod)
    const fragmentCount = splashRadius <= 2.5 ? 4 : 7;
    for (let i = 0; i < fragmentCount; i++) {
      const p = this.pool.acquire();
      const theta = (i / fragmentCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const horizSpeed = (6 + Math.random() * 12) * Math.min(1.0, splashRadius / 4.0);
      const upSpeed = 3.5 + Math.random() * 8;

      _tempVel.set(
        Math.cos(theta) * horizSpeed,
        upSpeed,
        Math.sin(theta) * horizSpeed
      );

      const colorHex = palette[i % palette.length];
      const startScale = (0.85 + Math.random() * 0.75) * Math.min(1.1, splashRadius / 3.2);
      const duration = 0.22 + Math.random() * 0.14;

      p.initBoxFragment(hitPos, _tempVel, colorHex, startScale, duration);
    }
  }

  public spawnImpactBurst(
    hitPos: THREE.Vector3,
    colorHex: number,
    sparkCount = 3,
    ringScale = 1.6
  ): void {
    const ring = this.pool.acquire();
    ring.initShockwaveRing(hitPos, colorHex, ringScale, 0.22);

    // [Phase 17 Req 2] Cap impact burst sparks to keep frame time flat
    const cappedCount = Math.min(4, sparkCount);
    for (let i = 0; i < cappedCount; i++) {
      const p = this.pool.acquire();
      const angle = Math.random() * Math.PI * 2;
      const speed = 5 + Math.random() * 11;
      _tempVel.set(
        Math.cos(angle) * speed,
        3 + Math.random() * 7,
        Math.sin(angle) * speed
      );
      p.initBoxFragment(
        hitPos,
        _tempVel,
        colorHex,
        0.7 + Math.random() * 0.6,
        0.18 + Math.random() * 0.14
      );
    }
  }

  /**
   * [Phase 28 Requirement 3] Spawns optimized Blue Thruster / Booster plasma exhaust particles
   * directly from the lower-body (`legs`) physical thruster nozzle coordinates.
   */
  public spawnThrusterBoostExhaust(
    chassisPos: THREE.Vector3,
    chassisQuat: THREE.Quaternion,
    velocity: THREE.Vector3,
    nozzleLocalPositions?: readonly THREE.Vector3[]
  ): void {
    const speed = Math.hypot(velocity.x, velocity.z);
    if (speed < 0.5) return;

    const moveDirX = velocity.x / speed;
    const moveDirZ = velocity.z / speed;
    const moveDir = _nozzleOffset.set(moveDirX, 0, moveDirZ);

    if (nozzleLocalPositions && nozzleLocalPositions.length > 0) {
      const chosenNozzle =
        nozzleLocalPositions[
          Math.floor(Math.random() * nozzleLocalPositions.length)
        ];
      _nozzleWorldPos
        .set(
          chosenNozzle.x + (Math.random() - 0.5) * 0.12,
          chosenNozzle.y + (Math.random() - 0.5) * 0.1,
          chosenNozzle.z - 0.15
        )
        .applyQuaternion(chassisQuat)
        .add(chassisPos);
    } else {
      const sideJitter = (Math.random() - 0.5) * 0.56;
      _nozzleWorldPos
        .set(sideJitter, 1.24 + (Math.random() - 0.5) * 0.12, -0.78)
        .applyQuaternion(chassisQuat)
        .add(chassisPos);
    }

    _tempVel.set(
      -moveDirX * (9.0 + Math.random() * 4.5) + (Math.random() - 0.5) * 1.4,
      0.15 + (Math.random() - 0.4) * 0.9,
      -moveDirZ * (9.0 + Math.random() * 4.5) + (Math.random() - 0.5) * 1.4
    );

    const wake = this.pool.acquire();
    wake.initHoverTrail(
      _nozzleWorldPos,
      moveDir,
      _tempVel,
      0.95 + Math.random() * 0.35,
      1.55 + Math.random() * 0.7,
      0.18 + Math.random() * 0.1
    );
  }

  /**
   * [Phase 31 Requirement 2-B] Spawns a vivid, razor-thin Sniper Beam Trail cutting across the map
   * after the 2.0-second red aiming laser finishes locking onto the target.
   */
  public spawnSniperBeamTrail(
    startPos: THREE.Vector3,
    endPos: THREE.Vector3
  ): void {
    const length = startPos.distanceTo(endPos);
    if (length < 0.05) return;

    // 1. Razor-Thin White-Rose Inner Core Beam (0.042m width, lingers 0.46s across map)
    const coreBeam = this.pool.acquire();
    coreBeam.initLaserBeam(
      startPos,
      endPos,
      0.042,
      length,
      0xfff1f2,
      1.0,
      0.46
    );

    // 2. Sharp Crimson-Red Outer Plasma Trail (0.095m width, lingers 0.54s across map)
    const outerBeam = this.pool.acquire();
    outerBeam.initLaserBeam(
      startPos,
      endPos,
      0.095,
      length,
      0xff1e42,
      0.85,
      0.54
    );

    // 3. Impact burst at terminal point
    this.spawnImpactBurst(endPos, 0xff1e42, 4, 1.9);
  }

  /**
   * [Phase 31 Requirement 2-C] Spawns skyward-shooting Mortar Launch Projectiles & Particle Effects
   * from the Artillery Boss's dorsal mortar battery (2.0 seconds before the ground warning zone appears).
   */
  public spawnMortarSkywardLaunch(originPos: THREE.Vector3): void {
    // 1. Muzzle blast shockwave & fake flash at dorsal mortar battery
    const flash = this.pool.acquire();
    flash.initFakeLightPlane(originPos, 0xf97316, 1.2, 4.8, 0.85, 0.28);

    const ring = this.pool.acquire();
    ring.initShockwaveRing(originPos, 0xfef08a, 2.8, 0.3);

    // 2. 3 Skyward-Streaking Mortar Shell Trails shooting high into the sky
    for (let s = 0; s < 3; s++) {
      const offsetX = (s - 1) * 0.45;
      const offsetZ = (Math.random() - 0.5) * 0.35;
      _nozzleWorldPos.set(
        originPos.x + offsetX,
        originPos.y + 0.2,
        originPos.z + offsetZ
      );
      _skyOrigin.set(
        originPos.x + offsetX * 2.2,
        originPos.y + 38.0 + s * 4.0,
        originPos.z - 6.0 + offsetZ * 2.0
      );

      const shellStreak = this.pool.acquire();
      shellStreak.initLaserBeam(
        _nozzleWorldPos,
        _skyOrigin,
        0.14,
        _nozzleWorldPos.distanceTo(_skyOrigin),
        s === 1 ? 0xfef08a : 0xf97316,
        0.95,
        0.52
      );
    }

    // 3. Rising Propellant Fire & Smoke Particles shooting skyward
    const palette = [0xfef08a, 0xf97316, 0xef4444];
    for (let i = 0; i < 8; i++) {
      const p = this.pool.acquire();
      _tempVel.set(
        (Math.random() - 0.5) * 4.5,
        26.0 + Math.random() * 18.0,
        -2.5 + (Math.random() - 0.5) * 4.5
      );
      p.initBoxFragment(
        originPos,
        _tempVel,
        palette[i % palette.length],
        1.1 + Math.random() * 0.75,
        0.48 + Math.random() * 0.22
      );
    }
  }

  /**
   * [Phase 17 Req 2 & Phase 31 Req 2-C] Spawns a Giant Explosion Pillar (Cylinder + Particles combination)
   * on top of the Orbital/Mortar Strike Warning Zone when it detonates.
   */
  public spawnOrbitalStrikeExplosion(
    centerPos: THREE.Vector3,
    radius = 7.5
  ): void {
    _skyOrigin.set(centerPos.x, 52.0, centerPos.z);
    _groundTarget.set(centerPos.x, 0.05, centerPos.z);

    // 1. Giant Dual-Layer Explosion Cylinder Pillar (실린더 기둥) from Ground to Sky (Y=52 <-> Y=0)
    const innerPillar = this.pool.acquire();
    innerPillar.initLaserBeam(
      _skyOrigin,
      _groundTarget,
      radius * 0.42,
      52.0,
      0xfef08a,
      0.98,
      0.52
    );

    const outerPillar = this.pool.acquire();
    outerPillar.initLaserBeam(
      _skyOrigin,
      _groundTarget,
      radius * 0.78,
      52.0,
      0xf97316,
      0.76,
      0.58
    );

    // 2. Low-Poly Ground Fireball & Dual Shockwave Rings
    const outerSphere = this.pool.acquire();
    outerSphere.initFireballSphere(
      _groundTarget,
      1.2,
      radius * 1.08,
      0xef4444,
      0.48
    );

    const shockRing1 = this.pool.acquire();
    shockRing1.initShockwaveRing(_groundTarget, 0xef4444, radius * 1.28, 0.46);

    const shockRing2 = this.pool.acquire();
    shockRing2.initShockwaveRing(_groundTarget, 0xfef08a, radius * 0.95, 0.36);

    // [Phase 21 Req 3] Use Fake Light Plane instead of PointLight on Orbital Strike
    const orbitalFakeLight = this.pool.acquire();
    orbitalFakeLight.initFakeLightPlane(
      _groundTarget,
      0xef4444,
      radius * 0.85,
      radius * 2.65,
      0.88,
      0.45
    );

    // 3. Rising & Radial Explosion Pillar Particles (실린더 + 파티클 조합)
    const palette = [0xfef08a, 0xf97316, 0xef4444, 0xdc2626];
    const count = 12;
    for (let i = 0; i < count; i++) {
      const p = this.pool.acquire();
      const theta = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
      const isRisingColumn = i % 3 === 0;
      const horizSpeed = isRisingColumn
        ? 3 + Math.random() * 5
        : 11 + Math.random() * 16;
      const upSpeed = isRisingColumn
        ? 22 + Math.random() * 20
        : 8 + Math.random() * 14;
      _tempVel.set(
        Math.cos(theta) * horizSpeed,
        upSpeed,
        Math.sin(theta) * horizSpeed
      );
      p.initBoxFragment(
        _groundTarget,
        _tempVel,
        palette[i % palette.length],
        1.4 + Math.random() * 1.15,
        0.42 + Math.random() * 0.24
      );
    }
  }

  /**
   * [Phase 85 Requirement 4] Spawns a brief 0.3s ground landing zone warning ring
   * at a respawn coordinate before the mech drops from high altitude.
   */
  public spawnDropZoneWarningRing(
    centerPos: THREE.Vector3,
    radius = 3.2,
    duration = 0.34,
    colorHex = 0x38bdf8
  ): void {
    _groundTarget.set(centerPos.x, 0.06, centerPos.z);

    const outerRing = this.pool.acquire();
    outerRing.initShockwaveRing(_groundTarget, colorHex, radius * 1.15, duration);

    const innerRing = this.pool.acquire();
    innerRing.initShockwaveRing(
      _groundTarget,
      0xfef08a,
      radius * 0.72,
      duration * 0.85
    );

    const beaconGlow = this.pool.acquire();
    beaconGlow.initFakeLightPlane(
      _groundTarget,
      colorHex,
      radius * 0.85,
      radius * 1.9,
      0.55,
      duration
    );
  }

  /**
   * [Phase 85 Requirement 3 & 4] Spawns an expanding ground Dust Shockwave Ring
   * and radial dust/gravel ejecta when a mech touches down from orbital drop.
   */
  public spawnLandingDustShockwave(
    centerPos: THREE.Vector3,
    scaleMultiplier = 1.0
  ): void {
    const s = Math.max(0.6, scaleMultiplier);
    _groundTarget.set(centerPos.x, 0.06, centerPos.z);

    // 1. Primary expanding heavy dust shockwave ring
    const primaryDustRing = this.pool.acquire();
    primaryDustRing.initShockwaveRing(
      _groundTarget,
      0xd6d3d1,
      4.8 * s,
      0.46 + Math.min(0.24, (s - 1.0) * 0.14)
    );

    // 2. Secondary inner warm thruster-blast shockwave ring
    const innerBlastRing = this.pool.acquire();
    innerBlastRing.initShockwaveRing(
      _groundTarget,
      0xf59e0b,
      3.4 * s,
      0.34
    );

    // 3. Outer subtle concrete/sand dust wave
    const outerDustWave = this.pool.acquire();
    outerDustWave.initFakeLightPlane(
      _groundTarget,
      0xa8a29e,
      1.6 * s,
      7.2 * s,
      0.58,
      0.52
    );

    // 4. Radial low-angle dust & rubble fragments kicking outward along the ground
    const dustPalette = [0xd6d3d1, 0xa8a29e, 0x78716c, 0xfbbf24];
    const dustCount = s > 1.6 ? 14 : 9;
    for (let i = 0; i < dustCount; i++) {
      const p = this.pool.acquire();
      const theta =
        (i / dustCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const horizSpeed = (7.5 + Math.random() * 8.5) * Math.sqrt(s);
      const upSpeed = 1.8 + Math.random() * 3.6;
      _tempVel.set(
        Math.cos(theta) * horizSpeed,
        upSpeed,
        Math.sin(theta) * horizSpeed
      );
      p.initBoxFragment(
        _groundTarget,
        _tempVel,
        dustPalette[i % dustPalette.length],
        (0.72 + Math.random() * 0.55) * Math.min(1.6, s),
        0.34 + Math.random() * 0.18
      );
    }
  }

  /**
   * [Phase 85 Requirement 3] Spawns downward reverse-thruster exhaust sparks/wake
   * while a mech is descending from high altitude.
   */
  public spawnDropThrusterExhaust(
    mechWorldPos: THREE.Vector3,
    scaleMultiplier = 1.0
  ): void {
    const s = Math.max(0.7, scaleMultiplier);
    _nozzleWorldPos.set(
      mechWorldPos.x + (Math.random() - 0.5) * 0.7 * s,
      Math.max(0.15, mechWorldPos.y - 0.35),
      mechWorldPos.z + (Math.random() - 0.5) * 0.7 * s
    );
    _tempVel.set(
      (Math.random() - 0.5) * 3.2,
      -12.0 - Math.random() * 8.0,
      (Math.random() - 0.5) * 3.2
    );
    const spark = this.pool.acquire();
    spark.initBoxFragment(
      _nozzleWorldPos,
      _tempVel,
      Math.random() > 0.35 ? 0x38bdf8 : 0xfef08a,
      0.55 * s,
      0.16
    );
  }

  public update(dt: number): void {
    const active = this.pool.getActiveItems();
    for (let i = active.length - 1; i >= 0; i--) {
      if (!active[i].update(dt)) {
        this.pool.release(active[i]);
      }
    }

    for (let i = 0; i < this.shellCasings.length; i++) {
      if (this.shellCasings[i].active) {
        this.shellCasings[i].update(dt);
      }
    }

    const fl = this.smoothboreFlashLight;
    if (fl.active) {
      fl.age += dt;
      if (fl.age >= fl.lifetime) {
        fl.active = false;
        fl.light.intensity = 0;
        fl.light.visible = false;
      } else {
        const remain = 1.0 - fl.age / fl.lifetime;
        fl.light.intensity = fl.maxIntensity * remain * remain;
      }
    }
  }

  /**
   * Releases all active particles and the Smoothbore flash light (`resetGame()`).
   */
  public releaseAll(): void {
    this.pool.releaseAll();
    for (let i = 0; i < this.shellCasings.length; i++) {
      this.shellCasings[i].reset();
    }
    const fl = this.smoothboreFlashLight;
    fl.active = false;
    fl.light.intensity = 0;
    fl.light.visible = false;
  }

  public getActiveCount(): number {
    return this.pool.getActiveCount();
  }

  public dispose(): void {
    this.pool.releaseAll();
    for (let i = 0; i < this.shellCasings.length; i++) {
      this.shellCasings[i].reset();
    }
    disposeObject3D(this.group);
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this.allParticles.forEach((p) => p.dispose());
    _sharedBoxFragmentGeo.dispose();
    _sharedBrassShellGeo.dispose();
    _sharedBrassShellMat.dispose();
    _sharedRingGeo.dispose();
    _sharedLaserBeamGeo.dispose();
    _sharedFireballSphereGeo.dispose();
    _sharedFlamePlaneGeo.dispose();
    _sharedFakeLightPlaneGeo.dispose();
    _sharedHoverWakeGeo.dispose();
  }
}
