/**
 * @file Bullet.ts
 * @description Pooled Projectile (Bullet) entity and BulletPoolManager.
 * Phase 9.2 Upgrades:
 * - Tracks `splashRadius` for Missile Launcher radial splash damage.
 * - Flamethrower (`isFlame: true`) uses semi-transparent crossed Plane sheets that start narrow
 *   at the muzzle and rapidly expand into a wide cone while shifting Yellow -> Orange -> Crimson and fading out.
 */

import * as THREE from 'three';
import { Poolable, ObjectPool, disposeObject3D } from '../../core/ObjectPool';
import { ProjectileSpec, BULLET_POOL_INITIAL_SIZE } from '../../config/WeaponConfig';
import { ParticlePoolManager } from '../effects/ParticlePoolManager';

// Module-scope shared geometries (Zero per-shot geometry allocation)
const _sharedBulletGeometry = new THREE.BoxGeometry(1, 1, 1);

// [Phase 20 Req 2] Shared Missile Tail Thruster Flame Cone Geometry (oriented backward at tail Z = -0.5)
const _sharedMissileThrusterOuterGeo = (() => {
  const g = new THREE.ConeGeometry(0.65, 1.85, 6);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, -1.35);
  return g;
})();
const _sharedMissileThrusterCoreGeo = (() => {
  const g = new THREE.ConeGeometry(0.38, 1.15, 6);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, -0.95);
  return g;
})();
const _sharedMissileOuterMat = new THREE.MeshBasicMaterial({
  color: 0xf97316, // Bright Orange thruster plume
  transparent: true,
  opacity: 0.9,
  depthWrite: false,
});
const _sharedMissileCoreMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a, // Intense Yellow-White thruster core
  transparent: true,
  opacity: 0.98,
  depthWrite: false,
});

// Crossed semi-transparent Plane geometry for Flamethrower cone stream projectiles
const _sharedFlameConeGeo = (() => {
  const g1 = new THREE.PlaneGeometry(1.1, 1.1);
  g1.rotateX(-Math.PI / 2);
  return g1;
})();

const _lookTarget = new THREE.Vector3();
const _bboxSize = new THREE.Vector3();
const _trailSpawnPos = new THREE.Vector3();
const _sweptLine = new THREE.Line3();
const _closestPointOnSegment = new THREE.Vector3();
const _sweptCheckSphere = new THREE.Sphere();
const _flameYellow = new THREE.Color(0xfef08a);
const _flameOrange = new THREE.Color(0xf97316);
const _flameRed = new THREE.Color(0xdc2626);

export class Bullet implements Poolable {
  public active = false;
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.MeshStandardMaterial;
  public readonly velocity = new THREE.Vector3();
  /** [Phase 53 Req 1] Previous frame position for swept-segment collision on ultra-fast Near-Hitscan Gatling rounds */
  public readonly prevPosition = new THREE.Vector3();
  private readonly missileThrusterGroup = new THREE.Group();

  /** [Phase 17 Req 3 & Phase 53] Pre-allocated AABB Bounding Box encompassing the swept flight segment */
  public readonly boundingBox = new THREE.Box3();

