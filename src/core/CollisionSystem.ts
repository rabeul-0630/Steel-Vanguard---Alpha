/**
 * @file CollisionSystem.ts
 * @description Phase 14 Dedicated Collision, Team-Aware Hitscan Raycaster & Splash Damage System (SRP).
 *
 * Responsibilities:
 * 1. Predictive Swept-AABB Obstacle Collision & Wall-Sliding (`resolvePredictiveObstacleMovement`)
 * 2. Team-Aware Hitscan Raycaster Laser Beam (`fireHitscanRailgunBeam` & `fireTeamHitscanRailgunBeam` — pierces opposing team units, stops at buildings/rocks)
 * 3. Team-Aware Missile Launcher Radial Splash Damage (`applySplashDamage`)
 * 4. Projectile vs Terrain Obstacle (`checkBulletObstacleCollisions`), Team Projectile vs Opposing Bot (`checkBulletEnemyCollisions`),
 *    and Red Team Projectile vs Player Mech (`checkEnemyBulletPlayerCollisions`).
 */

import * as THREE from 'three';
import { BulletPoolManager } from '../entities/weapons/Bullet';
import { EnemyManager } from '../entities/enemies/Enemy';
import { CoreMech } from '../entities/CoreMech';
import { ParticlePoolManager } from '../entities/effects/ParticlePoolManager';
import { ObstacleEntity } from '../world/ObstacleManager';
import { ProjectileSpec } from '../config/WeaponConfig';
import { TeamId } from '../config/SceneConfig';

// Pre-allocated module-scope math objects (Zero GC inside the 60fps loop)
const _predictedBox = new THREE.Box3();
const _predictedCenter = new THREE.Vector3();
const _actorSize = new THREE.Vector3();
const _wallNormal = new THREE.Vector3();
const _knockbackDir = new THREE.Vector3();
const _splashDir = new THREE.Vector3();
const _splashAabb = new THREE.Box3();
const _splashAabbSize = new THREE.Vector3();

const _hitscanRaycaster = new THREE.Raycaster();
const _rayOrigin2D = new THREE.Vector3();
const _rayDir2D = new THREE.Vector3();
const _wallHitPoint = new THREE.Vector3();
const _enemyHitPoint = new THREE.Vector3();
const _finalBeamEnd = new THREE.Vector3();
const _expandedEnemyBox = new THREE.Box3();

// Pre-allocated pool of Vector3 points for hitscan intersection records (Zero runtime new THREE.Vector3)
const _hitscanPointPool: THREE.Vector3[] = Array.from(
  { length: 64 },
  () => new THREE.Vector3()
);

function _acquireHitscanPoint(
  index: number,
  x: number,
  y: number,
  z: number
): THREE.Vector3 {
  let pt = _hitscanPointPool[index];
  if (!pt) {
    pt = new THREE.Vector3();
    _hitscanPointPool[index] = pt;
  }
  return pt.set(x, y, z);
}

export interface AssaultHitscanResult {
  readonly distance: number;
  readonly point: THREE.Vector3;
  readonly applyHit: () => void;
}

export type AssaultHitscanHook = (
  ray: THREE.Ray,
  maxRange: number,
  damage: number,
  shooterTeam: TeamId,
  attackerName: string
) => AssaultHitscanResult | null;

export type AssaultSplashHook = (
  explosionCenter: THREE.Vector3,
  splashRadius: number,
  baseDamage: number,
  attackerTeam: TeamId,
  attackerName: string
) => void;

export class CollisionSystem {
  private static assaultHitscanHook: AssaultHitscanHook | null = null;
  private static assaultSplashHook: AssaultSplashHook | null = null;

  public static setAssaultCombatHooks(
    hitscanHook: AssaultHitscanHook | null,
    splashHook: AssaultSplashHook | null
  ): void {
    this.assaultHitscanHook = hitscanHook;
    this.assaultSplashHook = splashHook;
  }

