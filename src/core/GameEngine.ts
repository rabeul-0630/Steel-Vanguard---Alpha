/**
 * @file GameEngine.ts
 * @description Master WebGL/Three.js Core Orchestrator for [Project: STEEL VANGUARD] — Phase 77-2 Modular Architecture.
 *
 * Core Engine owns ONLY mode-agnostic shared systems:
 * - WebGLRenderer, IsometricCameraRig, LightingRig, InputController, TacticalGround, ObstacleManager
 * - CoreMech, BulletPoolManager, ParticlePoolManager, EnemyManager (pool/unit container), CombatHudOverlay
 * - Camera-to-Unit Obstacle Occlusion X-Ray Raycaster (0.1s throttled)
 *
 * All mode-exclusive mechanics, 3D scene layers, timers, respawn rules, and AI strategies are isolated inside
 * `activeMode: BaseGameMode` (`TdmMode`, `DominationMode`, `SurvivalMode`) so inactive modes consume zero CPU/GPU.
 */

import * as THREE from 'three';
import {
  DEFAULT_MAX_TEAM_PLAYERS,
  FactionId,
  GameMode,
  MajorModeCategory,
  MAP_PRESETS,
  MapType,
  PveSubMode,
  PvpSubMode,
  SCENE_CONFIG,
  SurvivalDifficulty,
  SurvivalPhaseState,
  TeamId,
} from '../config/SceneConfig';
import { ARM_CONFIGS, CamoId, MainFrameType } from '../config/MechConfig';
import { WeaponType } from '../config/WeaponConfig';
import { IsometricCameraRig } from './IsometricCameraRig';
import { LightingRig } from './LightingRig';
import { InputController } from './InputController';
import { CollisionSystem } from './CollisionSystem';
import { TacticalGround } from '../world/TacticalGround';
import { ObstacleEntity, ObstacleManager } from '../world/ObstacleManager';
import type { DominationZoneSnapshot } from '../world/DominationManager';
import { CoreMech } from '../entities/CoreMech';
import { ArmPart } from '../entities/ArmPart';
import { BulletPoolManager } from '../entities/weapons/Bullet';
import { ParticlePoolManager } from '../entities/effects/ParticlePoolManager';
import {
  EnemyManager,
  KillFeedEntry,
  syncPvpBotVisionBounds,
} from '../entities/enemies/Enemy';
import type { CombatStatsEntry } from './CombatStatsTracker';
import { CombatHudOverlay, GameState, GameStateEnum } from '../ui/CombatHudOverlay';
import {
  createWeaponByType,
  WeaponFireFeedback,
  WeaponTelemetryState,
} from '../entities/weapons/BaseWeapon';
import {
  ActiveModeKey,
  AssaultTelemetrySnapshot,
  BaseGameMode,
  BossBattleMode,
  BossStagingPhase,
  createGameModeController,
  GameModeContext,
  MatchResultCode,
  PVP_MATCH_DURATION_SEC,
  SurvivalMode,
  TDM_TARGET_SCORE,
} from '../modes';
import {
  INetworkTransport,
  LocalLoopbackTransport,
  MatchSyncSnapshot,
  PlayerInputState,
} from '../net';

export { GameStateEnum, TDM_TARGET_SCORE };
export type { GameState };
export type TdmMatchResult = MatchResultCode;
export const TDM_MATCH_DURATION_SEC = PVP_MATCH_DURATION_SEC;

// Pre-allocated scratch math instances at module scope (Zero GC in the render loop)
const _ndcPointer = new THREE.Vector2(0, 0);
const _rayHitPoint = new THREE.Vector3(0, 0, 7);
const _titleShowcaseSpawnPos = new THREE.Vector3(0, 0, 0);

// [Phase 76 Requirement 1] Pre-allocated scratch objects for 0.1s throttled Camera-to-Unit Building Occlusion Raycast
const _occRaycaster = new THREE.Raycaster();
const _occCamViewDir = new THREE.Vector3();
const _occToCamDir = new THREE.Vector3();
const _occRayOrigin = new THREE.Vector3();
const _occTargetCenter = new THREE.Vector3();
const _occBoxHitPt = new THREE.Vector3();
const _occIntersects: THREE.Intersection[] = [];
const XRAY_OCCLUSION_RAY_LEN = 80.0;
const EMPTY_COMBAT_STATS: readonly CombatStatsEntry[] = [];

export interface EngineTelemetry {
  gameState: GameState;
  majorCategory: MajorModeCategory;
  pvpSubMode: PvpSubMode;
  pveSubMode: PveSubMode;
  playerFaction: FactionId;
  enemyFaction: FactionId;
  humanPlayersCount: number;
  redHumanPlayersCount: number;
  requiredBlueBots: number;
  requiredRedBots: number;
  mapType: MapType;
  gameMode: GameMode;
  cursorWorldX: number;
  cursorWorldZ: number;
  mechX: number;
  mechZ: number;
  mechHp: number;
  mechMaxHp: number;
  thrusterGauge: number;
  maxThruster: number;
  thrusterOverheated: boolean;
  isThrusting: boolean;
  speed: number;
  mainFrameType: MainFrameType;
  camoId: CamoId;
  leftWeapon: WeaponTelemetryState;
  rightWeapon: WeaponTelemetryState;
  leftTriggerActive: boolean;
  rightTriggerActive: boolean;
  activeBullets: number;
  pooledBulletsAvailable: number;
  activeParticles: number;
  activeEnemies: number;
  alliedBotCount: number;
  enemyBotCount: number;
  burningEnemies: number;
  enemiesDestroyed: number;
  currentWave: number;
  maxWaveSurvived: number;
  waveState: 'WAVE_PLAYING' | 'WAVE_CLEAR_WAIT';
  survivalPhase: SurvivalPhaseState;
  survivalDifficulty: SurvivalDifficulty;
  survivalLives: number;
  survivalMaxLives: number;
  waveIntermissionTimer: number;
  respawnWaitTimer: number;
  isRespawnWaiting: boolean;
  isTdmRespawnReady: boolean;
  isPlayerInvincible: boolean;
  playerInvincibilityTimer: number;
  tdmTeamSize: number;
  tdmTimeRemaining: number;
  tdmTargetScore: number;
  tdmWinner: TdmMatchResult;
  canSwapParts: boolean;
  waveRemainingEnemies: number;
  waveTotalQuota: number;
  blueTeamScore: number;
  redTeamScore: number;
  blueAliveCount: number;
  redAliveCount: number;
  dominationZones: readonly DominationZoneSnapshot[];
  isDominationLockdown: boolean;
  dominationLockdownBannerTimer: number;
  assault: AssaultTelemetrySnapshot | null;
  isBossArena: boolean;
  isBossZoneTransitioning: boolean;
  bossActive: boolean;
  bossCallsign: string;
  bossHp: number;
  bossMaxHp: number;
  bossAlertBannerType: 'entry' | 'reinforcement' | 'takeoff' | 'landing' | null;
  bossClearTimeSec: number;
  bossStagingPhase: BossStagingPhase;
  bossWarningTimer: number;
  bossPrepTimer: number;
  bossPrepReadyCount: number;
  bossPrepTotalPlayers: number;
  isPlayerBossPrepReady: boolean;
  bossIntroElapsed: number;
  bossIntroBannerVisible: boolean;
  obstacleCount: number;
  frustumSize: number;
  fps: number;
  killFeed: readonly KillFeedEntry[];
  combatStats: readonly CombatStatsEntry[];
  bossDefeated: boolean;
  playerCallsign: string;
  lastKillerCallsign: string;
  lastKillerWeaponId: WeaponType | null;
}

export class GameEngine {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly cameraRig: IsometricCameraRig;
  public readonly lightingRig: LightingRig;
  public readonly input: InputController;
  public readonly ground: TacticalGround;
  public readonly obstacleManager: ObstacleManager;
  public readonly bulletPool: BulletPoolManager;
  public readonly particlePool: ParticlePoolManager;
  public readonly enemyManager: EnemyManager;
  public readonly playerMech: CoreMech;
  public readonly hudOverlay: CombatHudOverlay;
  public readonly isSoftwareGl: boolean;
  /** [Phase 99] Pluggable multiplayer transport (defaults to zero-overhead LocalLoopbackTransport) */
  public readonly networkTransport: INetworkTransport;

  private readonly container: HTMLElement;
  private readonly raycaster = new THREE.Raycaster();
  private readonly tempShellEjectPos = new THREE.Vector3();
  private readonly usesPointerEvents =
    typeof window !== 'undefined' && 'PointerEvent' in window;
  private lastFrameTimeMs = performance.now();
  private elapsedTimeSec = 0;

  /**
   * [Phase 59 Requirement 2] 9-State Multiplayer-Ready Game State Machine:
   * TITLE -> CATEGORY_SELECT -> MODE_SELECT -> LOADING -> FACTION_SELECT (PVP only) -> PRE_MATCH -> COUNTDOWN -> PLAYING -> RESULT
   */
  private gameState: GameState = 'TITLE';
  private majorCategory: MajorModeCategory = 'pvp';
  private pvpSubMode: PvpSubMode = 'tdm';
  private pveSubMode: PveSubMode = 'solo';
  private playerFaction: FactionId = 'corporate';
  private mapType: MapType = 'urban';
  private gameMode: GameMode = 'tdm';
  private humanPlayersCount = 1;
  private redHumanPlayersCount = 0;

  /** Persisted PVE difficulty selection across mode switches */
  private survivalDifficulty: SurvivalDifficulty = 'normal';

  /** [Phase 77-2 Requirement 1] Active Modular Game Mode Controller (`TdmMode` | `DominationMode` | `SurvivalMode`) */
  private readonly modeContext: GameModeContext;
  private activeMode!: BaseGameMode;

  private viewportWidth: number;
  private viewportHeight: number;
  private pointerScreenX = 0;
  private pointerScreenY = 0;
  private hasPointerMoved = false;
  private frameId = 0;
  private isDisposed = false;
  private frameCount = 0;
  private fpsAccumulator = 0;
  private currentFps = 60;
  /** [Phase 76 Requirement 1] 0.1s throttled timer for camera-to-unit obstacle occlusion X-Ray checks */
  private xrayOcclusionTimer = 0;
  private readonly xrayOcclusionInterval = 0.1;
  /** [Phase 87 Requirement 2 & 4] True only while the in-game TAB status overlay is open */
  private isTabOverlayOpen = false;
  /** [Phase 90 Requirement 3] Boss Intro sequence state */
  private bossIntroElapsed = 0;
  private readonly bossIntroDuration = 4.3;
  private bossIntroOrigin: 'survival_wave10' | 'boss_battle' | null = null;
  /** [Phase 99] Pre-allocated pilot input packet & desktop window resize/audio lifecycle handles */
  private inputSeq = 0;
  private pendingReloadInput = false;
  private readonly localInputState: PlayerInputState = {
    moveX: 0,
    moveZ: 0,
    aimX: 0,
    aimZ: 0,
    fireL: false,
    fireR: false,
    boost: false,
    reload: false,
    seq: 0,
    timestamp: 0,
  };
  private containerResizeObserver: ResizeObserver | null = null;
  private fullscreenResizeRafId = 0;
  private readonly registeredAudioContexts = new Set<AudioContext>();

  private onTelemetryCallback?: (telemetry: EngineTelemetry) => void;
  private onStateChangeCallback?: (nextState: GameState) => void;
  private onBossIntroCompleteCallback?: (
    origin: 'survival_wave10' | 'boss_battle'
  ) => void;
  private readonly battleCleanupHooks = new Set<() => void>();
  private cachedKillerCallsign = '';
  private cachedKillerWeaponId: WeaponType | null = null;

