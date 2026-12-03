/**
 * @file IsometricCameraRig.ts
 * @description Single Responsibility Principle (SRP) controller for the Quarter-View
 * OrthographicCamera, supporting aspect-ratio resizing, zoom levels, exponential damping,
 * and Phase 8 Camera Shake (`triggerShake(intensity, duration)`) applying decaying random
 * `Math.random()` offsets to camera X, Y, Z inside the render loop.
 */

import * as THREE from 'three';
import { CameraConfig } from '../config/SceneConfig';

// Pre-allocated module-scope scratch vector to prevent GC in the render loop
const _desiredPosition = new THREE.Vector3();

export class IsometricCameraRig {
  public readonly camera: THREE.OrthographicCamera;
  private readonly config: CameraConfig;
  private currentFrustumSize: number;
  private targetFrustumSize: number;
  private aspect: number;

  /** The world-space focal point that the quarter-view camera tracks */
  public readonly targetFocus = new THREE.Vector3(0, 0, 0);
  private readonly currentFocus = new THREE.Vector3(0, 0, 0);

  /** [Phase 90] Smooth cinematic camera override for Boss Intro framing */
  private cinematicActive = false;
  private readonly cinematicFocus = new THREE.Vector3(0, 0, 0);
  private readonly cinematicOffset = new THREE.Vector3();
  private readonly currentOffset = new THREE.Vector3();
  private cinematicFrustumSize: number;

  /** Phase 8 Camera Shake state (`intensity` & `duration`) */
  private shakeIntensity = 0;
  private shakeDuration = 0;
  private shakeTimer = 0;

  constructor(config: CameraConfig, initialWidth: number, initialHeight: number) {
    this.config = config;
    this.currentFrustumSize = config.frustumSize;
    this.targetFrustumSize = config.frustumSize;
    this.cinematicFrustumSize = config.frustumSize;
    this.aspect = initialWidth / Math.max(1, initialHeight);
    this.currentOffset.set(
      config.isoOffset[0],
      config.isoOffset[1],
      config.isoOffset[2]
    );
    this.cinematicOffset.copy(this.currentOffset);

    const halfW = (this.currentFrustumSize * this.aspect) / 2;
    const halfH = this.currentFrustumSize / 2;

    this.camera = new THREE.OrthographicCamera(
      -halfW,
      halfW,
      halfH,
      -halfH,
      config.near,
      config.far
    );

    this.camera.position.set(
      config.isoOffset[0],
      config.isoOffset[1],
      config.isoOffset[2]
    );
    this.camera.lookAt(this.currentFocus);
    this.camera.updateProjectionMatrix();
  }

  /**
   * [Phase 8] Triggers a camera vibration with explicit `intensity` and `duration`.
   * If a stronger shake is already active, preserves the maximum intensity and remaining duration.
   */
  public triggerShake(intensity: number, duration: number): void {
    if (intensity <= 0 || duration <= 0) return;
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeDuration = Math.max(this.shakeDuration - this.shakeTimer, duration);
    this.shakeTimer = 0;
  }

  /**
   * [Phase 90] Activates or updates a smooth cinematic camera target, offset, and frustum zoom.
   * When `snapImmediately` is true, snaps focus, offset, and frustum without easing lag.
   */
  public setCinematicTarget(
    focusX: number,
    focusY: number,
    focusZ: number,
    offsetX: number,
    offsetY: number,
    offsetZ: number,
    frustumSize: number,
    snapImmediately = false
  ): void {
    this.cinematicActive = true;
    this.cinematicFocus.set(focusX, focusY, focusZ);
    this.cinematicOffset.set(offsetX, offsetY, offsetZ);
    this.cinematicFrustumSize = frustumSize;

    if (snapImmediately) {
      this.currentFocus.copy(this.cinematicFocus);
      this.currentOffset.copy(this.cinematicOffset);
      this.currentFrustumSize = frustumSize;
      this.camera.position.set(
        this.currentFocus.x + this.currentOffset.x,
        this.currentFocus.y + this.currentOffset.y,
        this.currentFocus.z + this.currentOffset.z
      );
      this.camera.lookAt(this.currentFocus);
      this.applyFrustum();
    }
  }

  /**
   * [Phase 90] Releases the cinematic camera override so focus, offset, and zoom
   * glide smoothly back to standard quarter-view combat framing without any snap/pop.
   */
  public clearCinematicOverride(): void {
    this.cinematicActive = false;
  }

