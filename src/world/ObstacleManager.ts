/**
 * @file ObstacleManager.ts
 * @description [Phase 80] Complete Remake of Procedural Battlefield Building & Cover Prefabs:
 *
 * - **Urban Ruins (`urban`) — 4 Ruined Building Variations**:
 *   1. `urban_half_collapsed_midrise` (Type A): Weathered grey concrete mid-rise with window grid,
 *      stepped collapsed corner, broken roof parapet, rooftop access box, and low concrete rubble skirt.
 *   2. `urban_hollowed_ruin` (Type B): Open-top hollowed-out ruin showing interior cross-partition walls,
 *      diagonally collapsed beams, jagged stepped outer perimeter walls, and perimeter rubble.
 *   3. `urban_chimney_oldtown` (Type C): Weathered brown/taupe brick old-town building with a tall
 *      protruding brick chimney / rooftop tower, broken gable parapet, and base rubble blocks.
 *   4. `urban_ruined_skyscraper` (Type D): Towering collapsed high-rise with torn-open outer facade,
 *      exposed multi-story concrete floor slabs & vertical structural columns, inner core shaft
 *      (reliable X-Ray occlusion), tilted broken roof with protruding steel rebar, and heavy 360° base rubble.
 *
 * - **Desert Expanse (`desert`) — 3 Natural Rock & Field Container Variations**:
 *   1. `desert_rock_outcrop` (Type A): Flat-shaded terracotta/ochre/umber layered desert rock mound
 *      with 2~3 slanted jagged peaks and clustered perimeter boulders.
 *   2. `desert_field_container` (Type B): Desert Tan military modular container barracks with reinforced
 *      corner posts/beams, recessed framed windows & steel doors, in parallel or L-shaped ('ㄱ') layouts.
 *   3. `desert_stacked_containers` (Type C): 2-tier stacked military container outpost (2 bottom + 1 angled top)
 *      with rooftop sandbag parapet and tactical communications mast.
 *
 * - All geometries, CanvasTextures, and materials are shared once via `getSharedObstacleAssets()`
 *   (`userData.shared = true`) for 60fps stability and clean Phase 79 `cleanupBattleScene()` teardown.
 */

import * as THREE from 'three';
import { GameMode, MapType } from '../config/SceneConfig';
import { disposeObject3D } from '../core/ObjectPool';
import {
  getSharedObstacleAssets,
  ObstacleAssetBundle,
} from './ObstacleAssetLibrary';
import {
  getUrbanCityCellsByType,
  URBAN_BLOCK_ELEVATION,
  URBAN_GRID_DIVISIONS,
  UrbanCityCell,
} from './TacticalGround';

export type ObstaclePrefabKind =
  | 'urban_half_collapsed_midrise'
  | 'urban_hollowed_ruin'
  | 'urban_chimney_oldtown'
  | 'urban_ruined_skyscraper'
  | 'desert_rock_outcrop'
  | 'desert_field_container'
  | 'desert_stacked_containers'
  | 'boss_deployment_container'
  | 'boundary_wall';

export interface ObstacleEntity {
  readonly id: number;
  /** Multi-mesh tactical prefab `THREE.Group` */
  readonly mesh: THREE.Group;
  /** World-space AABB (`THREE.Box3`) computed via `new THREE.Box3().setFromObject(group)` */
  readonly boundingBox: THREE.Box3;
  readonly halfWidth: number;
  readonly halfDepth: number;
  readonly height: number;
  readonly isBoundaryWall?: boolean;
  readonly terrainKind?: 'building' | 'rock' | 'dune';
  readonly prefabKind?: ObstaclePrefabKind;
}

export interface ProceduralObstacleSpec {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly kind: 'building' | 'rock' | 'dune' | 'boundary_wall';
  readonly prefabKind: ObstaclePrefabKind;
  readonly rotationY: number;
  readonly variantSeed: number;
  readonly isBoundaryWall?: boolean;
}

// TDM Perimeter Spawn Anchors that must remain clear of procedural obstacles
const TDM_SPAWN_EXCLUSION_ZONES: readonly {
  readonly x: number;
  readonly z: number;
  readonly clearRadius: number;
}[] = [
  { x: -92, z: 92, clearRadius: 34 },
  { x: 92, z: -92, clearRadius: 34 },
  { x: -92, z: -92, clearRadius: 20 },
  { x: 92, z: 92, clearRadius: 20 },
  { x: 0, z: 96, clearRadius: 18 },
  { x: 0, z: -96, clearRadius: 18 },
  { x: -96, z: 0, clearRadius: 18 },
  { x: 96, z: 0, clearRadius: 18 },
];

// [Phase 77 Requirement 2] 6 Relocated Field Repair Station anchors (3 Corporate + 3 Mercenary)
const REPAIR_STATION_EXCLUSION_ZONES: readonly {
  readonly x: number;
  readonly z: number;
  readonly clearRadius: number;
}[] = [
  { x: -86, z: 24, clearRadius: 11.5 },
  { x: -52, z: 52, clearRadius: 11.5 },
  { x: -24, z: 86, clearRadius: 11.5 },
  { x: 24, z: -86, clearRadius: 11.5 },
  { x: 52, z: -52, clearRadius: 11.5 },
  { x: 86, z: -24, clearRadius: 11.5 },
];

// [Phase 77 Requirement 3] 3 Main Domination Capture Points (A Top, B Center, C Bottom)
const DOMINATION_POINT_EXCLUSION_ZONES: readonly {
  readonly x: number;
  readonly z: number;
  readonly clearRadius: number;
}[] = [
  { x: -64, z: -64, clearRadius: 15.5 },
  { x: 0, z: 0, clearRadius: 15.5 },
  { x: 64, z: 64, clearRadius: 15.5 },
];

