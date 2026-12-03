/**
 * @file BaseWeapon.ts
 * @description Phase 10 Abstract BaseWeapon class and concrete weapon implementations:
 * - Full Magazine Ammo (`currentAmmo / maxAmmo`), Auto-Reload at 0 ammo, and Manual Reload (`R` key)
 * - Firing strictly locked out while `status === 'RELOADING'` with `reloadProgress` (0..100%)
 * - MachineGunWeapon (80-round drum magazine + thermal barrel glow + reload)
 * - RailgunWeapon (4-round heavy capacitor magazine + Hitscan Raycaster instant laser beam trail, pierces enemies, blocked by walls)
 * - FlamethrowerWeapon (60-unit pressurized napalm canister + Expanding Cone Flame stream + zero recoil)
 * - MissileLauncherWeapon (8-missile pod magazine + radial AoE splash damage)
 */

import * as THREE from 'three';
import {
  WeaponDataSpec,
  WEAPONS_CONFIG,
  WeaponType,
  WeaponMechanism,
} from '../../config/WeaponConfig';
import { BulletPoolManager } from './Bullet';

// Module-scope scratch vectors to avoid GC in firing loop
const _muzzleWorldPos = new THREE.Vector3();
const _shotDirection = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);

export interface WeaponFireFeedback {
  readonly muzzlePosition: THREE.Vector3;
  readonly shotDirection: THREE.Vector3;
  readonly spec: WeaponDataSpec;
  /** [Phase 21 Req 2] 0 = Upper Barrel, 1 = Lower Barrel (used by Twin Cannon asymmetric barrel recoil) */
  readonly barrelIndex?: 0 | 1;
  /** [Phase 74 Req 3] Monotonically increasing shot index used to throttle high-RPM shell casing ejection */
  readonly shotNumber?: number;
}

export type OnWeaponFiredCallback = (feedback: WeaponFireFeedback) => void;

export interface WeaponTelemetryState {
  readonly id: WeaponType;
  readonly name: string;
  readonly mechanism: WeaponMechanism;
  /** [Phase 74 Req 2] 4 distinct HUD weapon states: 'READY' | 'FIRING' | 'CHAMBERING' | 'RELOADING' | 'OVERHEATED' */
  readonly status: 'READY' | 'FIRING' | 'CHAMBERING' | 'RELOADING' | 'OVERHEATED';
  /** 0..100 exact float or integer percentage for HUD bar width */
  readonly heatRatio: number;
  readonly currentAmmo: number;
  readonly maxAmmo: number;
  readonly reloadProgress: number;
  /** [Phase 74 Req 2] 0..100 percentage of inter-shot chambering progress for long-interval cannons */
  readonly chamberProgress: number;
}

export abstract class BaseWeapon {
  public readonly spec: WeaponDataSpec;
  public readonly owner: 'player' | 'enemy';
  public team: 'blue' | 'red';
  public readonly damageScale: number;
  public attackerName: string;
  protected readonly bulletPool: BulletPoolManager;
  protected readonly onFired?: OnWeaponFiredCallback;

  /** Time remaining until next round can be chambered */
  protected fireCooldown = 0;

  /** [Phase 74 Req 2] Brief flash window (0.14s) after an actual discharge during which HUD displays 'FIRE' */
  protected fireFlashTimer = 0;

  /** [Phase 74 Req 3] Monotonically increasing counter of rounds discharged */
  protected shotCounter = 0;

  /** Current magazine ammunition & reload state (Phase 10 unified reload system) */
  protected currentAmmo: number;
  protected isReloading = false;
  protected reloadTimer = 0;

  /** Current visual recoil displacement on the attached arm barrel */
  public currentRecoilOffset = 0;

  /** Current thermal glow ratio (0..1) applied to weapon barrel material */
  public barrelHeatRatio = 0;

  constructor(
    spec: WeaponDataSpec,
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red',
    attackerName = owner === 'player' && team === 'blue' ? 'Ally YOU' : 'Hostile BOT'
  ) {
    this.spec = spec;
    this.bulletPool = bulletPool;
    this.onFired = onFired;
    this.owner = owner;
    this.team = team;
    this.damageScale = damageScale;
    this.attackerName = attackerName;
    this.currentAmmo = Math.max(1, spec.magazineSize);
  }

  /**
   * [Phase 10] Manual Reload ('R' key):
   * Initiates reload if not already reloading and currentAmmo < maxAmmo.
   */
  public triggerManualReload(): boolean {
    if (this.isReloading) return false;
    if (this.currentAmmo >= this.spec.magazineSize) return false;
    this.isReloading = true;
    this.reloadTimer = 0;
    this.fireFlashTimer = 0;
    return true;
  }

