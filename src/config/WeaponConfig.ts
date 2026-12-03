/**
 * @file WeaponConfig.ts
 * @description Data-Driven Design (DDD) configuration for [Phase 15] TDM & Survival Weapon Rebalancing:
 * 1. MachineGun (Gatling):
 *    - Range: Medium (~28.5m). Solid sustained DPS, but wide dispersion (`spreadAngleRad = 0.145`)
 *      causes shots to scatter heavily at long range, enforcing close-to-medium range engagements.
 * 2. Railgun (DCDD-5 Rail Cannon):
 *    - Range: Very Long (`maxRange = 260.0` — spans the entire map).
 *    - Cooldown/Reload: Very Long (`magazineSize = 1`, `reloadDuration = 3.5`s, `fireRate = 0.28`).
 *    - Damage: `460` (shreds 40~50% of a Balanced Mech's 1000 AP in a single shot), but uses a
 *      razor-thin laser beam (`radius = 0.055`) requiring pin-point precision aiming.
 * 3. Flamethrower (IGNIS Napalm Projector):
 *    - Range: Short (`speed = 21.0`, `maxLifetime = 0.45` -> ~9.5m reach).
 *    - Damage: Extreme DoT (`burnDamagePerSec = 145`, `burnDuration = 4.0`s + direct stream damage).
 *      Lethal on contact, high-risk close-quarters weapon.
 * 4. MissileLauncher (IMR-3 Missile Pod):
 *    - Range: Long (`speed = 19.5`, `maxLifetime = 2.65` -> ~51.7m reach).
 *    - Slow projectile velocity (`19.5 m/s`) requires predictive leading, but wide `splashRadius = 9.6`m
 *      flushes and damages enemies hiding behind cover.
 */

export type WeaponType =
  | 'machineGun'
  | 'railgun'
  | 'flamethrower'
  | 'missileLauncher'
  | 'twinCannon'
  | 'smoothboreCannon';

export type WeaponMechanism = 'overheat' | 'reload_single' | 'reload_magazine';

export interface ProjectileSpec {
  readonly speed: number;
  readonly maxLifetime: number;
  readonly radius: number;
  readonly length: number;
  readonly color: number;
  readonly emissiveColor: number;
  readonly spreadAngleRad: number;
  readonly damage: number;
  /** True if projectile pierces through enemies */
  readonly penetrating: boolean;
  /** False for ALL weapons so walls block all projectiles and beams */
  readonly ignoresObstacles: boolean;
  /** True for Railgun: uses instant Raycaster hitscan & laser beam trail instead of flying bullet */
  readonly isHitscanBeam?: boolean;
  /** Maximum range of hitscan laser beam */
  readonly maxRange?: number;
  /** True for Missile Launcher & Twin Cannon to trigger radial splash damage & explosion VFX */
  readonly isExplosive?: boolean;
  /** Splash damage radius in meters for explosive projectiles */
  readonly splashRadius?: number;
  /** [Phase 20 Req 2] True for Missile Launcher to render slim rocket mesh + yellow/orange tail thruster flame & trail */
  readonly hasMissileTrail?: boolean;
  /** True for Flamethrower: applies OnFire DoT debuff on hit */
  readonly appliesBurnDot?: boolean;
  readonly burnDamagePerSec?: number;
  readonly burnDuration?: number;
}

export interface WeaponDataSpec {
  readonly id: WeaponType;
  readonly name: string;
  readonly mechanism: WeaponMechanism;
  /** Shots per second while trigger is held */
  readonly fireRate: number;
  /** Heat added per shot (for overheat weapons, 0..100 scale) */
  readonly heatPerShot: number;
  /** Heat dissipated per second when not firing */
  readonly coolingRate: number;
  /** Heat dissipated per second while locked in OVERHEAT state */
  readonly overheatPenaltyCoolingRate: number;
  /** Brief delay in seconds after releasing trigger before passive cooling reaches full speed */
  readonly coolingDelay: number;
  /** Heat level at which overheated lockout clears (0..100) */
  readonly overheatRecoveryThreshold: number;
  /** Magazine capacity (for reload weapons) */
  readonly magazineSize: number;
  /** Seconds required to reload after emptying magazine/single shot */
  readonly reloadDuration: number;
  /** Visual recoil kickback distance on arm barrel */
  readonly recoilKick: number;
  /** Physical recoil impulse applied to mech chassis on fire */
  readonly chassisRecoilImpulse: number;
  /** Camera Shake Intensity (meters) on fire */
  readonly cameraShakeIntensity: number;
  /** Camera Shake Duration (seconds) on fire */
  readonly cameraShakeDuration: number;
  readonly armColor: number;
  readonly projectile: ProjectileSpec;
}