  /**
   * Smoothly interpolates camera position, zoom frustum, and applies decaying random
   * X, Y, Z shake offsets (`Math.random()`) inside the render loop.
   */
  public update(dt: number): void {
    const lambda = this.cinematicActive ? 5.2 : this.config.dampingLambda;

    // 1. Smoothly damp focal target & camera offset (standard isometric vs cinematic)
    const desiredFocus = this.cinematicActive
      ? this.cinematicFocus
      : this.targetFocus;
    this.currentFocus.x = THREE.MathUtils.damp(this.currentFocus.x, desiredFocus.x, lambda, dt);
    this.currentFocus.y = THREE.MathUtils.damp(this.currentFocus.y, desiredFocus.y, lambda, dt);
    this.currentFocus.z = THREE.MathUtils.damp(this.currentFocus.z, desiredFocus.z, lambda, dt);

    const desiredOffX = this.cinematicActive
      ? this.cinematicOffset.x
      : this.config.isoOffset[0];
    const desiredOffY = this.cinematicActive
      ? this.cinematicOffset.y
      : this.config.isoOffset[1];
    const desiredOffZ = this.cinematicActive
      ? this.cinematicOffset.z
      : this.config.isoOffset[2];
    this.currentOffset.x = THREE.MathUtils.damp(this.currentOffset.x, desiredOffX, lambda, dt);
    this.currentOffset.y = THREE.MathUtils.damp(this.currentOffset.y, desiredOffY, lambda, dt);
    this.currentOffset.z = THREE.MathUtils.damp(this.currentOffset.z, desiredOffZ, lambda, dt);

    // 2. [Phase 8] Compute decaying random X, Y, Z offsets (`(Math.random() - 0.5) * 2`)
    let offsetX = 0;
    let offsetY = 0;
    let offsetZ = 0;

    if (this.shakeTimer < this.shakeDuration && this.shakeDuration > 0) {
      this.shakeTimer += dt;
      // Smooth quadratic damping factor from 1.0 -> 0.0 over `shakeDuration`
      const progress = Math.min(1.0, this.shakeTimer / this.shakeDuration);
      const dampingFactor = (1.0 - progress) * (1.0 - progress);
      const currentAmp = this.shakeIntensity * dampingFactor;

      offsetX = (Math.random() - 0.5) * 2 * currentAmp;
      offsetY = (Math.random() - 0.5) * 2 * currentAmp;
      offsetZ = (Math.random() - 0.5) * 2 * currentAmp;

      if (progress >= 1.0) {
        this.shakeIntensity = 0;
        this.shakeDuration = 0;
        this.shakeTimer = 0;
      }
    }

    // 3. Apply damped isometric/cinematic offset + random shake offset to camera x, y, z
    _desiredPosition.set(
      this.currentFocus.x + this.currentOffset.x + offsetX,
      this.currentFocus.y + this.currentOffset.y + offsetY,
      this.currentFocus.z + this.currentOffset.z + offsetZ
    );
    this.camera.position.copy(_desiredPosition);
    this.camera.lookAt(
      this.currentFocus.x + offsetX * 0.45,
      this.currentFocus.y + offsetY * 0.45,
      this.currentFocus.z + offsetZ * 0.45
    );

    // 4. Smoothly damp orthographic zoom level if changed
    const desiredFrustum = this.cinematicActive
      ? this.cinematicFrustumSize
      : this.targetFrustumSize;
    if (Math.abs(this.currentFrustumSize - desiredFrustum) > 0.01) {
      this.currentFrustumSize = THREE.MathUtils.damp(
        this.currentFrustumSize,
        desiredFrustum,
        lambda,
        dt
      );
      this.applyFrustum();
    }
  }

  public setTargetFocus(x: number, y: number, z: number): void {
    this.targetFocus.set(x, y, z);
  }

  /**
   * [Phase 79 Requirement 3] Cancels active camera shake and snaps focus, zoom frustum,
   * and orthographic camera transform immediately to the clean Title Showcase framing.
   */
  public resetToShowcaseCamera(
    x: number,
    y: number,
    z: number,
    frustumSize: number
  ): void {
    this.cinematicActive = false;
    this.shakeIntensity = 0;
    this.shakeDuration = 0;
    this.shakeTimer = 0;

    this.targetFocus.set(x, y, z);
    this.currentFocus.set(x, y, z);
    this.currentOffset.set(
      this.config.isoOffset[0],
      this.config.isoOffset[1],
      this.config.isoOffset[2]
    );
    this.cinematicOffset.copy(this.currentOffset);
    this.targetFrustumSize = frustumSize;
    this.currentFrustumSize = frustumSize;
    this.cinematicFrustumSize = frustumSize;

    this.camera.position.set(
      x + this.config.isoOffset[0],
      y + this.config.isoOffset[1],
      z + this.config.isoOffset[2]
    );
    this.camera.lookAt(this.currentFocus);
    this.applyFrustum();
  }

  /**
   * [Phase 48 Requirement 1] Locks camera zoom to the optimal fixed battlefield frustum size
   * (allowing only internal Hangar/Pre-Match 3D Mech showcase preview zoom when `isShowcasePreview = true`).
   */
  public setZoomFrustum(size: number, isShowcasePreview = false): void {
    if (isShowcasePreview) {
      this.targetFrustumSize = size;
    } else {
      this.targetFrustumSize = this.config.frustumSize;
    }
  }

  public getZoomFrustum(): number {
    return this.targetFrustumSize;
  }

  /**
   * Computes the exact ground-plane (y = 0) visible half-extents of the locked combat
   * OrthographicCamera along screen-horizontal `(dx - dz)/sqrt(2)` and screen-vertical
   * `(dx + dz)/sqrt(2)` axes for the current viewport aspect ratio.
   */
  public getCombatViewHalfExtents(): {
    halfWidth: number;
    halfDepth: number;
    maxCornerRadius: number;
  } {
    const frustum = this.config.frustumSize;
    const clampedAspect = THREE.MathUtils.clamp(this.aspect, 0.9, 2.2);
    const [ox, oy, oz] = this.config.isoOffset;
    const camDist = Math.hypot(ox, oy, oz);
    const sinElevation = camDist > 0.001 ? Math.abs(oy) / camDist : 0.64124;

    const halfWidth = (frustum * clampedAspect) / 2;
    const halfDepth = frustum / 2 / Math.max(0.1, sinElevation);
    return {
      halfWidth,
      halfDepth,
      maxCornerRadius: Math.hypot(halfWidth, halfDepth),
    };
  }

  public handleResize(width: number, height: number): void {
    this.aspect = width / Math.max(1, height);
    this.applyFrustum();
  }

  private applyFrustum(): void {
    const halfW = (this.currentFrustumSize * this.aspect) / 2;
    const halfH = this.currentFrustumSize / 2;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }
}