  /**
   * Resets ammo and reload state when redeploying from Hangar Lobby.
   */
  public resetState(): void {
    this.currentAmmo = Math.max(1, this.spec.magazineSize);
    this.isReloading = false;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.fireFlashTimer = 0;
    this.shotCounter = 0;
    this.currentRecoilOffset = 0;
    this.barrelHeatRatio = 0;
  }

  /**
   * [Phase 74 Req 3] Returns true while full-magazine reload is active.
   */
  public getIsReloading(): boolean {
    return this.isReloading;
  }

  /**
   * [Phase 74 Req 3] Returns normalized 0..1 progress of active full-magazine reload.
   */
  public getReloadRatio(): number {
    if (!this.isReloading || this.spec.reloadDuration <= 0) return 0;
    return THREE.MathUtils.clamp(this.reloadTimer / this.spec.reloadDuration, 0, 1);
  }

  /**
   * [Phase 74 Req 2 & 3] Returns normalized 0..1 remaining chambering cooldown ratio (1 = just fired, 0 = ready).
   */
  public getChamberRemainingRatio(): number {
    const fireInterval = 1 / Math.max(0.01, this.spec.fireRate);
    if (this.isReloading || this.fireCooldown <= 0 || fireInterval <= 0) return 0;
    return THREE.MathUtils.clamp(this.fireCooldown / fireInterval, 0, 1);
  }

  public update(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    if (this.fireCooldown > 0) {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    }
    if (this.fireFlashTimer > 0) {
      this.fireFlashTimer = Math.max(0, this.fireFlashTimer - dt);
    }

    // [Phase 9.7] Flamethrower has zero recoil; other weapons recover with controlled hydraulic stiffness (rate 5.8)
    if (this.spec.id === 'flamethrower') {
      this.currentRecoilOffset = 0;
    } else {
      this.currentRecoilOffset = THREE.MathUtils.damp(
        this.currentRecoilOffset,
        0,
        5.8,
        dt
      );
    }

    this.updateWeaponState(dt, isTriggerHeld, muzzleNode, aimPointWorld);
  }

  /**
   * Computes muzzle world position and normalized XZ firing vector toward the cursor,
   * applies weapon spread, spawns a pooled Bullet (unless hitscan beam), and emits feedback.
   */
  protected spawnProjectileFromMuzzle(
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3,
    isFlame = false,
    muzzleYOffset = 0
  ): void {
    muzzleNode.getWorldPosition(_muzzleWorldPos);
    _muzzleWorldPos.y += muzzleYOffset;

    _shotDirection.set(
      aimPointWorld.x - _muzzleWorldPos.x,
      0,
      aimPointWorld.z - _muzzleWorldPos.z
    );

    if (_shotDirection.lengthSq() < 0.001) {
      muzzleNode.getWorldDirection(_shotDirection);
      _shotDirection.y = 0;
    }
    _shotDirection.normalize();

    if (this.spec.projectile.spreadAngleRad > 0) {
      const randomAngle =
        (Math.random() - 0.5) * 2 * this.spec.projectile.spreadAngleRad;
      _shotDirection.applyAxisAngle(_upAxis, randomAngle);
    }

    // [Phase 9.2 / 9.4] Hitscan weapons (Railgun) do not spawn a slow flying Bullet;
    // instead they perform an instant Raycaster beam check via `onFired`.
    if (!this.spec.projectile.isHitscanBeam) {
      this.bulletPool.spawnBullet(
        _muzzleWorldPos,
        _shotDirection,
        this.spec.projectile,
        isFlame,
        this.owner,
        this.damageScale,
        this.team,
        this.attackerName
      );
    }

    // [Phase 9.7] Completely disable recoil displacement for Flamethrower
    this.currentRecoilOffset =
      this.spec.id === 'flamethrower' ? 0 : this.spec.recoilKick;

    this.shotCounter++;
    this.fireFlashTimer = 0.14;

    if (this.onFired) {
      this.onFired({
        muzzlePosition: _muzzleWorldPos,
        shotDirection: _shotDirection,
        spec: this.spec,
        barrelIndex: this.getLastFiredBarrelIndex(),
        shotNumber: this.shotCounter,
      });
    }
  }

  /**
   * Optional hook for multi-barrel weapons (e.g. Twin Cannon) to return a vertical Y offset per shot.
   */
  protected getNextMuzzleVerticalOffset(): number {
    return 0;
  }