  /** Bounding Sphere updated every frame for narrowphase sphere intersection */
  public readonly boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.25);

  public damage = 15;
  public owner: 'player' | 'enemy' = 'player';
  public team: 'blue' | 'red' = 'blue';
  public attackerName = 'Ally YOU';
  public impactColor = 0xf59e0b;
  public penetrating = false;
  public ignoresObstacles = false;
  public isExplosive = false;
  public splashRadius = 0;
  public isFlame = false;
  public hasMissileTrail = false;
  public trailTimer = 0;
  public appliesBurnDot = false;
  public burnDamagePerSec = 0;
  public burnDuration = 0;

  /** Tracks Bot/Player UIDs already hit by this penetrating projectile */
  public readonly hitEnemyUids = new Set<number>();

  /** [Phase 29 Requirement 3 & Phase 53 Requirement 3] Muzzle origin & max range for Flamethrower distance-scaled damage */
  public readonly spawnOrigin = new THREE.Vector3();
  public maxRange = 21.5;

  private elapsedLifetime = 0;
  private maxLifetime = 1.0;
  private initialRadius = 0.2;

  constructor() {
    this.material = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.45,
      roughness: 0.2,
      metalness: 0.2,
      transparent: true,
      opacity: 1.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(_sharedBulletGeometry, this.material);
    this.mesh.visible = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;

    // [Phase 20 Req 2 & Phase 45 Req 3] Attach Yellow/Orange Thruster Plume Cone at the rear of the missile (no shadows)
    const outerCone = new THREE.Mesh(
      _sharedMissileThrusterOuterGeo,
      _sharedMissileOuterMat
    );
    outerCone.castShadow = false;
    outerCone.receiveShadow = false;

    const coreCone = new THREE.Mesh(
      _sharedMissileThrusterCoreGeo,
      _sharedMissileCoreMat
    );
    coreCone.castShadow = false;
    coreCone.receiveShadow = false;

    this.missileThrusterGroup.add(outerCone, coreCone);
    this.missileThrusterGroup.visible = false;
    this.mesh.add(this.missileThrusterGroup);
  }

  public spawn(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    spec: ProjectileSpec,
    isFlameProjectile = false,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red',
    attackerName = owner === 'player' ? 'Ally YOU' : 'Hostile BOT'
  ): void {
    this.elapsedLifetime = 0;
    this.maxLifetime = spec.maxLifetime;
    this.isFlame = isFlameProjectile;
    this.owner = owner;
    this.team = team;
    this.attackerName = attackerName;
    this.damage = spec.damage * damageScale;
    this.impactColor = spec.emissiveColor;
    this.penetrating = spec.penetrating;
    this.ignoresObstacles = spec.ignoresObstacles;
    this.isExplosive = Boolean(spec.isExplosive);
    this.splashRadius = spec.splashRadius ?? 0;
    this.hasMissileTrail = Boolean(spec.hasMissileTrail);
    this.trailTimer = 0;
    this.appliesBurnDot = Boolean(spec.appliesBurnDot);
    this.burnDamagePerSec = spec.burnDamagePerSec ?? 0;
    this.burnDuration = spec.burnDuration ?? 0;
    this.initialRadius = spec.radius;
    this.spawnOrigin.copy(origin);
    this.prevPosition.copy(origin);
    this.maxRange = Math.max(1.0, spec.speed * spec.maxLifetime);
    this.hitEnemyUids.clear();

    this.mesh.position.copy(origin);
    this.missileThrusterGroup.visible = this.hasMissileTrail;

    if (this.isFlame) {
      // Flamethrower starts narrow at the muzzle and expands into a cone
      this.mesh.geometry = _sharedFlameConeGeo;
      this.mesh.scale.set(0.34, 0.34, 0.34);
      this.material.opacity = 0.85;
      this.material.emissiveIntensity = 1.85;
    } else {
      this.mesh.geometry = _sharedBulletGeometry;
      // [Phase 53 Req 1] Scale Z uses spec.length (6.8 for Near-Hitscan Gatling tracer streak)
      this.mesh.scale.set(spec.radius * 2, spec.radius * 2, spec.length);
      this.material.opacity = 1.0;
      this.material.emissiveIntensity = spec.speed >= 300 ? 1.85 : 1.45;
    }

    this.boundingSphere.center.copy(origin);
    this.boundingSphere.radius = spec.radius * 1.4;
    _bboxSize.setScalar(this.boundingSphere.radius * 2);
    this.boundingBox.setFromCenterAndSize(this.boundingSphere.center, _bboxSize);

    this.material.color.setHex(spec.color);
    this.material.emissive.setHex(spec.emissiveColor);

    this.velocity.copy(direction).multiplyScalar(spec.speed);

    _lookTarget.copy(origin).add(direction);
    this.mesh.lookAt(_lookTarget);
    if (this.isFlame) {
      this.mesh.rotation.z = Math.random() * Math.PI * 2;
    }
    this.mesh.visible = true;
  }

  /**
   * [Phase 53 Requirement 1 & 2] Evaluates swept-segment intersection between this projectile's
   * frame movement `[prevPosition -> mesh.position]` and a target's `Box3` + optional `Sphere`.
   * Prevents high-velocity projectiles (380 m/s Near-Hitscan Gatling, 180 m/s Smoothbore) from tunneling.
   */
  public intersectsSweptTarget(
    targetBox: THREE.Box3,
    targetSphere?: THREE.Sphere
  ): boolean {
    if (!targetBox.intersectsBox(this.boundingBox)) {
      return false;
    }

    _sweptLine.set(this.prevPosition, this.mesh.position);
    const checkCenter = targetSphere
      ? targetSphere.center
      : targetBox.getCenter(_closestPointOnSegment);
    _sweptLine.closestPointToPoint(checkCenter, true, _closestPointOnSegment);

    _sweptCheckSphere.center.copy(_closestPointOnSegment);
    _sweptCheckSphere.radius = this.boundingSphere.radius;

    if (targetSphere && !_sweptCheckSphere.intersectsSphere(targetSphere)) {
      return false;
    }
    if (targetBox.intersectsSphere(_sweptCheckSphere)) {
      // Snap bullet position to the closest impact point along the swept segment for accurate VFX placement
      this.mesh.position.copy(_closestPointOnSegment);
      this.boundingSphere.center.copy(_closestPointOnSegment);
      return true;
    }
    return false;
  }

  /**
   * [Phase 29 Requirement 3] Computes distance-based damage for Flamethrower (`isFlame`):
   * - Uses `distanceTo` between the muzzle `spawnOrigin` and `targetPos`.
   * - Deals exponentially higher damage at point-blank range and drops off sharply toward `maxRange`:
   *   `damage = baseDamage * Math.pow(1 - distance / maxRange, 1.8)`
   */
  public getEffectiveHitDamage(targetPos: THREE.Vector3): number {
    if (!this.isFlame) {
      return this.damage;
    }
    const distance = this.spawnOrigin.distanceTo(targetPos);
    const ratio = THREE.MathUtils.clamp(distance / this.maxRange, 0.0, 0.92);
    const falloff = Math.pow(1.0 - ratio, 1.8);
    return Math.max(0.8, this.damage * falloff);
  }

  public update(dt: number, arenaLimit: number): 'alive' | 'expired' | 'barrier' {
    this.elapsedLifetime += dt;
    if (this.elapsedLifetime >= this.maxLifetime) {
      return 'expired';
    }

    this.prevPosition.copy(this.mesh.position);
    this.mesh.position.addScaledVector(this.velocity, dt);

    // [Phase 20 Req 2] Flicker the missile tail thruster flame
    if (this.hasMissileTrail) {
      const flicker = 0.85 + Math.sin(this.elapsedLifetime * 65) * 0.22;
      this.missileThrusterGroup.scale.set(1.0, 1.0, flicker);
    }

    if (this.isFlame) {
      // [Phase 9.2 & Phase 53 Req 3] Cone dispersion with reduced drag (-1.65 vs -2.1) for +25~30% effective reach
      const progress = this.elapsedLifetime / this.maxLifetime;
      const coneScale = THREE.MathUtils.lerp(0.34, 3.1, progress);
      this.mesh.scale.setScalar(coneScale);
      this.mesh.rotation.y += dt * 4.5;

      // Bounding sphere expands with the flame cone so wide flames catch nearby enemies
      this.boundingSphere.radius = this.initialRadius + coneScale * 0.68;
      this.velocity.multiplyScalar(Math.exp(-1.65 * dt));

      // Color transition: Bright Yellow -> Orange -> Deep Red & fade opacity
      if (progress < 0.35) {
        this.material.color.lerpColors(_flameYellow, _flameOrange, progress / 0.35);
        this.material.emissive.copy(_flameOrange);
      } else {
        this.material.color.lerpColors(_flameOrange, _flameRed, (progress - 0.35) / 0.65);
        this.material.emissive.copy(_flameRed);
      }
      this.material.opacity = (1 - progress) * 0.82;
    }

    this.boundingSphere.center.copy(this.mesh.position);
    this.boundingBox
      .makeEmpty()
      .expandByPoint(this.prevPosition)
      .expandByPoint(this.mesh.position)
      .expandByScalar(this.boundingSphere.radius);

    const x = this.mesh.position.x;
    const z = this.mesh.position.z;
    if (x * x + z * z > arenaLimit * arenaLimit) {
      return 'barrier';
    }

    return 'alive';
  }

  public reset(): void {
    this.mesh.visible = false;
    this.missileThrusterGroup.visible = false;
    this.hasMissileTrail = false;
    this.trailTimer = 0;
    this.velocity.set(0, 0, 0);
    this.elapsedLifetime = 0;
    this.hitEnemyUids.clear();
  }

  public disposeMaterial(): void {
    this.material.dispose();
  }
}