const _computedBboxSize = new THREE.Vector3();

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** Helper to spawn a scaled shared box mesh resting flush at local `y` (using `unitBoxBottomGeo`) */
function makeBottomBox(
  assets: ObstacleAssetBundle,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material | THREE.Material[],
  castShadow = false,
  receiveShadow = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(assets.unitBoxBottomGeo, material);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/** Helper to spawn a scaled shared centered box mesh (ideal for tilted beams, rebar & angled slabs) */
function makeCenteredBox(
  assets: ObstacleAssetBundle,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material | THREE.Material[],
  castShadow = false,
  receiveShadow = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(assets.unitBoxGeo, material);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

export class ObstacleManager {
  public readonly group = new THREE.Group();
  /** Array of all active map obstacles + boundary walls with their `THREE.Box3` AABB */
  public readonly obstacles: ObstacleEntity[] = [];

  private currentMapType: MapType = 'urban';
  private currentCombatMode: GameMode = 'survival';
  private isBossArena = false;
  private assets: ObstacleAssetBundle | null = null;
  private readonly containerBeaconMats: THREE.MeshStandardMaterial[] = [];
  private containerBeaconTime = 0;

  constructor(
    scene: THREE.Scene,
    initialMap: MapType = 'urban',
    initialMode: GameMode = 'survival'
  ) {
    this.currentMapType = initialMap;
    this.currentCombatMode = initialMode;
    this.group.name = 'MapObstaclesLayer';
    this.group.visible = false;
    scene.add(this.group);
  }

  private getAssets(): ObstacleAssetBundle {
    if (!this.assets) {
      this.assets = getSharedObstacleAssets();
    }
    return this.assets;
  }

  /**
   * [Phase 80 & Phase 84] Dynamically generates the remade Urban Ruins / Desert Expanse obstacle layout,
   * or the open-center '메카 생산지대 (MECH PRODUCTION ZONE)' Boss Arena when `isBossArena === true`.
   */
  public generateObstacles(
    mapType: MapType = this.currentMapType,
    combatMode: GameMode = this.currentCombatMode,
    isBossArena = false
  ): THREE.Group[] {
    this.currentMapType = mapType;
    this.currentCombatMode = combatMode;
    this.isBossArena = isBossArena;

    this.clearCurrentObstacles();
    const assets = this.getAssets();

    const specs = isBossArena
      ? this.createBossArenaLayoutSpecs(mapType)
      : this.createProceduralLayoutSpecs(mapType, combatMode);
    const createdGroups: THREE.Group[] = [];

    specs.forEach((spec, idx) => {
      const obstacleGroup = this.createObstacle(spec, idx, mapType, assets);
      this.group.add(obstacleGroup);
      obstacleGroup.updateMatrixWorld(true);

      const boundingBox = new THREE.Box3().setFromObject(obstacleGroup);
      boundingBox.getSize(_computedBboxSize);

      this.obstacles.push({
        id: idx,
        mesh: obstacleGroup,
        boundingBox,
        halfWidth: _computedBboxSize.x * 0.5,
        halfDepth: _computedBboxSize.z * 0.5,
        height: _computedBboxSize.y,
        isBoundaryWall: spec.isBoundaryWall,
        terrainKind:
          spec.kind === 'boundary_wall' ? 'building' : spec.kind,
        prefabKind: spec.prefabKind,
      });

      createdGroups.push(obstacleGroup);
    });

    return createdGroups;
  }

  public createEnvironment(
    mapType: MapType = this.currentMapType,
    combatMode: GameMode = this.currentCombatMode,
    isBossArena = this.isBossArena
  ): THREE.Group[] {
    return this.generateObstacles(mapType, combatMode, isBossArena);
  }

  public setMapType(
    mapType: MapType,
    forceRebuild = false,
    combatMode: GameMode = this.currentCombatMode,
    isBossArena = this.isBossArena
  ): void {
    if (
      !forceRebuild &&
      this.currentMapType === mapType &&
      this.currentCombatMode === combatMode &&
      this.isBossArena === isBossArena
    ) {
      return;
    }
    this.generateObstacles(mapType, combatMode, isBossArena);
  }

  public getMapType(): MapType {
    return this.currentMapType;
  }

  public getCombatMode(): GameMode {
    return this.currentCombatMode;
  }

  public getIsBossArena(): boolean {
    return this.isBossArena;
  }

  /**
   * [Phase 84 Requirement 2] Updates the 4 Perimeter Deployment Container Beacon LEDs:
   * - Standby mode: warm amber/orange glow (`0xf59e0b`).
   * - Reinforcement deployment alert (75% / 50% / 25% Boss HP): rapid-blinking crimson warning light (`0xff2442`).
   */
  public updateContainerBeacons(dt: number, isAlertActive: boolean): void {
    if (this.containerBeaconMats.length === 0) return;
    this.containerBeaconTime += dt;

    for (let i = 0; i < this.containerBeaconMats.length; i++) {
      const mat = this.containerBeaconMats[i];
      if (isAlertActive) {
        const blink = Math.sin(this.containerBeaconTime * 22.0) > 0;
        mat.color.setHex(blink ? 0xff2442 : 0x7f1d1d);
        mat.emissive.setHex(blink ? 0xff2442 : 0x450a0a);
        mat.emissiveIntensity = blink ? 3.8 : 0.6;
      } else {
        const pulse = 0.8 + 0.2 * Math.sin(this.containerBeaconTime * 3.5 + i);
        mat.color.setHex(0xf59e0b);
        mat.emissive.setHex(0xd97706);
        mat.emissiveIntensity = 1.6 * pulse;
      }
    }
  }

  /**
   * [Phase 79 & Phase 80 Req 4] Removes every generated obstacle group from the Three.js scene
   * and empties the collision array while preserving shared GPU geometries, textures, and materials.
   */
  public clearCurrentObstacles(): void {
    this.containerBeaconMats.forEach((m) => m.dispose());
    this.containerBeaconMats.length = 0;
    disposeObject3D(this.group);
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this.obstacles.length = 0;
  }

  /**
   * Dispatches obstacle construction exclusively to the 7 remade Phase 80 prefabs + boundary walls.
   */
  private createObstacle(
    spec: ProceduralObstacleSpec,
    idx: number,
    mapType: MapType,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    if (spec.isBoundaryWall) {
      return this.createBoundaryWallPrefab(spec, idx, mapType, assets);
    }

    const castShadow =
      Math.hypot(spec.x, spec.z) <= 92.0 && spec.height >= 4.0;

    let obstacleGroup: THREE.Group;
    switch (spec.prefabKind) {
      case 'urban_half_collapsed_midrise':
        obstacleGroup = this.createUrbanHalfCollapsedMidrisePrefab(
          spec,
          idx,
          castShadow,
          assets
        );
        break;
      case 'urban_hollowed_ruin':
        obstacleGroup = this.createUrbanHollowedRuinPrefab(
          spec,
          idx,
          castShadow,
          assets
        );
        break;
      case 'urban_chimney_oldtown':
        obstacleGroup = this.createUrbanChimneyOldtownPrefab(
          spec,
          idx,
          castShadow,
          assets
        );
        break;
      case 'urban_ruined_skyscraper':
        obstacleGroup = this.createUrbanRuinedSkyscraperPrefab(
          spec,
          idx,
          castShadow,
          assets
        );
        break;
      case 'desert_rock_outcrop':
        return this.createDesertRockOutcropPrefab(
          spec,
          idx,
          castShadow,
          assets
        );
      case 'desert_field_container':
        return this.createDesertFieldContainerPrefab(
          spec,
          idx,
          castShadow,
          assets
        );
      case 'desert_stacked_containers':
        return this.createDesertStackedContainersPrefab(
          spec,
          idx,
          castShadow,
          assets
        );
      case 'boss_deployment_container':
        return this.createBossDeploymentContainerPrefab(
          spec,
          idx,
          assets
        );
      default:
        obstacleGroup = this.createUrbanHalfCollapsedMidrisePrefab(
          spec,
          idx,
          castShadow,
          assets
        );
        break;
    }

    // [Phase 83 Req 2 & 3] Rest Urban Ruin buildings flush atop their elevated City Block concrete pad (Y + 0.10m) in normal Urban maps
    if (mapType === 'urban' && !this.isBossArena) {
      obstacleGroup.position.y = URBAN_BLOCK_ELEVATION;
    }
    return obstacleGroup;
  }

  private createBoundaryWallPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    mapType: MapType,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.name = `${mapType}_BoundaryWall_${idx}`;

    const wallMat =
      mapType === 'desert'
        ? assets.desertBoundaryWallMat
        : assets.urbanBoundaryWallMat;
    group.add(
      makeBottomBox(
        assets,
        spec.width,
        spec.height,
        spec.depth,
        0,
        0,
        0,
        wallMat,
        false,
        false
      )
    );
    group.add(
      makeBottomBox(
        assets,
        spec.width + 0.3,
        0.55,
        spec.depth + 0.3,
        0,
        spec.height,
        0,
        assets.boundaryCapMat,
        false,
        false
      )
    );
    return group;
  }

  // ===========================================================================
  // URBAN RUINS (4 NEW BUILDING VARIATIONS)
  // ===========================================================================

  /**
   * [Urban Type A] 반파된 중층 콘크리트 빌딩 (`urban_half_collapsed_midrise`):
   * - Weathered grey/pale concrete exterior with dark rectangular window grid.
   * - Stepped collapsed roof corner lowering toward one end, intact roof parapet walls,
   *   recessed rooftop penthouse/access box, and low concrete rubble skirt around the base.
   */
  private createUrbanHalfCollapsedMidrisePrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `UrbanHalfCollapsedMidrise_${idx}`;

    const useWarmTone = spec.variantSeed % 3 === 0;
    const boxMats = useWarmTone
      ? assets.urbanConcreteWarmBoxMats
      : assets.urbanConcreteBoxMats;
    const plainMat = useWarmTone
      ? assets.urbanConcreteWarmPlainMat
      : assets.urbanConcretePlainMat;

    const bW = spec.width * 0.86;
    const bD = spec.depth * 0.82;
    const bH = spec.height;

    // 1. Main intact left/center concrete block (~66% width, full height)
    const mainW = bW * 0.66;
    const mainX = -bW * 0.17;
    group.add(
      makeBottomBox(
        assets,
        mainW,
        bH,
        bD,
        mainX,
        0,
        0,
        boxMats,
        castShadow,
        castShadow
      )
    );

    // 2. Stepped collapsed right wing (~34% width, dropped to ~58% height with damaged terrace)
    const wingW = bW * 0.34;
    const wingH = bH * 0.58;
    const wingX = bW * 0.33;
    group.add(
      makeBottomBox(
        assets,
        wingW,
        wingH,
        bD * 0.94,
        wingX,
        0,
        -bD * 0.02,
        boxMats,
        castShadow,
        castShadow
      )
    );

    // Secondary jagged step fragment rising slightly above the collapsed wing (stair-stepped silhouette)
    const stepH = bH * 0.22;
    group.add(
      makeBottomBox(
        assets,
        wingW * 0.55,
        stepH,
        bD * 0.48,
        wingX - wingW * 0.2,
        wingH,
        -bD * 0.22,
        plainMat,
        false,
        false
      )
    );

    // Dark recessed roof deck & parapet walls on top of intact block
    const parapetH = 0.85;
    const parapetT = 0.48;
    group.add(
      makeBottomBox(
        assets,
        mainW - parapetT * 2,
        0.22,
        bD - parapetT * 2,
        mainX,
        bH - 0.1,
        0,
        assets.urbanInteriorDarkMat
      )
    );
    // Front, back, and left parapet rims (right edge stays broken/open toward collapsed wing)
    group.add(
      makeBottomBox(
        assets,
        mainW * 0.92,
        parapetH,
        parapetT,
        mainX - mainW * 0.04,
        bH,
        bD * 0.5 - parapetT * 0.5,
        plainMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        mainW,
        parapetH * 1.1,
        parapetT,
        mainX,
        bH,
        -bD * 0.5 + parapetT * 0.5,
        plainMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        parapetT,
        parapetH * 1.15,
        bD,
        mainX - mainW * 0.5 + parapetT * 0.5,
        bH,
        0,
        plainMat
      )
    );

    // Rooftop stepped attic / stairwell bulkhead (echoes reference Model 04)
    const atticW = mainW * 0.62;
    const atticH = 1.65;
    const atticD = bD * 0.52;
    group.add(
      makeBottomBox(
        assets,
        atticW,
        atticH,
        atticD,
        mainX - mainW * 0.1,
        bH,
        -bD * 0.14,
        plainMat,
        false,
        false
      )
    );
    // Dark recessed roof attic vent windows
    group.add(
      makeBottomBox(
        assets,
        atticW * 0.72,
        0.65,
        0.16,
        mainX - mainW * 0.1,
        bH + 0.5,
        -bD * 0.14 + atticD * 0.5 + 0.04,
        assets.urbanWindowRecessMat
      )
    );

    // Subtle horizontal concrete floor-band cornice trims
    const midBandY = bH * 0.52;
    group.add(
      makeBottomBox(
        assets,
        mainW + 0.24,
        0.28,
        bD + 0.24,
        mainX,
        midBandY,
        0,
        assets.urbanSlabEdgeMat
      )
    );

    // Collapsed rebar rods sticking out of the sheared terrace edge
    for (let r = 0; r < 3; r++) {
      const rod = makeCenteredBox(
        assets,
        0.12,
        0.12,
        1.45,
        wingX - wingW * 0.35 + r * 0.55,
        wingH + 0.35,
        bD * 0.15 + (r - 1) * 0.9,
        assets.urbanRebarDarkMat
      );
      rod.rotation.set(0.28, 0.35 * (r - 1), -0.4);
      group.add(rod);
    }

    // 3. Low concrete rubble skirt hugging base & collapsed corner (strictly inside footprint)
    this.addBaseRubbleSkirt(group, bW, bD, 1.85, spec.variantSeed, assets, true);

    return group;
  }

  /**
   * [Urban Type B] 지붕 붕괴 폐허 (`urban_hollowed_ruin`):
   * - Blown-off roof exposing a dark rubble-strewn interior from top-down/isometric view.
   * - Cross-shaped interior partition walls (`+`) visible inside the hollow shell.
   * - Diagonally fallen charred/rusted roof beams resting across the broken outer walls.
   * - Irregular stepped/jagged broken upper wall heights all around.
   */
  private createUrbanHollowedRuinPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `UrbanHollowedRuin_${idx}`;

    const useWarm = spec.variantSeed % 2 === 0;
    const wallBoxMats = useWarm
      ? assets.urbanConcreteWarmBoxMats
      : assets.urbanConcreteBoxMats;
    const plainMat = useWarm
      ? assets.urbanConcreteWarmPlainMat
      : assets.urbanConcretePlainMat;

    const bW = spec.width * 0.88;
    const bD = spec.depth * 0.84;
    const bH = spec.height;
    const wallT = 0.72;

    // 1. Dark interior floor slab + interior scattered rubble chunks
    group.add(
      makeBottomBox(
        assets,
        bW - wallT * 0.5,
        0.45,
        bD - wallT * 0.5,
        0,
        0,
        0,
        assets.urbanInteriorDarkMat,
        false,
        castShadow
      )
    );
    const innerRubble1 = new THREE.Mesh(assets.rubblePileGeo, assets.urbanRubbleMat);
    innerRubble1.scale.set(bW * 0.34, 1.35, bD * 0.3);
    innerRubble1.position.set(-bW * 0.16, 0.38, bD * 0.12);
    group.add(innerRubble1);

    const innerRubble2 = new THREE.Mesh(assets.rubblePileGeo, assets.urbanRubbleMat);
    innerRubble2.scale.set(bW * 0.26, 1.05, bD * 0.25);
    innerRubble2.position.set(bW * 0.2, 0.38, -bD * 0.15);
    innerRubble2.rotation.y = 1.2;
    group.add(innerRubble2);

    // 2. Four Perimeter Outer Walls built in stepped/jagged broken height segments
    // Back wall (-Z): 3 jagged stepped segments (tall -> medium -> broken low)
    const segW3 = bW / 3;
    const backHeights = [bH * 1.0, bH * 0.78, bH * 0.54];
    for (let s = 0; s < 3; s++) {
      const sx = -bW * 0.5 + segW3 * (s + 0.5);
      group.add(
        makeBottomBox(
          assets,
          segW3 + 0.06,
          backHeights[s],
          wallT,
          sx,
          0,
          -bD * 0.5 + wallT * 0.5,
          wallBoxMats,
          castShadow && s === 0,
          castShadow
        )
      );
    }

    // Front wall (+Z): blown-out jagged profile (low breach on left, taller ruined right)
    const frontHeights = [bH * 0.42, bH * 0.62, bH * 0.92];
    for (let s = 0; s < 3; s++) {
      const sx = -bW * 0.5 + segW3 * (s + 0.5);
      group.add(
        makeBottomBox(
          assets,
          segW3 + 0.06,
          frontHeights[s],
          wallT,
          sx,
          0,
          bD * 0.5 - wallT * 0.5,
          wallBoxMats,
          castShadow && s === 2,
          castShadow
        )
      );
    }

    // Left wall (-X): 2 stepped jagged segments (high rear gable tapering down toward front)
    const sideLen = bD - wallT * 2;
    const sideSeg2 = sideLen * 0.5;
    group.add(
      makeBottomBox(
        assets,
        wallT,
        bH * 0.96,
        sideSeg2 + 0.08,
        -bW * 0.5 + wallT * 0.5,
        0,
        -sideSeg2 * 0.5,
        wallBoxMats,
        castShadow,
        castShadow
      )
    );
    group.add(
      makeBottomBox(
        assets,
        wallT,
        bH * 0.56,
        sideSeg2 + 0.08,
        -bW * 0.5 + wallT * 0.5,
        0,
        sideSeg2 * 0.5,
        wallBoxMats,
        false,
        castShadow
      )
    );
    // Triangular-stepped gable tooth on top of the tall left-rear wall
    group.add(
      makeBottomBox(
        assets,
        wallT,
        bH * 0.2,
        sideSeg2 * 0.55,
        -bW * 0.5 + wallT * 0.5,
        bH * 0.96,
        -sideSeg2 * 0.45,
        plainMat
      )
    );

    // Right wall (+X): 2 jagged segments (lower rear, taller front corner)
    group.add(
      makeBottomBox(
        assets,
        wallT,
        bH * 0.64,
        sideSeg2 + 0.08,
        bW * 0.5 - wallT * 0.5,
        0,
        -sideSeg2 * 0.5,
        wallBoxMats,
        false,
        castShadow
      )
    );
    group.add(
      makeBottomBox(
        assets,
        wallT,
        bH * 0.88,
        sideSeg2 + 0.08,
        bW * 0.5 - wallT * 0.5,
        0,
        sideSeg2 * 0.5,
        wallBoxMats,
        castShadow,
        castShadow
      )
    );

    // 3. Interior Cross-Shaped Partition Walls (십자형 내부 격벽 — clearly visible from top-view!)
    const partT = 0.42;
    const partH = bH * 0.62;
    // Longitudinal partition wall along X (with central doorway gap)
    const innerSpanX = bW - wallT * 2;
    group.add(
      makeBottomBox(
        assets,
        innerSpanX * 0.42,
        partH,
        partT,
        -innerSpanX * 0.28,
        0.35,
        0.15,
        plainMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        innerSpanX * 0.36,
        partH * 0.82,
        partT,
        innerSpanX * 0.3,
        0.35,
        0.15,
        plainMat
      )
    );
    // Transverse partition wall along Z intersecting the longitudinal wall
    const innerSpanZ = bD - wallT * 2;
    group.add(
      makeBottomBox(
        assets,
        partT,
        partH * 0.9,
        innerSpanZ * 0.45,
        -bW * 0.04,
        0.35,
        -innerSpanZ * 0.26,
        plainMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        partT,
        partH * 0.72,
        innerSpanZ * 0.38,
        -bW * 0.04,
        0.35,
        innerSpanZ * 0.28,
        plainMat
      )
    );

    // 4. Diagonally Collapsed Roof Beams spanning across the open hollow interior
    const beamLen1 = Math.hypot(bW * 0.78, bD * 0.48);
    const beam1 = makeCenteredBox(
      assets,
      beamLen1,
      0.34,
      0.38,
      -bW * 0.05,
      bH * 0.66,
      -bD * 0.08,
      assets.urbanBeamWoodRustMat
    );
    beam1.rotation.set(0.14, 0.48, -0.34);
    group.add(beam1);

    const beamLen2 = Math.hypot(bW * 0.55, bD * 0.65);
    const beam2 = makeCenteredBox(
      assets,
      beamLen2,
      0.3,
      0.34,
      bW * 0.14,
      bH * 0.58,
      bD * 0.12,
      assets.urbanBeamWoodRustMat
    );
    beam2.rotation.set(-0.22, -0.72, 0.28);
    group.add(beam2);

    const beam3 = makeCenteredBox(
      assets,
      bW * 0.56,
      0.26,
      0.28,
      -bW * 0.18,
      bH * 0.44,
      bD * 0.18,
      assets.urbanBeamWoodRustMat
    );
    beam3.rotation.set(0.18, 0.22, 0.36);
    group.add(beam3);

    // 5. Base Concrete Rubble Skirt
    this.addBaseRubbleSkirt(group, bW, bD, 1.9, spec.variantSeed + 7, assets, true);

    return group;
  }

  /**
   * [Urban Type C] 굴뚝/옥탑형 구도심 건물 (`urban_chimney_oldtown`):
   * - Dark weathered brown/taupe brick masonry walls with dark recessed window grid.
   * - One end crowned by a tall protruding brick chimney / rooftop flue tower.
   * - Damaged sloped roof parapet, rooftop stairwell shed, and heavy base rubble blocks.
   */
  private createUrbanChimneyOldtownPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `UrbanChimneyOldtown_${idx}`;

    const bW = spec.width * 0.84;
    const bD = spec.depth * 0.8;
    const bH = spec.height * 0.84;

    // 1. Main Dark Weathered Brick Old-Town Block
    group.add(
      makeBottomBox(
        assets,
        bW,
        bH,
        bD,
        0,
        0,
        0,
        assets.urbanBrickBoxMats,
        castShadow,
        castShadow
      )
    );

    // Recessed scorched rooftop floor slab
    group.add(
      makeBottomBox(
        assets,
        bW - 0.9,
        0.24,
        bD - 0.9,
        0,
        bH - 0.08,
        0,
        assets.urbanInteriorDarkMat
      )
    );

    // Stepped broken brick roof parapet walls (taller at left & rear, broken lower at right)
    const pT = 0.52;
    group.add(
      makeBottomBox(
        assets,
        bW * 0.65,
        1.55,
        pT,
        -bW * 0.17,
        bH,
        -bD * 0.5 + pT * 0.5,
        assets.urbanBrickPlainMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        pT,
        1.85,
        bD * 0.86,
        -bW * 0.5 + pT * 0.5,
        bH,
        -bD * 0.07,
        assets.urbanBrickPlainMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        bW * 0.48,
        0.95,
        pT,
        bW * 0.24,
        bH,
        bD * 0.5 - pT * 0.5,
        assets.urbanBrickPlainMat
      )
    );

    // 2. Tall Protruding Brick Chimney / Rooftop Tower rising cleanly above one end
    const chimW = Math.max(2.1, bW * 0.24);
    const chimD = Math.max(2.1, bD * 0.28);
    const chimH = Math.max(4.0, spec.height * 0.42);
    const chimX = bW * 0.5 - chimW * 0.55;
    const chimZ = -bD * 0.5 + chimD * 0.55;

    group.add(
      makeBottomBox(
        assets,
        chimW,
        chimH,
        chimD,
        chimX,
        bH - 0.2,
        chimZ,
        assets.urbanBrickPlainMat,
        castShadow,
        false
      )
    );
    // Stepped stone cornice collar & blackened soot flue cap
    group.add(
      makeBottomBox(
        assets,
        chimW + 0.42,
        0.45,
        chimD + 0.42,
        chimX,
        bH + chimH - 0.65,
        chimZ,
        assets.urbanSlabEdgeMat
      )
    );
    group.add(
      makeBottomBox(
        assets,
        chimW * 0.68,
        0.3,
        chimD * 0.68,
        chimX,
        bH + chimH - 0.2,
        chimZ,
        assets.urbanInteriorDarkMat
      )
    );

    // 3. Adjacent Damaged Rooftop Penthouse / Stairwell Shed + Rooftop Rubble
    const shedW = bW * 0.36;
    const shedH = 2.25;
    const shedD = bD * 0.38;
    group.add(
      makeBottomBox(
        assets,
        shedW,
        shedH,
        shedD,
        -bW * 0.2,
        bH,
        bD * 0.08,
        assets.urbanConcretePlainMat
      )
    );
    const roofDebris = new THREE.Mesh(assets.rubblePileGeo, assets.urbanRubbleMat);
    roofDebris.scale.set(bW * 0.34, 1.1, bD * 0.32);
    roofDebris.position.set(bW * 0.08, bH, bD * 0.14);
    group.add(roofDebris);

    // Fallen girder leaning against the chimney base on the roof
    const beam = makeCenteredBox(
      assets,
      bW * 0.42,
      0.26,
      0.28,
      bW * 0.12,
      bH + 1.15,
      -bD * 0.12,
      assets.urbanBeamWoodRustMat
    );
    beam.rotation.set(0.22, -0.35, 0.44);
    group.add(beam);

    // 4. Base Rubble Skirt & Fallen Masonry Blocks
    this.addBaseRubbleSkirt(group, bW, bD, 1.75, spec.variantSeed + 13, assets, true);

    return group;
  }

  /**
   * [Urban Type D] 외벽 붕괴 고층 폐빌딩 (`urban_ruined_skyscraper`):
   * - Towering high-rise skyscraper rising far above mid-rise buildings (`19m ~ 26m`).
   * - Torn-open outer corner/front facade exposing stacked concrete floor slabs and continuous
   *   vertical structural columns (skeleton look matching reference high-rise ruins).
   * - Shadowed internal elevator core shaft so isometric camera rays behind the tower reliably trigger X-Ray.
   * - Collapsed tilted roof slab bristling with protruding dark steel rebar/girder rods.
   * - Heavy 360° concrete rubble piles heaped solidly around the base.
   */
  private createUrbanRuinedSkyscraperPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `UrbanRuinedSkyscraper_${idx}`;

    const towerW = spec.width * 0.78;
    const towerD = spec.depth * 0.76;
    const towerH = spec.height;
    const stories = Math.max(5, Math.min(7, Math.round(towerH / 3.4)));
    const storyH = towerH / stories;

    // 1. Heavy 1st-Floor Concrete Podium Base (with recessed dark lobby bands)
    const podiumH = storyH * 1.15;
    group.add(
      makeBottomBox(
        assets,
        towerW * 1.05,
        podiumH,
        towerD * 1.05,
        0,
        0,
        0,
        assets.urbanConcretePlainMat,
        castShadow,
        castShadow
      )
    );
    group.add(
      makeBottomBox(
        assets,
        towerW * 0.72,
        podiumH * 0.65,
        towerD * 1.08,
        0,
        0,
        0,
        assets.urbanWindowRecessMat
      )
    );

    // 2. Shadowed Central Elevator / Utility Core Shaft (hollow ruin depth + rock-solid X-Ray occlusion!)
    const coreW = towerW * 0.52;
    const coreD = towerD * 0.52;
    group.add(
      makeBottomBox(
        assets,
        coreW,
        towerH * 0.94,
        coreD,
        -towerW * 0.08,
        0,
        -towerD * 0.08,
        assets.urbanInteriorDarkMat,
        castShadow,
        false
      )
    );

    // 3. Exposed Multi-Story Concrete Floor Slabs (clearly visible through the sheared facade!)
    const slabThickness = 0.42;
    for (let s = 1; s < stories; s++) {
      const y = s * storyH;
      // Upper stories gradually shear away at the front-right blown-out corner
      const shearScale = s >= stories - 2 ? 0.86 : 1.0;
      const slabW = towerW * shearScale;
      const slabD = towerD * shearScale;
      const offsetX = -(towerW - slabW) * 0.5;
      const offsetZ = -(towerD - slabD) * 0.5;

      group.add(
        makeBottomBox(
          assets,
          slabW,
          slabThickness,
          slabD,
          offsetX,
          y,
          offsetZ,
          assets.urbanSlabEdgeMat,
          false,
          castShadow && s === 1
        )
      );
    }

    // 4. Continuous Vertical Structural Columns (4 corners + mid-bay skeleton piers)
    const colSize = 0.68;
    const halfW = towerW * 0.5 - colSize * 0.5;
    const halfD = towerD * 0.5 - colSize * 0.5;
    const colCoords: readonly [number, number, number][] = [
      [-halfW, -halfD, towerH],
      [halfW, -halfD, towerH * 0.96],
      [-halfW, halfD, towerH * 0.92],
      [halfW, halfD, towerH * 0.74], // Sheared shorter on the collapsed front-right corner!
      [0, -halfD, towerH * 0.98],
      [0, halfD, towerH * 0.84],
      [-halfW, 0, towerH * 0.96],
      [halfW, 0, towerH * 0.78],
    ];
    for (let c = 0; c < colCoords.length; c++) {
      const [cx, cz, ch] = colCoords[c];
      group.add(
        makeBottomBox(
          assets,
          colSize,
          ch,
          colSize,
          cx,
          0,
          cz,
          assets.urbanConcretePlainMat,
          castShadow && c < 4,
          false
        )
      );
    }

    // 5. Partially Intact Outer High-Rise Window Facade Walls (torn open on front-right skeleton faces!)
    const facadeT = 0.55;
    // Intact Back Facade (-Z) — full width, tall
    group.add(
      makeBottomBox(
        assets,
        towerW,
        towerH * 0.96,
        facadeT,
        0,
        0,
        -towerD * 0.5 + facadeT * 0.5,
        assets.urbanHighriseBoxMats,
        castShadow,
        castShadow
      )
    );
    // Intact Left Facade (-X) — full depth, tall
    group.add(
      makeBottomBox(
        assets,
        facadeT,
        towerH * 0.92,
        towerD,
        -towerW * 0.5 + facadeT * 0.5,
        0,
        0,
        assets.urbanHighriseBoxMats,
        castShadow,
        castShadow
      )
    );
    // Partially Sheared Front Facade (+Z): intact left strip + lower-right remnant leaving huge middle/upper gap!
    group.add(
      makeBottomBox(
        assets,
        towerW * 0.44,
        towerH * 0.86,
        facadeT,
        -towerW * 0.28,
        0,
        towerD * 0.5 - facadeT * 0.5,
        assets.urbanHighriseBoxMats,
        false,
        castShadow
      )
    );
    group.add(
      makeBottomBox(
        assets,
        towerW * 0.54,
        storyH * 2.2,
        facadeT,
        towerW * 0.23,
        0,
        towerD * 0.5 - facadeT * 0.5,
        assets.urbanHighriseBoxMats
      )
    );
    // Partially Sheared Right Facade (+X): rear strip intact, front half blasted open showing exposed slabs!
    group.add(
      makeBottomBox(
        assets,
        facadeT,
        towerH * 0.88,
        towerD * 0.44,
        towerW * 0.5 - facadeT * 0.5,
        0,
        -towerD * 0.28,
        assets.urbanHighriseBoxMats
      )
    );

    // 6. Tilted Collapsed Top Roof Slab + Protruding Dark Steel Rebar / Girder Frame
    const tiltedRoof = makeCenteredBox(
      assets,
      towerW * 0.84,
      0.65,
      towerD * 0.82,
      -towerW * 0.06,
      towerH - 0.65,
      -towerD * 0.06,
      assets.urbanSlabEdgeMat
    );
    tiltedRoof.rotation.set(0.18, 0.04, -0.24);
    group.add(tiltedRoof);

    // Rooftop shattered elevator penthouse stub on intact rear corner
    group.add(
      makeBottomBox(
        assets,
        towerW * 0.36,
        2.3,
        towerD * 0.34,
        -towerW * 0.24,
        towerH - 0.35,
        -towerD * 0.24,
        assets.urbanConcretePlainMat
      )
    );

    // Bristling bent steel rebar & girder spikes erupting from collapsed roof & exposed corner
    for (let r = 0; r < 8; r++) {
      const angle = (r / 8) * Math.PI * 2;
      const rx = -towerW * 0.04 + Math.cos(angle) * (towerW * 0.32);
      const rz = -towerD * 0.04 + Math.sin(angle) * (towerD * 0.32);
      const rodH = 2.0 + (r % 3) * 0.85;
      const rod = makeCenteredBox(
        assets,
        0.13,
        rodH,
        0.13,
        rx,
        towerH + rodH * 0.22 - (r % 2) * 0.7,
        rz,
        assets.urbanRebarDarkMat
      );
      rod.rotation.set(
        ((r % 3) - 1) * 0.36,
        angle,
        (((r + 1) % 3) - 1) * 0.38
      );
      group.add(rod);
    }

    // 7. Heavy 360° Base Concrete Rubble Pile banked firmly around all four sides
    this.addBaseRubbleSkirt(
      group,
      towerW * 1.08,
      towerD * 1.08,
      2.65,
      spec.variantSeed + 29,
      assets,
      true
    );

    return group;
  }

  /**
   * Shared helper adding low-poly sloped concrete rubble mounds & fallen masonry blocks
   * hugging tightly around the base of Urban Ruins (kept cleanly within footprint).
   */
  private addBaseRubbleSkirt(
    group: THREE.Group,
    footW: number,
    footD: number,
    maxHeight: number,
    seed: number,
    assets: ObstacleAssetBundle,
    heavy = false
  ): void {
    const moundSpecs: readonly [number, number, number, number, number][] = heavy
      ? [
          [footW * 0.44, footD * 0.36, footW * 0.34, maxHeight, footD * 0.32],
          [-footW * 0.44, footD * 0.4, footW * 0.32, maxHeight * 0.82, footD * 0.28],
          [footW * 0.42, -footD * 0.38, footW * 0.3, maxHeight * 0.78, footD * 0.3],
          [-footW * 0.42, -footD * 0.4, footW * 0.32, maxHeight * 0.72, footD * 0.28],
          [0, footD * 0.46, footW * 0.42, maxHeight * 0.88, footD * 0.26],
          [footW * 0.48, 0, footW * 0.26, maxHeight * 0.84, footD * 0.38],
        ]
      : [
          [footW * 0.42, footD * 0.34, footW * 0.3, maxHeight, footD * 0.28],
          [-footW * 0.38, footD * 0.42, footW * 0.32, maxHeight * 0.75, footD * 0.24],
          [footW * 0.4, -footD * 0.36, footW * 0.28, maxHeight * 0.7, footD * 0.26],
        ];

    for (let i = 0; i < moundSpecs.length; i++) {
      const [mx, mz, sx, sy, sz] = moundSpecs[i];
      const mound = new THREE.Mesh(assets.rubblePileGeo, assets.urbanRubbleMat);
      mound.scale.set(sx, sy, sz);
      mound.position.set(mx, 0, mz);
      mound.rotation.y = ((seed + i * 3) % 7) * 0.9;
      group.add(mound);
    }

    // 2 tilted fallen concrete chunks protruding from the rubble skirt
    const slab1 = makeCenteredBox(
      assets,
      1.65,
      0.42,
      1.25,
      footW * 0.42,
      maxHeight * 0.36,
      footD * 0.3,
      assets.urbanSlabEdgeMat
    );
    slab1.rotation.set(0.32, 0.55, -0.38);
    group.add(slab1);

    const slab2 = makeCenteredBox(
      assets,
      1.35,
      0.38,
      1.05,
      -footW * 0.36,
      maxHeight * 0.3,
      footD * 0.4,
      assets.urbanConcretePlainMat
    );
    slab2.rotation.set(-0.28, -0.42, 0.24);
    group.add(slab2);
  }

  // ===========================================================================
  // DESERT EXPANSE (3 NEW ROCK & MILITARY FIELD CONTAINER VARIATIONS)
  // ===========================================================================

  /**
   * [Desert Type A] 층상 사막 암석/바위산 (`desert_rock_outcrop`):
   * - Flat-shaded terracotta (`#9e5a3c`), ochre (`#b8734b`), and deep umber (`#7c4329`) rock cluster.
   * - Wide stratified base rock mounds supporting 2~3 diagonally slanted jagged peaks
   *   and scattered angular boulders around the perimeter.
   */
  private createDesertRockOutcropPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `DesertRockOutcrop_${idx}`;

    const rW = spec.width * 0.86;
    const rD = spec.depth * 0.86;
    const rH = spec.height;
    const rockMats = [
      assets.desertRockTerracottaMat,
      assets.desertRockOchreMat,
      assets.desertRockDarkUmberMat,
    ];

    // 1. Wide Stratified Base Rock Pedestal Mounds (2 overlapping layers)
    const base1 = new THREE.Mesh(
      assets.rockBaseMoundGeo,
      assets.desertRockDarkUmberMat
    );
    base1.scale.set(rW * 0.88, rH * 0.34, rD * 0.84);
    base1.position.set(-rW * 0.04, 0, rD * 0.02);
    base1.rotation.y = (spec.variantSeed % 5) * 0.6;
    base1.castShadow = castShadow;
    base1.receiveShadow = castShadow;
    group.add(base1);

    const base2 = new THREE.Mesh(
      assets.rockBaseMoundGeo,
      assets.desertRockTerracottaMat
    );
    base2.scale.set(rW * 0.64, rH * 0.44, rD * 0.62);
    base2.position.set(rW * 0.14, 0, -rD * 0.1);
    base2.rotation.y = 1.4 + (spec.variantSeed % 3) * 0.5;
    base2.castShadow = castShadow;
    base2.receiveShadow = castShadow;
    group.add(base2);

    // 2. Two to Three Diagonally Slanted Jagged Sedimentary Peaks (badlands ridge look!)
    const mainPeak = new THREE.Mesh(
      assets.rockJaggedPeakGeo,
      assets.desertRockTerracottaMat
    );
    mainPeak.scale.set(rW * 0.46, rH * 0.96, rD * 0.42);
    mainPeak.position.set(-rW * 0.08, rH * 0.12, -rD * 0.04);
    mainPeak.rotation.set(0.08, 0.35, -0.22);
    mainPeak.castShadow = castShadow;
    mainPeak.receiveShadow = castShadow;
    group.add(mainPeak);

    const secPeak = new THREE.Mesh(
      assets.rockJaggedPeakGeo,
      assets.desertRockOchreMat
    );
    secPeak.scale.set(rW * 0.38, rH * 0.78, rD * 0.36);
    secPeak.position.set(rW * 0.16, rH * 0.1, rD * 0.12);
    secPeak.rotation.set(-0.1, 1.15, -0.26);
    secPeak.castShadow = castShadow;
    secPeak.receiveShadow = false;
    group.add(secPeak);

    // Third flanking jagged fin ridge for larger outcrops
    const thirdPeak = new THREE.Mesh(
      assets.rockJaggedPeakGeo,
      assets.desertRockDarkUmberMat
    );
    thirdPeak.scale.set(rW * 0.32, rH * 0.62, rD * 0.3);
    thirdPeak.position.set(-rW * 0.24, rH * 0.06, rD * 0.16);
    thirdPeak.rotation.set(0.14, -0.85, -0.18);
    group.add(thirdPeak);

    // 3. Clustered Angular Boulders around the base skirt (strictly inside footprint)
    const boulderLayouts: readonly [number, number, number, number][] = [
      [rW * 0.34, rD * 0.26, 2.4, 1.55],
      [-rW * 0.35, -rD * 0.24, 2.2, 1.4],
      [rW * 0.32, -rD * 0.28, 1.9, 1.25],
      [-rW * 0.3, rD * 0.32, 2.1, 1.35],
      [0.05 * rW, rD * 0.36, 1.75, 1.1],
      [-rW * 0.08, -rD * 0.35, 1.85, 1.2],
    ];
    for (let b = 0; b < boulderLayouts.length; b++) {
      const [bx, bz, bRad, bHeight] = boulderLayouts[b];
      const boulder = new THREE.Mesh(
        assets.rockBoulderGeo,
        rockMats[(spec.variantSeed + b) % rockMats.length]
      );
      boulder.scale.set(bRad, bHeight, bRad * 0.88);
      boulder.position.set(bx, 0, bz);
      boulder.rotation.set(0.12 * (b % 2), b * 1.15, -0.1 * ((b + 1) % 2));
      group.add(boulder);
    }

    return group;
  }

  /**
   * Reusable Desert Tan Modular Field Container builder (matches GS Housing reference):
   * - Crisp Desert Tan insulated wall panels (`#d6c294` / `#c8b07a`)
   * - Heavy corner posts & top/bottom structural beams
   * - 3D recessed framed tactical window (dark tinted glass + divider mullions) & steel access door
   * - Rooftop HVAC/ventilation module
   */
  private buildDesertContainerModule(
    lenX: number,
    heightY: number,
    widthZ: number,
    altTint: boolean,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const unit = new THREE.Group();
    const bodyMats = altTint
      ? assets.desertContainerAltMats
      : assets.desertContainerMainMats;

    // 1. Main Modular Container Hull
    unit.add(
      makeBottomBox(
        assets,
        lenX,
        heightY,
        widthZ,
        0,
        0,
        0,
        bodyMats,
        castShadow,
        castShadow
      )
    );

    // 2. Heavy Perimeter Steel Corner Posts & Top/Bottom Frame Beams (all 12 edges)
    const postT = 0.26;
    const beamH = 0.24;
    const hx = lenX * 0.5;
    const hz = widthZ * 0.5;

    // 4 Corner vertical posts
    const corners: readonly [number, number][] = [
      [-hx, -hz],
      [hx, -hz],
      [-hx, hz],
      [hx, hz],
    ];
    for (let i = 0; i < 4; i++) {
      unit.add(
        makeBottomBox(
          assets,
          postT,
          heightY + 0.08,
          postT,
          corners[i][0],
          0,
          corners[i][1],
          assets.desertContainerFrameMat
        )
      );
    }

    // Top & bottom longitudinal frame rails (front +Z and back -Z)
    unit.add(
      makeBottomBox(
        assets,
        lenX + postT,
        beamH,
        postT,
        0,
        heightY - beamH + 0.06,
        hz,
        assets.desertContainerFrameMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        lenX + postT,
        beamH,
        postT,
        0,
        heightY - beamH + 0.06,
        -hz,
        assets.desertContainerFrameMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        lenX + postT,
        beamH,
        postT,
        0,
        0,
        hz,
        assets.desertContainerFrameMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        lenX + postT,
        beamH,
        postT,
        0,
        0,
        -hz,
        assets.desertContainerFrameMat
      )
    );

    // Top & bottom end rails (+X and -X)
    unit.add(
      makeBottomBox(
        assets,
        postT,
        beamH,
        widthZ + postT,
        hx,
        heightY - beamH + 0.06,
        0,
        assets.desertContainerFrameMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        postT,
        beamH,
        widthZ + postT,
        -hx,
        heightY - beamH + 0.06,
        0,
        assets.desertContainerFrameMat
      )
    );

    // 3. 3D Recessed Framed Window & Steel Door Relief on the Front Long Wall (+Z)
    const winW = Math.min(2.1, lenX * 0.24);
    const winH = heightY * 0.34;
    const winY = heightY * 0.42;
    const winX = -lenX * 0.2;
    // Outer frame bezel + recessed dark glass + central mullion bar
    unit.add(
      makeBottomBox(
        assets,
        winW + 0.22,
        winH + 0.22,
        0.16,
        winX,
        winY - 0.11,
        hz + 0.04,
        assets.desertDoorTrimMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        winW,
        winH,
        0.12,
        winX,
        winY,
        hz + 0.07,
        assets.desertWindowGlassMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        0.1,
        winH,
        0.18,
        winX,
        winY,
        hz + 0.07,
        assets.desertContainerFrameMat
      )
    );

    // Steel Access Door Frame on right side of front wall (+Z)
    const doorW = Math.min(1.55, lenX * 0.19);
    const doorH = heightY * 0.72;
    const doorX = lenX * 0.24;
    unit.add(
      makeBottomBox(
        assets,
        doorW + 0.2,
        doorH + 0.12,
        0.14,
        doorX,
        0.18,
        hz + 0.03,
        assets.desertDoorTrimMat
      )
    );
    unit.add(
      makeBottomBox(
        assets,
        doorW,
        doorH,
        0.1,
        doorX,
        0.2,
        hz + 0.06,
        assets.desertContainerRoofMat
      )
    );
    // Door handle bar
    unit.add(
      makeBottomBox(
        assets,
        0.24,
        0.1,
        0.14,
        doorX - doorW * 0.34,
        doorH * 0.52,
        hz + 0.11,
        assets.desertAntennaSteelMat
      )
    );

    // 4. Compact Rooftop AC / Ventilation Unit
    unit.add(
      makeBottomBox(
        assets,
        lenX * 0.22,
        0.55,
        widthZ * 0.36,
        -lenX * 0.24,
        heightY,
        -widthZ * 0.14,
        assets.desertDoorTrimMat
      )
    );

    return unit;
  }

  /**
   * [Desert Type B] 단일/병렬 야전 컨테이너 막사 (`desert_field_container`):
   * - Places 2 Desert Tan military field containers either side-by-side (parallel barracks)
   *   or in an L-shaped ('ㄱ'자) camp formation with fortified desert sandbag barriers.
   */
  private createDesertFieldContainerPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `DesertFieldContainer_${idx}`;

    const isLShape = spec.variantSeed % 2 === 0;
    const modH = THREE.MathUtils.clamp(spec.height, 4.2, 5.4);

    if (isLShape) {
      // 'ㄱ' L-Shaped Dual Field Container Camp
      const modLen1 = THREE.MathUtils.clamp(spec.width * 0.78, 8.2, 11.8);
      const modWid1 = THREE.MathUtils.clamp(spec.depth * 0.36, 3.6, 4.8);
      const c1 = this.buildDesertContainerModule(
        modLen1,
        modH,
        modWid1,
        false,
        castShadow,
        assets
      );
      c1.position.set(0, 0, -spec.depth * 0.24);
      group.add(c1);

      const modLen2 = THREE.MathUtils.clamp(spec.depth * 0.52, 5.6, 7.6);
      const modWid2 = THREE.MathUtils.clamp(spec.width * 0.32, 3.5, 4.6);
      const c2 = this.buildDesertContainerModule(
        modLen2,
        modH,
        modWid2,
        true,
        castShadow,
        assets
      );
      c2.rotation.y = Math.PI * 0.5;
      c2.position.set(
        -modLen1 * 0.5 + modWid2 * 0.5,
        0,
        spec.depth * 0.18
      );
      group.add(c2);

      // Fortified desert sandbag breastwork guarding the open inner courtyard corner
      group.add(
        makeBottomBox(
          assets,
          modLen1 * 0.42,
          1.35,
          0.95,
          modLen1 * 0.16,
          0,
          spec.depth * 0.26,
          assets.desertSandbagMat
        )
      );
      group.add(
        makeBottomBox(
          assets,
          0.95,
          1.25,
          modLen2 * 0.55,
          modLen1 * 0.36,
          0,
          spec.depth * 0.08,
          assets.desertSandbagMat
        )
      );
    } else {
      // Parallel Twin Barracks Containers with Shaded Corridor & Sandbag End-Cap
      const modLen = THREE.MathUtils.clamp(spec.width * 0.86, 9.0, 13.0);
      const modWid = THREE.MathUtils.clamp(spec.depth * 0.38, 3.6, 4.8);
      const gapOffset = modWid * 0.62;

      const c1 = this.buildDesertContainerModule(
        modLen,
        modH,
        modWid,
        false,
        castShadow,
        assets
      );
      c1.position.set(-0.35, 0, -gapOffset);
      group.add(c1);

      const c2 = this.buildDesertContainerModule(
        modLen * 0.94,
        modH,
        modWid,
        true,
        castShadow,
        assets
      );
      c2.position.set(0.35, 0, gapOffset);
      group.add(c2);

      // Low sandbag barricade closing off one side of the narrow barracks gap
      group.add(
        makeBottomBox(
          assets,
          1.15,
          1.45,
          gapOffset * 1.4,
          -modLen * 0.46,
          0,
          0,
          assets.desertSandbagMat
        )
      );
    }

    return group;
  }

  /**
   * [Desert Type C] 2단 적재 야전 기지 블록 (`desert_stacked_containers`):
   * - Tier 1: 2 Desert Tan military containers side-by-side.
   * - Tier 2: 1 slightly offset & angled Desert Tan container stacked on top.
   * - Rooftop details: low sandbag parapet barrier + compact tactical communications antenna mast.
   */
  private createDesertStackedContainersPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    castShadow: boolean,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;
    group.name = `DesertStackedContainers_${idx}`;

    const modLen = THREE.MathUtils.clamp(spec.width * 0.84, 9.2, 12.6);
    const modWid = THREE.MathUtils.clamp(spec.depth * 0.4, 3.8, 4.9);
    const tierH = THREE.MathUtils.clamp(spec.height * 0.48, 4.1, 4.9);

    // 1. Tier 1: Two side-by-side Desert Tan field containers
    const bottom1 = this.buildDesertContainerModule(
      modLen,
      tierH,
      modWid,
      false,
      castShadow,
      assets
    );
    bottom1.position.set(-0.45, 0, -modWid * 0.56);
    group.add(bottom1);

    const bottom2 = this.buildDesertContainerModule(
      modLen * 0.96,
      tierH,
      modWid,
      true,
      castShadow,
      assets
    );
    bottom2.position.set(0.45, 0, modWid * 0.56);
    group.add(bottom2);

    // 2. Tier 2: Stacked upper command container angled slightly across the lower pair
    const upperYaw = spec.variantSeed % 2 === 0 ? 0.14 : -0.14;
    const upper = this.buildDesertContainerModule(
      modLen * 0.9,
      tierH * 0.96,
      modWid * 0.96,
      false,
      castShadow,
      assets
    );
    upper.position.set(0, tierH, -modWid * 0.08);
    upper.rotation.y = upperYaw;
    group.add(upper);

    // 3. Rooftop Tactical Communications Mast + Dish + Sandbag Parapet on Tier 2 roof
    const topY = tierH + tierH * 0.96;
    // Low sandbag firing parapet along the exposed upper deck edge
    group.add(
      makeBottomBox(
        assets,
        modLen * 0.54,
        0.95,
        0.72,
        -modLen * 0.1,
        tierH,
        modWid * 0.82,
        assets.desertSandbagMat
      )
    );

    // Tactical communications antenna assembly on upper container corner
    const mastX = modLen * 0.28;
    const mastZ = -modWid * 0.22;
    const mastBase = makeBottomBox(
      assets,
      0.85,
      0.45,
      0.85,
      mastX,
      topY,
      mastZ,
      assets.desertDoorTrimMat
    );
    group.add(mastBase);

    const mastPole = new THREE.Mesh(
      assets.unitCylBottomGeo,
      assets.desertAntennaSteelMat
    );
    mastPole.scale.set(0.18, 4.4, 0.18);
    mastPole.position.set(mastX, topY + 0.4, mastZ);
    group.add(mastPole);

    // Crossbar & compact tilted radar transceiver disc
    group.add(
      makeBottomBox(
        assets,
        1.9,
        0.12,
        0.12,
        mastX,
        topY + 3.7,
        mastZ,
        assets.desertAntennaSteelMat
      )
    );
    const dish = new THREE.Mesh(
      assets.unitCylBottomGeo,
      assets.desertContainerFrameMat
    );
    dish.scale.set(1.45, 0.18, 1.45);
    dish.position.set(mastX - 0.35, topY + 2.65, mastZ + 0.32);
    dish.rotation.set(0.62, 0.4, 0.2);
    group.add(dish);

    // Base sandbag reinforcement along Tier 1 front
    group.add(
      makeBottomBox(
        assets,
        modLen * 0.48,
        1.15,
        0.85,
        -modLen * 0.18,
        0,
        modWid * 1.15,
        assets.desertSandbagMat
      )
    );

    return group;
  }

  // ===========================================================================
  // PROCEDURAL PLACEMENT ENGINE (PRESERVES EXACT ALLEY GAPS & EXCLUSION ZONES)
  // ===========================================================================

  private isValidObstaclePlacement(
    x: number,
    z: number,
    width: number,
    depth: number,
    placedInterior: readonly ProceduralObstacleSpec[],
    combatMode: GameMode,
    minAlleyGap = 13.5
  ): boolean {
    const halfW = width * 0.5;
    const halfD = depth * 0.5;

    const maxCoord = 124;
    if (
      Math.abs(x) + halfW > maxCoord ||
      Math.abs(z) + halfD > maxCoord
    ) {
      return false;
    }

    const effectiveRadius = Math.hypot(halfW, halfD);

    if (combatMode === 'survival') {
      const distFromOrigin = Math.hypot(x, z);
      if (distFromOrigin - effectiveRadius < 30.0) {
        return false;
      }
    } else {
      for (let i = 0; i < REPAIR_STATION_EXCLUSION_ZONES.length; i++) {
        const stZone = REPAIR_STATION_EXCLUSION_ZONES[i];
        const distToStation = Math.hypot(x - stZone.x, z - stZone.z);
        if (distToStation - effectiveRadius < stZone.clearRadius) {
          return false;
        }
      }
      for (let i = 0; i < TDM_SPAWN_EXCLUSION_ZONES.length; i++) {
        const zone = TDM_SPAWN_EXCLUSION_ZONES[i];
        const distToSpawn = Math.hypot(x - zone.x, z - zone.z);
        if (distToSpawn - effectiveRadius < zone.clearRadius) {
          return false;
        }
      }
      for (let i = 0; i < DOMINATION_POINT_EXCLUSION_ZONES.length; i++) {
        const capZone = DOMINATION_POINT_EXCLUSION_ZONES[i];
        const distToCap = Math.hypot(x - capZone.x, z - capZone.z);
        if (distToCap - effectiveRadius < capZone.clearRadius) {
          return false;
        }
      }
    }

    const candidateRadius = Math.hypot(halfW, halfD);
    for (let i = 0; i < placedInterior.length; i++) {
      const other = placedInterior[i];
      const dx = Math.abs(x - other.x);
      const dz = Math.abs(z - other.z);
      const centerDist = Math.hypot(dx, dz);

      if (centerDist < 16.0) {
        return false;
      }

      const gapX = dx - (halfW + other.width * 0.5);
      const gapZ = dz - (halfD + other.depth * 0.5);
      if (gapX < minAlleyGap && gapZ < minAlleyGap) {
        return false;
      }

      const otherRadius = Math.hypot(other.width * 0.5, other.depth * 0.5);
      if (centerDist - (candidateRadius + otherRadius) < minAlleyGap * 0.85) {
        return false;
      }
    }

    return true;
  }

  /**
   * [Phase 80] Selects balanced obstacle variations & dimensions for Urban Ruins (4 types)
   * and Desert Expanse (3 types) while preserving all existing arena layout rules.
   */
  private createProceduralLayoutSpecs(
    mapType: MapType,
    combatMode: GameMode
  ): ProceduralObstacleSpec[] {
    const wallHeight = mapType === 'desert' ? 14.0 : 16.0;

    const boundaryWalls: ProceduralObstacleSpec[] = [
      {
        x: 0,
        z: -147,
        width: 300,
        height: wallHeight,
        depth: 6.0,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 0,
        isBoundaryWall: true,
      },
      {
        x: 0,
        z: 147,
        width: 300,
        height: wallHeight,
        depth: 6.0,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 1,
        isBoundaryWall: true,
      },
      {
        x: -147,
        z: 0,
        width: 6.0,
        height: wallHeight,
        depth: 288,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 2,
        isBoundaryWall: true,
      },
      {
        x: 147,
        z: 0,
        width: 6.0,
        height: wallHeight,
        depth: 288,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 3,
        isBoundaryWall: true,
      },
    ];

    const placedInterior: ProceduralObstacleSpec[] = [];
    let spawnSeq = 0;

    const createRandomObstacleDimensions = (
      tier: 'inner' | 'mid' | 'outer'
    ): {
      width: number;
      height: number;
      depth: number;
      kind: 'building' | 'rock' | 'dune';
      prefabKind: ObstaclePrefabKind;
      rotationY: number;
      variantSeed: number;
    } => {
      const quarterTurnYaw =
        Math.floor(Math.random() * 4) * (Math.PI * 0.5);
      const variantSeed = ++spawnSeq + Math.floor(Math.random() * 17);
      const roll = Math.random();

      if (mapType === 'desert') {
        // Desert Expanse: 3 New Variations (Rock Outcrop ~40%, Field Container ~32%, Stacked Containers ~28%)
        if (roll < 0.4) {
          const scaleMult =
            tier === 'outer' ? 1.12 : tier === 'mid' ? 1.0 : 0.92;
          return {
            width: randomRange(12.0, 16.5) * scaleMult,
            height: randomRange(8.5, 13.5) * scaleMult,
            depth: randomRange(11.0, 15.5) * scaleMult,
            kind: 'rock',
            prefabKind: 'desert_rock_outcrop',
            rotationY: Math.random() * Math.PI * 2,
            variantSeed,
          };
        } else if (roll < 0.72) {
          return {
            width: randomRange(12.0, 15.5),
            height: randomRange(4.4, 5.2),
            depth: randomRange(10.0, 13.5),
            kind: 'dune',
            prefabKind: 'desert_field_container',
            rotationY: quarterTurnYaw,
            variantSeed,
          };
        } else {
          return {
            width: randomRange(12.2, 15.8),
            height: randomRange(8.8, 10.2),
            depth: randomRange(10.8, 14.2),
            kind: 'dune',
            prefabKind: 'desert_stacked_containers',
            rotationY: quarterTurnYaw,
            variantSeed,
          };
        }
      } else {
        // Urban Ruins: 4 New Variations (3 Mid/Low-Rise Ruins + 1 Tall Collapsed Skyscraper)
        // High-rise skyscrapers appear slightly more often in mid/outer skyline tiers while still punctuating inner combat zones
        const skyscraperThreshold =
          tier === 'outer' ? 0.3 : tier === 'mid' ? 0.24 : 0.14;

        if (roll < skyscraperThreshold) {
          return {
            width: randomRange(11.8, 14.8),
            height: randomRange(19.5, 25.5),
            depth: randomRange(10.8, 13.8),
            kind: 'building',
            prefabKind: 'urban_ruined_skyscraper',
            rotationY: quarterTurnYaw,
            variantSeed,
          };
        } else if (roll < skyscraperThreshold + 0.28) {
          return {
            width: randomRange(11.2, 14.8),
            height: randomRange(9.5, 13.5),
            depth: randomRange(9.2, 12.6),
            kind: 'building',
            prefabKind: 'urban_half_collapsed_midrise',
            rotationY: quarterTurnYaw,
            variantSeed,
          };
        } else if (roll < skyscraperThreshold + 0.56) {
          return {
            width: randomRange(11.5, 15.2),
            height: randomRange(7.4, 10.4),
            depth: randomRange(9.5, 13.2),
            kind: 'building',
            prefabKind: 'urban_hollowed_ruin',
            rotationY: quarterTurnYaw,
            variantSeed,
          };
        } else {
          return {
            width: randomRange(10.8, 14.2),
            height: randomRange(10.0, 13.8),
            depth: randomRange(9.0, 12.2),
            kind: 'building',
            prefabKind: 'urban_chimney_oldtown',
            rotationY: quarterTurnYaw,
            variantSeed,
          };
        }
      }
    };

    // [Phase 83 Requirement 3] URBAN RUINS: Place ruined buildings EXCLUSIVELY on `BLOCK` (City Block) tiles!
    // Never encroach on `ROAD_H`, `ROAD_V`, `INTERSECTION`, or `PLAZA` tiles.
    if (mapType === 'urban') {
      const allBlockCells = getUrbanCityCellsByType('BLOCK');
      const blockByKey = new Map<string, UrbanCityCell>();
      for (let i = 0; i < allBlockCells.length; i++) {
        const c = allBlockCells[i];
        blockByKey.set(`${c.row},${c.col}`, c);
      }

      const visitedKeys = new Set<string>();

      const pushUrbanBuildingOnBlock = (
        cell: UrbanCityCell,
        prefabKind: ObstaclePrefabKind,
        width: number,
        height: number,
        depth: number,
        rotationY: number,
        variantSeed: number,
        offsetX = 0,
        offsetZ = 0
      ): void => {
        // Clamp dimensions + offset strictly inside the 19.25m BLOCK concrete pad so NO building ever touches a road!
        const safeW = Math.min(width, 14.8 - Math.abs(offsetX) * 1.8);
        const safeD = Math.min(depth, 14.8 - Math.abs(offsetZ) * 1.8);
        placedInterior.push({
          x: cell.x + offsetX,
          z: cell.z + offsetZ,
          width: safeW,
          height,
          depth: safeD,
          kind: 'building',
          prefabKind,
          rotationY,
          variantSeed,
        });
      };

      for (let i = 0; i < allBlockCells.length; i++) {
        const cell = allBlockCells[i];
        const key = `${cell.row},${cell.col}`;
        if (visitedKeys.has(key)) continue;

        const mirrorRow = URBAN_GRID_DIVISIONS - 1 - cell.row;
        const mirrorCol = URBAN_GRID_DIVISIONS - 1 - cell.col;
        const mirrorKey = `${mirrorRow},${mirrorCol}`;
        const mirrorCell = blockByKey.get(mirrorKey);

        visitedKeys.add(key);
        if (mirrorCell) {
          visitedKeys.add(mirrorKey);
        }

        const distFromCenter = Math.hypot(cell.x, cell.z);

        // In Survival Mode, keep the immediate center ring (< 30m) open as a clear combat courtyard
        if (combatMode === 'survival' && distFromCenter < 30.0) {
          continue;
        }

        // Leave ~26% of BLOCK tiles as open concrete lots / tactical flanking courtyards for sightlines & detour routes
        const deterministicKeep =
          (cell.row * 7 + cell.col * 11) % 4 !== 0 && Math.random() < 0.82;
        if (!deterministicKeep) {
          continue;
        }

        const tier: 'inner' | 'mid' | 'outer' =
          distFromCenter < 42
            ? 'inner'
            : distFromCenter < 82
            ? 'mid'
            : 'outer';

        const dims = createRandomObstacleDimensions(tier);
        // Safe dimensions strictly inside the 20m x 20m BLOCK tile (pad = 19.25m)
        const clampedW = THREE.MathUtils.clamp(dims.width, 11.2, 14.6);
        const clampedD = THREE.MathUtils.clamp(dims.depth, 9.6, 13.4);

        // ~20% of selected BLOCK lots host a dense 2-building old-town/ruin pair inside the same block pad;
        // ~80% host 1 centered landmark ruined building aligned cleanly to the BLOCK center.
        const useTwinDenseLot =
          dims.prefabKind !== 'urban_ruined_skyscraper' &&
          (cell.row + cell.col) % 5 === 0;

        if (useTwinDenseLot) {
          const subW = 6.8;
          const subD = 11.4;
          const offset = 3.8;
          const subKindA: ObstaclePrefabKind = 'urban_chimney_oldtown';
          const subKindB: ObstaclePrefabKind = 'urban_half_collapsed_midrise';

          pushUrbanBuildingOnBlock(
            cell,
            subKindA,
            subW,
            dims.height * 0.95,
            subD,
            0,
            dims.variantSeed,
            -offset,
            0
          );
          pushUrbanBuildingOnBlock(
            cell,
            subKindB,
            subW,
            dims.height * 0.82,
            subD * 0.92,
            Math.PI,
            dims.variantSeed + 5,
            offset,
            0
          );

          if (mirrorCell && mirrorKey !== key) {
            pushUrbanBuildingOnBlock(
              mirrorCell,
              subKindA,
              subW,
              dims.height * 0.95,
              subD,
              Math.PI,
              dims.variantSeed + 11,
              offset,
              0
            );
            pushUrbanBuildingOnBlock(
              mirrorCell,
              subKindB,
              subW,
              dims.height * 0.82,
              subD * 0.92,
              0,
              dims.variantSeed + 17,
              -offset,
              0
            );
          }
        } else {
          pushUrbanBuildingOnBlock(
            cell,
            dims.prefabKind,
            clampedW,
            dims.height,
            clampedD,
            dims.rotationY,
            dims.variantSeed
          );

          // Point-symmetric mirror block for balanced PvP & uniform city skyline
          if (mirrorCell && mirrorKey !== key) {
            pushUrbanBuildingOnBlock(
              mirrorCell,
              dims.prefabKind,
              clampedW,
              dims.height,
              clampedD,
              (dims.rotationY + Math.PI) % (Math.PI * 2),
              dims.variantSeed + 19
            );
          }
        }
      }

      return [...boundaryWalls, ...placedInterior];
    }

    if (combatMode === 'survival') {
      const radialRings: readonly {
        tier: 'inner' | 'mid' | 'outer';
        count: number;
        minR: number;
        maxR: number;
        minGap: number;
      }[] = [
        { tier: 'inner', count: 8, minR: 36, maxR: 58, minGap: 14.0 },
        { tier: 'mid', count: 10, minR: 62, maxR: 88, minGap: 14.0 },
        { tier: 'outer', count: 10, minR: 92, maxR: 118, minGap: 14.5 },
      ];

      radialRings.forEach((ring) => {
        const baseAngleOffset = Math.random() * Math.PI * 2;
        for (let i = 0; i < ring.count; i++) {
          const sectorAngle =
            baseAngleOffset + (i / ring.count) * Math.PI * 2;

          for (let attempt = 0; attempt < 36; attempt++) {
            const angleJitter =
              attempt < 12
                ? randomRange(-0.28, 0.28)
                : randomRange(-Math.PI, Math.PI);
            const theta = sectorAngle + angleJitter;
            const radius = randomRange(ring.minR, ring.maxR);
            const cx = Math.round(Math.cos(theta) * radius);
            const cz = Math.round(Math.sin(theta) * radius);

            const dims = createRandomObstacleDimensions(ring.tier);
            if (
              this.isValidObstaclePlacement(
                cx,
                cz,
                dims.width,
                dims.depth,
                placedInterior,
                'survival',
                ring.minGap
              )
            ) {
              placedInterior.push({
                x: cx,
                z: cz,
                width: dims.width,
                height: dims.height,
                depth: dims.depth,
                kind: dims.kind,
                prefabKind: dims.prefabKind,
                rotationY: dims.rotationY,
                variantSeed: dims.variantSeed,
              });
              break;
            }
          }
        }
      });
    } else {
      const INV_SQRT2 = Math.SQRT1_2;

      const frontlineTargetCount = 20;
      for (let i = 0; i < frontlineTargetCount; i++) {
        for (let attempt = 0; attempt < 45; attempt++) {
          const u = randomRange(-106, 106);
          const vSpread = (Math.random() - Math.random()) * 52;
          const cx = Math.round((u + vSpread) * INV_SQRT2);
          const cz = Math.round((u - vSpread) * INV_SQRT2);

          const distFromCenter = Math.hypot(cx, cz);
          const tier: 'inner' | 'mid' | 'outer' =
            distFromCenter < 38
              ? 'inner'
              : distFromCenter < 78
              ? 'mid'
              : 'outer';
          const dims = createRandomObstacleDimensions(tier);

          if (
            this.isValidObstaclePlacement(
              cx,
              cz,
              dims.width,
              dims.depth,
              placedInterior,
              'tdm',
              13.5
            )
          ) {
            placedInterior.push({
              x: cx,
              z: cz,
              width: dims.width,
              height: dims.height,
              depth: dims.depth,
              kind: dims.kind,
              prefabKind: dims.prefabKind,
              rotationY: dims.rotationY,
              variantSeed: dims.variantSeed,
            });
            break;
          }
        }
      }

      const flankTargetCount = 8;
      for (let i = 0; i < flankTargetCount; i++) {
        for (let attempt = 0; attempt < 40; attempt++) {
          const cx = Math.round(randomRange(-108, 108));
          const cz = Math.round(randomRange(-108, 108));
          const dims = createRandomObstacleDimensions('mid');

          if (
            this.isValidObstaclePlacement(
              cx,
              cz,
              dims.width,
              dims.depth,
              placedInterior,
              'tdm',
              14.0
            )
          ) {
            placedInterior.push({
              x: cx,
              z: cz,
              width: dims.width,
              height: dims.height,
              depth: dims.depth,
              kind: dims.kind,
              prefabKind: dims.prefabKind,
              rotationY: dims.rotationY,
              variantSeed: dims.variantSeed,
            });
            break;
          }
        }
      }
    }

    return [...boundaryWalls, ...placedInterior];
  }

  /**
   * [Phase 84 Requirement 2] Creates a large industrial Perimeter Deployment Container (외곽 출격 컨테이너 / 격납 도크)
   * with dark recessed deployment bay, reinforced gantry portal, hazard stripes, and status beacon LEDs.
   */
  private createBossDeploymentContainerPrefab(
    spec: ProceduralObstacleSpec,
    idx: number,
    assets: ObstacleAssetBundle
  ): THREE.Group {
    const group = new THREE.Group();
    group.name = `BossDeploymentContainer_${idx}`;
    group.position.set(spec.x, 0, spec.z);
    group.rotation.y = spec.rotationY;

    const W = spec.width;  // 24m
    const H = spec.height; // 11.5m
    const D = spec.depth;  // 15m

    // Main Industrial Hangar Dock Shell
    const mainHull = makeBottomBox(
      assets,
      W,
      H,
      D,
      0,
      0,
      0,
      assets.desertContainerFrameMat,
      true,
      true
    );
    group.add(mainHull);

    // Upper Ribbed Roof Truss & Overhang Canopy
    const roofDeck = makeBottomBox(
      assets,
      W + 1.2,
      1.1,
      D + 1.4,
      0,
      H,
      0.3,
      assets.urbanConcretePlainMat,
      true,
      true
    );
    group.add(roofDeck);

    // Side Structural Buttress Ribs
    for (const side of [-1, 1] as const) {
      for (let r = -1; r <= 1; r++) {
        const rib = makeBottomBox(
          assets,
          1.1,
          H + 0.4,
          1.6,
          side * (W * 0.5 + 0.35),
          0,
          r * (D * 0.32),
          assets.urbanSlabEdgeMat,
          false,
          true
        );
        group.add(rib);
      }
    }

    // Front Deployment Bay Portal Frame (faces +Z in local coordinates, oriented toward arena center)
    const bayWidth = W * 0.58;
    const bayHeight = H * 0.74;
    const frontZ = D * 0.5;

    // Dark recessed interior bay opening
    const bayVoid = makeBottomBox(
      assets,
      bayWidth,
      bayHeight,
      0.55,
      0,
      0.15,
      frontZ - 0.12,
      assets.urbanInteriorDarkMat,
      false,
      false
    );
    group.add(bayVoid);

    // Left / Right Portal Gantry Pillars & Hazard Threshold Bar
    for (const side of [-1, 1] as const) {
      const pillar = makeBottomBox(
        assets,
        1.45,
        bayHeight + 1.2,
        1.3,
        side * (bayWidth * 0.5 + 0.72),
        0,
        frontZ + 0.2,
        assets.desertDoorTrimMat,
        true,
        true
      );
      group.add(pillar);
    }

    const lintelBeam = makeBottomBox(
      assets,
      bayWidth + 3.4,
      1.35,
      1.5,
      0,
      bayHeight,
      frontZ + 0.25,
      assets.desertDoorTrimMat,
      true,
      true
    );
    group.add(lintelBeam);

    // Hazard Yellow Threshold Ramp Bar
    const hazardRamp = makeBottomBox(
      assets,
      bayWidth + 1.6,
      0.24,
      1.4,
      0,
      0,
      frontZ + 0.55,
      assets.desertContainerTanMat,
      false,
      true
    );
    group.add(hazardRamp);

    // Status Beacon LEDs (Standby Orange / Deploying Red Blinking)
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 1.6,
      roughness: 0.2,
      metalness: 0.2,
    });
    this.containerBeaconMats.push(beaconMat);

    // Lintel Warning Light Bar above the Bay Door
    const lintelLightBar = makeCenteredBox(
      assets,
      bayWidth * 0.72,
      0.38,
      0.38,
      0,
      bayHeight + 0.68,
      frontZ + 1.05,
      beaconMat,
      false,
      false
    );
    group.add(lintelLightBar);

    // Twin Rooftop Strobe Beacon Pillars
    for (const side of [-1, 1] as const) {
      const strobePillar = makeBottomBox(
        assets,
        0.95,
        1.65,
        0.95,
        side * (W * 0.36),
        H + 1.1,
        frontZ - 1.2,
        beaconMat,
        false,
        false
      );
      group.add(strobePillar);
    }

    return group;
  }

  /**
   * [Phase 84 Requirement 2] Creates the dedicated Boss Arena — '메카 생산지대 (MECH PRODUCTION ZONE)' layout:
   * 1. **공터형 아레나 구조 (Open Center Arena)**:
   *    - The central combat arena (`radius < 68m`) and the 4 cardinal container deployment lanes (`|x| < 32m` or `|z| < 32m`)
   *      are kept 100% open for clear sightlines against `ANNIHILATOR`'s dual 4-barrel gatling cannons and dual chain-blades.
   *    - Cover buildings (Urban) or rock outcrops/containers (Desert) are distributed **ONLY in the 4 corners (사각지대)**.
   * 2. **외곽 4면 출격 컨테이너 (Perimeter Deployment Containers)**:
   *    - 4 large Deployment Containers are positioned at North `(0, -126)`, South `(0, 126)`, West `(-126, 0)`, and East `(126, 0)`
   *      facing the center of the arena.
   */
  private createBossArenaLayoutSpecs(
    mapType: MapType
  ): ProceduralObstacleSpec[] {
    const boundaryWalls: ProceduralObstacleSpec[] = [
      {
        x: 0,
        z: -151.5,
        width: 306,
        height: 16,
        depth: 3,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 1,
        isBoundaryWall: true,
      },
      {
        x: 0,
        z: 151.5,
        width: 306,
        height: 16,
        depth: 3,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 2,
        isBoundaryWall: true,
      },
      {
        x: -151.5,
        z: 0,
        width: 3,
        height: 16,
        depth: 306,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 3,
        isBoundaryWall: true,
      },
      {
        x: 151.5,
        z: 0,
        width: 3,
        height: 16,
        depth: 306,
        kind: 'boundary_wall',
        prefabKind: 'boundary_wall',
        rotationY: 0,
        variantSeed: 4,
        isBoundaryWall: true,
      },
    ];

    // 4 Cardinal Perimeter Deployment Containers (North, South, West, East)
    const perimeterContainers: ProceduralObstacleSpec[] = [
      {
        x: 0,
        z: -126,
        width: 24,
        height: 11.5,
        depth: 15,
        kind: 'building',
        prefabKind: 'boss_deployment_container',
        rotationY: 0, // Faces South (+Z) toward center
        variantSeed: 101,
      },
      {
        x: 0,
        z: 126,
        width: 24,
        height: 11.5,
        depth: 15,
        kind: 'building',
        prefabKind: 'boss_deployment_container',
        rotationY: Math.PI, // Faces North (-Z) toward center
        variantSeed: 102,
      },
      {
        x: -126,
        z: 0,
        width: 24,
        height: 11.5,
        depth: 15,
        kind: 'building',
        prefabKind: 'boss_deployment_container',
        rotationY: Math.PI * 0.5, // Faces East (+X) toward center
        variantSeed: 103,
      },
      {
        x: 126,
        z: 0,
        width: 24,
        height: 11.5,
        depth: 15,
        kind: 'building',
        prefabKind: 'boss_deployment_container',
        rotationY: -Math.PI * 0.5, // Faces West (-X) toward center
        variantSeed: 104,
      },
    ];

    // 4 Corner Blind-Spot Cover Clusters (NW, NE, SW, SE — strictly keeping center radius < 68m open!)
    const cornerCoverSpecs: ProceduralObstacleSpec[] = [];
    const cornerSigns: readonly [number, number][] = [
      [-1, -1], // NW Corner
      [1, -1],  // NE Corner
      [-1, 1],  // SW Corner
      [1, 1],   // SE Corner
    ];

    cornerSigns.forEach(([sx, sz], qIdx) => {
      if (mapType === 'urban') {
        // Corner Anchor 1: Inner-Corner Ruined Midrise (radius ~96m)
        cornerCoverSpecs.push({
          x: sx * 68,
          z: sz * 68,
          width: 13.4,
          height: 10.2,
          depth: 11.6,
          kind: 'building',
          prefabKind: 'urban_half_collapsed_midrise',
          rotationY: (qIdx % 2) * (Math.PI * 0.5),
          variantSeed: 20 + qIdx * 3,
        });
        // Corner Anchor 2: Flank Hollowed Ruin
        cornerCoverSpecs.push({
          x: sx * 102,
          z: sz * 66,
          width: 13.0,
          height: 8.8,
          depth: 11.2,
          kind: 'building',
          prefabKind: 'urban_hollowed_ruin',
          rotationY: Math.PI * 0.5,
          variantSeed: 21 + qIdx * 3,
        });
        // Corner Anchor 3: Outer-Corner Chimney Oldtown / Skyscraper Ruin
        cornerCoverSpecs.push({
          x: sx * 66,
          z: sz * 102,
          width: 12.8,
          height: 12.4,
          depth: 11.0,
          kind: 'building',
          prefabKind: 'urban_chimney_oldtown',
          rotationY: 0,
          variantSeed: 22 + qIdx * 3,
        });
      } else {
        // Desert Theme Corner Blind-Spot Cover: Natural Rock Outcrops & Stacked Military Containers
        cornerCoverSpecs.push({
          x: sx * 68,
          z: sz * 68,
          width: 14.2,
          height: 8.6,
          depth: 12.8,
          kind: 'rock',
          prefabKind: 'desert_rock_outcrop',
          rotationY: qIdx * 0.8,
          variantSeed: 30 + qIdx * 3,
        });
        cornerCoverSpecs.push({
          x: sx * 102,
          z: sz * 66,
          width: 12.6,
          height: 7.4,
          depth: 10.6,
          kind: 'building',
          prefabKind: 'desert_stacked_containers',
          rotationY: (qIdx % 2) * (Math.PI * 0.5),
          variantSeed: 31 + qIdx * 3,
        });
        cornerCoverSpecs.push({
          x: sx * 66,
          z: sz * 102,
          width: 13.6,
          height: 8.2,
          depth: 12.0,
          kind: 'rock',
          prefabKind: 'desert_rock_outcrop',
          rotationY: qIdx * 1.3 + 0.5,
          variantSeed: 32 + qIdx * 3,
        });
      }
    });

    return [...boundaryWalls, ...perimeterContainers, ...cornerCoverSpecs];
  }

  public dispose(): void {
    this.clearCurrentObstacles();
    this.assets = null;
  }
}