  /**
   * Optional hook returning which barrel index (0 = Upper, 1 = Lower) was just fired.
   */
  protected getLastFiredBarrelIndex(): 0 | 1 | undefined {
    return undefined;
  }

  protected updateStandardReloadAndFire(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3,
    isFlame = false
  ): void {
    // 1. Handle active Reload cycle (Firing is strictly blocked while reloading)
    if (this.isReloading) {
      this.reloadTimer += dt;
      this.barrelHeatRatio = Math.max(
        0,
        (1 - this.reloadTimer / this.spec.reloadDuration) * 0.5
      );
      if (this.reloadTimer >= this.spec.reloadDuration) {
        this.isReloading = false;
        this.reloadTimer = 0;
        this.currentAmmo = this.spec.magazineSize;
        this.barrelHeatRatio = 0;
      }
      return;
    }

    // 2. Auto-reload if magazine is empty
    if (this.currentAmmo <= 0) {
      this.isReloading = true;
      this.reloadTimer = 0;
      return;
    }

    // 3. Fire round if trigger held and cooldown ready
    if (isTriggerHeld && this.currentAmmo > 0 && this.fireCooldown <= 0) {
      const yOffset = this.getNextMuzzleVerticalOffset();
      this.spawnProjectileFromMuzzle(muzzleNode, aimPointWorld, isFlame, yOffset);
      this.currentAmmo = Math.max(0, this.currentAmmo - 1);
      this.fireCooldown = 1 / this.spec.fireRate;
      this.barrelHeatRatio = Math.min(1.0, this.barrelHeatRatio + 0.18);

      // Immediately enter auto-reload when last round is spent
      if (this.currentAmmo <= 0) {
        this.isReloading = true;
        this.reloadTimer = 0;
      }
    } else {
      this.barrelHeatRatio = Math.max(0, this.barrelHeatRatio - dt * 1.6);
    }
  }

  protected abstract updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void;

  public getTelemetry(): WeaponTelemetryState {
    const progress = this.isReloading
      ? Math.min(100, (this.reloadTimer / this.spec.reloadDuration) * 100)
      : 100;
    const ammoPercent =
      this.spec.magazineSize > 0
        ? (this.currentAmmo / this.spec.magazineSize) * 100
        : 100;

    const fireInterval = 1 / Math.max(0.01, this.spec.fireRate);
    const isLongIntervalWeapon = fireInterval >= 0.5;
    const chamberPct =
      this.fireCooldown > 0 && fireInterval > 0
        ? THREE.MathUtils.clamp((1 - this.fireCooldown / fireInterval) * 100, 0, 100)
        : 100;

    let status: WeaponTelemetryState['status'] = 'READY';
    if (this.isReloading) {
      status = 'RELOADING';
    } else if (this.fireFlashTimer > 0) {
      status = 'FIRING';
    } else if (this.fireCooldown > 0 && isLongIntervalWeapon) {
      status = 'CHAMBERING';
    }

    return {
      id: this.spec.id,
      name: this.spec.name,
      mechanism: this.spec.mechanism,
      status,
      heatRatio: Number(ammoPercent.toFixed(1)),
      currentAmmo: this.currentAmmo,
      maxAmmo: this.spec.magazineSize,
      reloadProgress: Number(progress.toFixed(1)),
      chamberProgress: Number(chamberPct.toFixed(1)),
    };
  }
}

export class MachineGunWeapon extends BaseWeapon {
  constructor(
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red'
  ) {
    super(
      WEAPONS_CONFIG.machineGun,
      bulletPool,
      onFired,
      owner,
      damageScale,
      team
    );
  }

  protected updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    this.updateStandardReloadAndFire(
      dt,
      isTriggerHeld,
      muzzleNode,
      aimPointWorld,
      false
    );
  }
}

export class RailgunWeapon extends BaseWeapon {
  constructor(
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red'
  ) {
    super(
      WEAPONS_CONFIG.railgun,
      bulletPool,
      onFired,
      owner,
      damageScale,
      team
    );
  }

  protected updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    this.updateStandardReloadAndFire(
      dt,
      isTriggerHeld,
      muzzleNode,
      aimPointWorld,
      false
    );
  }
}

export class FlamethrowerWeapon extends BaseWeapon {
  constructor(
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red'
  ) {
    super(
      WEAPONS_CONFIG.flamethrower,
      bulletPool,
      onFired,
      owner,
      damageScale,
      team
    );
  }

  protected updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    this.updateStandardReloadAndFire(
      dt,
      isTriggerHeld,
      muzzleNode,
      aimPointWorld,
      true
    );
  }
}