  /**
   * Predictive Swept-AABB Movement & Velocity Projection (Wall Sliding) for Bipedal Mechs.
   */
  public static resolvePredictiveObstacleMovement(
    currentPos: THREE.Vector3,
    velocity: THREE.Vector3,
    halfExtent: number,
    dt: number,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    // Pre-clamp any pre-existing overlap along the minimum penetration axis first
    // so Step 1 (X) and Step 2 (Z) never misidentify a Z-face overlap as an X-face collision!
    this.clampPositionOutOfObstacles(currentPos, halfExtent, obstacles);

    _actorSize.set(halfExtent * 2, 2.0, halfExtent * 2);
    let hitWall = false;

    // --- Step 1: Predict X-axis displacement ---
    let nextX = currentPos.x + velocity.x * dt;
    _predictedCenter.set(nextX, 1.0, currentPos.z);
    _predictedBox.setFromCenterAndSize(_predictedCenter, _actorSize);

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (_predictedBox.intersectsBox(obs.boundingBox)) {
        hitWall = true;
        const boxCenterX = (obs.boundingBox.min.x + obs.boundingBox.max.x) * 0.5;
        const normalX = currentPos.x >= boxCenterX ? 1 : -1;
        _wallNormal.set(normalX, 0, 0);

        if (normalX > 0) {
          nextX = obs.boundingBox.max.x + halfExtent + 0.005;
        } else {
          nextX = obs.boundingBox.min.x - halfExtent - 0.005;
        }

        this.applyWallVelocityResponse(velocity, _wallNormal);
        break;
      }
    }
    currentPos.x = nextX;