export class BulletPoolManager {
  public readonly group = new THREE.Group();
  private readonly pool: ObjectPool<Bullet>;
  private readonly allCreatedBullets: Bullet[] = [];

  private isWarmedUp = false;

  constructor(scene: THREE.Scene, initialSize = 0) {
    this.group.name = 'PooledBulletsLayer';
    scene.add(this.group);

    this.pool = new ObjectPool<Bullet>(() => {
      const bullet = new Bullet();
      this.allCreatedBullets.push(bullet);
      this.group.add(bullet.mesh);
      return bullet;
    }, initialSize);
    if (initialSize >= BULLET_POOL_INITIAL_SIZE) {
      this.isWarmedUp = true;
    }
  }

  /**
   * [Phase 91] Lazily pre-allocates the projectile pool once when entering combat
   * so Title/Hangar startup remains instantaneous.
   */
  public ensureWarmedUp(targetSize = BULLET_POOL_INITIAL_SIZE): void {
    if (this.isWarmedUp) return;
    this.pool.preallocate(targetSize);
    this.isWarmedUp = true;
  }

  public spawnBullet(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    spec: ProjectileSpec,
    isFlame = false,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red',
    attackerName = owner === 'player' ? 'Ally YOU' : 'Hostile BOT'
  ): Bullet {
    const bullet = this.pool.acquire();
    bullet.spawn(
      origin,
      direction,
      spec,
      isFlame,
      owner,
      damageScale,
      team,
      attackerName
    );
    return bullet;
  }