export class MissileLauncherWeapon extends BaseWeapon {
  constructor(
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red'
  ) {
    super(
      WEAPONS_CONFIG.missileLauncher,
      bulletPool,
      onFired,
      owner,
      damageScale,
      team
    );
  }

  protected updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    this.updateStandardReloadAndFire(
      dt,
      isTriggerHeld,
      muzzleNode,
      aimPointWorld,
      false
    );
  }
}

/**
 * [Phase 20 Requirement 3] 2연장 캐논 (`TwinCannonWeapon`):
 * - 20-round magazine (`magazineSize: 20`)
 * - Alternates projectile spawn height between Upper Barrel (`+0.15m`) and Lower Barrel (`-0.13m`) on each shot
 * - Fires high-velocity HE rounds with compact Micro-splash (`splashRadius: 1.8m`)
 */
export class TwinCannonWeapon extends BaseWeapon {
  private fireFromUpperBarrel = true;
  private lastFiredBarrelIdx: 0 | 1 = 0;

  constructor(
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red'
  ) {
    super(
      WEAPONS_CONFIG.twinCannon,
      bulletPool,
      onFired,
      owner,
      damageScale,
      team
    );
  }

  protected override getNextMuzzleVerticalOffset(): number {
    this.lastFiredBarrelIdx = this.fireFromUpperBarrel ? 0 : 1;
    const offset = this.fireFromUpperBarrel ? 0.16 : -0.12;
    this.fireFromUpperBarrel = !this.fireFromUpperBarrel;
    return offset;
  }

  protected override getLastFiredBarrelIndex(): 0 | 1 {
    return this.lastFiredBarrelIdx;
  }

  protected updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    this.updateStandardReloadAndFire(
      dt,
      isTriggerHeld,
      muzzleNode,
      aimPointWorld,
      false
    );
  }
}

/**
 * [Phase 20 Requirement 4] 중장거리 활강포 (`SmoothboreCannonWeapon`):
 * - 5-round heavy APFSDS shell magazine (`magazineSize: 5`), slow sniper-grade fire rate (`0.42 rps`)
 * - Non-penetrating, deals massive single-target kinetic damage (`650`, ~65% of a 1000 AP Mech's HP)
 */
export class SmoothboreCannonWeapon extends BaseWeapon {
  constructor(
    bulletPool: BulletPoolManager,
    onFired?: OnWeaponFiredCallback,
    owner: 'player' | 'enemy' = 'player',
    damageScale = 1.0,
    team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red'
  ) {
    super(
      WEAPONS_CONFIG.smoothboreCannon,
      bulletPool,
      onFired,
      owner,
      damageScale,
      team
    );
  }

  protected updateWeaponState(
    dt: number,
    isTriggerHeld: boolean,
    muzzleNode: THREE.Object3D,
    aimPointWorld: THREE.Vector3
  ): void {
    this.updateStandardReloadAndFire(
      dt,
      isTriggerHeld,
      muzzleNode,
      aimPointWorld,
      false
    );
  }
}

export function createWeaponByType(
  type: WeaponType,
  bulletPool: BulletPoolManager,
  onFired?: OnWeaponFiredCallback,
  owner: 'player' | 'enemy' = 'player',
  damageScale = 1.0,
  team: 'blue' | 'red' = owner === 'player' ? 'blue' : 'red',
  attackerName?: string
): BaseWeapon {
  let weapon: BaseWeapon;
  switch (type) {
    case 'machineGun':
      weapon = new MachineGunWeapon(
        bulletPool,
        onFired,
        owner,
        damageScale,
        team
      );
      break;
    case 'railgun':
      weapon = new RailgunWeapon(bulletPool, onFired, owner, damageScale, team);
      break;
    case 'flamethrower':
      weapon = new FlamethrowerWeapon(
        bulletPool,
        onFired,
        owner,
        damageScale,
        team
      );
      break;
    case 'missileLauncher':
      weapon = new MissileLauncherWeapon(
        bulletPool,
        onFired,
        owner,
        damageScale,
        team
      );
      break;
    case 'twinCannon':
      weapon = new TwinCannonWeapon(
        bulletPool,
        onFired,
        owner,
        damageScale,
        team
      );
      break;
    case 'smoothboreCannon':
      weapon = new SmoothboreCannonWeapon(
        bulletPool,
        onFired,
        owner,
        damageScale,
        team
      );
      break;
  }
  if (attackerName) {
    weapon.attackerName = attackerName;
  }
  return weapon;
}