export const WEAPONS_CONFIG: Record<WeaponType, WeaponDataSpec> = {
  machineGun: {
    id: 'machineGun',
    name: 'EAGLE-C Gatling',
    mechanism: 'reload_magazine',
    fireRate: 12.0,
    heatPerShot: 2.0,
    coolingRate: 28.0,
    overheatPenaltyCoolingRate: 22.0,
    coolingDelay: 0.2,
    overheatRecoveryThreshold: 30.0,
    magazineSize: 80,
    reloadDuration: 1.6, // [Phase 96 Req 2] 1.8s -> 1.6s
    recoilKick: 0.06,
    chassisRecoilImpulse: 0.12,
    cameraShakeIntensity: 0.05,
    cameraShakeDuration: 0.05,
    armColor: 0x10b981,
    projectile: {
      // [Phase 74 & Phase 96 Req 2] Effective reach ~65.0m (380.0 * 0.171 = 64.98m) + damage 22.0 -> 28.0
      speed: 380.0,
      maxLifetime: 0.171,
      radius: 0.14,
      length: 6.8,
      color: 0xfef08a,
      emissiveColor: 0xf59e0b,
      spreadAngleRad: 0.06,
      damage: 28.0,
      penetrating: false,
      ignoresObstacles: false,
    },
  },
  railgun: {
    id: 'railgun',
    name: 'DCDD-5 Rail Cannon',
    mechanism: 'reload_single',
    fireRate: 0.36, // [Phase 96 Req 2] 0.31 -> 0.36
    heatPerShot: 50.0,
    coolingRate: 20.0,
    overheatPenaltyCoolingRate: 15.0,
    coolingDelay: 0.4,
    overheatRecoveryThreshold: 25.0,
    magazineSize: 1,
    reloadDuration: 2.8, // [Phase 96 Req 2] 3.6s -> 2.8s
    recoilKick: 0.22,
    chassisRecoilImpulse: 1.45,
    cameraShakeIntensity: 0.42,
    cameraShakeDuration: 0.24,
    armColor: 0x38bdf8,
    projectile: {
      speed: 180.0,
      maxLifetime: 0.22,
      radius: 0.055,
      length: 1.0,
      color: 0xe0f2fe,
      emissiveColor: 0x38bdf8,
      spreadAngleRad: 0.0,
      damage: 315, // [Phase 96 Req 2] 250 -> 315
      penetrating: true,
      ignoresObstacles: false,
      isHitscanBeam: true,
      maxRange: 115.0,
    },
  },
  flamethrower: {
    id: 'flamethrower',
    name: 'IGNIS Napalm Projector',
    mechanism: 'reload_magazine',
    fireRate: 16.0,
    heatPerShot: 1.65,
    coolingRate: 30.0,
    overheatPenaltyCoolingRate: 24.0,
    coolingDelay: 0.18,
    overheatRecoveryThreshold: 30.0,
    magazineSize: 60,
    reloadDuration: 2.0, // [Phase 96 Req 2] 2.3s -> 2.0s
    recoilKick: 0.0,
    chassisRecoilImpulse: 0.0,
    cameraShakeIntensity: 0.0,
    cameraShakeDuration: 0.0,
    armColor: 0xf97316,
    projectile: {
      // [Phase 74 & Phase 96 Req 2] Effective flame reach ~32.0m (32.0 * 1.0 = 32.0m)
      speed: 32.0,
      maxLifetime: 1.0,
      radius: 0.26,
      length: 0.65,
      color: 0xfef08a,
      emissiveColor: 0xf97316,
      spreadAngleRad: 0.21,
      damage: 27.5, // [Phase 96 Req 2] Direct stream max damage 22.0 -> 27.5 (distance falloff base)
      penetrating: true,
      ignoresObstacles: false,
      appliesBurnDot: true,
      burnDamagePerSec: 70, // [Phase 96 Req 2] Burn DoT boosted 55 -> 70 DPS
      burnDuration: 2.5,
    },
  },
  missileLauncher: {
    id: 'missileLauncher',
    name: 'IMR-9 Missile Pod',
    mechanism: 'reload_magazine',
    fireRate: 3.2,
    heatPerShot: 14.0,
    coolingRate: 26.0,
    overheatPenaltyCoolingRate: 20.0,
    coolingDelay: 0.25,
    overheatRecoveryThreshold: 28.0,
    magazineSize: 9,
    reloadDuration: 2.4, // [Phase 96 Req 2] 2.7s -> 2.4s
    recoilKick: 0.11,
    chassisRecoilImpulse: 0.42,
    cameraShakeIntensity: 0.18,
    cameraShakeDuration: 0.14,
    armColor: 0xa855f7,
    projectile: {
      // [Phase 74 & Phase 96 Req 2] Missile velocity 95.0 m/s, damage 85 -> 108
      speed: 95.0,
      maxLifetime: 1.45,
      radius: 0.11,
      length: 0.85,
      color: 0xf8fafc,
      emissiveColor: 0xf97316,
      spreadAngleRad: 0.035,
      damage: 108,
      penetrating: false,
      ignoresObstacles: false,
      isExplosive: true,
      splashRadius: 5.2,
      hasMissileTrail: true,
    },
  },
  twinCannon: {
    id: 'twinCannon',
    name: 'VULCAN-2 Twin Cannon',
    mechanism: 'reload_magazine',
    fireRate: 4.5,
    heatPerShot: 5.0,
    coolingRate: 26.0,
    overheatPenaltyCoolingRate: 20.0,
    coolingDelay: 0.2,
    overheatRecoveryThreshold: 28.0,
    magazineSize: 20,
    reloadDuration: 1.9, // [Phase 96 Req 2] 2.1s -> 1.9s
    recoilKick: 0.38,
    chassisRecoilImpulse: 0.32,
    cameraShakeIntensity: 0.11,
    cameraShakeDuration: 0.09,
    armColor: 0xeab308,
    projectile: {
      // [Phase 74 & Phase 96 Req 2] Projectile velocity 125.0 m/s, damage 62 -> 78
      speed: 125.0,
      maxLifetime: 0.75,
      radius: 0.15,
      length: 1.65,
      color: 0xfef08a,
      emissiveColor: 0xf59e0b,
      spreadAngleRad: 0.02,
      damage: 78,
      penetrating: false,
      ignoresObstacles: false,
      isExplosive: true,
      splashRadius: 1.8,
    },
  },
  smoothboreCannon: {
    id: 'smoothboreCannon',
    name: 'TITAN-120 Smoothbore',
    mechanism: 'reload_magazine',
    fireRate: 0.54, // [Phase 96 Req 2] 0.42 -> 0.54 (~2.38s -> ~1.85s chambering interval)
    heatPerShot: 35.0,
    coolingRate: 20.0,
    overheatPenaltyCoolingRate: 15.0,
    coolingDelay: 0.35,
    overheatRecoveryThreshold: 25.0,
    magazineSize: 3, // [Phase 74 Req 1] 5 -> 3 rounds
    reloadDuration: 3.4, // [Phase 96 Req 2] 4.2s -> 3.4s
    recoilKick: 0.72,
    chassisRecoilImpulse: 4.85,
    cameraShakeIntensity: 0.52,
    cameraShakeDuration: 0.28,
    armColor: 0xf43f5e,
    projectile: {
      // [Phase 96 Req 2] Shell speed 145.0 m/s, damage 480 -> 490 (dual smoothbore deals 980, preventing 1000 HP one-shot)
      speed: 145.0,
      maxLifetime: 0.72,
      radius: 0.22,
      length: 2.85,
      color: 0xffffff,
      emissiveColor: 0xf43f5e,
      spreadAngleRad: 0.0,
      damage: 490,
      penetrating: false,
      ignoresObstacles: false,
    },
  },
};

export const BULLET_POOL_INITIAL_SIZE = 160;

