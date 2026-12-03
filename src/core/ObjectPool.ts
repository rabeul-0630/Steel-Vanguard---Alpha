/**
 * @file ObjectPool.ts
 * @description Single Responsibility Principle (SRP) Generic Object Pool.
 * Pre-allocates reusable instances and recycles them without runtime garbage collection (GC).
 */

import * as THREE from 'three';

export interface Poolable {
  active: boolean;
  reset(): void;
}

const _TEXTURE_KEYS: readonly string[] = [
  'map',
  'emissiveMap',
  'roughnessMap',
  'metalnessMap',
  'normalMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'envMap',
  'lightMap',
];

/**
 * [Phase 45 Requirement 1] Disposes a single Three.js Material and any textures bound to it,
 * unless the material is in `protectedMaterials`.
 */
export function disposeMaterial(
  mat: THREE.Material | null | undefined,
  protectedMaterials?: ReadonlySet<THREE.Material>
): void {
  if (
    !mat ||
    mat.userData?.shared === true ||
    (protectedMaterials && protectedMaterials.has(mat))
  ) {
    return;
  }
  const matRecord = mat as unknown as Record<string, unknown>;
  for (let i = 0; i < _TEXTURE_KEYS.length; i++) {
    const tex = matRecord[_TEXTURE_KEYS[i]];
    if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
      (tex as THREE.Texture).dispose();
    }
  }
  mat.dispose();
}

/**
 * [Phase 45 Requirement 1] Recursively traverses a Three.js Object3D / Group hierarchy and disposes
 * all child Mesh geometries and materials (`geometry.dispose()`, `material.dispose()`) to prevent GPU memory leaks
 * when Mechs, Bots, Survival Mobs, Projectiles, Particles, or Obstacles are removed from the scene.
 */
export function disposeObject3D(
  root: THREE.Object3D | null | undefined,
  protectedGeometries?: ReadonlySet<THREE.BufferGeometry>,
  protectedMaterials?: ReadonlySet<THREE.Material>
): void {
  if (!root) return;

  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;

    if (
      mesh.geometry &&
      mesh.geometry.userData?.shared !== true &&
      (!protectedGeometries || !protectedGeometries.has(mesh.geometry))
    ) {
      mesh.geometry.dispose();
    }

    // XRaySilhouetteMesh shares its geometry with its parent baseMesh and its material with CoreMech.xrayMaterial
    if (mesh.name === 'XRaySilhouetteMesh') {
      return;
    }

    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        for (let i = 0; i < mesh.material.length; i++) {
          disposeMaterial(mesh.material[i], protectedMaterials);
        }
      } else {
        disposeMaterial(mesh.material, protectedMaterials);
      }
    }
  });
}

export class ObjectPool<T extends Poolable> {
  private readonly pool: T[] = [];
  private readonly activeList: T[] = [];
  private readonly factory: () => T;

  constructor(factory: () => T, initialCapacity: number) {
    this.factory = factory;
    this.preallocate(initialCapacity);
  }

  /**
   * [Phase 91] Lazily pre-allocates instances until total pooled (available + active) reaches `targetTotal`.
   * Allows Title/Hangar startup at 0 capacity and single-pass warm-up on first battlefield deployment.
   */
  public preallocate(targetTotal: number): void {
    const missing = targetTotal - (this.pool.length + this.activeList.length);
    for (let i = 0; i < missing; i++) {
      const item = this.factory();
      item.active = false;
      this.pool.push(item);
    }
  }

  /**
   * Acquires an inactive object from the pool (or expands safely if exhausted).
   */
  public acquire(): T {
    let item = this.pool.pop();
    if (!item) {
      item = this.factory();
    }
    item.active = true;
    this.activeList.push(item);
    return item;
  }

  /**
   * Releases an active object back into the inactive pool.
   */
  public release(item: T): void {
    const idx = this.activeList.indexOf(item);
    if (idx !== -1) {
      // Fast swap-and-pop removal (O(1), zero array shift allocations)
      const last = this.activeList.pop()!;
      if (idx < this.activeList.length) {
        this.activeList[idx] = last;
      }
    }
    item.active = false;
    item.reset();
    this.pool.push(item);
  }

  /**
   * Releases all currently active items back into the pool (`active = false`, `reset()`).
   */
  public releaseAll(): void {
    for (let i = this.activeList.length - 1; i >= 0; i--) {
      const item = this.activeList[i];
      item.active = false;
      item.reset();
      this.pool.push(item);
    }
    this.activeList.length = 0;
  }

  public getActiveItems(): readonly T[] {
    return this.activeList;
  }

  public getActiveCount(): number {
    return this.activeList.length;
  }

  public getAvailableCount(): number {
    return this.pool.length;
  }
}