    // --- Step 2: Predict Z-axis displacement ---
    let nextZ = currentPos.z + velocity.z * dt;
    _predictedCenter.set(currentPos.x, 1.0, nextZ);
    _predictedBox.setFromCenterAndSize(_predictedCenter, _actorSize);

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (_predictedBox.intersectsBox(obs.boundingBox)) {
        hitWall = true;
        const boxCenterZ = (obs.boundingBox.min.z + obs.boundingBox.max.z) * 0.5;
        const normalZ = currentPos.z >= boxCenterZ ? 1 : -1;
        _wallNormal.set(0, 0, normalZ);

        if (normalZ > 0) {
          nextZ = obs.boundingBox.max.z + halfExtent + 0.005;
        } else {
          nextZ = obs.boundingBox.min.z - halfExtent - 0.005;
        }

        this.applyWallVelocityResponse(velocity, _wallNormal);
        break;
      }
    }
    currentPos.z = nextZ;

    return hitWall;
  }

  private static applyWallVelocityResponse(
    velocity: THREE.Vector3,
    wallNormal: THREE.Vector3
  ): void {
    const vn = velocity.dot(wallNormal);
    if (vn >= 0) return;
    velocity.addScaledVector(wallNormal, -vn);
  }

  /**
   * Player Railgun Hitscan Raycaster Penetration Logic (Enemy Piercing O / Building Piercing X)
   */
  public static fireHitscanRailgunBeam(
    muzzleOrigin: THREE.Vector3,
    shotDirection: THREE.Vector3,
    spec: ProjectileSpec,
    obstacles: readonly ObstacleEntity[],
    enemyManager: EnemyManager,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    attackerName = 'YOU',
    shooterTeam: TeamId = 'blue'
  ): void {
    this.fireTeamHitscanRailgunBeam(
      muzzleOrigin,
      shotDirection,
      spec,
      1.0,
      shooterTeam,
      obstacles,
      enemyManager,
      undefined,
      particles,
      onCameraShake,
      attackerName
    );
  }

  /**
   * [Phase 17] Team-Aware Hitscan Railgun Beam (Zero runtime Vector3 allocation):
   * - Pierces all opposing-team units (`enemy.team !== shooterTeam`, plus `playerMech` when `shooterTeam === 'red'`)
   * - Stops immediately at the first terrain obstacle (`obstacle`)
   */
  public static fireTeamHitscanRailgunBeam(
    muzzleOrigin: THREE.Vector3,
    shotDirection: THREE.Vector3,
    spec: ProjectileSpec,
    damageScale: number,
    shooterTeam: TeamId,
    obstacles: readonly ObstacleEntity[],
    enemyManager: EnemyManager,
    playerMech: CoreMech | undefined,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    attackerName = shooterTeam === 'blue' ? 'Ally YOU' : 'Hostile BOT'
  ): void {
    const maxRange = spec.maxRange ?? 115.0;
    const scaledDamage = Math.max(1, Math.round(spec.damage * damageScale));

    _rayOrigin2D.set(muzzleOrigin.x, 1.25, muzzleOrigin.z);
    _rayDir2D.set(shotDirection.x, 0, shotDirection.z).normalize();
    _hitscanRaycaster.set(_rayOrigin2D, _rayDir2D);
    _hitscanRaycaster.near = 0;
    _hitscanRaycaster.far = maxRange;

    interface RailgunIntersection {
      type: 'enemy' | 'player' | 'obstacle' | 'structure';
      distance: number;
      point: THREE.Vector3;
      enemy?: EnemyManager['enemies'][number];
      onStructureHit?: () => void;
    }

    const intersects: RailgunIntersection[] = [];
    let pointPoolCursor = 0;

    // 1. Gather all Terrain Obstacle intersections within maxRange
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const hitPt = _hitscanRaycaster.ray.intersectBox(
        obs.boundingBox,
        _wallHitPoint
      );
      if (hitPt) {
        const dist = _rayOrigin2D.distanceTo(hitPt);
        if (dist <= maxRange) {
          intersects.push({
            type: 'obstacle',
            distance: dist,
            point: _acquireHitscanPoint(
              pointPoolCursor++,
              muzzleOrigin.x + _rayDir2D.x * dist,
              muzzleOrigin.y,
              muzzleOrigin.z + _rayDir2D.z * dist
            ),
          });
        }
      }
    }

    // 2. Gather all opposing-team Bot intersections within maxRange (tight hitbox requiring precision aim)
    const enemies = enemyManager.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.isDead || enemy.isAirborneUntargetable || enemy.team === shooterTeam) continue;

      _expandedEnemyBox.copy(enemy.boundingBox);
      const hitPt = _hitscanRaycaster.ray.intersectBox(
        _expandedEnemyBox,
        _enemyHitPoint
      );
      if (hitPt) {
        const dist = _rayOrigin2D.distanceTo(hitPt);
        if (dist <= maxRange) {
          intersects.push({
            type: 'enemy',
            distance: dist,
            point: _acquireHitscanPoint(
              pointPoolCursor++,
              muzzleOrigin.x + _rayDir2D.x * dist,
              muzzleOrigin.y,
              muzzleOrigin.z + _rayDir2D.z * dist
            ),
            enemy,
          });
        }
      }
    }

    // 3. If fired by an opposing-team unit, check intersection with Player Mech
    if (
      playerMech &&
      shooterTeam !== playerMech.team &&
      playerMech.hp > 0
    ) {
      _expandedEnemyBox.copy(playerMech.boundingBox);
      const playerHitPt = _hitscanRaycaster.ray.intersectBox(
        _expandedEnemyBox,
        _enemyHitPoint
      );
      if (playerHitPt) {
        const dist = _rayOrigin2D.distanceTo(playerHitPt);
        if (dist <= maxRange) {
          intersects.push({
            type: 'player',
            distance: dist,
            point: _acquireHitscanPoint(
              pointPoolCursor++,
              muzzleOrigin.x + _rayDir2D.x * dist,
              muzzleOrigin.y,
              muzzleOrigin.z + _rayDir2D.z * dist
            ),
          });
        }
      }
    }

    // 3b. [Phase 100-B] Optional Assault structure intersection (CommandBase / Active Defense Turrets)
    if (this.assaultHitscanHook) {
      const structHit = this.assaultHitscanHook(
        _hitscanRaycaster.ray,
        maxRange,
        scaledDamage,
        shooterTeam,
        attackerName
      );
      if (structHit && structHit.distance <= maxRange) {
        intersects.push({
          type: 'structure',
          distance: structHit.distance,
          point: _acquireHitscanPoint(
            pointPoolCursor++,
            structHit.point.x,
            muzzleOrigin.y,
            structHit.point.z
          ),
          onStructureHit: structHit.applyHit,
        });
      }
    }

    // 4. Sort all intersections by ascending distance from the muzzle
    intersects.sort((a, b) => a.distance - b.distance);

    _finalBeamEnd.copy(muzzleOrigin).addScaledVector(_rayDir2D, maxRange);

    const killedEnemies: EnemyManager['enemies'][number][] = [];

    // 5. Traverse sorted intersections: pierce opposing Mechs (`continue`), stop at first Obstacle (`break`)
    for (let i = 0; i < intersects.length; i++) {
      const hit = intersects[i];

      if (hit.type === 'enemy' && hit.enemy && !hit.enemy.isDead) {
        hit.enemy.takeDamage(scaledDamage, _rayDir2D, 4.8, attackerName);
        particles.spawnImpactBurst(hit.point, 0x38bdf8, 3, 1.4);

        if (hit.enemy.hp <= 0) {
          killedEnemies.push(hit.enemy);
        }
        continue;
      }

      if (hit.type === 'player' && playerMech) {
        const shouldShake = playerMech.applyDamage(
          scaledDamage,
          false,
          attackerName
        );
        if (shouldShake) {
          onCameraShake?.(0.32, 0.18);
        }
        particles.spawnImpactBurst(hit.point, 0x38bdf8, 3, 1.3);
        continue;
      }

      if (hit.type === 'structure') {
        hit.onStructureHit?.();
        _finalBeamEnd.copy(hit.point);
        particles.spawnImpactBurst(hit.point, 0x38bdf8, 5, 1.6);
        break;
      }

      if (hit.type === 'obstacle') {
        _finalBeamEnd.copy(hit.point);
        particles.spawnImpactBurst(hit.point, 0x38bdf8, 4, 1.5);
        break;
      }
    }

    for (let i = 0; i < killedEnemies.length; i++) {
      const idx = enemyManager.enemies.indexOf(killedEnemies[i]);
      if (idx !== -1) {
        enemyManager.destroyEnemyAt(
          idx,
          particles,
          onCameraShake,
          attackerName
        );
      }
    }

    particles.spawnRailgunBeam(muzzleOrigin, _finalBeamEnd);
  }

  /**
   * [Phase 17 Req 1 & 3] Team-Aware Missile Launcher Radial Splash Damage
   * Performs fast `Box3.intersectsBox` broadphase check before computing squared Euclidean distance.
   */
  public static applySplashDamage(
    explosionCenter: THREE.Vector3,
    splashRadius: number,
    baseDamage: number,
    enemyManager: EnemyManager,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    directHitEnemyUid = -1,
    attackerTeam: TeamId = 'blue',
    playerMech?: CoreMech,
    attackerName = attackerTeam === 'blue' ? 'Ally YOU' : 'Hostile BOT'
  ): void {
    if (splashRadius <= 0) return;
    const radiusSq = splashRadius * splashRadius;
    const enemies = enemyManager.enemies;

    // Pre-compute explosion AABB for fast Box3 broadphase filtering before distance math
    _splashAabbSize.set(splashRadius * 2, 12.0, splashRadius * 2);
    _splashAabb.setFromCenterAndSize(explosionCenter, _splashAabbSize);

    for (let eIdx = enemies.length - 1; eIdx >= 0; eIdx--) {
      const enemy = enemies[eIdx];
      if (
        enemy.isDead ||
        enemy.isAirborneUntargetable ||
        enemy.uid === directHitEnemyUid ||
        enemy.team === attackerTeam
      ) {
        continue;
      }

      // [Phase 17 Req 3] Fast Box3 AABB broadphase check before distance calculation
      if (!enemy.boundingBox.intersectsBox(_splashAabb)) {
        continue;
      }

      const dx = enemy.mesh.position.x - explosionCenter.x;
      const dz = enemy.mesh.position.z - explosionCenter.z;
      const distSq = dx * dx + dz * dz;

      if (distSq <= radiusSq) {
        const dist = Math.sqrt(distSq);
        const falloff = Math.max(0.45, 1.0 - dist / splashRadius);
        const splashDmg = Math.max(1, Math.round(baseDamage * 0.85 * falloff));

        if (dist > 0.001) {
          _splashDir.set(dx / dist, 0, dz / dist);
        } else {
          _splashDir.set(0, 0, 1);
        }

        enemy.takeDamage(splashDmg, _splashDir, 3.8 * falloff, attackerName);
        particles.spawnImpactBurst(
          enemy.boundingSphere.center,
          0xf97316,
          2,
          1.1
        );

        if (enemy.hp <= 0) {
          enemyManager.destroyEnemyAt(
            eIdx,
            particles,
            onCameraShake,
            attackerName
          );
        }
      }
    }

    // If opposing-team missile explodes near Player Mech
    if (
      playerMech &&
      attackerTeam !== playerMech.team &&
      playerMech.hp > 0 &&
      playerMech.boundingBox.intersectsBox(_splashAabb)
    ) {
      const dx = playerMech.rootGroup.position.x - explosionCenter.x;
      const dz = playerMech.rootGroup.position.z - explosionCenter.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= radiusSq) {
        const falloff =
          distSq <= 12.25
            ? 1.0
            : Math.max(0.5, 1.0 - Math.sqrt(distSq) / splashRadius);
        playerMech.applyDamage(
          Math.max(1, Math.round(baseDamage * falloff)),
          false,
          attackerName
        );
        onCameraShake?.(0.3, 0.18);
      }
    }

    // [Phase 100-B] Optional Assault structure splash damage (CommandBase / Active Defense Turrets)
    if (this.assaultSplashHook) {
      this.assaultSplashHook(
        explosionCenter,
        splashRadius,
        baseDamage,
        attackerTeam,
        attackerName
      );
    }
  }

  /**
   * [Phase 17 Req 3] Evaluates collisions between active Bullets and Terrain Obstacles (`obstacles[]`).
   * Uses `Box3.intersectsBox` broadphase check before `intersectsSphere`.
   */
  public static checkBulletObstacleCollisions(
    bulletPool: BulletPoolManager,
    obstacles: readonly ObstacleEntity[],
    enemyManager: EnemyManager,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    playerMech?: CoreMech
  ): void {
    const activeBullets = bulletPool.getActiveBullets();

    for (let bIdx = activeBullets.length - 1; bIdx >= 0; bIdx--) {
      const bullet = activeBullets[bIdx];
      if (bullet.ignoresObstacles) continue;

      for (let oIdx = 0; oIdx < obstacles.length; oIdx++) {
        const obs = obstacles[oIdx];
        // [Phase 53] Fast Box3 broadphase + swept segment sphere check so 380 m/s Gatling rounds never tunnel
        if (bullet.intersectsSweptTarget(obs.boundingBox)) {
          if (bullet.isExplosive) {
            const radius = bullet.splashRadius || 5.8;
            particles.spawnMissileExplosion(bullet.mesh.position, radius);

            this.applySplashDamage(
              bullet.mesh.position,
              radius,
              bullet.damage,
              enemyManager,
              particles,
              onCameraShake,
              -1,
              bullet.team,
              playerMech,
              bullet.attackerName
            );
            if (bullet.owner === 'player') {
              onCameraShake?.(0.36, 0.22);
            }
          } else {
            particles.spawnImpactBurst(
              bullet.mesh.position,
              bullet.impactColor,
              bullet.isFlame ? 1 : 3,
              bullet.isFlame ? 0.9 : 1.4
            );
          }
          bulletPool.releaseBullet(bullet);
          break;
        }
      }
    }
  }

  /**
   * [Phase 17 Req 3 & Phase 53] Evaluates collisions between active Bullets and opposing-team Bots (`bullet.team !== enemy.team`).
   * Uses `bullet.intersectsSweptTarget` so ultra-fast Near-Hitscan Gatling rounds and high-velocity shells never tunnel.
   */
  public static checkBulletEnemyCollisions(
    bulletPool: BulletPoolManager,
    enemyManager: EnemyManager,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    playerMech?: CoreMech
  ): void {
    const activeBullets = bulletPool.getActiveBullets();
    const enemies = enemyManager.enemies;

    for (let bIdx = activeBullets.length - 1; bIdx >= 0; bIdx--) {
      const bullet = activeBullets[bIdx];
      let bulletConsumed = false;

      for (let eIdx = enemies.length - 1; eIdx >= 0; eIdx--) {
        const enemy = enemies[eIdx];
        if (
          enemy.isDead ||
          enemy.isAirborneUntargetable ||
          enemy.team === bullet.team ||
          bullet.hitEnemyUids.has(enemy.uid)
        ) {
          continue;
        }

        // [Phase 53] Fast Box3 AABB broadphase + swept segment narrowphase intersection
        if (
          bullet.intersectsSweptTarget(enemy.boundingBox, enemy.boundingSphere)
        ) {
          bullet.hitEnemyUids.add(enemy.uid);

          _knockbackDir.set(bullet.velocity.x, 0, bullet.velocity.z).normalize();
          const knockbackForce = bullet.isFlame
            ? 0.4
            : bullet.isExplosive
            ? 3.8
            : 1.5;

          // 1. Apply direct weapon damage (with Phase 29 Req 3 distance falloff for Flamethrower)
          const effectiveDamage = bullet.getEffectiveHitDamage(
            enemy.mesh.position
          );
          enemy.takeDamage(
            effectiveDamage,
            _knockbackDir,
            knockbackForce,
            bullet.attackerName
          );

          // 2. If Flamethrower, ignite the bot (`OnFire` orange flickering DoT debuff)
          if (bullet.appliesBurnDot) {
            enemy.applyBurnDot(
              bullet.burnDamagePerSec,
              bullet.burnDuration,
              bullet.attackerName
            );
          }

          // 3. Spawn explosion + radial splash damage (Missile) or standard impact sparks
          if (bullet.isExplosive) {
            const radius = bullet.splashRadius || 5.8;
            const impactPos = bullet.mesh.position;
            particles.spawnMissileExplosion(impactPos, radius);
            if (bullet.owner === 'player') {
              onCameraShake?.(0.4, 0.24);
            }

            const hitUid = enemy.uid;
            if (enemy.hp <= 0) {
              enemyManager.destroyEnemyAt(
                eIdx,
                particles,
                onCameraShake,
                bullet.attackerName
              );
            }

            this.applySplashDamage(
              impactPos,
              radius,
              bullet.damage,
              enemyManager,
              particles,
              onCameraShake,
              hitUid,
              bullet.team,
              playerMech,
              bullet.attackerName
            );
          } else {
            particles.spawnImpactBurst(
              bullet.mesh.position,
              bullet.impactColor,
              bullet.isFlame ? 1 : 3,
              bullet.isFlame ? 0.9 : 1.3
            );

            if (enemy.hp <= 0) {
              enemyManager.destroyEnemyAt(
                eIdx,
                particles,
                onCameraShake,
                bullet.attackerName
              );
            }
          }

          // 4. Non-penetrating bullets deactivate immediately and return to ObjectPool
          if (!bullet.penetrating) {
            bulletPool.releaseBullet(bullet);
            bulletConsumed = true;
            break;
          }
        }
      }

      if (bulletConsumed) {
        continue;
      }
    }
  }

  /**
   * [Phase 17 Req 3 & Phase 53] Evaluates collisions between Red Team Bot-fired Bullets (`bullet.team === 'red'`)
   * and the Blue Team Player Mech (`playerMech`).
   * Uses `bullet.intersectsSweptTarget` so high-velocity rounds never tunnel.
   */
  public static checkEnemyBulletPlayerCollisions(
    bulletPool: BulletPoolManager,
    playerMech: CoreMech,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    const activeBullets = bulletPool.getActiveBullets();

    for (let bIdx = activeBullets.length - 1; bIdx >= 0; bIdx--) {
      const bullet = activeBullets[bIdx];
      if (bullet.team === playerMech.team) continue;
      if (bullet.hitEnemyUids.has(0)) continue;

      if (
        bullet.intersectsSweptTarget(
          playerMech.boundingBox,
          playerMech.boundingSphere
        )
      ) {
        bullet.hitEnemyUids.add(0);

        const effectiveDamage = bullet.getEffectiveHitDamage(
          playerMech.rootGroup.position
        );
        const shouldShake = playerMech.applyDamage(
          effectiveDamage,
          false,
          bullet.attackerName
        );
        if (shouldShake) {
          onCameraShake?.(bullet.isExplosive ? 0.34 : 0.2, 0.16);
        }

        if (bullet.isExplosive) {
          const radius = bullet.splashRadius || 5.2;
          particles.spawnMissileExplosion(bullet.mesh.position, radius);
        } else {
          particles.spawnImpactBurst(
            bullet.mesh.position,
            bullet.impactColor,
            bullet.isFlame ? 1 : 3,
            bullet.isFlame ? 0.85 : 1.2
          );
        }

        if (!bullet.penetrating) {
          bulletPool.releaseBullet(bullet);
        }
      }
    }
  }

  /**
   * [Phase 20 Req 1 & Phase 21 Req 3] 메카닉/몹 간의 겹침(Overlap) 방지 2D 원형 충돌 밀어내기 (Separation / Push Apart):
   * - Uses `Vector3.distanceToSquared` (제곱 거리 판별) instead of `Math.sqrt` to evaluate overlap tests
   *   between Player and Enemies (and Enemy-vs-Enemy pairs) with zero unnecessary square-root overhead.
   * - When `distSq < minDistSq`, pushes both units apart in opposite directions along `(dx, dz)`.
   */
  public static resolveUnitSeparation(
    playerMech: CoreMech,
    enemies: readonly EnemyManager['enemies'][number][],
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const playerAlive = playerMech.hp > 0 && playerMech.rootGroup.visible;
    const playerPos = playerMech.rootGroup.position;
    const playerRadius =
      playerMech.frameSpec.radiusBottom * 1.12 * playerMech.modelScale;

    // 1. Player vs All Active Enemies (Soft-Core Contact Separation)
    if (playerAlive) {
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (enemy.isDead || enemy.isAirborneUntargetable) continue;

        const enemyPos = enemy.mesh.position;
        const enemyRadius = enemy.collisionRadius * 0.85;
        const minDist = playerRadius * 0.92 + enemyRadius;
        const minDistSq = minDist * minDist;

        const distSq = enemyPos.distanceToSquared(playerPos);

        if (distSq < minDistSq) {
          const dx = enemyPos.x - playerPos.x;
          const dz = enemyPos.z - playerPos.z;
          const invDist = distSq > 0.00001 ? 1.0 / Math.sqrt(distSq) : 0.0;
          const nx = distSq > 0.00001 ? dx * invDist : 1.0;
          const nz = distSq > 0.00001 ? dz * invDist : 0.0;
          const overlap = minDist - distSq * invDist;

          const playerPush = overlap * 0.25;
          const enemyPush = overlap * 0.75;

          playerPos.x -= nx * playerPush;
          playerPos.z -= nz * playerPush;
          enemyPos.x += nx * enemyPush;
          enemyPos.z += nz * enemyPush;
        }
      }
    }

    // 2. Enemy vs Enemy Mutual Soft Collision (prevents mob stacking without hard-wall orbiting)
    const count = enemies.length;
    for (let i = 0; i < count; i++) {
      const unitA = enemies[i];
      if (unitA.isDead || unitA.isAirborneUntargetable) continue;
      const posA = unitA.mesh.position;
      const radiusA = unitA.collisionRadius * 0.72;

      for (let j = i + 1; j < count; j++) {
        const unitB = enemies[j];
        if (unitB.isDead || unitB.isAirborneUntargetable) continue;
        const posB = unitB.mesh.position;
        const radiusB = unitB.collisionRadius * 0.72;

        const minDist = radiusA + radiusB;
        const minDistSq = minDist * minDist;

        const distSq = posB.distanceToSquared(posA);

        if (distSq < minDistSq) {
          const dx = posB.x - posA.x;
          const dz = posB.z - posA.z;
          const angle = (i * 1.618 + j * 0.75) % (Math.PI * 2);
          const invDist = distSq > 0.00001 ? 1.0 / Math.sqrt(distSq) : 0.0;
          const nx = distSq > 0.00001 ? dx * invDist : Math.cos(angle);
          const nz = distSq > 0.00001 ? dz * invDist : Math.sin(angle);
          const rawOverlap = minDist - distSq * invDist;

          // Soft spring damping: gently separate overlapping units (capped per frame)
          // so rear mobs can still penetrate forward into attack range without orbiting!
          const softTotalPush = Math.min(0.14, rawOverlap * 0.32);
          const aAttacking = unitA.aiState === 'ATTACK';
          const bAttacking = unitB.aiState === 'ATTACK';
          const weightA = aAttacking && !bAttacking ? 0.2 : !aAttacking && bAttacking ? 0.8 : 0.5;
          const weightB = 1.0 - weightA;

          posA.x -= nx * softTotalPush * weightA;
          posA.z -= nz * softTotalPush * weightA;
          posB.x += nx * softTotalPush * weightB;
          posB.z += nz * softTotalPush * weightB;
        }
      }
    }

    // 3. Clamp separated positions out of static obstacles & within circular arena limit, then sync bounding volumes
    if (playerAlive) {
      this.clampPositionOutOfObstaclesAndArena(
        playerPos,
        playerRadius * 0.92,
        arenaLimit,
        obstacles
      );
      playerMech.updateBoundingVolumes();
    }

    for (let i = 0; i < count; i++) {
      const enemy = enemies[i];
      if (enemy.isDead || enemy.isAirborneUntargetable) continue;
      // Unified obstacle half-extent (0.78 * collisionRadius) matching executeRelentlessForwardCharge
      const enemyObstacleHalfExtent = Math.max(0.72, enemy.collisionRadius * 0.78);
      this.clampPositionOutOfObstaclesAndArena(
        enemy.mesh.position,
        enemyObstacleHalfExtent,
        arenaLimit,
        obstacles
      );
      enemy.updateBoundingVolumes();
    }
  }

  /**
   * Pushes a position out of any overlapping static obstacle along the minimum penetration axis.
   */
  private static clampPositionOutOfObstacles(
    pos: THREE.Vector3,
    halfExtent: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    _actorSize.set(halfExtent * 2, 2.0, halfExtent * 2);
    _predictedCenter.set(pos.x, 1.0, pos.z);
    _predictedBox.setFromCenterAndSize(_predictedCenter, _actorSize);

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (!_predictedBox.intersectsBox(obs.boundingBox)) continue;

      const overlapLeft = pos.x + halfExtent - obs.boundingBox.min.x;
      const overlapRight = obs.boundingBox.max.x - (pos.x - halfExtent);
      const overlapBack = pos.z + halfExtent - obs.boundingBox.min.z;
      const overlapFront = obs.boundingBox.max.z - (pos.z - halfExtent);

      const minXOverlap = Math.min(overlapLeft, overlapRight);
      const minZOverlap = Math.min(overlapBack, overlapFront);

      if (minXOverlap < minZOverlap) {
        if (overlapLeft < overlapRight) {
          pos.x = obs.boundingBox.min.x - halfExtent - 0.005;
        } else {
          pos.x = obs.boundingBox.max.x + halfExtent + 0.005;
        }
      } else {
        if (overlapBack < overlapFront) {
          pos.z = obs.boundingBox.min.z - halfExtent - 0.005;
        } else {
          pos.z = obs.boundingBox.max.z + halfExtent + 0.005;
        }
      }

      _predictedCenter.set(pos.x, 1.0, pos.z);
      _predictedBox.setFromCenterAndSize(_predictedCenter, _actorSize);
    }
  }

  /**
   * Ensures a separated unit does not get pushed into a static building/rock AABB or outside the circular arena.
   */
  private static clampPositionOutOfObstaclesAndArena(
    pos: THREE.Vector3,
    halfExtent: number,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    this.clampPositionOutOfObstacles(pos, halfExtent, obstacles);

    const rSq = pos.x * pos.x + pos.z * pos.z;
    if (rSq > arenaLimit * arenaLimit) {
      const r = Math.sqrt(rSq);
      pos.x = (pos.x / r) * arenaLimit;
      pos.z = (pos.z / r) * arenaLimit;
    }
  }
}