  constructor(
    container: HTMLElement,
    onTelemetry?: (telemetry: EngineTelemetry) => void,
    onStateChange?: (nextState: GameState) => void,
    onBossIntroComplete?: (origin: 'survival_wave10' | 'boss_battle') => void,
    networkTransport?: INetworkTransport
  ) {
    this.container = container;
    this.onTelemetryCallback = onTelemetry;
    this.onStateChangeCallback = onStateChange;
    this.onBossIntroCompleteCallback = onBossIntroComplete;
    this.networkTransport = networkTransport ?? new LocalLoopbackTransport();

    // 1. Detect Software WebGL (SwiftShader / llvmpipe / Basic Render)
    this.isSoftwareGl = (() => {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.viewportWidth = container.clientWidth || window.innerWidth;
    this.viewportHeight = container.clientHeight || window.innerHeight;
    this.pointerScreenX = this.viewportWidth * 0.5;
    this.pointerScreenY = this.viewportHeight * 0.38;

    // 2. Initialize WebGLRenderer with ACESFilmicToneMapping & PCFShadowMap
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5)
    );
    this.renderer.setSize(this.viewportWidth, this.viewportHeight);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    container.appendChild(this.renderer.domElement);

    // 3. Initialize Scene, Isometric Camera Rig, Lighting Rig, Input, Ground, and Obstacles
    this.scene = new THREE.Scene();
    this.cameraRig = new IsometricCameraRig(
      SCENE_CONFIG.camera,
      this.viewportWidth,
      this.viewportHeight
    );
    const initialViewBounds = this.cameraRig.getCombatViewHalfExtents();
    syncPvpBotVisionBounds(
      initialViewBounds.halfWidth,
      initialViewBounds.halfDepth
    );
    this.lightingRig = new LightingRig(
      this.scene,
      this.renderer,
      MAP_PRESETS[this.mapType].lighting,
      this.isSoftwareGl
    );
    this.input = new InputController(this.renderer.domElement);
    this.ground = new TacticalGround(
      MAP_PRESETS[this.mapType].ground,
      this.renderer.capabilities.getMaxAnisotropy()
    );
    this.scene.add(this.ground.group);

    this.obstacleManager = new ObstacleManager(
      this.scene,
      this.mapType,
      this.gameMode
    );

    // 4. Initialize Object Pools (Bullets + Particles) and Modular AI Bot EnemyManager
    this.bulletPool = new BulletPoolManager(this.scene);
    this.particlePool = new ParticlePoolManager(this.scene);
    this.enemyManager = new EnemyManager(
      this.scene,
      this.bulletPool,
      this.particlePool,
      this.obstacleManager.obstacles,
      SCENE_CONFIG.ground.pylonRadius - 4,
      this.gameMode
    );

    // 5. Assemble Player Mech: Unified Main Frame ('balanced') + Camo ('desertTan') + LeftArm (MachineGun) + RightArm (Railgun)
    const leftArm = new ArmPart(ARM_CONFIGS.left);
    const rightArm = new ArmPart(ARM_CONFIGS.right);
    const leftWeapon = createWeaponByType(
      'machineGun',
      this.bulletPool,
      this.handleLeftWeaponFired,
      'player',
      1.0,
      'blue'
    );
    const rightWeapon = createWeaponByType(
      'railgun',
      this.bulletPool,
      this.handleRightWeaponFired,
      'player',
      1.0,
      'blue'
    );

    this.playerMech = new CoreMech(
      'balanced',
      leftArm,
      rightArm,
      leftWeapon,
      rightWeapon,
      'desertTan',
      true,
      'blue',
      this.playerFaction,
      this.networkTransport.getLocalPlayerId(),
      'local'
    );
    this.scene.add(this.playerMech.rootGroup);

    // 6. Initialize Imperative HTML/CSS Combat HUD Overlay + Isometric 2D Minimap
    this.hudOverlay = new CombatHudOverlay(container);
    this.hudOverlay.handleViewportResize(this.viewportWidth, this.viewportHeight);

    // 6.5. [Phase 77-2 & Phase 99] Build shared Core Context with NetworkTransport hook and instantiate default active mode ('tdm')
    this.modeContext = {
      scene: this.scene,
      playerMech: this.playerMech,
      enemyManager: this.enemyManager,
      obstacleManager: this.obstacleManager,
      bulletPool: this.bulletPool,
      particlePool: this.particlePool,
      hudOverlay: this.hudOverlay,
      input: this.input,
      cameraRig: this.cameraRig,
      arenaSize: SCENE_CONFIG.ground.arenaSize,
      getArenaLimit: () => SCENE_CONFIG.ground.pylonRadius - 2.5,
      getGameState: () => this.gameState,
      getPlayerTeam: () => this.getPlayerTeam(),
      onCameraShake: this.handleCameraShake,
      onRequestStateChange: (nextState: GameState) => {
        const prevState = this.gameState;
        this.setGameState(nextState);
        if (
          nextState === 'PLAYING' &&
          (prevState === 'COUNTDOWN' || prevState === 'SWAP_MENU') &&
          this.activeMode.usesCustomCountdownIntro()
        ) {
          this.engageMatchCombat();
        }
        this.onStateChangeCallback?.(nextState);
      },
      onEmitTelemetry: () => this.emitTelemetry(),
      onCompletePlayerRespawn: this.completePlayerRespawn,
      onSetBossArenaGround: (isBossArena: boolean) =>
        this.ground.setBossArenaMode(isBossArena),
      onTriggerBossIntro: (origin) => this.beginBossIntroSequence(origin),
      networkTransport: this.networkTransport,
    };
    this.switchActiveMode('tdm');
    this.setGameState('TITLE');
    this.cleanupBattleScene();

    // Pre-warm shaders on hardware GPUs
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.cameraRig.camera);
    }

    // 7. Bind Window, Fullscreen, Visibility, Container ResizeObserver, BeforeUnload & Single Pointer Listener
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    if (typeof ResizeObserver !== 'undefined') {
      this.containerResizeObserver = new ResizeObserver(() => {
        this.onWindowResize();
      });
      this.containerResizeObserver.observe(this.container);
    }
    if (this.usesPointerEvents) {
      window.addEventListener('pointermove', this.onPointerMove);
    } else {
      window.addEventListener('mousemove', this.onMouseMoveFallback);
    }

    // 8. Start 60fps requestAnimationFrame Game Loop
    this.lastFrameTimeMs = performance.now();
    this.elapsedTimeSec = 0;
    this.tick();
  }

  /**
   * [Phase 77-2 Requirement 1 & 3] Hot-swaps the active modular mode controller.
   * Disposes all 3D scene layers/geometries/materials of the previous mode before initializing the new one.
   */
  private switchActiveMode(modeKey: ActiveModeKey): void {
    if (this.activeMode && this.activeMode.modeKey === modeKey) {
      return;
    }
    if (this.activeMode) {
      this.activeMode.dispose();
    }
    this.activeMode = createGameModeController(
      modeKey,
      this.modeContext,
      this.survivalDifficulty
    );
    this.activeMode.init();
  }

  public setGameState(nextState: GameState): void {
    this.gameState = nextState;
    this.hudOverlay.setUIState(nextState);

    const isPlaying = nextState === 'PLAYING';
    const cursorStyle = isPlaying ? 'none' : 'default';
    document.body.style.cursor = cursorStyle;
    this.container.style.cursor = cursorStyle;
    this.renderer.domElement.style.cursor = cursorStyle;

    if (!isPlaying) {
      this.input.resetTriggersAndKeys();
      this.exitPointerLock();
    }

    if (
      nextState === 'TITLE' ||
      nextState === 'CATEGORY_SELECT' ||
      nextState === 'MODE_SELECT' ||
      nextState === 'FACTION_SELECT' ||
      nextState === 'PRE_MATCH' ||
      nextState === 'SWAP_MENU'
    ) {
      // [Phase 65 Requirement 1 — 파츠 교체(정비소) 화면 진입 시 기체 정자세(Idle) 강제 초기화]:
      // 인게임에서 죽거나 사격하던 도중 [B] 키를 눌러 파츠 교체 창에 들어가더라도,
      // 기체의 회전값을 정면(0, 0, 0)으로 강제 초기화하고 화염/연기/사격 이펙트를 전부 제거합니다.
      this.playerMech.resetToHangarIdlePose();
      if (nextState === 'SWAP_MENU' || nextState === 'PRE_MATCH') {
        this.particlePool.releaseAll();
      }

      // [Phase 24, Phase 46, Phase 54 & Phase 59] Zoom camera in on the Player Mech for live 3D preview
      if (nextState === 'SWAP_MENU') {
        this.cameraRig.clearCinematicOverride();
      }
      const previewZoom =
        nextState === 'PRE_MATCH' ||
        nextState === 'SWAP_MENU' ||
        nextState === 'FACTION_SELECT'
          ? 14.0
          : 15.5;
      this.cameraRig.setZoomFrustum(previewZoom, true);
      this.ground.cursorReticle.visible = false;
      this.obstacleManager.group.visible =
        nextState === 'FACTION_SELECT' ||
        nextState === 'PRE_MATCH' ||
        (nextState === 'SWAP_MENU' && this.activeMode.isCustomIntroActive());
      this.activeMode.syncVisibility(nextState);
      this.playerMech.rootGroup.visible = true;
      this.playerMech.corePointLight.intensity = 3.2;
    } else if (nextState === 'BOSS_INTRO') {
      // [Phase 90] Boss Intro keeps full Mech Production Zone visible & hands camera control to cinematic override
      this.ground.cursorReticle.visible = false;
      this.obstacleManager.group.visible = true;
      this.activeMode.syncVisibility(nextState);
      this.playerMech.corePointLight.intensity = 1.9;
    } else {
      // [Phase 48 Requirement 1] Permanently lock combat camera frustum to SCENE_CONFIG.camera.frustumSize (36)
      const keepCustomIntroCam =
        nextState === 'COUNTDOWN' &&
        this.activeMode.isCustomIntroCameraOverrideActive();
      if (!keepCustomIntroCam) {
        this.cameraRig.clearCinematicOverride();
        this.cameraRig.setZoomFrustum(SCENE_CONFIG.camera.frustumSize, false);
      }
      this.ground.cursorReticle.visible = isPlaying;
      this.obstacleManager.group.visible = true;
      this.activeMode.syncVisibility(nextState);
      this.playerMech.corePointLight.intensity = 1.9;
      if (isPlaying && this.activeMode.isRespawnWaiting) {
        this.playerMech.rootGroup.visible = false;
      }
    }

    this.emitTelemetry();
  }

  /**
   * Smoothly turns the central 3D showcase Mech toward the active Hangar / Field Armory tab
   * (`frame`/`camo`: 0°, `leftArm`: +18°, `rightArm`: -18°). Purely visual; zero combat impact.
   */
  public setHangarFocusTab(
    tab: 'frame' | 'leftArm' | 'rightArm' | 'camo'
  ): void {
    const yawDeg = tab === 'leftArm' ? 18 : tab === 'rightArm' ? -18 : 0;
    this.playerMech.setShowcaseFocusAngle(THREE.MathUtils.degToRad(yawDeg));
  }

  public getGameState(): GameState {
    return this.gameState;
  }

  public getPlayerTeam(): TeamId {
    return this.gameMode === 'tdm' && this.playerFaction === 'mercenary'
      ? 'red'
      : 'blue';
  }

  /**
   * [Phase 59 & Phase 63 Req 2] Sets the Player's selected PVP Faction ('corporate' | 'mercenary')
   * and synchronizes the dynamic UI theme, team assignment ('blue' | 'red'), and spawn base position.
   */
  public setPlayerFaction(faction: FactionId): void {
    this.playerFaction = faction;
    this.hudOverlay.setPlayerFaction(faction);

    const playerTeam = this.getPlayerTeam();
    this.playerMech.setFaction(faction);
    this.playerMech.setTeam(playerTeam);
    this.enemyManager.setPlayerTeam(playerTeam);

    if (
      this.gameState === 'FACTION_SELECT' ||
      this.gameState === 'PRE_MATCH'
    ) {
      const spawnPos = this.activeMode.getPlayerSpawnPosition();
      this.playerMech.resetForDeployment(spawnPos);
      this.cameraRig.setTargetFocus(spawnPos.x, 1.15, spawnPos.z);
    }

    this.emitTelemetry();
  }

  public getPlayerFaction(): FactionId {
    return this.playerFaction;
  }

  /**
   * [Phase 54 Requirement 1 & Phase 77-2] Selects Major Category ('pvp' vs 'pve') in State 2 ('CATEGORY_SELECT')
   * and hot-swaps the active mode controller (`TdmMode`/`DominationMode` vs `SurvivalMode`).
   */
  public setMajorCategory(category: MajorModeCategory): void {
    this.majorCategory = category;
    const targetMode: GameMode = category === 'pvp' ? 'tdm' : 'survival';
    this.gameMode = targetMode;
    const pveModeKey: ActiveModeKey =
      this.pveSubMode === 'boss' ? 'boss' : 'survival';
    this.switchActiveMode(category === 'pvp' ? this.pvpSubMode : pveModeKey);

    if (category === 'pve') {
      this.setPlayerFaction('corporate');
    } else {
      const playerTeam = this.getPlayerTeam();
      this.playerMech.setFaction(this.playerFaction);
      this.playerMech.setTeam(playerTeam);
      this.enemyManager.setPlayerTeam(playerTeam);
    }
    this.emitTelemetry();
  }

  public getMajorCategory(): MajorModeCategory {
    return this.majorCategory;
  }

  /**
   * [Phase 54 Req 1, Phase 77 Req 1 & Phase 77-2] Selects PVP Sub-Mode ('tdm' | 'domination')
   * and swaps to the dedicated `TdmMode` or `DominationMode` controller.
   */
  public setPvpSubMode(subMode: PvpSubMode): void {
    this.pvpSubMode = subMode;
    this.majorCategory = 'pvp';
    this.gameMode = 'tdm';
    this.switchActiveMode(subMode);
    if (subMode === 'assault') {
      this.enemyManager.setTdmTeamSize(6);
      this.enemyManager.setPlayerTeam(this.getPlayerTeam());
    }
    this.emitTelemetry();
  }

  public getPvpSubMode(): PvpSubMode {
    return this.pvpSubMode;
  }

  /**
   * [Phase 54 Requirement 1, Phase 77-2 & Phase 84 Req 3] Selects PVE Session Mode ('solo' | 'multiplayer' | 'boss')
   * and activates the isolated `SurvivalMode` or `BossBattleMode` controller.
   */
  public setPveSubMode(subMode: PveSubMode): void {
    this.pveSubMode = subMode;
    this.majorCategory = 'pve';
    this.gameMode = 'survival';
    this.switchActiveMode(subMode === 'boss' ? 'boss' : 'survival');
    this.emitTelemetry();
  }

  public getPveSubMode(): PveSubMode {
    return this.pveSubMode;
  }

  /**
   * [Phase 54 Requirement 2] Sets connected human player counts for Multiplayer AI Backfill:
   * `requiredBotCount = maxTeamPlayers - humanPlayersCount`
   */
  public setHumanPlayersCount(blueHumans: number, redHumans = 0): void {
    const maxPerTeam = this.enemyManager.tdmTeamSize || DEFAULT_MAX_TEAM_PLAYERS;
    this.humanPlayersCount = Math.max(
      1,
      Math.min(maxPerTeam, Math.round(blueHumans))
    );
    this.redHumanPlayersCount = Math.max(
      0,
      Math.min(maxPerTeam, Math.round(redHumans))
    );
    this.enemyManager.setHumanPlayersCount(
      this.humanPlayersCount,
      this.redHumanPlayersCount
    );
    this.emitTelemetry();
  }

  /**
   * [Phase 14, Phase 44 & Phase 46] Switches the battlefield biome ('urban' vs 'desert').
   */
  public setMapType(mapType: MapType): void {
    if (this.mapType === mapType) return;
    this.mapType = mapType;

    const preset = MAP_PRESETS[mapType];
    this.lightingRig.applyLightingPreset(this.scene, preset.lighting);
    if (
      this.gameState !== 'TITLE' &&
      this.gameState !== 'MODE_SELECT' &&
      this.gameState !== 'CATEGORY_SELECT'
    ) {
      this.ground.setMapType(mapType);
      this.obstacleManager.generateObstacles(mapType, this.gameMode);
    }

    this.emitTelemetry();
  }

  public getMapType(): MapType {
    return this.mapType;
  }

  /**
   * [Phase 14, Phase 44, Phase 46, Phase 54 & Phase 77-2] Switches the combat mode ('survival' vs 'tdm').
   */
  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;
    this.majorCategory = mode === 'tdm' ? 'pvp' : 'pve';
    const pveModeKey: ActiveModeKey =
      this.pveSubMode === 'boss' ? 'boss' : 'survival';
    this.switchActiveMode(mode === 'tdm' ? this.pvpSubMode : pveModeKey);
    if (
      this.gameState !== 'TITLE' &&
      this.gameState !== 'MODE_SELECT' &&
      this.gameState !== 'CATEGORY_SELECT'
    ) {
      const isBossMode = mode === 'survival' && this.pveSubMode === 'boss';
      this.obstacleManager.generateObstacles(this.mapType, mode, isBossMode);
    }
    this.emitTelemetry();
  }

  public getGameMode(): GameMode {
    return this.gameMode;
  }

  /**
   * [Phase 22 Req 5, Phase 54 Req 2 & Phase 77 Req 1] Sets PvP Max Team Size via active mode validation.
   */
  public setTdmTeamSize(size: number): void {
    const validatedSize = this.activeMode.validateTeamSize(size);
    this.enemyManager.setTdmTeamSize(validatedSize);
    this.enemyManager.setPlayerTeam(this.getPlayerTeam());
    this.emitTelemetry();
  }

  public getTdmTeamSize(): number {
    return this.enemyManager.tdmTeamSize;
  }

  /**
   * [Phase 19 Requirement 3] Sets Survival Mode Difficulty ('easy': 5 lives, 'normal': 3 lives, 'hard': 1 life).
   */
  public setSurvivalDifficulty(difficulty: SurvivalDifficulty): void {
    this.survivalDifficulty = difficulty;
    if (
      this.activeMode instanceof SurvivalMode ||
      this.activeMode instanceof BossBattleMode
    ) {
      this.activeMode.setDifficulty(difficulty);
    }
    this.emitTelemetry();
  }

  public getSurvivalDifficulty(): SurvivalDifficulty {
    return this.survivalDifficulty;
  }

  public getSurvivalPhase(): SurvivalPhaseState {
    if (
      this.activeMode instanceof SurvivalMode ||
      this.activeMode instanceof BossBattleMode
    ) {
      return this.activeMode.getSurvivalPhase();
    }
    return 'WAVE_PLAYING';
  }

  /**
   * [Permanent Principle 2 — 파츠 교체(`[B]` 키) 접근 엄격 제한]:
   * Delegates strictly to `activeMode.canOpenSwapMenu()` (Respawn Wait, Post-Respawn Invincibility,
   * or Survival `WAVE_CLEAR_WAIT` only). Active combat always returns `false`.
   */
  public canOpenSwapMenu(): boolean {
    return this.activeMode.canOpenSwapMenu();
  }

  /**
   * [Phase 22 Requirement 1] Triggers PvP Manual Respawn once the 5-second countdown completes.
   */
  public triggerTdmRespawnIfReady(): boolean {
    return this.activeMode.triggerManualRespawnIfReady();
  }

  /**
   * [Phase 19 Requirement 4] F5 Key Ready / Skip Timer (active only in `SurvivalMode`).
   */
  public skipWaitTimer(): boolean {
    return this.activeMode.skipWaitTimer();
  }

  /**
   * [Phase 90 Requirement 4] Confirms the Wave 10 Red Warning Popup immediately.
   */
  public confirmWave10BossWarning(): boolean {
    return this.activeMode.confirmWave10BossWarning();
  }

  /**
   * [Phase 90 Requirement 4] Toggles Player READY status during the 5-minute Wave 10 Boss Staging window.
   */
  public togglePlayerBossPrepReady(): boolean {
    return this.activeMode.togglePlayerBossPrepReady();
  }

  /**
   * [Phase 90 Requirement 5] Returns true when Boss Battle Mode should play the Boss Intro sequence
   * BEFORE the player mech drops in for the `3-2-1-ENGAGE` countdown.
   */
  public shouldPlayBossIntroBeforeCountdown(): boolean {
    return this.activeMode.modeKey === 'boss';
  }

  /**
   * [Phase 100-B2] Returns true when the active mode runs its dedicated 4.5s hybrid tactical intro
   * instead of the standard 3.0s orbital drop-in countdown.
   */
  public shouldUseAssaultIntroSequence(): boolean {
    return this.activeMode.usesCustomCountdownIntro();
  }

  public isCustomIntroActive(): boolean {
    return this.activeMode.isCustomIntroActive();
  }

  public skipCustomIntroCamera(): boolean {
    return this.activeMode.skipCustomIntroCamera();
  }

  /**
   * [Phase 100-B2] Starts the 4.5s Domination: Assault tactical recon flyover + turret reveal +
   * abreast squadron booster launch without orbital drop-in.
   */
  public beginAssaultIntroSequence(): void {
    this.input.resetTriggersAndKeys();
    this.bulletPool.releaseAll();
    this.particlePool.releaseAll();
    this.hudOverlay.clearAllUnitBars();

    if (this.obstacleManager.obstacles.length === 0) {
      this.obstacleManager.generateObstacles(this.mapType, this.gameMode, false);
    }
    this.obstacleManager.group.visible = true;

    const playerTeam = this.getPlayerTeam();
    this.playerMech.setTeam(playerTeam);
    this.enemyManager.setPlayerTeam(playerTeam);
    this.playerMech.callsign = 'Vanguard_YOU';
    this.playerMech.getLeftWeapon().attackerName = this.playerMech.callsign;
    this.playerMech.getRightWeapon().attackerName = this.playerMech.callsign;

    const spawnPos = this.activeMode.getPlayerSpawnPosition();
    this.playerMech.rootGroup.visible = true;
    this.playerMech.resetForDeployment(spawnPos);

    this.activeMode.beginCustomCountdownIntro();

    this.xrayOcclusionTimer = this.xrayOcclusionInterval;
    this.pointerScreenX = this.viewportWidth * 0.5;
    this.pointerScreenY = this.viewportHeight * 0.35;
    _ndcPointer.set(0, 0.3);
    this.hasPointerMoved = true;
    this.updateRaycasterHit();
    this.emitTelemetry();
  }

  private completePlayerRespawn = (respawnPos: THREE.Vector3): void => {
    this.playerMech.rootGroup.visible = true;

    const playerTeam = this.getPlayerTeam();
    this.playerMech.setTeam(playerTeam);
    this.playerMech.resetForDeployment(respawnPos);

    // [Phase 85 Requirement 4] Respawn Drop-In Sequence:
    // 0.3s ground landing zone warning ring -> 0.55s reverse-thruster descent from Y=+32m -> dust shockwave + 3.0s invincibility shield
    this.playerMech.startDropInSequence(0.3, 0.55, 32.0, true, 3.0);
    this.playerMech.activateInvincibility(3.85);

    // Push nearby hostile units slightly away so the respawned Mech isn't overlapped on touchdown
    for (let i = 0; i < this.enemyManager.enemies.length; i++) {
      const bot = this.enemyManager.enemies[i];
      if (bot.isDead || bot.team === playerTeam) continue;
      const dx = bot.mesh.position.x - respawnPos.x;
      const dz = bot.mesh.position.z - respawnPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 10.0) {
        const nx = dist > 0.01 ? dx / dist : 1;
        const nz = dist > 0.01 ? dz / dist : 0;
        bot.mesh.position.x = respawnPos.x + nx * 11.0;
        bot.mesh.position.z = respawnPos.z + nz * 11.0;
        bot.updateBoundingVolumes();
      }
    }
  };

  /**
   * [Phase 79 Requirements 2 & 3 — Full Battlefield Scene Cleanup & Showcase Reconstruction]:
   * Removes all in-game battlefield obstacles, bots, survival mobs, X-Ray silhouettes,
   * Repair Stations, Domination A/B/C zones, active projectiles, particles, shell casings,
   * and mode timers while preserving shared pooled geometries/materials for future sorties.
   * Reconstructs the obstacle-free Title Showcase floor grid, mech pose, and camera angle.
   */
  public cleanupBattleScene(): void {
    // 1. Halt active player input, triggers, TAB overlay flag, Boss Intro state, and pointer lock
    this.isTabOverlayOpen = false;
    this.bossIntroElapsed = 0;
    this.bossIntroOrigin = null;
    this.cameraRig.clearCinematicOverride();
    this.input.resetTriggersAndKeys();
    this.exitPointerLock();

    // 2. Deactivate & hide all pooled projectiles, missiles, explosions, flames, beams, and brass shell casings
    this.bulletPool.releaseAll();
    this.particlePool.releaseAll();

    // 3. Remove all TdmBots, SurvivalEnemies, their X-Ray meshes, Orbital Strike zones, WaveManager, & scores
    this.enemyManager.resetAll(
      [],
      this.gameMode,
      false,
      this.playerMech
    );

    // 4. Remove all battlefield buildings, bunkers, walls, and clear collision obstacles array
    this.obstacleManager.clearCurrentObstacles();
    this.obstacleManager.group.visible = false;

    // 5. Remove mode-exclusive 3D field gimmicks (6 Field Repair Stations, Domination A/B/C zones) & stop all mode timers
    this.activeMode.cleanupScene();

    // 6. Remove all floating unit overhead HP bars / callsigns and hide combat HUD & crosshair
    this.hudOverlay.clearAllUnitBars();
    this.hudOverlay.setUIState('TITLE');

    // 7. Reconstruct clean obstacle-free Title Showcase ground grid & neutral lighting (zero battlefield CanvasTexture cost)
    this.lightingRig.applyLightingPreset(
      this.scene,
      MAP_PRESETS.urban.lighting
    );
    this.ground.setShowcaseMode();
    this.ground.cursorReticle.visible = false;

    // 8. Place Showcase Mech upright at clean origin (0, 0, 0) with zero shields or X-Ray tint
    this.playerMech.clearInvincibility();
    this.playerMech.setXRayVisible(false);
    this.playerMech.rootGroup.visible = true;
    this.playerMech.resetForDeployment(_titleShowcaseSpawnPos);
    this.playerMech.resetToHangarIdlePose();
    this.playerMech.corePointLight.intensity = 3.2;

    // 9. Snap camera immediately to clean Title Showcase angle & cancel any combat shake
    this.xrayOcclusionTimer = 0;
    this.cachedKillerCallsign = '';
    this.cachedKillerWeaponId = null;
    this.battleCleanupHooks.forEach((hook) => hook());
    this.cameraRig.resetToShowcaseCamera(0, 1.15, 0, 15.5);
    this.emitTelemetry();
  }

  /**
   * Registers a read-only UI overlay cleanup callback executed immediately inside `cleanupBattleScene()`.
   */
  public registerBattleCleanupHook(hook: () => void): () => void {
    this.battleCleanupHooks.add(hook);
    return () => {
      this.battleCleanupHooks.delete(hook);
    };
  }

  /**
   * [Phase 14 Req 2, Phase 46 Req 7, Phase 77-2 & Phase 79]:
   * Delegates full battlefield teardown and Title Showcase reconstruction to `cleanupBattleScene()`.
   */
  public resetGame(): void {
    this.cleanupBattleScene();
  }

  /**
   * [Phase 46 Req 3 & 4 + Phase 77-2 + Phase 84 Req 2 & 3] Executed during State 3 ('LOADING') before entering State 4 ('PRE_MATCH').
   */
  public preparePreMatchField(): void {
    this.input.resetTriggersAndKeys();
    this.bulletPool.releaseAll();
    this.particlePool.releaseAll();
    this.hudOverlay.clearAllUnitBars();

    // [Phase 91] Lazily warm up combat pools ONLY upon actual battlefield deployment (cached for subsequent sorties)
    this.bulletPool.ensureWarmedUp();
    this.particlePool.ensureWarmedUp();
    if (this.gameMode === 'survival') {
      this.enemyManager.ensureSurvivalPools();
    }

    const isBossMode =
      this.majorCategory === 'pve' && this.pveSubMode === 'boss';
    if (isBossMode) {
      this.enemyManager.ensureBossVfxPools();
    }
    const preset = MAP_PRESETS[this.mapType];
    this.lightingRig.applyLightingPreset(this.scene, preset.lighting);
    this.ground.setBossArenaMode(isBossMode);
    this.ground.setMapType(this.mapType);
    this.ground.setBattleBlockPadsActive(true);

    // Clear any existing bots before generating obstacles
    this.enemyManager.resetAll(
      this.obstacleManager.obstacles,
      this.gameMode,
      false,
      this.playerMech
    );

    // Dynamically generate a fresh procedural obstacle layout for the selected map & combatMode (or Mech Production Zone Boss Arena)
    this.obstacleManager.generateObstacles(
      this.mapType,
      this.gameMode,
      isBossMode
    );
    this.obstacleManager.group.visible = true;

    this.activeMode.prepareField();

    const playerTeam = this.getPlayerTeam();
    this.playerMech.setTeam(playerTeam);
    this.enemyManager.setPlayerTeam(playerTeam);

    const spawnPos = this.activeMode.getPlayerSpawnPosition();
    this.playerMech.rootGroup.visible = true;
    this.playerMech.resetForDeployment(spawnPos);
    this.cameraRig.setTargetFocus(spawnPos.x, 1.15, spawnPos.z);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.cameraRig.camera);
    }

    this.emitTelemetry();
  }

  /**
   * [Phase 54 & Phase 77-2] Delegates strict mode entity initialization to `activeMode.startMatch()`.
   */
  public initGameMode(): void {
    this.activeMode.startMatch();
  }

  /**
   * [Phase 85 Requirement 1, 2 & 3] Executed at the exact start (`t = 0s`) of the 3-second `COUNTDOWN`:
   * - Ensures all terrain tiles, obstacles, and mode structures are 100% present before the countdown view opens (zero Pop-in).
   * - Spawns the initial squad/bots/wave/boss and initiates the high-altitude reverse-thruster drop-in sequence
   *   for the Player Mech (`Y = +34m -> 0m`), Allied/Enemy Bots, Survival Wave 1 Mobs, and `ANNIHILATOR` Boss.
   */
  public beginMatchCountdown(): void {
    this.input.resetTriggersAndKeys();
    this.bulletPool.releaseAll();
    this.particlePool.releaseAll();
    this.hudOverlay.clearAllUnitBars();

    if (this.obstacleManager.obstacles.length === 0) {
      const isBossMode =
        this.majorCategory === 'pve' && this.pveSubMode === 'boss';
      this.obstacleManager.generateObstacles(
        this.mapType,
        this.gameMode,
        isBossMode
      );
    }
    this.obstacleManager.group.visible = true;

    const playerTeam = this.getPlayerTeam();
    this.playerMech.setTeam(playerTeam);
    this.enemyManager.setPlayerTeam(playerTeam);
    this.playerMech.callsign = 'Vanguard_YOU';
    this.playerMech.getLeftWeapon().attackerName = this.playerMech.callsign;
    this.playerMech.getRightWeapon().attackerName = this.playerMech.callsign;

    const spawnPos = this.activeMode.getPlayerSpawnPosition();
    this.playerMech.rootGroup.visible = true;
    this.playerMech.resetForDeployment(spawnPos);
    this.cameraRig.setZoomFrustum(SCENE_CONFIG.camera.frustumSize, false);
    this.cameraRig.setTargetFocus(spawnPos.x, 0, spawnPos.z);

    // Spawn all mode units at the start of COUNTDOWN (each unit starts its staggered orbital drop-in)
    this.activeMode.startMatch();

    // Start Player Mech high-altitude reverse-thruster drop-in sequence
    const isBossMode =
      this.majorCategory === 'pve' && this.pveSubMode === 'boss';
    const playerForwardYaw = isBossMode ? Math.PI : undefined;
    this.playerMech.startDropInSequence(
      0.0,
      0.72,
      34.0,
      false,
      0,
      playerForwardYaw
    );

    this.xrayOcclusionTimer = this.xrayOcclusionInterval;
    this.pointerScreenX = this.viewportWidth * 0.5;
    this.pointerScreenY = this.viewportHeight * 0.35;
    _ndcPointer.set(0, 0.3);
    this.hasPointerMoved = true;
    this.updateRaycasterHit();
    this.emitTelemetry();
  }

  /**
   * [Phase 90 Requirement 3, 4 & 5] Initiates the 4.3s ANNIHILATOR Boss Intro Sequence:
   * - Used after the Wave 10 5-minute staging prep (`survival_wave10`) OR immediately upon clicking Deploy
   *   in Boss Battle Mode (`boss_battle`, where the player mech remains hidden until the post-intro drop-in).
   * - Sweeps camera onto the boss landing pad `(0, 0, -20)` with dramatic low-angle framing.
   */
  public beginBossIntroSequence(
    origin: 'survival_wave10' | 'boss_battle'
  ): void {
    this.isTabOverlayOpen = false;
    this.input.resetTriggersAndKeys();
    this.bulletPool.releaseAll();
    this.particlePool.releaseAll();
    this.hudOverlay.clearAllUnitBars();

    this.ground.setBossArenaMode(true);
    this.ground.setBattleBlockPadsActive(true);
    if (
      !this.obstacleManager.getIsBossArena() ||
      this.obstacleManager.obstacles.length === 0
    ) {
      this.obstacleManager.generateObstacles(this.mapType, 'survival', true);
    }
    this.obstacleManager.group.visible = true;

    this.playerMech.setTeam('blue');
    this.enemyManager.setPlayerTeam('blue');
    this.playerMech.callsign = 'Vanguard_YOU';
    this.playerMech.getLeftWeapon().attackerName = this.playerMech.callsign;
    this.playerMech.getRightWeapon().attackerName = this.playerMech.callsign;

    if (origin === 'boss_battle') {
      this.activeMode.resetState();
      this.enemyManager.resetAll(
        this.obstacleManager.obstacles,
        'survival',
        false,
        this.playerMech
      );
      // [Phase 90 Requirement 5] Player mech deploys AFTER the Boss Intro finishes!
      this.playerMech.rootGroup.visible = false;
    } else {
      // [Phase 90 Requirement 4] Keep player mech grounded in the Mech Production Zone (out of boss drop pad)
      this.playerMech.rootGroup.visible = true;
      if (this.playerMech.rootGroup.position.z < 16) {
        const safePos = this.activeMode.getPlayerSpawnPosition();
        this.playerMech.resetForDeployment(safePos);
      }
      this.playerMech.coreGroup.rotation.y = Math.PI;
      this.playerMech.getLegs().group.rotation.set(0, Math.PI, 0);
    }

    // Spawn ANNIHILATOR in dramatic Intro mode at center landing pad (0, 0, -20)
    const connectedPlayers = Math.max(
      1,
      this.enemyManager.blueHumanPlayersCount,
      this.networkTransport.getConnectedPlayerCount()
    );
    const boss = this.enemyManager.spawnAnnihilatorBoss(
      this.obstacleManager.obstacles,
      connectedPlayers,
      true
    );
    const bx = boss.mesh.position.x;
    const bz = boss.mesh.position.z;

    this.bossIntroElapsed = 0;
    this.bossIntroOrigin = origin;

    // Snap initial cinematic establishing angle looking obliquely across the landing pad
    this.cameraRig.setCinematicTarget(
      bx,
      1.6,
      bz,
      15.5,
      16.5,
      26.0,
      23.0,
      true
    );

    this.setGameState('BOSS_INTRO');
    this.onStateChangeCallback?.('BOSS_INTRO');
    this.emitTelemetry();
  }

  /**
   * [Phase 90 Requirement 3] Allows the player to skip the Boss Intro via `[SPACE]` or the Skip button.
   */
  public skipBossIntroCutscene(): void {
    if (this.gameState !== 'BOSS_INTRO') return;
    this.completeBossIntroSequence();
  }

  private completeBossIntroSequence(): void {
    const origin = this.bossIntroOrigin ?? 'boss_battle';
    this.bossIntroOrigin = null;
    this.bossIntroElapsed = this.bossIntroDuration;

    const boss = this.enemyManager.getActiveBoss();
    if (boss) {
      boss.finalizeIntroCutscenePose();
    }
    this.enemyManager.clearBossShockwaveEffect();
    this.cameraRig.clearCinematicOverride();
    this.activeMode.onBossIntroCompleted();

    if (this.onBossIntroCompleteCallback) {
      this.onBossIntroCompleteCallback(origin);
    } else {
      this.beginPostBossIntroCountdown(origin);
      this.engageMatchCombat();
      this.setGameState('PLAYING');
      this.onStateChangeCallback?.('PLAYING');
    }
  }

  /**
   * [Phase 90 Requirement 4 & 5] Prepares the `3-2-1-ENGAGE` countdown immediately after Boss Intro:
   * - Boss Battle (`boss_battle`): Moves camera to South safe zone `(0, 0, 56)` and launches the
   *   Phase 85 Player Mech reverse-thruster drop-in sequence!
   * - Survival Wave 10 (`survival_wave10`): Smoothly frames the player mech facing North toward `ANNIHILATOR`.
   */
  public beginPostBossIntroCountdown(
    origin: 'survival_wave10' | 'boss_battle'
  ): void {
    this.input.resetTriggersAndKeys();
    this.bulletPool.releaseAll();
    this.enemyManager.clearBossShockwaveEffect();
    this.hudOverlay.clearAllUnitBars();
    this.obstacleManager.group.visible = true;

    const spawnPos = this.activeMode.getPlayerSpawnPosition();
    this.cameraRig.clearCinematicOverride();
    this.cameraRig.setZoomFrustum(SCENE_CONFIG.camera.frustumSize, false);

    if (origin === 'boss_battle') {
      this.playerMech.rootGroup.visible = true;
      this.playerMech.resetForDeployment(spawnPos);
      this.cameraRig.setTargetFocus(spawnPos.x, 0, spawnPos.z);
      this.playerMech.startDropInSequence(0.0, 0.72, 34.0, false, 0, Math.PI);
    } else {
      this.playerMech.rootGroup.visible = true;
      if (this.playerMech.rootGroup.position.z < 16) {
        this.playerMech.resetForDeployment(spawnPos);
      }
      this.playerMech.coreGroup.rotation.y = Math.PI;
      this.playerMech.getLegs().group.rotation.set(0, Math.PI, 0);
      const px = this.playerMech.rootGroup.position.x;
      const pz = this.playerMech.rootGroup.position.z;
      this.cameraRig.setTargetFocus(px, 0, pz);
    }

    this.xrayOcclusionTimer = this.xrayOcclusionInterval;
    this.pointerScreenX = this.viewportWidth * 0.5;
    this.pointerScreenY = this.viewportHeight * 0.35;
    _ndcPointer.set(0, 0.3);
    this.hasPointerMoved = true;
    this.updateRaycasterHit();
    this.emitTelemetry();
  }

  /**
   * [Phase 85 Requirement 2] Executed at the exact moment `COUNTDOWN` reaches `작전 개시 / ENGAGE`:
   * Finalizes any remaining fractional drop-in states and unlocks player controls, AI combat, and match timers.
   */
  public engageMatchCombat(): void {
    this.playerMech.cancelDropInSequence();
    this.enemyManager.finalizeAllDropSequences();
    if (this.enemyManager.getActiveBoss()) {
      this.enemyManager.triggerBossEntryAlertBanner();
    }
    this.xrayOcclusionTimer = this.xrayOcclusionInterval;

    this.pointerScreenX = this.viewportWidth * 0.5;
    this.pointerScreenY = this.viewportHeight * 0.35;
    _ndcPointer.set(0, 0.3);
    this.hasPointerMoved = true;
    this.updateRaycasterHit();
    this.emitTelemetry();
  }

  /**
   * [Phase 46 Req 4 & 5 + Phase 77-2 + Phase 85] Starts match combat (or finalizes countdown if already deployed).
   */
  public startMatchCombat(): void {
    if (this.enemyManager.enemies.length > 0) {
      this.engageMatchCombat();
      return;
    }
    this.beginMatchCountdown();
    this.engageMatchCombat();
  }

  /**
   * Legacy helper that runs both `preparePreMatchField()` and `startMatchCombat()`.
   */
  public prepareDeployment(): void {
    this.preparePreMatchField();
    this.startMatchCombat();
  }

  public triggerManualReload(): void {
    if (this.gameState !== 'PLAYING') return;
    this.pendingReloadInput = true;
    this.playerMech.triggerManualReload();
    this.emitTelemetry();
  }

  /**
   * [Phase 99] Registers a Web Audio `AudioContext` so `beforeunload` / `dispose()` closes it safely.
   */
  public registerAudioContext(audioCtx: AudioContext): void {
    this.registeredAudioContexts.add(audioCtx);
  }

  /**
   * [Phase 99] Builds an authoritative `MatchSyncSnapshot` for host broadcast / state replication.
   */
  public buildMatchSyncSnapshot(): MatchSyncSnapshot {
    const modeSnap = this.activeMode.getTelemetry(
      this.enemyManager.enemies.length
    );
    const domZones = modeSnap.dominationZones;
    const findZone = (id: 'A' | 'B' | 'C') => {
      const z = domZones.find((item) => item.id === id);
      return {
        owner: z ? z.owner : ('neutral' as const),
        progress: z ? z.progress : 0,
        contested: z ? z.isContested : false,
      };
    };

    return {
      modeKey: this.activeMode.modeKey,
      timeRemaining: modeSnap.tdmTimeRemaining,
      blueScore: this.enemyManager.blueTeamScore,
      redScore: this.enemyManager.redTeamScore,
      dominationPoints:
        domZones.length > 0
          ? {
              A: findZone('A'),
              B: findZone('B'),
              C: findZone('C'),
            }
          : undefined,
      survivalWave: modeSnap.currentWave,
      survivalRemainingEnemies: modeSnap.waveRemainingEnemies,
      bossActive: modeSnap.bossActive,
      bossHp: modeSnap.bossHp,
      bossMaxHp: modeSnap.bossMaxHp,
      bossPhase: modeSnap.bossStagingPhase,
      connectedPlayerCount: Math.max(
        1,
        this.networkTransport.getConnectedPlayerCount()
      ),
      readyPlayerCount: modeSnap.bossPrepReadyCount,
      mechs: [this.playerMech.toSyncSnapshot()],
      serverTimestamp: performance.now(),
    };
  }

  public exitPointerLock(): void {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    } catch {
      // Safe no-op
    }
  }

  private handleLeftWeaponFired = (fb: WeaponFireFeedback): void => {
    // [Phase 22 Requirement 1] Firing even a single weapon shot immediately cancels Respawn Invincibility & Shield
    this.playerMech.clearInvincibility();

    const scale =
      fb.spec.id === 'railgun' || fb.spec.id === 'smoothboreCannon'
        ? 1.85
        : fb.spec.id === 'twinCannon'
        ? 1.25
        : 1.0;
    this.playerMech
      .getLeftArm()
      .triggerMuzzleFlash(fb.spec.projectile.color, scale, fb.barrelIndex);

    if (fb.spec.projectile.isHitscanBeam) {
      CollisionSystem.fireHitscanRailgunBeam(
        fb.muzzlePosition,
        fb.shotDirection,
        fb.spec.projectile,
        this.obstacleManager.obstacles,
        this.enemyManager,
        this.particlePool,
        this.handleCameraShake,
        this.playerMech.callsign,
        this.playerMech.team
      );
    } else if (fb.spec.id === 'flamethrower') {
      this.particlePool.spawnFlameConeParticle(
        fb.muzzlePosition,
        fb.shotDirection
      );
    }

    this.particlePool.spawnMuzzleFlash(
      fb.muzzlePosition,
      fb.shotDirection,
      fb.spec.projectile.emissiveColor,
      scale
    );

    // [Phase 21 Req 3] Only Smoothbore Cannon is allowed to trigger the 1 dynamic PointLight
    if (fb.spec.id === 'smoothboreCannon') {
      this.particlePool.triggerSmoothboreMuzzleLight(fb.muzzlePosition);
    }

    // [Phase 74 & Phase 85] Eject pooled physical brass shell casing from exact weapon ejection port
    this.particlePool.spawnShellCasing(
      fb.muzzlePosition,
      fb.shotDirection,
      'left',
      fb.spec.id,
      fb.shotNumber,
      this.playerMech.getLeftArm().getEjectionWorldPosition(this.tempShellEjectPos)
    );

    if (fb.spec.id !== 'flamethrower') {
      const recoilKick = fb.spec.recoilKick || 0.06;
      this.playerMech
        .getLeftArm()
        .triggerRecoilKick(recoilKick, fb.barrelIndex);
      this.playerMech.applyWeaponRecoilImpulse(
        fb.shotDirection,
        fb.spec.chassisRecoilImpulse
      );
      this.cameraRig.triggerShake(
        fb.spec.cameraShakeIntensity,
        fb.spec.cameraShakeDuration
      );
    }
  };

  private handleRightWeaponFired = (fb: WeaponFireFeedback): void => {
    // [Phase 22 Requirement 1] Firing even a single weapon shot immediately cancels Respawn Invincibility & Shield
    this.playerMech.clearInvincibility();

    const scale =
      fb.spec.id === 'railgun' || fb.spec.id === 'smoothboreCannon'
        ? 1.85
        : fb.spec.id === 'twinCannon'
        ? 1.25
        : 1.0;
    this.playerMech
      .getRightArm()
      .triggerMuzzleFlash(fb.spec.projectile.color, scale, fb.barrelIndex);

    if (fb.spec.projectile.isHitscanBeam) {
      CollisionSystem.fireHitscanRailgunBeam(
        fb.muzzlePosition,
        fb.shotDirection,
        fb.spec.projectile,
        this.obstacleManager.obstacles,
        this.enemyManager,
        this.particlePool,
        this.handleCameraShake,
        this.playerMech.callsign,
        this.playerMech.team
      );
    } else if (fb.spec.id === 'flamethrower') {
      this.particlePool.spawnFlameConeParticle(
        fb.muzzlePosition,
        fb.shotDirection
      );
    }

    this.particlePool.spawnMuzzleFlash(
      fb.muzzlePosition,
      fb.shotDirection,
      fb.spec.projectile.emissiveColor,
      scale
    );

    // [Phase 21 Req 3] Only Smoothbore Cannon is allowed to trigger the 1 dynamic PointLight
    if (fb.spec.id === 'smoothboreCannon') {
      this.particlePool.triggerSmoothboreMuzzleLight(fb.muzzlePosition);
    }

    // [Phase 74 & Phase 85] Eject pooled physical brass shell casing from exact weapon ejection port
    this.particlePool.spawnShellCasing(
      fb.muzzlePosition,
      fb.shotDirection,
      'right',
      fb.spec.id,
      fb.shotNumber,
      this.playerMech.getRightArm().getEjectionWorldPosition(this.tempShellEjectPos)
    );

    if (fb.spec.id !== 'flamethrower') {
      const recoilKick = fb.spec.recoilKick || 0.06;
      this.playerMech
        .getRightArm()
        .triggerRecoilKick(recoilKick, fb.barrelIndex);
      this.playerMech.applyWeaponRecoilImpulse(
        fb.shotDirection,
        fb.spec.chassisRecoilImpulse
      );
      this.cameraRig.triggerShake(
        fb.spec.cameraShakeIntensity,
        fb.spec.cameraShakeDuration
      );
    }
  };

  private handleCameraShake = (intensity: number, duration: number): void => {
    this.cameraRig.triggerShake(intensity, duration);
  };

  private onWindowResize = (): void => {
    if (this.isDisposed) return;
    const nextW = Math.max(1, this.container.clientWidth || window.innerWidth);
    const nextH = Math.max(1, this.container.clientHeight || window.innerHeight);
    const pixelRatio = this.isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, 1.5);
    this.viewportWidth = nextW;
    this.viewportHeight = nextH;
    this.pointerScreenX = THREE.MathUtils.clamp(this.pointerScreenX, 0, nextW);
    this.pointerScreenY = THREE.MathUtils.clamp(this.pointerScreenY, 0, nextH);
    this.renderer.setPixelRatio(pixelRatio);
    this.cameraRig.handleResize(nextW, nextH);
    const resizedViewBounds = this.cameraRig.getCombatViewHalfExtents();
    syncPvpBotVisionBounds(
      resizedViewBounds.halfWidth,
      resizedViewBounds.halfDepth
    );
    this.renderer.setSize(nextW, nextH);
    this.hudOverlay.handleViewportResize(nextW, nextH);
    if (this.gameState === 'PLAYING') {
      this.updateRaycasterHit();
    }
  };

  private onFullscreenChange = (): void => {
    if (this.isDisposed) return;
    this.onWindowResize();
    cancelAnimationFrame(this.fullscreenResizeRafId);
    this.fullscreenResizeRafId = requestAnimationFrame(() => {
      this.onWindowResize();
    });
  };

  private onBeforeUnload = (): void => {
    this.dispose(true);
  };

  /**
   * [Phase 99-B] Stabilizes deltaTime and audio playback across browser tab switches:
   * - Hidden: clears held keys/triggers and suspends active Web Audio contexts.
   * - Visible: resets frame timestamp baseline (paired with `dt <= 0.05` clamp) and resumes audio.
   */
  private onVisibilityChange = (): void => {
    if (this.isDisposed) return;
    if (document.hidden) {
      this.input.resetTriggersAndKeys();
      this.registeredAudioContexts.forEach((audioCtx) => {
        try {
          if (audioCtx.state === 'running') {
            void audioCtx.suspend();
          }
        } catch {
          // Safe no-op
        }
      });
    } else {
      this.lastFrameTimeMs = performance.now();
      this.registeredAudioContexts.forEach((audioCtx) => {
        try {
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume();
          }
        } catch {
          // Safe no-op
        }
      });
      this.onWindowResize();
    }
  };

  private updateAimCoordinates(
    clientX: number,
    clientY: number,
    movementX: number,
    movementY: number
  ): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const width = rect.width || this.viewportWidth;
    const height = rect.height || this.viewportHeight;

    if (document.pointerLockElement === this.renderer.domElement) {
      this.pointerScreenX = THREE.MathUtils.clamp(
        this.pointerScreenX + movementX,
        24,
        width - 24
      );
      this.pointerScreenY = THREE.MathUtils.clamp(
        this.pointerScreenY + movementY,
        24,
        height - 24
      );
    } else {
      this.pointerScreenX = clientX - rect.left;
      this.pointerScreenY = clientY - rect.top;
    }

    _ndcPointer.x = (this.pointerScreenX / width) * 2 - 1;
    _ndcPointer.y = -(this.pointerScreenY / height) * 2 + 1;
    this.hasPointerMoved = true;

    if (this.gameState === 'PLAYING') {
      this.updateRaycasterHit();
    }
  }

  private onPointerMove = (event: PointerEvent): void => {
    this.updateAimCoordinates(
      event.clientX,
      event.clientY,
      event.movementX || 0,
      event.movementY || 0
    );
  };

  private onMouseMoveFallback = (event: MouseEvent): void => {
    this.updateAimCoordinates(
      event.clientX,
      event.clientY,
      event.movementX || 0,
      event.movementY || 0
    );
  };

  /**
   * [Phase 21 Requirement 3 — Raycaster 최적화]:
   * 매 프레임 마우스 조준점(상체 회전용)을 찾을 때 씬 안의 건물 메쉬들을 절대 검사(`intersectObjects`)하지 않고,
   * 수학적 무한 수평면 `THREE.Plane(new THREE.Vector3(0, 1, 0), 0)` 과의 교차점(`raycaster.ray.intersectPlane`)만 계산하여
   * 프레임 드랍을 원천 차단합니다.
   */
  private readonly aimGroundMathPlane = new THREE.Plane(
    new THREE.Vector3(0, 1, 0),
    0
  );

  private updateRaycasterHit(): void {
    if (!this.hasPointerMoved) return;
    this.raycaster.setFromCamera(_ndcPointer, this.cameraRig.camera);
    if (
      this.raycaster.ray.intersectPlane(this.aimGroundMathPlane, _rayHitPoint)
    ) {
      this.ground.setCursorWorldPosition(_rayHitPoint);
    }
  }

  private emitTelemetry(): void {
    if (!this.onTelemetryCallback) return;
    const legs = this.playerMech.getLegs();
    const speed = Math.hypot(legs.velocity.x, legs.velocity.z);
    let burningCount = 0;
    let alliedCount = 0;
    let enemyCount = 0;
    const playerTeam = this.playerMech.team;
    for (let i = 0; i < this.enemyManager.enemies.length; i++) {
      const bot = this.enemyManager.enemies[i];
      if (bot.isOnFire) burningCount++;
      if (bot.team === playerTeam) alliedCount++;
      else enemyCount++;
    }

    const modeTel = this.activeMode.getTelemetry(enemyCount);
    const playerAlive = !modeTel.isRespawnWaiting && this.playerMech.hp > 0;
    const blueAliveBots = this.enemyManager.countLivingTeamBots('blue');
    const redAliveBots = this.enemyManager.countLivingTeamBots('red');
    const blueAliveCount =
      blueAliveBots + (this.playerMech.team === 'blue' && playerAlive ? 1 : 0);
    const redAliveCount =
      redAliveBots + (this.playerMech.team === 'red' && playerAlive ? 1 : 0);
    const derivedEnemyFaction: FactionId =
      this.playerFaction === 'corporate' ? 'mercenary' : 'corporate';

    let lastKillerCallsign = '';
    let lastKillerWeaponId: WeaponType | null = null;
    if (modeTel.isRespawnWaiting) {
      lastKillerCallsign = this.playerMech.lastAttackerName || '';
      if (lastKillerCallsign !== this.cachedKillerCallsign) {
        this.cachedKillerCallsign = lastKillerCallsign;
        this.cachedKillerWeaponId = null;
        if (lastKillerCallsign) {
          for (let i = 0; i < this.enemyManager.enemies.length; i++) {
            const unit = this.enemyManager.enemies[i];
            if (unit.callsign === lastKillerCallsign && 'leftWeaponType' in unit) {
              this.cachedKillerWeaponId = unit.leftWeaponType;
              break;
            }
          }
        }
      }
      lastKillerWeaponId = this.cachedKillerWeaponId;
    } else if (this.cachedKillerCallsign !== '' || this.cachedKillerWeaponId !== null) {
      this.cachedKillerCallsign = '';
      this.cachedKillerWeaponId = null;
    }

    this.onTelemetryCallback({
      gameState: this.gameState,
      majorCategory: this.majorCategory,
      pvpSubMode: this.pvpSubMode,
      pveSubMode: this.pveSubMode,
      playerFaction: this.playerFaction,
      enemyFaction: derivedEnemyFaction,
      humanPlayersCount: this.humanPlayersCount,
      redHumanPlayersCount: this.redHumanPlayersCount,
      requiredBlueBots: this.enemyManager.getRequiredBotCount('blue'),
      requiredRedBots: this.enemyManager.getRequiredBotCount('red'),
      mapType: this.mapType,
      gameMode: this.gameMode,
      cursorWorldX: Number(this.ground.cursorReticle.position.x.toFixed(1)),
      cursorWorldZ: Number(this.ground.cursorReticle.position.z.toFixed(1)),
      mechX: Number(this.playerMech.rootGroup.position.x.toFixed(1)),
      mechZ: Number(this.playerMech.rootGroup.position.z.toFixed(1)),
      mechHp: Math.ceil(this.playerMech.hp),
      mechMaxHp: this.playerMech.maxHp,
      thrusterGauge: Math.round(this.playerMech.thrusterGauge),
      maxThruster: this.playerMech.maxThruster,
      thrusterOverheated: this.playerMech.thrusterOverheated,
      isThrusting: this.playerMech.isThrusting,
      speed: Number(speed.toFixed(1)),
      mainFrameType: this.playerMech.getMainFrameType(),
      camoId: this.playerMech.getCamoId(),
      leftWeapon: this.playerMech.getLeftWeapon().getTelemetry(),
      rightWeapon: this.playerMech.getRightWeapon().getTelemetry(),
      leftTriggerActive: this.input.leftMouseHeld,
      rightTriggerActive: this.input.rightMouseHeld,
      activeBullets: this.bulletPool.getActiveCount(),
      pooledBulletsAvailable: this.bulletPool.getAvailableCount(),
      activeParticles: this.particlePool.getActiveCount(),
      activeEnemies: this.enemyManager.enemies.length,
      alliedBotCount: alliedCount,
      enemyBotCount: enemyCount,
      burningEnemies: burningCount,
      enemiesDestroyed: this.enemyManager.totalDestroyedCount,
      currentWave: modeTel.currentWave,
      maxWaveSurvived: modeTel.maxWaveSurvived,
      waveState: modeTel.waveState,
      survivalPhase: modeTel.survivalPhase,
      survivalDifficulty: modeTel.survivalDifficulty,
      survivalLives: modeTel.survivalLives,
      survivalMaxLives: modeTel.survivalMaxLives,
      waveIntermissionTimer: modeTel.waveIntermissionTimer,
      respawnWaitTimer: modeTel.respawnWaitTimer,
      isRespawnWaiting: modeTel.isRespawnWaiting,
      isTdmRespawnReady: modeTel.isTdmRespawnReady,
      isPlayerInvincible: this.playerMech.isInvincible,
      playerInvincibilityTimer: Number(
        this.playerMech.invincibilityTimer.toFixed(1)
      ),
      tdmTeamSize: this.enemyManager.tdmTeamSize,
      tdmTimeRemaining: modeTel.tdmTimeRemaining,
      tdmTargetScore: modeTel.tdmTargetScore,
      tdmWinner: modeTel.tdmWinner,
      canSwapParts: this.canOpenSwapMenu(),
      waveRemainingEnemies: modeTel.waveRemainingEnemies,
      waveTotalQuota: modeTel.waveTotalQuota,
      blueTeamScore: this.enemyManager.blueTeamScore,
      redTeamScore: this.enemyManager.redTeamScore,
      blueAliveCount,
      redAliveCount,
      dominationZones: modeTel.dominationZones,
      isDominationLockdown: modeTel.isDominationLockdown,
      dominationLockdownBannerTimer: modeTel.dominationLockdownBannerTimer,
      assault: modeTel.assault ?? null,
      isBossArena: modeTel.isBossArena,
      isBossZoneTransitioning: modeTel.isBossZoneTransitioning,
      bossActive: modeTel.bossActive,
      bossCallsign: modeTel.bossCallsign,
      bossHp: modeTel.bossHp,
      bossMaxHp: modeTel.bossMaxHp,
      bossAlertBannerType: modeTel.bossAlertBannerType,
      bossClearTimeSec: modeTel.bossClearTimeSec,
      bossStagingPhase: modeTel.bossStagingPhase,
      bossWarningTimer: modeTel.bossWarningTimer,
      bossPrepTimer: modeTel.bossPrepTimer,
      bossPrepReadyCount: modeTel.bossPrepReadyCount,
      bossPrepTotalPlayers: modeTel.bossPrepTotalPlayers,
      isPlayerBossPrepReady: modeTel.isPlayerBossPrepReady,
      bossIntroElapsed: Number(this.bossIntroElapsed.toFixed(2)),
      bossIntroBannerVisible:
        this.gameState === 'BOSS_INTRO' &&
        this.bossIntroElapsed >= 1.92 &&
        this.bossIntroElapsed <= 3.58,
      obstacleCount: this.obstacleManager.obstacles.length,
      frustumSize: Math.round(this.cameraRig.getZoomFrustum()),
      fps: this.currentFps,
      killFeed: this.enemyManager.killFeed,
      combatStats:
        this.isTabOverlayOpen || this.gameState === 'RESULT'
          ? this.enemyManager.combatStats.getSnapshot()
          : EMPTY_COMBAT_STATS,
      bossDefeated: this.enemyManager.bossDefeated,
      playerCallsign: this.playerMech.callsign,
      lastKillerCallsign,
      lastKillerWeaponId,
    });
  }

  /**
   * [Phase 87 Requirement 2 & 4] Toggles TAB overlay tracking so CombatStats snapshot
   * updates are completely skipped during normal combat when the overlay is hidden.
   */
  public setTabOverlayOpen(open: boolean): void {
    if (this.isTabOverlayOpen === open) return;
    this.isTabOverlayOpen = open;
    if (open) {
      this.emitTelemetry();
    }
  }

  /**
   * [Phase 87 Requirement 2] Renders the enlarged Survival / Boss Battle tactical radar
   * into the provided canvas ONLY when requested by the visible TAB overlay (throttled at 4Hz).
   */
  public renderExpandedRadarToCanvas(canvas: HTMLCanvasElement): void {
    const isBossArena =
      this.activeMode instanceof SurvivalMode &&
      this.enemyManager.isBossArenaActive;
    this.hudOverlay.drawExpandedTacticalRadar(
      canvas,
      this.playerMech,
      this.enemyManager.enemies,
      this.obstacleManager.obstacles,
      this.mapType,
      isBossArena,
      this.elapsedTimeSec
    );
  }

  /**
   * [Phase 76 Requirement 1 — 카메라-기체 건물 엄폐 Raycast 판정 (0.1초 스로틀링)]:
   * - 카메라 시선 방향(직교 투영 레이)에서 각 기체 중심 좌표로 건물/엄폐물(`obstacles`)만을 대상으로 Raycast 검사.
   * - 건물에 실제로 가려졌을 때만 해당 기체의 X-RAY 메쉬를 `visible = true`로 활성화하고,
   *   개활지에 노출되어 시야가 트이면 즉시 `visible = false`로 비활성화합니다.
   */
  private isUnitOccludedByObstacles(
    worldPoint: THREE.Vector3,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    const maxHitDist = XRAY_OCCLUSION_RAY_LEN - 0.35;
    const maxHitDistSq = maxHitDist * maxHitDist;

    _occRayOrigin
      .copy(worldPoint)
      .addScaledVector(_occToCamDir, XRAY_OCCLUSION_RAY_LEN);
    _occRaycaster.set(_occRayOrigin, _occCamViewDir);
    _occRaycaster.near = 0;
    _occRaycaster.far = maxHitDist;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const boxHit = _occRaycaster.ray.intersectBox(
        obs.boundingBox,
        _occBoxHitPt
      );
      if (!boxHit) continue;
      if (_occRayOrigin.distanceToSquared(boxHit) >= maxHitDistSq) continue;

      _occIntersects.length = 0;
      _occRaycaster.intersectObject(obs.mesh, true, _occIntersects);
      if (_occIntersects.length > 0) {
        return true;
      }
    }

    return false;
  }

  private updateXRayOcclusion(
    dt: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const enemies = this.enemyManager.enemies;
    if (this.gameState !== 'PLAYING') {
      this.xrayOcclusionTimer = this.xrayOcclusionInterval;
      this.playerMech.setXRayVisible(false);
      for (let i = 0; i < enemies.length; i++) {
        enemies[i].setXRayVisible(false);
      }
      return;
    }

    this.xrayOcclusionTimer += dt;
    if (this.xrayOcclusionTimer < this.xrayOcclusionInterval) return;
    this.xrayOcclusionTimer = 0;

    // Extract normalized orthographic view ray direction from camera orientation
    _occCamViewDir
      .set(0, 0, -1)
      .applyQuaternion(this.cameraRig.camera.quaternion)
      .normalize();
    _occToCamDir.copy(_occCamViewDir).negate();

    // 1. Player Mech occlusion check
    if (
      !this.activeMode.isRespawnWaiting &&
      this.playerMech.rootGroup.visible
    ) {
      _occTargetCenter.set(
        this.playerMech.rootGroup.position.x,
        Math.max(1.15, this.playerMech.boundingSphere.center.y),
        this.playerMech.rootGroup.position.z
      );
      const playerOccluded = this.isUnitOccludedByObstacles(
        _occTargetCenter,
        obstacles
      );
      this.playerMech.setXRayVisible(playerOccluded);
    } else {
      this.playerMech.setXRayVisible(false);
    }

    // 2. Allied Bots, Enemy Bots, and Survival Mobs occlusion checks
    for (let i = 0; i < enemies.length; i++) {
      const unit = enemies[i];
      if (unit.isDead || unit.isAirborneUntargetable || !unit.mesh.visible) {
        unit.setXRayVisible(false);
        continue;
      }
      _occTargetCenter.set(
        unit.mesh.position.x,
        Math.max(1.05, unit.boundingSphere.center.y),
        unit.mesh.position.z
      );
      const unitOccluded = this.isUnitOccludedByObstacles(
        _occTargetCenter,
        obstacles
      );
      unit.setXRayVisible(unitOccluded);
    }
  }

  private afterDraw = (cb: () => void): void => {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync
      ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      : null;
    gl.flush();
    const poll = () => {
      if (this.isDisposed) return;
      const state = sync
        ? gl.getSyncParameter(sync, gl.SYNC_STATUS)
        : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  };

  /**
   * Master Game Loop (requestAnimationFrame)
   */
  private tick = (): void => {
    if (this.isDisposed) return;

    const nowMs = performance.now();
    const rawDt = Math.max(0, (nowMs - this.lastFrameTimeMs) * 0.001);
    this.lastFrameTimeMs = nowMs;
    const dt = Math.min(rawDt, 0.05);
    this.elapsedTimeSec += dt;
    const elapsed = this.elapsedTimeSec;
    const obstacles = this.obstacleManager.obstacles;
    const mechPos = this.playerMech.rootGroup.position;
    const arenaLimit = SCENE_CONFIG.ground.pylonRadius - 2.5;

    // [Phase 77-2 Requirement 2] Tick ONLY the active mode's pre-combat timers (match clock, respawn/wave intermission)
    if (this.activeMode.updatePreCombat(dt, this.gameState, obstacles)) {
      this.renderer.render(this.scene, this.cameraRig.camera);
      if (this.isSoftwareGl) {
        this.afterDraw(this.tick);
      } else {
        this.frameId = requestAnimationFrame(this.tick);
      }
      return;
    }

    if (this.gameState === 'PLAYING') {
      if (this.activeMode.isRespawnWaiting) {
        // Player is destroyed and waiting to respawn; active mode decides whether battle continues (PvP) or holds (Survival)
        this.bulletPool.update(
          dt,
          SCENE_CONFIG.ground.pylonRadius,
          this.particlePool,
          (bullet) => {
            CollisionSystem.applySplashDamage(
              bullet.mesh.position,
              bullet.splashRadius || 5.8,
              bullet.damage,
              this.enemyManager,
              this.particlePool,
              this.handleCameraShake,
              -1,
              bullet.team,
              this.playerMech,
              bullet.attackerName
            );
          }
        );
        CollisionSystem.checkBulletObstacleCollisions(
          this.bulletPool,
          obstacles,
          this.enemyManager,
          this.particlePool,
          this.handleCameraShake,
          this.playerMech
        );
        this.activeMode.updateCombat(dt, true, obstacles);
        this.particlePool.update(dt);
      } else {
        // 1. Update Raycaster Ground Intersection
        this.updateRaycasterHit();

        // 2. [Phase 99] Assemble Unified PlayerInputState, forward to NetworkTransport, and apply via CoreMech.applyInputState
        const moveDir = this.input.getMoveDirection();
        const aimPos = this.ground.cursorReticle.position;
        this.localInputState.moveX = moveDir.x;
        this.localInputState.moveZ = moveDir.z;
        this.localInputState.aimX = aimPos.x;
        this.localInputState.aimZ = aimPos.z;
        this.localInputState.fireL = this.input.leftMouseHeld;
        this.localInputState.fireR = this.input.rightMouseHeld;
        this.localInputState.boost = this.input.isShiftHeld();
        this.localInputState.reload = this.pendingReloadInput;
        this.localInputState.seq = ++this.inputSeq;
        this.localInputState.timestamp = nowMs;
        this.pendingReloadInput = false;

        this.networkTransport.sendInput(this.localInputState);
        this.playerMech.setSimulationContext(
          arenaLimit,
          obstacles,
          this.particlePool
        );
        this.playerMech.applyInputState(this.localInputState, dt);

        // 3. Update Object-Pooled Projectiles (Player, Allied Bots & Enemy Bots)
        this.bulletPool.update(
          dt,
          SCENE_CONFIG.ground.pylonRadius,
          this.particlePool,
          (bullet) => {
            CollisionSystem.applySplashDamage(
              bullet.mesh.position,
              bullet.splashRadius || 5.8,
              bullet.damage,
              this.enemyManager,
              this.particlePool,
              this.handleCameraShake,
              -1,
              bullet.team,
              this.playerMech,
              bullet.attackerName
            );
          }
        );

        // 4. Check Projectile vs Terrain Obstacle Collisions
        CollisionSystem.checkBulletObstacleCollisions(
          this.bulletPool,
          obstacles,
          this.enemyManager,
          this.particlePool,
          this.handleCameraShake,
          this.playerMech
        );

        // 5. [Phase 77-2] Tick strictly isolated mode combat systems (AI, Repair Stations / Domination OR Wave / Orbital)
        this.activeMode.updateCombat(dt, false, obstacles);

        // Contact collision damage
        const playerCollisionR =
          this.playerMech.frameSpec.radiusBottom *
          1.12 *
          this.playerMech.modelScale;
        for (let i = 0; i < this.enemyManager.enemies.length; i++) {
          const e = this.enemyManager.enemies[i];
          if (e.isDead || e.isAirborneUntargetable || e.team === this.playerMech.team) continue;

          const dx = e.mesh.position.x - mechPos.x;
          const dz = e.mesh.position.z - mechPos.z;
          const enemyCollisionR = e.collisionRadius;
          const contactRadius = playerCollisionR + enemyCollisionR + 0.35;
          if (dx * dx + dz * dz < contactRadius * contactRadius) {
            const shouldShake = this.playerMech.applyDamage(
              7 * dt,
              false,
              e.callsign
            );
            if (shouldShake) {
              this.cameraRig.triggerShake(0.24, 0.14);
            }
          }
        }

        // 6. Team Projectiles vs Opposing Bots & Opposing Bot Projectiles vs Player Mech
        CollisionSystem.checkBulletEnemyCollisions(
          this.bulletPool,
          this.enemyManager,
          this.particlePool,
          this.handleCameraShake,
          this.playerMech
        );
        CollisionSystem.checkEnemyBulletPlayerCollisions(
          this.bulletPool,
          this.playerMech,
          this.particlePool,
          this.handleCameraShake
        );

        // Check if Player Mech was destroyed (HP <= 0) and delegate scoring/lives/respawn to activeMode
        if (this.playerMech.hp <= 0) {
          this.particlePool.spawnMissileExplosion(
            this.playerMech.boundingSphere.center,
            5.0
          );
          this.cameraRig.triggerShake(0.45, 0.28);
          this.activeMode.onPlayerDestroyed();
        }

        // 7. Update Object-Pooled Visual Particles
        this.particlePool.update(dt);
      }

      // Re-evaluate mode victory/match-end conditions after frame damage & scoring
      this.activeMode.evaluatePostCombat();
    } else if (this.gameState === 'BOSS_INTRO') {
      // [Phase 90 Requirement 3] 4.3s ANNIHILATOR Boss Intro Choreography
      this.bossIntroElapsed += dt;
      const boss = this.enemyManager.getActiveBoss();
      if (boss) {
        boss.updateIntroCutscene(
          this.bossIntroElapsed,
          dt,
          this.enemyManager,
          this.particlePool,
          this.handleCameraShake
        );
        const bx = boss.mesh.position.x;
        const bz = boss.mesh.position.z;

        if (this.bossIntroElapsed < 1.48) {
          // Beat 1 & 2: Sweeping zoom toward the landing pad as ANNIHILATOR plunges from orbit
          const t = Math.min(1, this.bossIntroElapsed / 1.48);
          this.cameraRig.setCinematicTarget(
            bx,
            1.8 + t * 0.6,
            bz,
            THREE.MathUtils.lerp(15.5, 11.5, t),
            THREE.MathUtils.lerp(16.5, 11.2, t),
            THREE.MathUtils.lerp(26.0, 20.5, t),
            THREE.MathUtils.lerp(23.0, 16.5, t)
          );
        } else if (this.bossIntroElapsed < 3.65) {
          // Beat 3: Dramatic low-angle orbital sweep showcasing 2-tier hull, gatling, saw sparks & crimson core
          const t = Math.min(1, (this.bossIntroElapsed - 1.48) / 2.17);
          this.cameraRig.setCinematicTarget(
            bx,
            2.75,
            bz,
            THREE.MathUtils.lerp(11.5, -10.5, t),
            THREE.MathUtils.lerp(11.2, 12.2, t),
            THREE.MathUtils.lerp(20.5, 22.0, t),
            15.8
          );
        } else {
          // Beat 4: Release cinematic override so camera glides smoothly toward player deployment sector
          this.cameraRig.clearCinematicOverride();
          const returnTarget =
            this.bossIntroOrigin === 'boss_battle'
              ? this.activeMode.getPlayerSpawnPosition()
              : this.playerMech.rootGroup.position;
          this.cameraRig.setTargetFocus(returnTarget.x, 0, returnTarget.z);
        }
      }

      this.enemyManager.updateBossShockwaveEffect(dt);
      this.obstacleManager.updateContainerBeacons(
        dt,
        this.bossIntroElapsed >= 1.45 && this.bossIntroElapsed <= 3.6
      );
      this.particlePool.update(dt);

      if (this.bossIntroElapsed >= this.bossIntroDuration) {
        this.completeBossIntroSequence();
      }
    } else if (this.gameState === 'COUNTDOWN') {
      if (this.activeMode.isCustomIntroActive()) {
        // [Phase 100-B2] Assault 4.5s Hybrid Intro drives ground squadron launch & structure reveal
        this.particlePool.update(dt);
      } else {
        // [Phase 85 Requirement 2 & 3] Standard 3-second COUNTDOWN orbital drop-in
        this.playerMech.updateCountdownReadyStance(
          dt,
          this.particlePool,
          this.handleCameraShake,
          true
        );
        this.enemyManager.updateCountdownUnits(
          dt,
          this.particlePool,
          this.handleCameraShake
        );
        this.enemyManager.updateBossShockwaveEffect(dt);
        this.particlePool.update(dt);
      }
    } else {
      const isHangarFocus =
        this.gameState === 'PRE_MATCH' || this.gameState === 'SWAP_MENU';
      const isShowcase =
        this.gameState === 'TITLE' ||
        this.gameState === 'CATEGORY_SELECT' ||
        this.gameState === 'MODE_SELECT' ||
        isHangarFocus;
      this.playerMech.updateShowcaseIdle(dt, isShowcase, isHangarFocus);
      if (this.gameState === 'SWAP_MENU' || this.gameState === 'PRE_MATCH') {
        this.particlePool.update(dt);
      }
    }

    // 8. Camera smoothly tracks Player Mech root position (or Boss/Assault Intro cinematic rail)
    const customIntroDrivingCam =
      this.gameState === 'COUNTDOWN' &&
      this.activeMode.isCustomIntroCameraOverrideActive();
    if (this.gameState !== 'BOSS_INTRO' && !customIntroDrivingCam) {
      const isPreviewState =
        this.gameState === 'TITLE' ||
        this.gameState === 'CATEGORY_SELECT' ||
        this.gameState === 'MODE_SELECT' ||
        this.gameState === 'PRE_MATCH' ||
        this.gameState === 'SWAP_MENU';
      this.cameraRig.setTargetFocus(
        mechPos.x,
        isPreviewState ? 1.15 : 0,
        mechPos.z
      );
    }
    this.cameraRig.update(dt);

    // [Phase 76 Requirement 1] Update 0.1s throttled camera-to-unit obstacle occlusion X-Ray visibility
    this.updateXRayOcclusion(dt, obstacles);

    // Keep Low-Angle Slanted Directional Shadow Frustum centered on Boss / Assault Intro focal sector / Player Mech
    const activeLightPos = MAP_PRESETS[this.mapType].lighting.keyLight.position;
    const introBoss =
      this.gameState === 'BOSS_INTRO' ? this.enemyManager.getActiveBoss() : null;
    const shadowAnchorX = introBoss
      ? introBoss.mesh.position.x
      : customIntroDrivingCam
      ? this.cameraRig.camera.position.x
      : mechPos.x;
    const shadowAnchorZ = introBoss
      ? introBoss.mesh.position.z
      : customIntroDrivingCam
      ? this.cameraRig.camera.position.z
      : mechPos.z;
    this.lightingRig.keyLight.position.set(
      shadowAnchorX + activeLightPos[0],
      activeLightPos[1],
      shadowAnchorZ + activeLightPos[2]
    );
    this.lightingRig.keyLight.target.position.set(shadowAnchorX, 0, shadowAnchorZ);

    // 9. Update In-Game Combat HUD & Top-Left Isometric 2D Minimap when active
    if (
      this.gameState === 'PLAYING' ||
      this.gameState === 'PAUSED' ||
      this.gameState === 'SWAP_MENU'
    ) {
      const activeWave =
        this.activeMode instanceof SurvivalMode
          ? this.enemyManager.waveManager.currentWave
          : 1;
      this.hudOverlay.update(
        this.playerMech,
        this.input.leftMouseHeld,
        this.input.rightMouseHeld,
        this.enemyManager.enemies,
        obstacles,
        this.cameraRig.camera,
        this.viewportWidth,
        this.viewportHeight,
        elapsed,
        this.pointerScreenX,
        this.pointerScreenY,
        this.enemyManager.totalDestroyedCount,
        this.mapType,
        this.gameMode,
        activeWave,
        this.activeMode.getMinimapRepairStations(),
        this.pvpSubMode,
        this.activeMode.getMinimapDominationZones(),
        this.activeMode.getMinimapAssaultSnapshot()
      );
    }

    // 10. Always Render WebGL Scene
    this.renderer.render(this.scene, this.cameraRig.camera);

    // 11. Emit Telemetry to React UI State Manager
    this.frameCount++;
    this.fpsAccumulator += rawDt;
    if (this.fpsAccumulator >= 0.1) {
      this.currentFps = Math.min(
        60,
        Math.round(this.frameCount / this.fpsAccumulator)
      );
      this.frameCount = 0;
      this.fpsAccumulator = 0;
      this.emitTelemetry();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  /**
   * Swaps the unified Main Frame (`balanced` | `lightweight` | `heavyweight`).
   */
  public setMainFrameType(type: MainFrameType): void {
    if (this.playerMech.getMainFrameType() === type) return;
    this.playerMech.setMainFrame(type);
    if (this.gameMode === 'tdm') {
      this.enemyManager.combatStats.registerUnit(
        this.playerMech.callsign,
        this.playerMech.team,
        type,
        true
      );
    }
    this.emitTelemetry();
  }

  /**
   * Swaps the Mech's Camo/Color Palette (`desertTan` | `urbanGrey` | `oliveDrab` | `crimsonOps` | `arcticWhite` | `obsidianOps`).
   */
  public setCamoPalette(camoId: CamoId): void {
    if (this.playerMech.getCamoId() === camoId) return;
    this.playerMech.setCamoPalette(camoId);
    this.emitTelemetry();
  }

  public setLeftWeaponType(type: WeaponType): void {
    if (this.playerMech.getLeftWeapon().spec.id === type) return;
    const weapon = createWeaponByType(
      type,
      this.bulletPool,
      this.handleLeftWeaponFired,
      'player',
      1.0,
      this.playerMech.team
    );
    this.playerMech.setLeftWeapon(weapon);
    this.emitTelemetry();
  }

  public setRightWeaponType(type: WeaponType): void {
    if (this.playerMech.getRightWeapon().spec.id === type) return;
    const weapon = createWeaponByType(
      type,
      this.bulletPool,
      this.handleRightWeaponFired,
      'player',
      1.0,
      this.playerMech.team
    );
    this.playerMech.setRightWeapon(weapon);
    this.emitTelemetry();
  }

  public setZoom(_frustumSize: number): void {
    // [Phase 48 Requirement 1] User zoom control is permanently locked to SCENE_CONFIG.camera.frustumSize
    this.cameraRig.setZoomFrustum(SCENE_CONFIG.camera.frustumSize, false);
    this.emitTelemetry();
  }

  public dispose(releaseWebGlContext = false): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    cancelAnimationFrame(this.frameId);
    cancelAnimationFrame(this.fullscreenResizeRafId);
    clearTimeout(this.frameId);
    this.exitPointerLock();

    window.removeEventListener('resize', this.onWindowResize);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (this.containerResizeObserver) {
      this.containerResizeObserver.disconnect();
      this.containerResizeObserver = null;
    }
    if (this.usesPointerEvents) {
      window.removeEventListener('pointermove', this.onPointerMove);
    } else {
      window.removeEventListener('mousemove', this.onMouseMoveFallback);
    }

    this.registeredAudioContexts.forEach((audioCtx) => {
      try {
        if (audioCtx.state !== 'closed') {
          void audioCtx.close();
        }
      } catch {
        // Safe no-op during page unload
      }
    });
    this.registeredAudioContexts.clear();

    this.networkTransport.disconnect();
    this.activeMode.dispose();
    this.hudOverlay.dispose();
    this.input.dispose();
    this.playerMech.dispose();
    this.bulletPool.dispose();
    this.particlePool.dispose();
    this.enemyManager.dispose();
    this.obstacleManager.dispose();
    this.ground.dispose();
    this.lightingRig.dispose();

    if (releaseWebGlContext) {
      try {
        this.renderer.forceContextLoss();
      } catch {
        // Safe no-op if context already lost
      }
    }
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