  public update(
    dt: number,
    arenaLimit: number,
    particles: ParticlePoolManager,
    onExplosiveDetonation?: (bullet: Bullet) => void
  ): void {
    const active = this.pool.getActiveItems();

    for (let i = active.length - 1; i >= 0; i--) {
      const bullet = active[i];
      const state = bullet.update(dt, arenaLimit);

      if (state === 'alive' && bullet.hasMissileTrail) {
        bullet.trailTimer += dt;
        if (bullet.trailTimer >= 0.024) {
          bullet.trailTimer = 0;
          _trailSpawnPos
            .copy(bullet.mesh.position)
            .addScaledVector(bullet.velocity, -0.012);
          const trailColor = Math.random() > 0.45 ? 0xfacc15 : 0xf97316;
          particles.spawnImpactBurst(_trailSpawnPos, trailColor, 1, 0.75);
        }
      }

      if (state === 'expired') {
        if (bullet.isExplosive) {
          particles.spawnMissileExplosion(
            bullet.mesh.position,
            bullet.splashRadius || 5.2
          );
          onExplosiveDetonation?.(bullet);
        }
        this.pool.release(bullet);
      } else if (state === 'barrier') {
        if (bullet.isExplosive) {
          particles.spawnMissileExplosion(
            bullet.mesh.position,
            bullet.splashRadius || 5.2
          );
          onExplosiveDetonation?.(bullet);
        } else if (!bullet.isFlame) {
          particles.spawnImpactBurst(bullet.mesh.position, bullet.impactColor, 3, 1.3);
        }
        this.pool.release(bullet);
      }
    }
  }

  public releaseBullet(bullet: Bullet): void {
    this.pool.release(bullet);
  }

  /**
   * [Phase 14 Requirement 2 & Phase 45 Requirement 2] Releases all active bullets back into the pool (`active = false`, `visible = false`).
   */
  public releaseAll(): void {
    this.pool.releaseAll();
  }

  public getActiveBullets(): readonly Bullet[] {
    return this.pool.getActiveItems();
  }

  public getActiveCount(): number {
    return this.pool.getActiveCount();
  }

  public getAvailableCount(): number {
    return this.pool.getAvailableCount();
  }

  public dispose(): void {
    this.pool.releaseAll();
    disposeObject3D(this.group);
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this.allCreatedBullets.forEach((b) => b.disposeMaterial());
    _sharedBulletGeometry.dispose();
    _sharedMissileThrusterOuterGeo.dispose();
    _sharedMissileThrusterCoreGeo.dispose();
    _sharedFlameConeGeo.dispose();
    _sharedMissileOuterMat.dispose();
    _sharedMissileCoreMat.dispose();
  }
}
