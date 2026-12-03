/**
 * @file LightingRig.ts
 * @description Phase 12 Advanced 3-Point Studio & Battlefield Shadow Lighting Rig.
 * - Configures wide-frustum DirectionalLight (`left/right/top/bottom = ±95`, `far = 260`)
 *   with `PCFSoftShadowMap` so large battlefield obstacles and mechs cast crisp, unclipped shadows.
 * - Includes RoomEnvironment IBL reflections, Hemisphere sky/ground fill, and Cyan rim backlight.
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LightingConfig } from '../config/SceneConfig';

export class LightingRig {
  public readonly group = new THREE.Group();
  public readonly keyLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.HemisphereLight;
  public readonly rimLight: THREE.DirectionalLight;
  private envTexture: THREE.Texture | null = null;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    config: LightingConfig,
    _isSoftwareGl = false
  ) {
    this.group.name = 'LightingRig';

    // 1. Scene Background & Atmospheric Exponential Fog
    scene.background = new THREE.Color(config.backgroundColor);
    scene.fog = new THREE.FogExp2(config.fogColor, config.fogDensity);

    // 2. Studio PBR Environment Map (IBL) via RoomEnvironment + PMREMGenerator
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    this.envTexture = pmremGenerator.fromScene(
      new RoomEnvironment(),
      0.04
    ).texture;
    scene.environment = this.envTexture;
    pmremGenerator.dispose();

    // 3. [Phase 12 Req 3] Warm Directional Key Light with Wide Shadow Frustum (±95, far=260)
    this.keyLight = new THREE.DirectionalLight(
      config.keyLight.color,
      config.keyLight.intensity
    );
    this.keyLight.position.set(
      config.keyLight.position[0],
      config.keyLight.position[1],
      config.keyLight.position[2]
    );
    this.keyLight.castShadow = true;

    const d = config.keyLight.shadowFrustum; // 95m radius
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 260;
    this.keyLight.shadow.mapSize.set(
      config.keyLight.shadowMapSize,
      config.keyLight.shadowMapSize
    );
    this.keyLight.shadow.bias = config.keyLight.shadowBias;
    this.keyLight.shadow.normalBias = config.keyLight.shadowNormalBias;
    this.keyLight.shadow.camera.updateProjectionMatrix();

    this.group.add(this.keyLight);
    this.group.add(this.keyLight.target);

    // 4. Cool Sky / Slate Ground Hemisphere Fill Light
    this.fillLight = new THREE.HemisphereLight(
      config.fillLight.skyColor,
      config.fillLight.groundColor,
      config.fillLight.intensity
    );
    this.fillLight.position.set(0, 60, 0);
    this.group.add(this.fillLight);

    // 5. Tactical Rim Backlight (Separates metallic mech silhouettes from dark floor)
    this.rimLight = new THREE.DirectionalLight(
      config.rimLight.color,
      config.rimLight.intensity
    );
    this.rimLight.position.set(
      config.rimLight.position[0],
      config.rimLight.position[1],
      config.rimLight.position[2]
    );
    this.group.add(this.rimLight);

    scene.add(this.group);
  }

  public applyLightingPreset(scene: THREE.Scene, config: LightingConfig): void {
    scene.background = new THREE.Color(config.backgroundColor);
    scene.fog = new THREE.FogExp2(config.fogColor, config.fogDensity);

    this.keyLight.color.setHex(config.keyLight.color);
    this.keyLight.intensity = config.keyLight.intensity;
    this.keyLight.position.set(
      config.keyLight.position[0],
      config.keyLight.position[1],
      config.keyLight.position[2]
    );

    this.fillLight.color.setHex(config.fillLight.skyColor);
    this.fillLight.groundColor.setHex(config.fillLight.groundColor);
    this.fillLight.intensity = config.fillLight.intensity;

    this.rimLight.color.setHex(config.rimLight.color);
    this.rimLight.intensity = config.rimLight.intensity;
    this.rimLight.position.set(
      config.rimLight.position[0],
      config.rimLight.position[1],
      config.rimLight.position[2]
    );
  }

  public setShadowPreset(preset: 'tactical' | 'high-contrast'): void {
    if (preset === 'tactical') {
      this.keyLight.intensity = 2.8;
      this.fillLight.intensity = 0.85;
      this.rimLight.intensity = 1.45;
    } else {
      this.keyLight.intensity = 3.5;
      this.fillLight.intensity = 0.45;
      this.rimLight.intensity = 2.1;
    }
  }

  public dispose(): void {
    this.envTexture?.dispose();
    this.keyLight.shadow.map?.dispose();
  }
}
