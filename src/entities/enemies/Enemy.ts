/**
 * @file Enemy.ts
 * @description Phase 15 Modular AI Bot (`Enemy` for 5v5 TDM) & `EnemyManager` (manages both TDM `Enemy` bots and Wave Survival `SurvivalEnemy` units).
 */

import * as THREE from 'three';
import {
  ARM_CONFIGS,
  CamoId,
  MainFrameType,
  MAIN_FRAMES_CONFIG,
} from '../../config/MechConfig';
import {
  DEFAULT_MAX_TEAM_PLAYERS,
  GameMode,
  PvpSubMode,
  TeamId,
} from '../../config/SceneConfig';
import { WeaponType, ProjectileSpec } from '../../config/WeaponConfig';
import { CoreMech } from '../CoreMech';
import { ArmPart } from '../ArmPart';
import {
  createWeaponByType,
  WeaponFireFeedback,
} from '../weapons/BaseWeapon';
import { BulletPoolManager } from '../weapons/Bullet';
import { ParticlePoolManager } from '../effects/ParticlePoolManager';
import { ObstacleEntity } from '../../world/ObstacleManager';
import type {
  RepairStationEntity,
  RepairStationManager,
} from '../../world/RepairStationManager';
import type {
  DominationManager,
  DominationZoneId,
} from '../../world/DominationManager';
import type { BotObjectiveStrategy } from '../../modes/BaseGameMode';
import { CollisionSystem } from '../../core/CollisionSystem';
import {
  ASSIST_WINDOW_SEC,
  CombatStatsTracker,
} from '../../core/CombatStatsTracker';
import { ObjectPool, Poolable, disposeObject3D } from '../../core/ObjectPool';
import type { EntityControlType } from '../../net/NetworkTypes';
import {
  attachXRaySilhouetteMeshes,
} from '../models/MechProceduralModels';
import {
  MeleeStrikerModelRig,
  QuadSniperModelRig,
  ClusterArtilleryModelRig,
} from '../models/SurvivalEnemyModels';
import {
  buildMeleeRemakeModel,
  buildSniperRemakeModel,
  buildArtilleryRemakeModel,
} from '../models/SurvivalEnemyRemakeModels';
import {
  buildAnnihilatorRemakeModel,
  AnnihilatorRemakeModelRig,
} from '../models/AnnihilatorRemakeModel';
import {
  NapalmStrikePool,
  BossShockwaveEffect,
} from '../effects/BossHazardEffects';

export type BotAIState =
  | 'PATROL'
  | 'CHASE'
  | 'ATTACK'
  | 'EVADE'
  | 'TACTICAL_RETREAT';
export type Enemy = TdmBot | SurvivalEnemy;
const _botEjectTempVec = new THREE.Vector3();
// [Phase 87 Requirement 1 & 4] Pre-allocated scratch array for assist attribution (zero GC)
const _botAssistScratch: string[] = [];

// [Phase 87 Requirement 4] Hoisted constant coordinate tables (zero per-call array allocations)
const BOSS_CONTAINER_BAYS: readonly [number, number][] = [
  [0, -108], // North Container Front Bay
  [0, 108],  // South Container Front Bay
  [-108, 0], // West Container Front Bay
  [108, 0],  // East Container Front Bay
];

const SAFE_SPAWN_CANDIDATES: readonly [number, number][] = [
  [-92, 92],   // 0: SW Base
  [92, -92],   // 1: NE Base
  [-92, -92],  // 2: NW Base
  [92, 92],    // 3: SE Base
  [-54, 96],   // 4: South-West Perimeter
  [54, 96],    // 5: South-East Perimeter
  [-54, -96],  // 6: North-West Perimeter
  [54, -96],   // 7: North-East Perimeter
  [-96, 54],   // 8: West-South Perimeter
  [-96, -54],  // 9: West-North Perimeter
  [96, 54],    // 10: East-South Perimeter
  [96, -54],   // 11: East-North Perimeter
  [0, 74],     // 12: South Outer Ring
  [0, -74],    // 13: North Outer Ring
  [-74, 0],    // 14: West Outer Ring
  [74, 0],     // 15: East Outer Ring
  [-58, 58],   // 16: SW Mid-Outer Sector
  [58, -58],   // 17: NE Mid-Outer Sector
  [-58, -58],  // 18: NW Mid-Outer Sector
  [58, 58],    // 19: SE Mid-Outer Sector
  [-36, 82],   // 20: SSW Safe Sector
  [36, 82],    // 21: SSE Safe Sector
  [-36, -82],  // 22: NNW Safe Sector
  [36, -82],   // 23: NNE Safe Sector
  [-82, 36],   // 24: WSW Safe Sector
  [-82, -36],  // 25: WNW Safe Sector
  [82, 36],    // 26: ESE Safe Sector
  [82, -36],   // 27: ENE Safe Sector
];

const SPAWN_SLOT_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [-9, -6],
  [9, -6],
  [-9, 8],
  [9, 8],
  [0, -11],
  [-14, 2],
  [14, 2],
];

/**
 * [Phase 65 Requirement 2 — TDM 봇 3-Lane(상/중/하) 전술 분산 알고리즘]:
 * 봇들이 모두 중앙 한 점(0, 0)으로 몰려서 엉키는 현상을 막기 위해,
 * 전장을 가로지르는 3개의 주요 전술 루트(TOP / MID / BOTTOM)로 분할합니다:
 * - TOP (-56, -56): 상단 전술 루트 (Top NW Sector)
 * - MID (0, 0): 중앙 전술 루트 (Central Plaza Sector)
 * - BOTTOM (56, 56): 하단 전술 루트 (Bottom SE Sector)
 */
export interface MultiLaneCombatZone {
  readonly id: 'TOP' | 'MID' | 'BOTTOM';
  readonly name: string;
  readonly x: number;
  readonly z: number;
}

export const TDM_MULTI_LANE_ZONES: readonly MultiLaneCombatZone[] = [
  { id: 'TOP', name: 'Top Tactical Lane', x: -56, z: -56 },
  { id: 'MID', name: 'Mid Tactical Lane', x: 0, z: 0 },
  { id: 'BOTTOM', name: 'Bottom Tactical Lane', x: 56, z: 56 },
];

export const TDM_CENTER_HOTZONE_WAYPOINTS: readonly [number, number][] = [
  [0, 0],     // Central Plaza Zero Point
  [-56, -56], // Top NW Lane Hub
  [56, 56],   // Bottom SE Lane Hub
  [-52, -12], // Upper-West Flank Hub
  [52, 12],   // Lower-East Flank Hub
];

/** Blue Team (spawns SW [-92, 92]) offensive push waypoints across Top, Mid & Bottom lanes toward Red Base (NE [92, -92]) */
export const TDM_BLUE_PUSH_WAYPOINTS: readonly [number, number][] = [
  [-56, -56], // Top NW Sector Push
  [-24, -48], // Upper-Mid Offensive Lane
  [0, 0],     // Central Battleground
  [48, 24],   // Lower-Mid Offensive Lane
  [56, 56],   // Bottom SE Sector Push
  [54, -54],  // Red Sector Approach
  [78, -78],  // Red Base Perimeter Push
];

/** Red Team (spawns NE [92, -92]) offensive push waypoints across Top, Mid & Bottom lanes toward Blue Base (SW [-92, 92]) */
export const TDM_RED_PUSH_WAYPOINTS: readonly [number, number][] = [
  [-56, -56], // Top NW Sector Push
  [-48, -24], // Upper-Mid Offensive Lane
  [0, 0],     // Central Battleground
  [24, 48],   // Lower-Mid Offensive Lane
  [56, 56],   // Bottom SE Sector Push
  [-54, 54],  // Blue Sector Approach
  [-78, 78],  // Blue Base Perimeter Push
];

export const TDM_PATROL_WAYPOINTS: readonly [number, number][] = [
  ...TDM_CENTER_HOTZONE_WAYPOINTS,
  [48, -48],
  [-48, 48],
  [72, -72],
  [-72, 72],
];

/**
 * [Phase 32 Requirement 3] 8 Candidate Spawn Points placed along the map perimeter & corners
 * for Dynamic Anti-Spawn-Kill Safe Spawning (`getSafeSpawnPoint`).
 */
export const TDM_CANDIDATE_SPAWN_POINTS: readonly [number, number][] = [
  [-92, 92],  // SW Corner
  [92, -92],  // NE Corner
  [-92, -92], // NW Corner
  [92, 92],   // SE Corner
  [0, 96],    // South Perimeter
  [0, -96],   // North Perimeter
  [-96, 0],   // West Perimeter
  [96, 0],    // East Perimeter
];

export interface KillFeedEntry {
  readonly id: number;
  readonly killerName: string;
  readonly killerTeam: TeamId;
  readonly victimName: string;
  readonly victimTeam: TeamId;
  age: number;
}

let _nextEnemyUid = 1;
let _nextBlueUnitSeq = 1;
let _nextRedUnitSeq = 1;
const _toTargetDir = new THREE.Vector3();
const _moveInputDir = new THREE.Vector3();
const _strafeDir = new THREE.Vector3();
const _aimTargetPoint = new THREE.Vector3();
const _regroupDir = new THREE.Vector3();
const _upDir = new THREE.Vector3(0, 1, 0);
const _candidateBox = new THREE.Box3();
const _candidateCenter = new THREE.Vector3();
const _candidateSize = new THREE.Vector3(3.0, 2.4, 3.0);
const _spawnScratchPos = new THREE.Vector3();
const _safeSpawnResultPos = new THREE.Vector3();
const _zoneBboxSize = new THREE.Vector3();
const _losRaycaster = new THREE.Raycaster();
const _losOrigin = new THREE.Vector3();
const _losDir = new THREE.Vector3();
const _losHitPt = new THREE.Vector3();

// [Phase 73 Requirement 2] Shared Low-Poly OnFire DoT Thermal Aura Geometry across all TdmBots & SurvivalEnemies
const _sharedFireAuraGeo = (() => {
  const geo = new THREE.CylinderGeometry(1.15, 1.35, 2.3, 6, 1, true);
  geo.translate(0, 1.15, 0);
  return geo;
})();

// [Phase 40 Requirement 2] Pre-allocated scratch math objects for AI Obstacle Avoidance & Wall-Sliding (Zero GC)
const _avoidRaycaster = new THREE.Raycaster();
const _avoidOrigin = new THREE.Vector3();
const _avoidDir = new THREE.Vector3();
const _avoidHitPt = new THREE.Vector3();
const _avoidWallNormal = new THREE.Vector3();
const _avoidSlideDir = new THREE.Vector3();
const _avoidTangentA = new THREE.Vector3();
const _avoidTangentB = new THREE.Vector3();
const _avoidCandidateDir = new THREE.Vector3();
const _avoidExpandedBox = new THREE.Box3();
const _avoidPredictiveBox = new THREE.Box3();
const _avoidPredictiveCenter = new THREE.Vector3();
const _avoidPredictiveSize = new THREE.Vector3();

const BOT_FRAMES: MainFrameType[] = ['lightweight', 'balanced', 'heavyweight'];
/** [Phase 98 Req 3] Full 6-Camo Chroma Palette pool applied evenly across PvP bots (faction visors & silhouettes preserved) */
const ALL_BOT_CAMOS: readonly CamoId[] = [
  'desertTan',
  'urbanGrey',
  'oliveDrab',
  'crimsonOps',
  'arcticWhite',
  'obsidianOps',
];
type BotWeaponPair = readonly [WeaponType, WeaponType];
/** [Phase 98 Req 2] Frame-class tactical weapon preset pools covering all 6 common weapons (asymmetric & dual-wield) */
const BOT_FRAME_WEAPON_PRESETS: Record<MainFrameType, readonly BotWeaponPair[]> = {
  lightweight: [
    ['flamethrower', 'flamethrower'],
    ['flamethrower', 'machineGun'],
    ['machineGun', 'twinCannon'],
    ['railgun', 'machineGun'],
    ['flamethrower', 'twinCannon'],
    ['machineGun', 'machineGun'],
  ],
  balanced: [
    ['twinCannon', 'missileLauncher'],
    ['machineGun', 'railgun'],
    ['smoothboreCannon', 'machineGun'],
    ['twinCannon', 'twinCannon'],
    ['missileLauncher', 'railgun'],
    ['smoothboreCannon', 'twinCannon'],
  ],
  heavyweight: [
    ['smoothboreCannon', 'missileLauncher'],
    ['missileLauncher', 'missileLauncher'],
    ['smoothboreCannon', 'smoothboreCannon'],
    ['twinCannon', 'smoothboreCannon'],
    ['machineGun', 'missileLauncher'],
    ['railgun', 'missileLauncher'],
  ],
};

function shuffleArrayInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * [Phase 98 Req 1] Builds a balanced shuffled Main Frame pool for a PvP team so each side
 * maintains 1~2 Lightweight, 2~3 Balanced, and 1~2 Heavyweight units (accounting for the human player's frame).
 */
function buildBalancedTeamFramePool(
  totalTeamSize: number,
  requiredBotCount: number,
  humanFrame?: MainFrameType
): MainFrameType[] {
  const safeTotal = Math.max(3, totalTeamSize);
  const quotas: Record<MainFrameType, number> = {
    lightweight: 2,
    balanced: 2,
    heavyweight: 2,
  };

  if (safeTotal === 6) {
    const roll = Math.random();
    if (roll < 0.5) {
      quotas.lightweight = 2;
      quotas.balanced = 2;
      quotas.heavyweight = 2;
    } else if (roll < 0.75) {
      quotas.lightweight = 1;
      quotas.balanced = 3;
      quotas.heavyweight = 2;
    } else {
      quotas.lightweight = 2;
      quotas.balanced = 3;
      quotas.heavyweight = 1;
    }
  } else {
    quotas.lightweight = Math.max(1, Math.floor(safeTotal / 3));
    quotas.heavyweight = Math.max(1, Math.floor(safeTotal / 3));
    quotas.balanced = Math.max(1, safeTotal - quotas.lightweight - quotas.heavyweight);
  }

  if (humanFrame && quotas[humanFrame] > 0) {
    quotas[humanFrame] -= 1;
  }

  const pool: MainFrameType[] = [];
  for (let i = 0; i < quotas.lightweight; i++) pool.push('lightweight');
  for (let i = 0; i < quotas.balanced; i++) pool.push('balanced');
  for (let i = 0; i < quotas.heavyweight; i++) pool.push('heavyweight');

  shuffleArrayInPlace(pool);

  while (pool.length < requiredBotCount) {
    pool.push(BOT_FRAMES[pool.length % BOT_FRAMES.length]);
  }
  return pool.slice(0, requiredBotCount);
}

export const FAKE_PLAYER_NICKNAMES: readonly string[] = [
  'IronHawk',
  'Mecha_99',
  'Alpha_Wolf',
  'K-Mech',
  'Vanguard_X',
  'Raven_07',
  'TitanSlayer',
  'ZeroCool_88',
  'Steel_Viper',
  'CyberKnight',
  'Nova_Strike',
  'ShadowFox_12',
  'BlitzKrieg_7',
  'Omega_Core',
  'Ghost_Pilot',
  'Apex_Hunter',
  'Phantom_X9',
  'Valiant_01',
  'BoltCrusher',
  'Crimson_Ace',
  'NightStalker',
  'Aegis_Prime',
  'StormBringer',
  'Vector_77',
  'IronClad_04',
  'Hyperion_Z',
  'Deadshot_MK2',
  'FrostBite_11',
  'Ronin_909',
  'Vulcan_Rex',
];

let _nicknameCursor = 0;
function pickRandomFakeNickname(): string {
  const idx =
    (_nicknameCursor++ * 7 + Math.floor(Math.random() * 5)) %
    FAKE_PLAYER_NICKNAMES.length;
  return FAKE_PLAYER_NICKNAMES[idx];
}

// Default 16:9 Quarter-View OrthographicCamera ground footprint (`frustumSize = 36`, `isoOffset = [44, 52, 44]`):
// - Horizontal half-span = 32.0m, Vertical half-span = 18.0 / sin(39.89°) ≈ 28.07m, Corner ≈ 42.57m.
// Apply a 2.0m inner screen-border inset so PVP bots only detect/fire once visibly inside the player's camera frame.
const BOT_CAMERA_EDGE_INSET = 2.0;
const DEFAULT_CAMERA_HALF_W = 32.0;
const DEFAULT_CAMERA_HALF_V = 28.07;

let _pvpBotViewHalfW = DEFAULT_CAMERA_HALF_W - BOT_CAMERA_EDGE_INSET;
let _pvpBotViewHalfV = DEFAULT_CAMERA_HALF_V - BOT_CAMERA_EDGE_INSET;
let _pvpBotViewCornerRadius = Math.hypot(_pvpBotViewHalfW, _pvpBotViewHalfV);

export const BOT_CAMERA_FRUSTUM_HALF_SPAN = DEFAULT_CAMERA_HALF_V;
export const BOT_MAX_VIEW_RANGE = _pvpBotViewCornerRadius;
export const BOT_VISION_AGGRO_RANGE = _pvpBotViewCornerRadius;
export const BOT_MAX_FIRE_RANGE = _pvpBotViewCornerRadius;

/**
 * Synchronizes PVP `TdmBot` perception rectangle with the live player `IsometricCameraRig`
 * ground-plane frustum bounds (called on engine init and viewport resize).
 */
export function syncPvpBotVisionBounds(
  cameraGroundHalfWidth: number,
  cameraGroundHalfDepth: number
): void {
  _pvpBotViewHalfW = Math.max(12.0, cameraGroundHalfWidth - BOT_CAMERA_EDGE_INSET);
  _pvpBotViewHalfV = Math.max(12.0, cameraGroundHalfDepth - BOT_CAMERA_EDGE_INSET);
  _pvpBotViewCornerRadius = Math.hypot(_pvpBotViewHalfW, _pvpBotViewHalfV);
}

/**
 * Symmetric exact isometric viewport test matching `THREE.OrthographicCamera` with `isoOffset = [44, 52, 44]`:
 * - Screen-horizontal ground axis: `uH = (1, -1) / sqrt(2)` -> `|dx - dz| * SQRT1_2 <= halfW`
 * - Screen-vertical ground axis:   `uV = (-1, -1) / sqrt(2)` -> `|dx + dz| * SQRT1_2 <= halfV`
 * Because `|dx - dz|` and `|dx + dz|` are symmetric, Bot B sees Player P if and only if Player P sees Bot B.
 */
function isWithinBotCameraView(dx: number, dz: number): boolean {
  const screenH = Math.abs(dx - dz) * Math.SQRT1_2;
  if (screenH > _pvpBotViewHalfW) return false;
  const screenV = Math.abs(dx + dz) * Math.SQRT1_2;
  return screenV <= _pvpBotViewHalfV;
}

/** [Phase 73 Requirement 1] Tactical situational awareness radius (`28.0m`, within 25m ~ 30m) for comparing nearbyAllies vs nearbyEnemies */
export const BOT_TACTICAL_AWARENESS_RADIUS = 28.0;
export const BOT_TACTICAL_AWARENESS_RADIUS_SQ =
  BOT_TACTICAL_AWARENESS_RADIUS * BOT_TACTICAL_AWARENESS_RADIUS;

/**
 * Per-weapon firing engagement range calibrated strictly within the player's isometric camera view
 * so PVP bots never attack from outside the player's screen while preserving short/mid/long weapon roles.
 */
function getWeaponEffectiveRange(weaponType: WeaponType): number {
  switch (weaponType) {
    case 'flamethrower':
      return 20.0; // Close-quarters flame stream reach
    case 'machineGun':
      return 30.0; // Mid-close sustained autocannon/gatling band
    case 'twinCannon':
      return 32.0; // Mid-range dual autocannon band
    case 'smoothboreCannon':
      return 38.0; // Mid-long heavy cannon (up to visible screen edge/corner)
    case 'missileLauncher':
      return 39.0; // Long-range salvo fire support (strictly within visible screen)
    case 'railgun':
      return 40.5; // Full visible-screen corner-to-corner precision sniping
  }
}

interface WeaponRangeBand {
  readonly minDist: number;
  readonly idealDist: number;
  readonly maxDist: number;
}

function getWeaponPreferredBand(weaponType: WeaponType): WeaponRangeBand {
  switch (weaponType) {
    case 'flamethrower':
      return { minDist: 9.5, idealDist: 13.5, maxDist: 17.5 };
    case 'machineGun':
      return { minDist: 15.0, idealDist: 19.5, maxDist: 23.5 };
    case 'twinCannon':
      return { minDist: 16.5, idealDist: 21.0, maxDist: 24.5 };
    case 'smoothboreCannon':
      return { minDist: 18.5, idealDist: 22.5, maxDist: 25.5 };
    case 'missileLauncher':
      return { minDist: 19.0, idealDist: 23.0, maxDist: 26.0 };
    case 'railgun':
      return { minDist: 20.0, idealDist: 23.5, maxDist: 26.5 };
  }
}

/**
 * [Phase 98 Req 4] Computes combined combat distance envelope from a bot's Left & Right weapons.
 * - Any flamethrower loadout prioritizes aggressive close-range pressure (`12~18m`) while still firing
 *   its paired mid/long arm independently while closing from `22~45m`.
 * - Mid-range (`machineGun` / `twinCannon`) holds `22~45m` lateral strafe spacing.
 * - Long-range (`railgun` / `missileLauncher` / `smoothboreCannon`) prefers `35~65m` kiting spacing.
 */
function computeBotEngagementProfile(
  leftWeapon: WeaponType,
  rightWeapon: WeaponType
): {
  effectiveAttackRange: number;
  preferredMinDist: number;
  preferredStopDistance: number;
  preferredMaxDist: number;
  hasFlamethrower: boolean;
} {
  const leftEff = getWeaponEffectiveRange(leftWeapon);
  const rightEff = getWeaponEffectiveRange(rightWeapon);
  const effectiveAttackRange = Math.max(leftEff, rightEff);

  const leftFlamer = leftWeapon === 'flamethrower';
  const rightFlamer = rightWeapon === 'flamethrower';
  const hasFlamethrower = leftFlamer || rightFlamer;

  if (leftFlamer && rightFlamer) {
    return {
      effectiveAttackRange,
      preferredMinDist: 11.0,
      preferredStopDistance: 14.5,
      preferredMaxDist: 18.5,
      hasFlamethrower: true,
    };
  }

  if (hasFlamethrower) {
    // Asymmetric flamethrower + mid/long weapon: close aggressively to 12~18m so both arms engage
    return {
      effectiveAttackRange,
      preferredMinDist: 12.0,
      preferredStopDistance: 16.0,
      preferredMaxDist: 20.0,
      hasFlamethrower: true,
    };
  }

  const bL = getWeaponPreferredBand(leftWeapon);
  const bR = getWeaponPreferredBand(rightWeapon);
  const shortBand = bL.idealDist <= bR.idealDist ? bL : bR;
  const longBand = bL.idealDist <= bR.idealDist ? bR : bL;

  return {
    effectiveAttackRange,
    preferredMinDist: shortBand.minDist * 0.58 + longBand.minDist * 0.42,
    preferredStopDistance: shortBand.idealDist * 0.55 + longBand.idealDist * 0.45,
    preferredMaxDist: shortBand.maxDist * 0.55 + longBand.maxDist * 0.45,
    hasFlamethrower: false,
  };
}

/**
 * [Phase 66 Requirement 1 & Phase 73 Requirement 1/2 — PVP(TDM) 전용 전술 AI 클래스 (`TdmBot`)]:
 * - 진영(기업/용병), 페이크 유저 닉네임, 양손 무기 로드아웃(`CoreMech`)을 보유하며,
 *   3-Lane(TOP / MID / BOTTOM) 전술 분산 기동, 유동적 타겟 변경(Smart Roaming), 타겟 포커싱(Hysteresis),
 *   수적 열세 인식 및 아군 합류/전술적 후퇴(`isOutnumbered`), 저체력(<=30%) 정비소 이동 및 킬 스코어 획득을 전담합니다.
 * - [Phase 73 Requirement 2] 무거운 전황 판단(아군/적군 수 비교, 타겟 LOS 레이캐스트, 최단 정비소 탐색)은
 *   0.22초~0.28초 주기로 분산 실행(Throttling)하고, 매 프레임(60fps)은 캐싱된 결과로 이동과 조준을 부드럽게 보간합니다.
 */
export class TdmBot {
  public readonly uid: number;
  /** [Phase 99] Network entity identifier & control ownership (`'ai'` by default) */
  public readonly netId: string;
  public controlType: EntityControlType = 'ai';
  /** Team Affiliation: `'blue'` = Corporate Team, `'red'` = Mercenary Team */
  public readonly team: TeamId;
  /** [Phase 63 Requirement 3] Fake Player Nickname displayed overhead and in Kill Feed */
  public readonly nickname: string;
  /** Tactical Callsign / Nickname used in TDM Kill Feed & Overhead HUD */
  public readonly callsign: string;
  /** Last attacker callsign that damaged this Bot */
  public lastAttackerName: string;
  /** Undefined on TdmBot (used as discriminator against SurvivalEnemy) */
  public readonly survivalRole?: undefined;
  /** Underlying modular `CoreMech` instance (1:1 identical Frame, Camo, X-Ray & Weapon classes with Player) */
  public readonly botMech: CoreMech;
  /** Root 3D group exposed as `mesh` for HUD, Minimap, and CollisionSystem */
  public readonly mesh: THREE.Group;

  public get modelScale(): number {
    return this.botMech.modelScale || 1.0;
  }

  public get collisionRadius(): number {
    return this.botMech.frameSpec.radiusBottom * 1.12 * this.modelScale;
  }

  public get overheadBarHeight(): number {
    return (
      (this.botMech.frameSpec.legHeight + this.botMech.frameSpec.coreHeight) *
        this.modelScale +
      0.55
    );
  }

  /**
   * [Phase 76 Requirement 1] Toggles X-Ray silhouette visibility on this TDM Bot
   * based on camera-to-unit obstacle occlusion raycast results.
   */
  public setXRayVisible(visible: boolean): void {
    this.botMech.setXRayVisible(visible);
  }

  public readonly frameType: MainFrameType;
  public readonly camoId: CamoId;
  public readonly leftWeaponType: WeaponType;
  public readonly rightWeaponType: WeaponType;

  /** AI State Machine (`'PATROL' | 'CHASE' | 'ATTACK' | 'EVADE'`) */
  public aiState: BotAIState = 'PATROL';
  public readonly effectiveAttackRange: number;
  public readonly preferredMinDistance: number;
  public readonly preferredStopDistance: number;
  public readonly preferredMaxDistance: number;
  public readonly hasFlamethrower: boolean;

  /**
   * [Phase 51 Requirement 1 — 타겟 포커싱 (Target Hysteresis / 조준 핑퐁 방지)]:
   * 한 번 포착한 타겟(`currentTarget`)이 죽거나, 시야/사거리 밖으로 사라지거나,
   * 다른 적이 현재 타겟보다 40% 이상 압도적으로 가까워지지 않는 한 기존 타겟을 끝까지 유지합니다.
   */
  public currentTarget: CoreMech | Enemy | null = null;

  /**
   * [Phase 73 Requirement 1 & 2 — 전황 판단 연산 주기 분산(Throttling) 및 수적 열세(Outnumbered) 전술 후퇴/합류 상태]:
   * - `tacticalThinkTimer`: 0.22s ~ 0.28s 간격(초당 약 3.5~4.5회)으로 무거운 전황 판단(아군/적군 카운트, LOS Raycast, 정비소 탐색)을 수행
   * - `isOutnumbered`: 반경 28m 내 아군 없이 혼자 적 2기 이상(`nearbyAllies === 1 && nearbyEnemies >= 2`)이거나 `nearbyEnemies >= nearbyAllies + 2`일 때 `true`
   * - `cachedRegroupPos`: 수적 열세 시 합류할 가장 가까운 생존 아군(또는 아군 본진) 월드 좌표
   */
  protected tacticalThinkTimer = 0;
  protected readonly tacticalThinkInterval: number;
  protected hasCachedTarget = false;
  protected readonly cachedTargetPos = new THREE.Vector3();
  protected cachedTargetDist = Infinity;
  protected cachedTargetHasLos = false;
  protected cachedStructureTargetActive = false;
  protected cachedStructureRadiusOffset = 0;
  public isOutnumbered = false;
  protected readonly cachedRegroupPos = new THREE.Vector3();
  /** [Phase 91] TDM-only battlefield-wide numerical disadvantage tactical retreat state (`aliveEnemies - aliveAllies >= 2`) */
  public isTeamTacticalRetreat = false;
  protected readonly cachedTeamRetreatPos = new THREE.Vector3();
  protected cachedNearestRepairStation: RepairStationEntity | null = null;

  /**
   * [Phase 51 Requirement 2 & 3 — 다중 교전지(Multi-Lane) 인덱스 및 본진 배회(Stuck) 강제 탈출 타이머]:
   */
  public currentLaneIndex = 0;
  protected patrolStuckCheckTimer = 0;
  protected readonly patrolStuckCheckInterval = 1.85;
  protected readonly patrolStuckAnchorPos = new THREE.Vector3();
  protected hasPatrolStuckAnchor = false;

  protected readonly strafeSign: number;
  protected currentStrafeSign: number;
  protected strafeSwitchTimer = 0;
  protected strafeFlipCooldown = 2.2;
  /** [Phase 75 Requirement 3] Tactical Combat Evasive Burst-Dash timers (0.8s~1.5s active burst + cooldown pause) */
  protected burstDashActiveTimer = 0;
  protected burstDashCooldownTimer = 0.6;
  protected currentWaypointIndex: number;
  protected patrolWaypointTimer = 0;
  /** [Phase 49 Req 3 & Phase 51 Req 2] Multi-Lane / Search & Destroy push destination */
  protected readonly patrolPushTarget = new THREE.Vector3(0, 0, 0);
  protected hasPatrolPushTarget = false;

  /** [Phase 77 Requirement 6] Domination Control Point Capture AI Objective Cache */
  public targetDominationZoneId: DominationZoneId | null = null;
  protected readonly cachedDominationTargetPos = new THREE.Vector3(0, 0, 0);
  protected hasDominationObjective = false;
  protected dominationObjectiveNeedsCapture = false;

  /** [Phase 48 Requirement 2] Pathfinding Cooldown & Lerp Smoothing state to eliminate frame-to-frame stuttering */
  protected pathfindCooldownTimer = 0;
  protected readonly cachedPathMoveDir = new THREE.Vector3(0, 0, 1);
  protected readonly smoothedMoveDir = new THREE.Vector3(0, 0, 0);
  protected readonly smoothedAimPoint = new THREE.Vector3(0, 0, 1);
  protected hasInitializedSmoothing = false;

  /** [Phase 40 Requirement 2] Obstacle Avoidance & Corner-Stuck 90° Evade State Machine fields */
  protected stuckAccumTimer = 0;
  protected evadeStateTimer = 0;
  protected evadeTurnSign = 1;
  protected readonly evadeSteerDir = new THREE.Vector3(0, 0, 1);
  protected readonly prevWorldPos = new THREE.Vector3();
  protected hasPrevWorldPos = false;

  /** Bounding volumes synced from `botMech` each frame */
  public readonly boundingBox = new THREE.Box3();
  public readonly boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.35);

  public maxHp: number;
  public hp: number;
  public isDead = false;
  public isAirborneUntargetable = false;
  /** [Phase 87 Requirement 1] Recent attackers map (callsign -> timestamp in seconds) for 7-second Assist tracking */
  public readonly recentAttackers = new Map<string, number>();

  /** OnFire DoT (Damage over Time) state triggered by Flamethrower */
  public isOnFire = false;
  public burnRemainingTime = 0;
  public burnDamagePerSec = 0;
  protected burnParticleTick = 0;

  protected readonly fireAuraMat: THREE.MeshBasicMaterial;
  protected readonly fireAuraMesh: THREE.Mesh;
  protected readonly fireAuraGeo: THREE.CylinderGeometry;

  protected readonly knockbackVel = new THREE.Vector3();

  // References for weapon firing callbacks
  protected readonly bulletPool: BulletPoolManager;
  protected readonly particles: ParticlePoolManager;
  protected currentObstacles: readonly ObstacleEntity[] = [];
  protected currentPlayerMech: CoreMech | null = null;
  protected currentAllBots: readonly Enemy[] = [];
  protected currentEnemyManager: EnemyManager | null = null;
  protected currentCameraShake?: (intensity: number, duration: number) => void;

  constructor(
    spawnPosition: THREE.Vector3,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    team: TeamId = 'red',
    frameType?: MainFrameType,
    camoId?: CamoId,
    leftWeaponType?: WeaponType,
    rightWeaponType?: WeaponType,
    callsignOverride?: string
  ) {
    this.uid = _nextEnemyUid++;
    this.team = team;
    this.netId = `bot_${team}_${this.uid}`;
    this.bulletPool = bulletPool;
    this.particles = particles;

    // [Phase 73 Requirement 2] Stagger tactical think interval (0.22s ~ 0.28s) across bots to prevent frame spikes
    this.tacticalThinkInterval = 0.22 + (this.uid % 4) * 0.02;
    this.tacticalThinkTimer = (this.uid % 7) * 0.032;

    // 1. Select Main Frame, Team-Appropriate Camo Palette, Tactical Callsign, and Left/Right Weapons
    this.frameType =
      frameType ?? BOT_FRAMES[Math.floor(Math.random() * BOT_FRAMES.length)];
    const _seqUsed = team === 'blue' ? _nextBlueUnitSeq++ : _nextRedUnitSeq++;
    void _seqUsed;
    this.nickname = callsignOverride ?? pickRandomFakeNickname();
    this.callsign = this.nickname;
    this.lastAttackerName = 'Vanguard_X';

    this.camoId =
      camoId ?? ALL_BOT_CAMOS[Math.floor(Math.random() * ALL_BOT_CAMOS.length)];
    const fallbackPresets = BOT_FRAME_WEAPON_PRESETS[this.frameType];
    const fallbackPair =
      fallbackPresets[Math.floor(Math.random() * fallbackPresets.length)];
    const swapFallback = Math.random() < 0.5;
    this.leftWeaponType =
      leftWeaponType ?? (swapFallback ? fallbackPair[1] : fallbackPair[0]);
    this.rightWeaponType =
      rightWeaponType ?? (swapFallback ? fallbackPair[0] : fallbackPair[1]);

    const engageProfile = computeBotEngagementProfile(
      this.leftWeaponType,
      this.rightWeaponType
    );
    this.effectiveAttackRange = engageProfile.effectiveAttackRange;
    this.preferredMinDistance = engageProfile.preferredMinDist;
    this.preferredStopDistance = engageProfile.preferredStopDistance;
    this.preferredMaxDistance = engageProfile.preferredMaxDist;
    this.hasFlamethrower = engageProfile.hasFlamethrower;
    this.strafeSign = Math.random() < 0.5 ? -1 : 1;
    this.currentStrafeSign = this.strafeSign;
    this.strafeFlipCooldown = 1.8 + (this.uid % 4) * 0.35;
    this.currentWaypointIndex = Math.floor(
      Math.random() * TDM_PATROL_WAYPOINTS.length
    );
    this.currentLaneIndex = this.uid % TDM_MULTI_LANE_ZONES.length;
    this.patrolWaypointTimer = 14.0 + Math.random() * 6.0;

    // 2. 1:1 Identical Weapon Damage & HP Balance (No Protagonist Bonus!)
    const leftArm = new ArmPart(ARM_CONFIGS.left);
    const rightArm = new ArmPart(ARM_CONFIGS.right);

    const botDamageScale = 1.0; // 1:1 identical weapon damage with Player
    const ownerTag = team === 'blue' ? 'player' : 'enemy';
    const leftWeapon = createWeaponByType(
      this.leftWeaponType,
      this.bulletPool,
      this.handleBotLeftWeaponFired,
      ownerTag,
      botDamageScale,
      this.team,
      this.callsign
    );
    const rightWeapon = createWeaponByType(
      this.rightWeaponType,
      this.bulletPool,
      this.handleBotRightWeaponFired,
      ownerTag,
      botDamageScale,
      this.team,
      this.callsign
    );

    this.botMech = new CoreMech(
      this.frameType,
      leftArm,
      rightArm,
      leftWeapon,
      rightWeapon,
      this.camoId,
      false, // Disable per-bot PointLight for 60fps multi-bot WebGL performance
      this.team,
      this.team === 'red' ? 'mercenary' : 'corporate',
      this.netId,
      this.controlType
    );
    this.botMech.callsign = this.callsign;

    // 1:1 Identical Frame HP with Player (Lightweight: 650, Balanced: 1000, Heavyweight: 1650)
    const baseFrameHp = MAIN_FRAMES_CONFIG[this.frameType].maxHp;
    this.maxHp = baseFrameHp;
    this.hp = this.maxHp;
    this.botMech.maxHp = this.maxHp;
    this.botMech.hp = this.hp;

    this.mesh = this.botMech.rootGroup;
    this.mesh.name = `BotMech_${this.team}_${this.frameType}_${this.uid}`;
    this.mesh.position.copy(spawnPosition);

    // 3. OnFire DoT Thermal Aura (Shared Low-Poly 6-segment Geometry)
    this.fireAuraGeo = _sharedFireAuraGeo;
    this.fireAuraMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.fireAuraMesh = new THREE.Mesh(this.fireAuraGeo, this.fireAuraMat);
    this.fireAuraMesh.visible = false;
    this.mesh.add(this.fireAuraMesh);

    this.updateBoundingVolumes();
  }

  private handleBotLeftWeaponFired = (fb: WeaponFireFeedback): void => {
    const scale = fb.spec.id === 'railgun' ? 1.55 : 0.9;
    this.botMech
      .getLeftArm()
      .triggerMuzzleFlash(fb.spec.projectile.color, scale, fb.barrelIndex);
    this.processBotWeaponDischarge(fb, this.botMech.getLeftArm(), scale);
  };

  private handleBotRightWeaponFired = (fb: WeaponFireFeedback): void => {
    const scale = fb.spec.id === 'railgun' ? 1.55 : 0.9;
    this.botMech
      .getRightArm()
      .triggerMuzzleFlash(fb.spec.projectile.color, scale, fb.barrelIndex);
    this.processBotWeaponDischarge(fb, this.botMech.getRightArm(), scale);
  };

  private processBotWeaponDischarge(
    fb: WeaponFireFeedback,
    arm: ArmPart,
    flashScale: number
  ): void {
    if (
      fb.spec.projectile.isHitscanBeam &&
      this.currentPlayerMech &&
      this.currentEnemyManager
    ) {
      CollisionSystem.fireTeamHitscanRailgunBeam(
        fb.muzzlePosition,
        fb.shotDirection,
        fb.spec.projectile,
        1.0, // 1:1 identical railgun damage
        this.team,
        this.currentObstacles,
        this.currentEnemyManager,
        this.currentPlayerMech,
        this.particles,
        this.currentCameraShake,
        this.callsign
      );
    } else if (fb.spec.id === 'flamethrower') {
      this.particles.spawnFlameConeParticle(
        fb.muzzlePosition,
        fb.shotDirection
      );
    }

    this.particles.spawnMuzzleFlash(
      fb.muzzlePosition,
      fb.shotDirection,
      fb.spec.projectile.emissiveColor,
      flashScale
    );

    if (fb.spec.id === 'smoothboreCannon') {
      this.particles.triggerSmoothboreMuzzleLight(fb.muzzlePosition);
    }

    // [Phase 74 & Phase 85] Eject pooled physical brass shell casing from exact weapon ejection port
    this.particles.spawnShellCasing(
      fb.muzzlePosition,
      fb.shotDirection,
      arm.spec.side,
      fb.spec.id,
      fb.shotNumber,
      arm.getEjectionWorldPosition(_botEjectTempVec)
    );

    if (fb.spec.id !== 'flamethrower') {
      const recoilKick = fb.spec.recoilKick || 0.06;
      arm.triggerRecoilKick(recoilKick, fb.barrelIndex);
      // [Phase 75 Requirement 2] Prevent self-fire chassis velocity recoil from canceling out booster/movement velocity
      const recoilScale = this.botMech.isThrusting ? 0.12 : 0.35;
      this.botMech.applyWeaponRecoilImpulse(
        fb.shotDirection,
        fb.spec.chassisRecoilImpulse * recoilScale
      );
    }
  }

  public updateBoundingVolumes(): void {
    this.botMech.updateBoundingVolumes();
    this.boundingBox.copy(this.botMech.boundingBox);
    this.boundingSphere.copy(this.botMech.boundingSphere);
  }

  public takeDamage(
    damage: number,
    knockbackDir?: THREE.Vector3,
    knockbackForce = 0,
    attackerName?: string
  ): void {
    if (this.isDead) return;
    if (attackerName) {
      this.lastAttackerName = attackerName;
      if (damage > 0 && attackerName !== this.callsign) {
        this.recentAttackers.set(attackerName, performance.now() * 0.001);
      }
    }
    this.hp = Math.max(0, this.hp - damage);
    this.botMech.applyDamage(damage, false, attackerName);
    this.botMech.hp = this.hp;

    if (knockbackDir && knockbackForce > 0) {
      const massResist =
        this.frameType === 'heavyweight'
          ? 0.5
          : this.frameType === 'lightweight'
          ? 1.25
          : 1.0;
      this.knockbackVel.x += knockbackDir.x * knockbackForce * massResist;
      this.knockbackVel.z += knockbackForce * knockbackDir.z * massResist;
    }
  }

  public applyBurnDot(
    damagePerSec: number,
    duration: number,
    attackerName?: string
  ): void {
    if (this.isDead) return;
    if (attackerName) {
      this.lastAttackerName = attackerName;
      if (attackerName !== this.callsign) {
        this.recentAttackers.set(attackerName, performance.now() * 0.001);
      }
    }
    this.isOnFire = true;
    this.burnDamagePerSec = Math.max(this.burnDamagePerSec, damagePerSec);
    this.burnRemainingTime = Math.max(this.burnRemainingTime, duration);
    this.fireAuraMesh.visible = true;
  }

  /**
   * [Phase 87 Requirement 1] Collects unique callsigns that damaged this unit within `windowSec`
   * (excluding `killerName` and self) into `out` with zero array allocation.
   */
  public collectRecentAssists(
    killerName: string,
    windowSec = ASSIST_WINDOW_SEC,
    out: string[] = []
  ): string[] {
    out.length = 0;
    const nowSec = performance.now() * 0.001;
    this.recentAttackers.forEach((hitTimeSec, attackerName) => {
      if (
        attackerName !== killerName &&
        attackerName !== this.callsign &&
        nowSec - hitTimeSec <= windowSec
      ) {
        out.push(attackerName);
      }
    });
    return out;
  }

  /**
   * Checks whether an obstacle blocks the line-of-sight between this Bot and `targetPos`.
   */
  protected hasClearLineOfSight(
    targetPos: THREE.Vector3,
    distToTarget: number,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    if (distToTarget <= 1.5) return true;
    _losOrigin.set(this.mesh.position.x, 1.35, this.mesh.position.z);
    _losDir
      .set(
        targetPos.x - this.mesh.position.x,
        0,
        targetPos.z - this.mesh.position.z
      )
      .normalize();

    _losRaycaster.set(_losOrigin, _losDir);
    _losRaycaster.near = 0;
    _losRaycaster.far = distToTarget;

    for (let i = 0; i < obstacles.length; i++) {
      const hit = _losRaycaster.ray.intersectBox(
        obstacles[i].boundingBox,
        _losHitPt
      );
      if (hit && _losOrigin.distanceTo(hit) < distToTarget - 0.6) {
        return false;
      }
    }
    return true;
  }

  /**
   * [Phase 40 Requirement 2] Computes the 2D XZ outward wall normal of an obstacle's AABB at `samplePos`.
   */
  protected computeObstacleWallNormal2D(
    obsBox: THREE.Box3,
    samplePos: THREE.Vector3,
    outNormal: THREE.Vector3
  ): THREE.Vector3 {
    const dMinX = Math.abs(samplePos.x - obsBox.min.x);
    const dMaxX = Math.abs(obsBox.max.x - samplePos.x);
    const dMinZ = Math.abs(samplePos.z - obsBox.min.z);
    const dMaxZ = Math.abs(obsBox.max.z - samplePos.z);

    const minDist = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
    if (minDist === dMinX) {
      return outNormal.set(-1, 0, 0);
    } else if (minDist === dMaxX) {
      return outNormal.set(1, 0, 0);
    } else if (minDist === dMinZ) {
      return outNormal.set(0, 0, -1);
    } else {
      return outNormal.set(0, 0, 1);
    }
  }

  /**
   * [Phase 40 Requirement 2] Measures clear travel distance along `dir` up to `maxDist` against all obstacles.
   */
  protected probeDirectionClearance(
    originX: number,
    originZ: number,
    dir: THREE.Vector3,
    maxDist: number,
    expandRadius: number,
    obstacles: readonly ObstacleEntity[]
  ): number {
    _avoidOrigin.set(originX, 1.15, originZ);
    _avoidDir.set(dir.x, 0, dir.z).normalize();
    _avoidRaycaster.set(_avoidOrigin, _avoidDir);
    _avoidRaycaster.near = 0;
    _avoidRaycaster.far = maxDist;

    let minHitDist = maxDist;
    for (let i = 0; i < obstacles.length; i++) {
      _avoidExpandedBox.copy(obstacles[i].boundingBox);
      _avoidExpandedBox.min.x -= expandRadius;
      _avoidExpandedBox.max.x += expandRadius;
      _avoidExpandedBox.min.z -= expandRadius;
      _avoidExpandedBox.max.z += expandRadius;

      const hit = _avoidRaycaster.ray.intersectBox(
        _avoidExpandedBox,
        _avoidHitPt
      );
      if (hit) {
        const d = _avoidOrigin.distanceTo(hit);
        if (d < minHitDist) {
          minHitDist = d;
        }
      }
    }
    return minHitDist;
  }

  /**
   * [Phase 63 Requirement 4 — 빙글빙글 도는 버그 픽스 (Forward-Weighted Obstacle Sliding)]:
   * - 장애물을 피하려다 제자리에서 루프에 빠지는 현상을 원천 차단하기 위해,
   *   90도/135도 강제 회전(`EVADE`) 루프를 제거하고 목표를 향한 직진(Forward) 가중치를 압도적으로 높이며
   *   장애물 회피(Steering) 가중치를 낮춰 벽면을 따라 자연스럽게 전진 슬라이딩하도록 개편했습니다.
   */
  protected applyObstacleAvoidanceAndWallSliding(
    dt: number,
    moveDir: THREE.Vector3,
    obstacles: readonly ObstacleEntity[],
    arenaLimit: number
  ): void {
    if (moveDir.lengthSq() < 0.0001) return;
    moveDir.y = 0;
    moveDir.normalize();

    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;

    if (!this.hasPrevWorldPos) {
      this.prevWorldPos.set(myX, 0, myZ);
      this.hasPrevWorldPos = true;
      this.evadeTurnSign = this.strafeSign || 1;
    }

    const movedDist = Math.hypot(
      myX - this.prevWorldPos.x,
      myZ - this.prevWorldPos.z
    );
    this.prevWorldPos.set(myX, 0, myZ);

    const bodyRadius = Math.max(
      0.9,
      this.botMech.frameSpec.radiusBottom * 0.9
    );

    // Track if physically pinned head-on against a wall so we bias consistently to one side without spinning
    if (dt > 0.0001 && movedDist / dt < 1.2) {
      this.stuckAccumTimer = Math.min(1.0, this.stuckAccumTimer + dt);
    } else {
      this.stuckAccumTimer = Math.max(0, this.stuckAccumTimer - dt * 2.5);
    }

    // Short look-ahead (`2.35m`) so bots never steer prematurely in open ground
    const lookAheadDist = 2.35;
    const expandMargin = bodyRadius * 0.55;
    let closestHitDist = lookAheadDist;
    let hitObs: ObstacleEntity | null = null;
    let hitSampleX = myX;
    let hitSampleZ = myZ;

    _avoidOrigin.set(myX, 1.15, myZ);
    _avoidRaycaster.set(_avoidOrigin, moveDir);
    _avoidRaycaster.near = 0;
    _avoidRaycaster.far = lookAheadDist;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.isBoundaryWall) continue;
      _avoidExpandedBox.copy(obs.boundingBox);
      _avoidExpandedBox.min.x -= expandMargin;
      _avoidExpandedBox.max.x += expandMargin;
      _avoidExpandedBox.min.z -= expandMargin;
      _avoidExpandedBox.max.z += expandMargin;

      const hit = _avoidRaycaster.ray.intersectBox(
        _avoidExpandedBox,
        _avoidHitPt
      );
      if (hit) {
        const d = _avoidOrigin.distanceTo(hit);
        if (d < closestHitDist) {
          closestHitDist = d;
          hitObs = obs;
          hitSampleX = hit.x;
          hitSampleZ = hit.z;
        }
      }
    }

    if (hitObs) {
      _avoidHitPt.set(hitSampleX, 1.0, hitSampleZ);
      this.computeObstacleWallNormal2D(
        hitObs.boundingBox,
        _avoidHitPt,
        _avoidWallNormal
      );

      const intoWallDot = moveDir.dot(_avoidWallNormal);
      if (intoWallDot < 0) {
        // Compute the two wall tangents and choose the tangent that aligns with our forward goal
        _avoidTangentA.set(-_avoidWallNormal.z, 0, _avoidWallNormal.x);
        _avoidTangentB.set(_avoidWallNormal.z, 0, -_avoidWallNormal.x);

        const dotForwardA = moveDir.dot(_avoidTangentA);
        const dotForwardB = moveDir.dot(_avoidTangentB);

        if (Math.abs(dotForwardA - dotForwardB) > 0.12) {
          _avoidSlideDir.copy(
            dotForwardA >= dotForwardB ? _avoidTangentA : _avoidTangentB
          );
        } else {
          // Approaching nearly perpendicular: slide toward the nearer obstacle corner
          const obsMidX =
            (hitObs.boundingBox.min.x + hitObs.boundingBox.max.x) * 0.5;
          const obsMidZ =
            (hitObs.boundingBox.min.z + hitObs.boundingBox.max.z) * 0.5;
          const toCornerX = myX - obsMidX;
          const toCornerZ = myZ - obsMidZ;
          const cornerA =
            _avoidTangentA.x * toCornerX + _avoidTangentA.z * toCornerZ;
          const cornerB =
            _avoidTangentB.x * toCornerX + _avoidTangentB.z * toCornerZ;
          _avoidSlideDir.copy(
            cornerA >= cornerB ? _avoidTangentA : _avoidTangentB
          );
        }

        // High forward weight + low steering weight so the bot presses forward along the obstacle edge without looping
        const steerWeight = this.stuckAccumTimer > 0.35 ? 0.52 : 0.32;
        const forwardWeight = 1.0 - steerWeight;
        moveDir
          .multiplyScalar(forwardWeight)
          .addScaledVector(_avoidSlideDir, steerWeight)
          .addScaledVector(_avoidWallNormal, 0.12)
          .normalize();
      }
    }

    // Arena Outer Perimeter Boundary Wall Sliding
    const boundaryMargin = arenaLimit - 2.2;
    if (Math.abs(myX + moveDir.x * 2.5) > boundaryMargin) {
      _avoidWallNormal.set(myX > 0 ? -1 : 1, 0, 0);
      if (moveDir.dot(_avoidWallNormal) < 0) {
        moveDir.projectOnPlane(_avoidWallNormal);
        if (moveDir.lengthSq() < 0.05) {
          moveDir.set(0, 0, myZ > 0 ? -1 : 1);
        }
        moveDir.normalize();
      }
    }
    if (Math.abs(myZ + moveDir.z * 2.5) > boundaryMargin) {
      _avoidWallNormal.set(0, 0, myZ > 0 ? -1 : 1);
      if (moveDir.dot(_avoidWallNormal) < 0) {
        moveDir.projectOnPlane(_avoidWallNormal);
        if (moveDir.lengthSq() < 0.05) {
          moveDir.set(myX > 0 ? -1 : 1, 0, 0);
        }
        moveDir.normalize();
      }
    }
  }

  /**
   * [Phase 51 Requirement 1 — 타겟 유효성 검증 헬퍼 (`evaluateTargetCandidate`)]:
   * 대상(`CoreMech` 플레이어 또는 `Enemy` 봇)이 생존해 있는지, 시야 범위(`BOT_MAX_VIEW_RANGE`) 안에 있는지,
   * 그리고 장애물에 가려지지 않은 직선 시야(`hasLos`)가 확보되어 있는지 평가합니다.
   */
  protected evaluateTargetCandidate(
    candidate: CoreMech | Enemy | null,
    obstacles: readonly ObstacleEntity[]
  ): {
    target: CoreMech | Enemy;
    position: THREE.Vector3;
    distance: number;
    hasLos: boolean;
  } | null {
    if (!candidate) return null;

    let pos: THREE.Vector3;
    if (candidate instanceof CoreMech) {
      if (
        this.team === candidate.team ||
        candidate.hp <= 0 ||
        !candidate.rootGroup.visible
      ) {
        return null;
      }
      pos = candidate.rootGroup.position;
    } else {
      if (
        candidate.isDead ||
        candidate.hp <= 0 ||
        candidate.uid === this.uid ||
        candidate.team === this.team ||
        !candidate.mesh.visible
      ) {
        return null;
      }
      pos = candidate.mesh.position;
    }

    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;
    const dx = pos.x - myX;
    const dz = pos.z - myZ;

    // 플레이어 카메라 시야 사각형 밖이면 즉시 타겟 해제
    if (!isWithinBotCameraView(dx, dz)) {
      return null;
    }

    const dist = Math.hypot(dx, dz);
    const hasLos = this.hasClearLineOfSight(pos, dist, obstacles);
    return { target: candidate, position: pos, distance: dist, hasLos };
  }

  /**
   * [Phase 51 Requirement 1 & Phase 63 Requirement 2/4 — 타겟 포커싱 (Target Hysteresis)]:
   * 플레이어의 소속 팀(`playerMech.team`)이 Blue(기업)이든 Red(용병)이든 상대 진영(`this.team !== playerMech.team`)만 정확히 적대 타겟으로 인식합니다.
   */
  protected selectBestTargetPosition(
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    obstacles: readonly ObstacleEntity[]
  ): { position: THREE.Vector3; distance: number; hasLos: boolean } | null {
    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;

    // 1. 탐색: 플레이어 카메라와 동일한 쿼터뷰 시야 범위 내에서 가장 유리한/가까운 적 후보(`closestCandidate`) 검색
    let closestTarget: CoreMech | Enemy | null = null;
    let closestPos: THREE.Vector3 | null = null;
    let closestDist = Infinity;
    let closestScore = Infinity;
    let closestHasLos = false;

    if (
      this.team !== playerMech.team &&
      playerMech.hp > 0 &&
      playerMech.rootGroup.visible
    ) {
      const pPos = playerMech.rootGroup.position;
      const dx = pPos.x - myX;
      const dz = pPos.z - myZ;
      if (isWithinBotCameraView(dx, dz)) {
        const dist = Math.hypot(dx, dz);
        const hasLos = this.hasClearLineOfSight(pPos, dist, obstacles);
        const inWeaponRange = dist <= this.effectiveAttackRange;
        const score =
          hasLos && inWeaponRange
            ? dist * 0.35
            : hasLos
            ? dist * 0.6
            : dist * 0.95;
        closestTarget = playerMech;
        closestPos = pPos;
        closestDist = dist;
        closestScore = score;
        closestHasLos = hasLos;
      }
    }

    for (let i = 0; i < allBots.length; i++) {
      const other = allBots[i];
      if (other.isDead || other.uid === this.uid || other.team === this.team) {
        continue;
      }
      const oPos = other.mesh.position;
      const dx = oPos.x - myX;
      const dz = oPos.z - myZ;
      if (!isWithinBotCameraView(dx, dz)) continue;

      const dist = Math.hypot(dx, dz);
      const hasLos = this.hasClearLineOfSight(oPos, dist, obstacles);
      const inWeaponRange = dist <= this.effectiveAttackRange;
      const score =
        hasLos && inWeaponRange
          ? dist * 0.35
          : hasLos
          ? dist * 0.6
          : dist * 0.95;

      if (score < closestScore) {
        closestScore = score;
        closestDist = dist;
        closestTarget = other;
        closestPos = oPos;
        closestHasLos = hasLos;
      }
    }

    // 2. [Phase 51 Req 1] 기존 `currentTarget` 포커싱 유지 검증 (Target Hysteresis)
    if (this.currentTarget !== null) {
      const lockedEval = this.evaluateTargetCandidate(
        this.currentTarget,
        obstacles
      );

      // 기존 타겟이 살아있고, 시야(LOS) 및 사거리 내에 존재하는 경우:
      if (lockedEval && lockedEval.hasLos) {
        // 새로운 적이 현재 타겟보다 40% 이상 압도적으로 가까워졌는지(`closestDist < lockedEval.distance * 0.6`) 확인
        const isNewTargetOverwhelminglyCloser =
          closestTarget !== null &&
          closestTarget !== this.currentTarget &&
          closestHasLos &&
          closestDist < lockedEval.distance * 0.6;

        if (isNewTargetOverwhelminglyCloser && closestPos) {
          this.currentTarget = closestTarget;
          return {
            position: closestPos,
            distance: closestDist,
            hasLos: closestHasLos,
          };
        }

        // 그렇지 않다면 조준 핑퐁 없이 무조건 기존 `currentTarget`에 집중 사격(Focus Fire) 유지!
        return {
          position: lockedEval.position,
          distance: lockedEval.distance,
          hasLos: lockedEval.hasLos,
        };
      }

      // 기존 타겟이 사망했거나 장애물 뒤/사거리 밖으로 사라진 경우 락온 해제
      this.currentTarget = null;
    }

    // 3. 새 타겟 락온 할당
    if (!closestTarget || !closestPos) {
      this.currentTarget = null;
      return null;
    }

    this.currentTarget = closestTarget;
    return {
      position: closestPos,
      distance: closestDist,
      hasLos: closestHasLos,
    };
  }

  /**
   * [Phase 65 Requirement 2 — TDM 봇 3-Lane(상/중/하) 스폰 시 전술 분산 (`selectMultiLanePatrolWaypoint`)]:
   * - 모든 봇이 맵 중앙 `(0, 0)` 한 점으로 몰려서 엉키는 현상을 막기 위해,
   *   각 봇이 스폰될 때 3개의 주요 전술 루트(`TDM_MULTI_LANE_ZONES`: `TOP`, `MID`, `BOTTOM`) 중
   *   **현재 아군 인원이 가장 적은 루트(또는 무작위 루트)**를 자신의 1차 목표 지점으로 설정합니다.
   * - 선택된 루트 좌표가 장애물 내부와 겹치지 않도록 안전한 오픈 좌표를 보정합니다.
   */
  public selectMultiLanePatrolWaypoint(
    allBots: readonly Enemy[],
    obstacles: readonly ObstacleEntity[],
    forceDifferentLane = false
  ): void {
    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;
    const laneCount = TDM_MULTI_LANE_ZONES.length;

    // 3개의 전술 루트(TOP / MID / BOTTOM)별 아군 봇 배정 인원 계산 (인원이 적은 곳 우선 + 무작위 분산)
    let bestLaneIdx = (this.uid + this.currentWaypointIndex) % laneCount;
    let bestLaneScore = Infinity;

    for (let idx = 0; idx < laneCount; idx++) {
      if (forceDifferentLane && idx === this.currentLaneIndex) {
        continue;
      }
      const zone = TDM_MULTI_LANE_ZONES[idx];
      const distToZone = Math.hypot(zone.x - myX, zone.z - myZ);

      // 이미 바로 옆에 도착해 있는 루트(16m 이내)는 건너뛰고 다른 전술 루트로 순환
      if (distToZone < 16.0 && !forceDifferentLane) {
        continue;
      }

      let alliedCountInLane = 0;
      for (let b = 0; b < allBots.length; b++) {
        const ally = allBots[b];
        if (
          !(ally instanceof TdmBot) ||
          ally.isDead ||
          ally.uid === this.uid ||
          ally.team !== this.team
        ) {
          continue;
        }
        const dAllyPos = Math.hypot(
          ally.mesh.position.x - zone.x,
          ally.mesh.position.z - zone.z
        );
        const dAllyTarget = Math.hypot(
          ally.patrolPushTarget.x - zone.x,
          ally.patrolPushTarget.z - zone.z
        );
        if (
          ally.currentLaneIndex === idx ||
          dAllyPos < 26.0 ||
          (ally.hasPatrolPushTarget && dAllyTarget < 24.0)
        ) {
          alliedCountInLane++;
        }
      }

      // 인원이 적은 루트를 우선 배정하되, 랜덤 가중치를 더해 상/중/하 3개 루트로 고르게 분산
      const randomJitter = Math.random() * 1.45;
      const laneScore = alliedCountInLane * 2.2 + randomJitter;
      if (laneScore < bestLaneScore) {
        bestLaneScore = laneScore;
        bestLaneIdx = idx;
      }
    }

    this.currentLaneIndex = bestLaneIdx;
    const chosenZone = TDM_MULTI_LANE_ZONES[bestLaneIdx];

    // 선택된 전술 루트 주변에서 장애물과 겹치지 않는 깨끗한 좌표 탐색
    let targetX = chosenZone.x;
    let targetZ = chosenZone.z;
    for (let attempt = 0; attempt < 12; attempt++) {
      const spreadX =
        attempt === 0
          ? ((this.uid % 3) - 1) * 7.5
          : (Math.random() - 0.5) * 22.0;
      const spreadZ =
        attempt === 0
          ? (((this.uid + 1) % 3) - 1) * 7.5
          : (Math.random() - 0.5) * 22.0;
      const candX = THREE.MathUtils.clamp(chosenZone.x + spreadX, -108, 108);
      const candZ = THREE.MathUtils.clamp(chosenZone.z + spreadZ, -108, 108);

      _candidateCenter.set(candX, 1.2, candZ);
      _candidateSize.set(3.6, 2.4, 3.6);
      _candidateBox.setFromCenterAndSize(_candidateCenter, _candidateSize);

      let blocked = false;
      for (let o = 0; o < obstacles.length; o++) {
        if (_candidateBox.intersectsBox(obstacles[o].boundingBox)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        targetX = candX;
        targetZ = candZ;
        break;
      }
    }

    this.patrolPushTarget.set(targetX, 0, targetZ);
    this.hasPatrolPushTarget = true;
    this.patrolWaypointTimer = 16.0 + (this.uid % 4) * 2.5;
    this.currentWaypointIndex =
      (this.currentWaypointIndex + 1) % TDM_PATROL_WAYPOINTS.length;

    // Stuck 감지 앵커 초기화
    this.patrolStuckAnchorPos.set(myX, 0, myZ);
    this.hasPatrolStuckAnchor = true;
    this.patrolStuckCheckTimer = 0;
  }

  /**
   * [Phase 65 Requirement 2 — 유동적 타겟 변경 (Smart Roaming)]:
   * 자신이 배정받은 1차 루트(Top / Mid / Bottom)의 목표 지점에 도착했는데 시야 내에 적군이 없다면,
   * 그 자리에 멈춰 있지 않고 **현재 교전이 벌어지고 있는 다른 루트(적이 있는 곳)**로 즉시 타겟 좌표를 변경하여 합류합니다.
   */
  protected selectSmartRoamingCombatTarget(
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    obstacles: readonly ObstacleEntity[]
  ): void {
    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;
    const laneCount = TDM_MULTI_LANE_ZONES.length;

    // 1. 다른 전술 루트(TOP / MID / BOTTOM) 중 적군(또는 교전 중인 아군)이 가장 많이 분포한 격전 루트 탐색
    let bestCombatLaneIdx = -1;
    let highestCombatActivity = 0;
    let combatHotspotX = 0;
    let combatHotspotZ = 0;

    for (let idx = 0; idx < laneCount; idx++) {
      if (idx === this.currentLaneIndex) continue;
      const zone = TDM_MULTI_LANE_ZONES[idx];
      let activityScore = 0;
      let sumEnemyX = 0;
      let sumEnemyZ = 0;
      let enemyCountInLane = 0;

      // 플레이어가 적군 진영이고 해당 루트 인근에 살아있는 경우 가중치 부여
      if (
        this.team !== playerMech.team &&
        playerMech.hp > 0 &&
        playerMech.rootGroup.visible
      ) {
        const px = playerMech.rootGroup.position.x;
        const pz = playerMech.rootGroup.position.z;
        if (Math.hypot(px - zone.x, pz - zone.z) < 48.0) {
          activityScore += 3.5;
          sumEnemyX += px;
          sumEnemyZ += pz;
          enemyCountInLane++;
        }
      }

      for (let i = 0; i < allBots.length; i++) {
        const unit = allBots[i];
        if (unit.isDead || unit.uid === this.uid) continue;
        const ux = unit.mesh.position.x;
        const uz = unit.mesh.position.z;
        const dZone = Math.hypot(ux - zone.x, uz - zone.z);
        if (dZone < 48.0) {
          if (unit.team !== this.team) {
            // 적군이 존재하는 루트 최우선 가중치 (+교전 중이면 추가 가점)
            activityScore += unit.aiState === 'ATTACK' ? 3.5 : 2.5;
            sumEnemyX += ux;
            sumEnemyZ += uz;
            enemyCountInLane++;
          } else if (unit.aiState === 'ATTACK' || unit.aiState === 'CHASE') {
            // 아군이 교전 중인 루트 가중치
            activityScore += 1.8;
          }
        }
      }

      if (activityScore > highestCombatActivity) {
        highestCombatActivity = activityScore;
        bestCombatLaneIdx = idx;
        if (enemyCountInLane > 0) {
          combatHotspotX = sumEnemyX / enemyCountInLane;
          combatHotspotZ = sumEnemyZ / enemyCountInLane;
        } else {
          combatHotspotX = zone.x;
          combatHotspotZ = zone.z;
        }
      }
    }

    // 2. 만약 특정 루트 내에 적이 감지되었다면 해당 루트의 교전 좌표로 즉시 목표 변경
    if (bestCombatLaneIdx !== -1 && highestCombatActivity > 0) {
      this.currentLaneIndex = bestCombatLaneIdx;
      const spreadX = ((this.uid % 3) - 1) * 6.5;
      const spreadZ = (((this.uid + 1) % 3) - 1) * 6.5;
      const targetX = THREE.MathUtils.clamp(
        combatHotspotX + spreadX,
        -108,
        108
      );
      const targetZ = THREE.MathUtils.clamp(
        combatHotspotZ + spreadZ,
        -108,
        108
      );
      this.patrolPushTarget.set(targetX, 0, targetZ);
      this.hasPatrolPushTarget = true;
      this.patrolWaypointTimer = 14.0 + (this.uid % 4) * 2.0;
      this.patrolStuckAnchorPos.set(myX, 0, myZ);
      this.hasPatrolStuckAnchor = true;
      this.patrolStuckCheckTimer = 0;
      return;
    }

    // 3. 루트 반경 밖에 적군이 있다면 전장 내 가장 가까운 생존 적군 위치로 즉시 합류 (Smart Roaming)
    let nearestEnemyX = NaN;
    let nearestEnemyZ = NaN;
    let nearestEnemyDistSq = Infinity;

    if (
      this.team !== playerMech.team &&
      playerMech.hp > 0 &&
      playerMech.rootGroup.visible
    ) {
      const px = playerMech.rootGroup.position.x;
      const pz = playerMech.rootGroup.position.z;
      const dSq = (px - myX) * (px - myX) + (pz - myZ) * (pz - myZ);
      if (dSq < nearestEnemyDistSq) {
        nearestEnemyDistSq = dSq;
        nearestEnemyX = px;
        nearestEnemyZ = pz;
      }
    }

    for (let i = 0; i < allBots.length; i++) {
      const other = allBots[i];
      if (other.isDead || other.team === this.team) continue;
      const ox = other.mesh.position.x;
      const oz = other.mesh.position.z;
      const dSq = (ox - myX) * (ox - myX) + (oz - myZ) * (oz - myZ);
      if (dSq < nearestEnemyDistSq) {
        nearestEnemyDistSq = dSq;
        nearestEnemyX = ox;
        nearestEnemyZ = oz;
      }
    }

    if (!Number.isNaN(nearestEnemyX) && !Number.isNaN(nearestEnemyZ)) {
      const spreadX = ((this.uid % 3) - 1) * 6.0;
      const spreadZ = (((this.uid + 1) % 3) - 1) * 6.0;
      this.patrolPushTarget.set(
        THREE.MathUtils.clamp(nearestEnemyX + spreadX, -108, 108),
        0,
        THREE.MathUtils.clamp(nearestEnemyZ + spreadZ, -108, 108)
      );
      this.hasPatrolPushTarget = true;
      this.patrolWaypointTimer = 12.0 + (this.uid % 3) * 2.0;
      this.patrolStuckAnchorPos.set(myX, 0, myZ);
      this.hasPatrolStuckAnchor = true;
      this.patrolStuckCheckTimer = 0;
      return;
    }

    // 4. 생존 적군이 아직 스폰 대기 중이면 다른 3-Lane 루트로 즉시 순환
    this.selectMultiLanePatrolWaypoint(allBots, obstacles, true);
  }

  /**
   * [Phase 51 Requirement 3 — 본진 배회(Stuck) 방지 및 강제 탈출 로직 (`checkPatrolStuckAndForceEscape`)]:
   * - 봇이 순찰(`PATROL`) 중 `patrolStuckCheckInterval`(1.85초) 동안 `4.5m` 이상 전진하지 못했다면
   *   스폰 구조물이나 벽에 막혀 배회(Stuck) 중인 것으로 즉시 판정합니다.
   * - 현재 웨이포인트를 즉시 파기하고, 봇의 현재 위치에서 장애물이 없는 열린 방향(Clearance가 가장 긴 방향)에 위치한
   *   완전히 다른 교전 구역이나 맵 중앙 오픈 구역으로 목적지를 강제 재설정(Force Re-pathing)하여 본진에서 즉시 빠져나오게 합니다.
   */
  protected checkPatrolStuckAndForceEscape(
    dt: number,
    allBots: readonly Enemy[],
    obstacles: readonly ObstacleEntity[]
  ): void {
    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;

    if (!this.hasPatrolStuckAnchor) {
      this.patrolStuckAnchorPos.set(myX, 0, myZ);
      this.hasPatrolStuckAnchor = true;
      this.patrolStuckCheckTimer = 0;
      return;
    }

    this.patrolStuckCheckTimer += dt;
    if (this.patrolStuckCheckTimer < this.patrolStuckCheckInterval) {
      return;
    }

    const netDisplacement = Math.hypot(
      myX - this.patrolStuckAnchorPos.x,
      myZ - this.patrolStuckAnchorPos.z
    );
    this.patrolStuckAnchorPos.set(myX, 0, myZ);
    this.patrolStuckCheckTimer = 0;

    // 1.85초 동안 4.5m 이상 이동하지 못했다면 -> Stuck 판정 & 강제 탈출(Force Re-pathing) 발동!
    if (netDisplacement < 4.5) {
      this.hasPatrolPushTarget = false;
      this.pathfindCooldownTimer = 0;

      // 현재 위치에서 가장 시야(Clearance)가 뻥 뚫려 있는 다른 교전 구역(Multi-Lane Zone) 탐색
      let bestEscapeZoneIdx =
        (this.currentLaneIndex + 1 + (this.uid % 2)) %
        TDM_MULTI_LANE_ZONES.length;
      let maxClearance = -1;

      for (let i = 0; i < TDM_MULTI_LANE_ZONES.length; i++) {
        if (i === this.currentLaneIndex) continue;
        const zone = TDM_MULTI_LANE_ZONES[i];
        _avoidCandidateDir.set(zone.x - myX, 0, zone.z - myZ);
        if (_avoidCandidateDir.lengthSq() < 1.0) continue;
        _avoidCandidateDir.normalize();

        const clearance = this.probeDirectionClearance(
          myX,
          myZ,
          _avoidCandidateDir,
          28.0,
          1.05,
          obstacles
        );
        if (clearance > maxClearance) {
          maxClearance = clearance;
          bestEscapeZoneIdx = i;
        }
      }

      this.currentLaneIndex = bestEscapeZoneIdx;
      const escapeZone = TDM_MULTI_LANE_ZONES[bestEscapeZoneIdx];
      this.patrolPushTarget.set(escapeZone.x, 0, escapeZone.z);
      this.hasPatrolPushTarget = true;
      this.patrolWaypointTimer = 14.0 + Math.random() * 4.0;

      // 즉시 구조물을 돌아서 빠져나오도록 8 방향 중 가장 열린 탈출 벡터로 `evadeSteerDir` 설정
      let bestRayClearance = -1;
      for (let dirIdx = 0; dirIdx < 8; dirIdx++) {
        const angle = (dirIdx / 8) * Math.PI * 2;
        _avoidCandidateDir.set(Math.cos(angle), 0, Math.sin(angle));
        const rayClear = this.probeDirectionClearance(
          myX,
          myZ,
          _avoidCandidateDir,
          16.0,
          0.95,
          obstacles
        );
        // 탈출 구역 방향과의 내적 가중치 합산
        const toEscapeX = escapeZone.x - myX;
        const toEscapeZ = escapeZone.z - myZ;
        const toEscapeLen = Math.max(1.0, Math.hypot(toEscapeX, toEscapeZ));
        const alignDot =
          (_avoidCandidateDir.x * toEscapeX +
            _avoidCandidateDir.z * toEscapeZ) /
          toEscapeLen;
        const weightedClear = rayClear + alignDot * 5.0;

        if (rayClear > 4.0 && weightedClear > bestRayClearance) {
          bestRayClearance = weightedClear;
          this.evadeSteerDir.copy(_avoidCandidateDir);
        }
      }

      this.evadeStateTimer = 1.15;
      this.aiState = 'EVADE';
    }
  }

  protected updateBurnDotState(
    dt: number,
    particles: ParticlePoolManager
  ): void {
    if (!this.isOnFire) return;
    this.burnRemainingTime -= dt;
    const burnDmg = this.burnDamagePerSec * dt;
    this.hp = Math.max(0, this.hp - burnDmg);
    this.botMech.hp = this.hp;

    this.fireAuraMesh.rotation.y += dt * 6.0;
    this.fireAuraMat.opacity =
      0.35 + Math.sin(this.burnRemainingTime * 22) * 0.2;

    this.burnParticleTick += dt;
    if (this.burnParticleTick >= 0.18) {
      this.burnParticleTick = 0;
      particles.spawnMuzzleFlash(
        this.boundingSphere.center,
        _upDir,
        0xf97316,
        0.55
      );
    }

    if (this.burnRemainingTime <= 0) {
      this.isOnFire = false;
      this.burnRemainingTime = 0;
      this.burnDamagePerSec = 0;
      this.fireAuraMesh.visible = false;
    }
  }

  /**
   * [Phase 73 Requirement 1 & 2 — 전황 판단(수적 열세 인식·합류 좌표 계산·타겟 LOS·정비소 탐색) 주기 분산 (`evaluateTacticalSituation`)]:
   * - 매 프레임(60fps) 무거운 Raycast(LOS) 및 전장 전체 봇 순회를 수행하면 프레임 드랍이 발생하므로,
   *   이 메서드는 0.22s ~ 0.28s 간격(초당 약 3.5~4.5회)으로만 호출됩니다.
   * - 반경 `28m`(`BOT_TACTICAL_AWARENESS_RADIUS`) 내의 **주변 적군 수(`nearbyEnemies`)**와 **주변 아군 수(`nearbyAllies`, 본인 포함)**를 비교하여:
   *   1) 주변에 아군 없이 혼자 적 2기 이상(`nearbyAllies === 1 && nearbyEnemies >= 2`), 또는
   *   2) `nearbyEnemies >= nearbyAllies + 2` (적군이 아군보다 2기 이상 많을 때)
   *   불리한 상황(`this.isOutnumbered = true`)으로 판정하고, 가장 가까운 생존 아군(전장에 아군이 없으면 아군 본진 스폰 구역)을 합류/후퇴 좌표(`this.cachedRegroupPos`)로 설정합니다.
   * - 아군과 합류하여 수적 균형이 맞춰지거나(`nearbyAllies >= nearbyEnemies`) 적과의 거리가 충분히 멀어지면 `this.isOutnumbered = false`로 즉시 복귀합니다.
   */
  protected evaluateTacticalSituation(
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    enemyManager: EnemyManager,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;

    // 1. Target Acquisition & Raycast Line-of-Sight check (Zero-GC update into cachedTargetPos)
    const targetInfo = this.selectBestTargetPosition(
      playerMech,
      allBots,
      obstacles
    );
    if (targetInfo) {
      this.hasCachedTarget = true;
      this.cachedStructureTargetActive = false;
      this.cachedStructureRadiusOffset = 0;
      this.cachedTargetPos.copy(targetInfo.position);
      this.cachedTargetDist = targetInfo.distance;
      this.cachedTargetHasLos = targetInfo.hasLos;
    } else {
      // Fallback: check mode-specific enemy structures (Assault defense turrets / command base)
      const maxCombatRange = Math.min(
        _pvpBotViewCornerRadius,
        Math.max(
          getWeaponEffectiveRange(this.leftWeaponType),
          getWeaponEffectiveRange(this.rightWeaponType)
        )
      );
      const structureTarget =
        enemyManager.botObjectiveStrategy?.resolveStructureCombatTarget?.(
          this.team,
          myX,
          myZ,
          maxCombatRange,
          this.cachedTargetPos
        ) ?? null;

      if (structureTarget) {
        this.currentTarget = null;
        this.hasCachedTarget = true;
        this.cachedStructureTargetActive = true;
        const rawDist = Math.hypot(
          this.cachedTargetPos.x - myX,
          this.cachedTargetPos.z - myZ
        );
        this.cachedStructureRadiusOffset = Math.max(
          0,
          rawDist - structureTarget.distance
        );
        this.cachedTargetDist = structureTarget.distance;
        this.cachedTargetHasLos =
          structureTarget.distance <= 5.5 ||
          this.hasClearLineOfSight(
            this.cachedTargetPos,
            Math.max(1.0, structureTarget.distance),
            obstacles
          );
      } else {
        this.hasCachedTarget = false;
        this.cachedStructureTargetActive = false;
        this.cachedStructureRadiusOffset = 0;
        this.cachedTargetDist = Infinity;
        this.cachedTargetHasLos = false;
      }
    }

    // 2. Count nearbyAllies (including self = 1) and nearbyEnemies within 28.0m radius,
    //    AND battlefield-wide living allies/enemies (`aliveAllies` / `aliveEnemies`) for Phase 91 TDM tactical retreat.
    //    Also locate the nearest living ally and rear-most safe ally (closest to allied base) for regrouping/retreat.
    const baseX = this.team === 'blue' ? -92 : 92;
    const baseZ = this.team === 'blue' ? 92 : -92;

    let nearbyAllies = 1; // Includes self
    let nearbyEnemies = 0;
    let aliveAllies = 1; // Includes self
    let aliveEnemies = 0;
    let nearestAllyX = NaN;
    let nearestAllyZ = NaN;
    let nearestAllyScore = Infinity;
    let rearAllyX = NaN;
    let rearAllyZ = NaN;
    let bestRearBaseDistSq = Infinity;

    if (playerMech.hp > 0 && playerMech.rootGroup.visible) {
      const px = playerMech.rootGroup.position.x;
      const pz = playerMech.rootGroup.position.z;
      const dx = px - myX;
      const dz = pz - myZ;
      const distSq = dx * dx + dz * dz;

      if (playerMech.team === this.team) {
        aliveAllies++;
        if (distSq <= BOT_TACTICAL_AWARENESS_RADIUS_SQ) {
          nearbyAllies++;
        }
        if (distSq > 36.0) {
          // Prefer healthy allies that are outside immediate point-blank cluster (> 6m)
          const hpBonus =
            playerMech.hp / Math.max(1, playerMech.maxHp) > 0.4 ? 0.85 : 1.15;
          const score = distSq * hpBonus;
          if (score < nearestAllyScore) {
            nearestAllyScore = score;
            nearestAllyX = px;
            nearestAllyZ = pz;
          }
          const toBaseX = px - baseX;
          const toBaseZ = pz - baseZ;
          const baseDistSq = toBaseX * toBaseX + toBaseZ * toBaseZ;
          if (baseDistSq < bestRearBaseDistSq) {
            bestRearBaseDistSq = baseDistSq;
            rearAllyX = px;
            rearAllyZ = pz;
          }
        }
      } else {
        aliveEnemies++;
        if (distSq <= BOT_TACTICAL_AWARENESS_RADIUS_SQ) {
          nearbyEnemies++;
        }
      }
    }

    for (let i = 0; i < allBots.length; i++) {
      const unit = allBots[i];
      if (unit.isDead || unit.hp <= 0 || unit.uid === this.uid) continue;

      const ux = unit.mesh.position.x;
      const uz = unit.mesh.position.z;
      const dx = ux - myX;
      const dz = uz - myZ;
      const distSq = dx * dx + dz * dz;

      if (unit.team === this.team) {
        aliveAllies++;
        if (distSq <= BOT_TACTICAL_AWARENESS_RADIUS_SQ) {
          nearbyAllies++;
        }
        if (distSq > 36.0) {
          const hpRatio = unit.hp / Math.max(1, unit.maxHp);
          const hpBonus = hpRatio > 0.4 ? 0.85 : 1.25;
          const score = distSq * hpBonus;
          if (score < nearestAllyScore) {
            nearestAllyScore = score;
            nearestAllyX = ux;
            nearestAllyZ = uz;
          }
          const toBaseX = ux - baseX;
          const toBaseZ = uz - baseZ;
          const baseDistSq = toBaseX * toBaseX + toBaseZ * toBaseZ;
          if (baseDistSq < bestRearBaseDistSq) {
            bestRearBaseDistSq = baseDistSq;
            rearAllyX = ux;
            rearAllyZ = uz;
          }
        }
      } else {
        aliveEnemies++;
        if (distSq <= BOT_TACTICAL_AWARENESS_RADIUS_SQ) {
          nearbyEnemies++;
        }
      }
    }

    // 3. Evaluate Local Outnumbered Condition vs Return-to-Combat Condition
    const outnumberedNow =
      (nearbyAllies === 1 && nearbyEnemies >= 2) ||
      nearbyEnemies >= nearbyAllies + 2;

    if (outnumberedNow) {
      this.isOutnumbered = true;
      if (!Number.isNaN(nearestAllyX) && !Number.isNaN(nearestAllyZ)) {
        // Regroup toward the nearest living ally position
        this.cachedRegroupPos.set(nearestAllyX, 0, nearestAllyZ);
      } else {
        // Fallback if no other living ally is outside 6m: retreat toward allied home base corner
        this.cachedRegroupPos.set(baseX, 0, baseZ);
      }
    } else if (
      nearbyAllies >= nearbyEnemies ||
      nearbyEnemies <= 1 ||
      this.cachedTargetDist > BOT_TACTICAL_AWARENESS_RADIUS
    ) {
      // Return to normal combat / 3-Lane logic once numerical balance is restored or distance from enemies is safe
      this.isOutnumbered = false;
    }

    // 3-B. [Phase 91] TDM-Only Battlefield-Wide Numerical Disadvantage Tactical Retreat & Counter-Attack:
    // - Strictly gated to TDM (`gameMode === 'tdm' && pvpSubMode === 'tdm'`) so Domination capture/defense is untouched.
    // - Trigger: `aliveEnemies - aliveAllies >= 2` -> enter `TACTICAL_RETREAT` toward allied rear/base while firing defensively.
    // - Release: `aliveAllies >= aliveEnemies - 1` (within ±1 parity) -> immediately resume offensive engagement.
    const isTdmOnly =
      enemyManager.gameMode === 'tdm' && enemyManager.pvpSubMode === 'tdm';
    if (isTdmOnly) {
      if (!this.isTeamTacticalRetreat && aliveEnemies - aliveAllies >= 2) {
        this.isTeamTacticalRetreat = true;
      } else if (
        this.isTeamTacticalRetreat &&
        aliveAllies >= aliveEnemies - 1
      ) {
        this.isTeamTacticalRetreat = false;
      }
    } else {
      this.isTeamTacticalRetreat = false;
    }

    if (this.isTeamTacticalRetreat) {
      const spreadAngle = (this.uid % 6) * (Math.PI / 3);
      if (!Number.isNaN(rearAllyX) && !Number.isNaN(rearAllyZ)) {
        // Stage defensively between the rear-most living ally and allied home base with spacing
        this.cachedTeamRetreatPos.set(
          rearAllyX * 0.58 + baseX * 0.42 + Math.cos(spreadAngle) * 5.0,
          0,
          rearAllyZ * 0.58 + baseZ * 0.42 + Math.sin(spreadAngle) * 5.0
        );
      } else {
        // Sole/isolated survivor: pull back to allied base perimeter defensive staging zone
        this.cachedTeamRetreatPos.set(
          baseX + Math.cos(spreadAngle) * 10.0,
          0,
          baseZ + Math.sin(spreadAngle) * 10.0
        );
      }
    }

    // 4. Throttled lookup for nearest active Field Repair Station when HP <= 30%
    const isLowHp = this.hp <= this.maxHp * 0.3;
    if (
      isLowHp &&
      !this.botMech.isRepairing &&
      enemyManager.repairStationManager
    ) {
      this.cachedNearestRepairStation =
        enemyManager.repairStationManager.findNearestActiveStation(myX, myZ);
    } else {
      this.cachedNearestRepairStation = null;
    }

    // 5. [Phase 77-2 Requirement 2] Strategy Pattern AI Objective Delegation:
    //    Eliminates mode string comparisons inside TdmBot hot paths.
    //    - TDM: O(1) TdmObjectiveStrategy -> 3-Lane Smart Roaming
    //    - Domination: DominationObjectiveStrategy -> A/B/C distributed capture & post-lockdown B convergence
    const objectiveStrategy = enemyManager.botObjectiveStrategy;
    if (objectiveStrategy) {
      const objective = objectiveStrategy.resolveObjective(
        this.uid,
        this.team,
        myX,
        myZ,
        this.targetDominationZoneId,
        allBots,
        this.cachedDominationTargetPos
      );
      this.hasDominationObjective = objective.hasObjective;
      this.dominationObjectiveNeedsCapture = objective.prioritizeEntry;
      this.targetDominationZoneId = objective.zoneId;
    } else {
      this.hasDominationObjective = false;
      this.targetDominationZoneId = null;
      this.dominationObjectiveNeedsCapture = false;
    }
  }

  /**
   * [Phase 73 Requirement 2 — 60fps 프레임 간 타겟 위치/거리 경량 동기화 (`refreshCurrentTargetKinematics`)]:
   * Raycast 없이 현재 락온된 `currentTarget`의 실시간 이동 좌표만 O(1) 벡터 연산으로 갱신하여
   * 60fps 매 프레임 부드러운 상체 조준과 이동 보간을 유지합니다.
   */
  protected refreshCurrentTargetKinematics(): void {
    if (this.cachedStructureTargetActive && this.hasCachedTarget) {
      const dx = this.cachedTargetPos.x - this.mesh.position.x;
      const dz = this.cachedTargetPos.z - this.mesh.position.z;
      if (!isWithinBotCameraView(dx, dz)) {
        this.hasCachedTarget = false;
        this.cachedStructureTargetActive = false;
        this.cachedStructureRadiusOffset = 0;
        this.cachedTargetDist = Infinity;
        return;
      }
      this.cachedTargetDist = Math.max(
        0.5,
        Math.hypot(dx, dz) - this.cachedStructureRadiusOffset
      );
      return;
    }

    if (!this.currentTarget) {
      this.hasCachedTarget = false;
      return;
    }

    if (this.currentTarget instanceof CoreMech) {
      if (
        this.currentTarget.hp <= 0 ||
        !this.currentTarget.rootGroup.visible ||
        this.currentTarget.team === this.team
      ) {
        this.currentTarget = null;
        this.hasCachedTarget = false;
        return;
      }
      this.cachedTargetPos.copy(this.currentTarget.rootGroup.position);
    } else {
      if (
        this.currentTarget.isDead ||
        this.currentTarget.hp <= 0 ||
        !this.currentTarget.mesh.visible ||
        this.currentTarget.team === this.team
      ) {
        this.currentTarget = null;
        this.hasCachedTarget = false;
        return;
      }
      this.cachedTargetPos.copy(this.currentTarget.mesh.position);
    }

    const dx = this.cachedTargetPos.x - this.mesh.position.x;
    const dz = this.cachedTargetPos.z - this.mesh.position.z;
    if (!isWithinBotCameraView(dx, dz)) {
      this.currentTarget = null;
      this.hasCachedTarget = false;
      this.cachedTargetDist = Infinity;
      return;
    }
    this.cachedTargetDist = Math.hypot(dx, dz);
  }

  /**
   * [Phase 85 Requirement 3 & 4] Starts the high-altitude reverse-thruster drop-in sequence on this PvP Bot.
   */
  public startDropInSequence(
    delayOrWarningSec = 0,
    dropDurationSec = 0.72,
    startAltitude = 34.0,
    isRespawnWithWarning = false,
    grantInvincibilitySec = 0
  ): void {
    this.botMech.startDropInSequence(
      delayOrWarningSec,
      dropDurationSec,
      startAltitude,
      isRespawnWithWarning,
      grantInvincibilitySec
    );
    this.updateBoundingVolumes();
  }

  /**
   * [Phase 85 Requirement 2 & 3] Ticks drop-in landing and combat-ready stance during pre-match COUNTDOWN.
   */
  public updateCountdownReadyStance(
    dt: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;
    this.botMech.updateCountdownReadyStance(dt, particles, onCameraShake, false);
    this.updateBoundingVolumes();
  }

  public cancelDropInSequence(): void {
    this.botMech.cancelDropInSequence();
    this.updateBoundingVolumes();
  }

  /**
   * Aligns upper core and lower legs directly to `facingYaw` while keeping `rootGroup` at identity rotation.
   * Also primes aim smoothing forward along `facingYaw` so combat starts without rotation drift or snap.
   */
  public syncIntroFacingPose(facingYaw: number): void {
    this.mesh.rotation.set(0, 0, 0);
    this.botMech.coreGroup.rotation.set(0, facingYaw, 0);
    const legs = this.botMech.getLegs();
    legs.group.rotation.set(0, facingYaw, 0);
    legs.velocity.set(0, 0, 0);

    const fwdX = Math.sin(facingYaw);
    const fwdZ = Math.cos(facingYaw);
    this.smoothedMoveDir.set(0, 0, 0);
    this.smoothedAimPoint.set(
      this.mesh.position.x + fwdX * 20.0,
      0,
      this.mesh.position.z + fwdZ * 20.0
    );
    this.hasInitializedSmoothing = true;
    this.updateBoundingVolumes();
  }

  public update(
    dt: number,
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    enemyManager: EnemyManager,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;

    // Enforce rootGroup zero-rotation invariant so CoreMech upper/lower body quaternions align with world firing axes
    if (
      this.mesh.rotation.x !== 0 ||
      this.mesh.rotation.y !== 0 ||
      this.mesh.rotation.z !== 0
    ) {
      this.mesh.rotation.set(0, 0, 0);
    }

    this.currentObstacles = obstacles;
    this.currentPlayerMech = playerMech;
    this.currentAllBots = allBots;
    this.currentEnemyManager = enemyManager;
    this.currentCameraShake = onCameraShake;

    // [Phase 85 Requirement 3 & 4] Lock AI movement & firing while descending from high altitude
    if (this.botMech.isDropSequenceActive) {
      const stillAirborne = this.botMech.updateDropInAndLanding(
        dt,
        particles,
        onCameraShake,
        false
      );
      this.updateBoundingVolumes();
      if (stillAirborne) {
        return;
      }
    }

    // [Phase 72 Requirement 2] Synchronize TdmBot HP with underlying CoreMech continuous repair (HoT)
    this.hp = this.botMech.hp;
    this.maxHp = this.botMech.maxHp;

    // [Phase 73 Requirement 2] Throttled AI Tactical Decision Evaluation (runs every 0.22s ~ 0.28s)
    this.tacticalThinkTimer -= dt;
    if (this.tacticalThinkTimer <= 0) {
      this.tacticalThinkTimer = this.tacticalThinkInterval;
      this.evaluateTacticalSituation(
        playerMech,
        allBots,
        enemyManager,
        obstacles
      );
    } else {
      // Lightweight O(1) position refresh between tactical ticks for 60fps smooth tracking
      this.refreshCurrentTargetKinematics();
      if (
        this.cachedNearestRepairStation &&
        !this.cachedNearestRepairStation.isActive
      ) {
        this.cachedNearestRepairStation = null;
      }
    }

    _moveInputDir.set(0, 0, 0);
    let fireLeft = false;
    let fireRight = false;

    // [Phase 63 Requirement 4 & Phase 72 Requirement 3] Low HP Threshold (<= 30% of maxHp):
    const isLowHp = this.hp <= this.maxHp * 0.3;
    const nearestRepairStation =
      isLowHp && !this.botMech.isRepairing
        ? this.cachedNearestRepairStation
        : null;

    const targetDx = this.cachedTargetPos.x - this.mesh.position.x;
    const targetDz = this.cachedTargetPos.z - this.mesh.position.z;
    const targetInCameraView =
      this.hasCachedTarget && isWithinBotCameraView(targetDx, targetDz);

    if (targetInCameraView) {
      const targetPos = this.cachedTargetPos;
      const dist = this.cachedTargetDist;
      const hasLos = this.cachedTargetHasLos;

      _toTargetDir.set(targetDx, 0, targetDz);
      if (dist > 0.001) {
        _toTargetDir.divideScalar(dist);
      } else {
        _toTargetDir.set(0, 0, 1);
      }

      const maxLeftRange = Math.min(
        _pvpBotViewCornerRadius,
        getWeaponEffectiveRange(this.leftWeaponType)
      );
      const maxRightRange = Math.min(
        _pvpBotViewCornerRadius,
        getWeaponEffectiveRange(this.rightWeaponType)
      );
      const inLeftRange = dist <= maxLeftRange;
      const inRightRange = dist <= maxRightRange;

      this.strafeSwitchTimer += dt;
      this.strafeFlipCooldown -= dt;

      if (hasLos && (inLeftRange || inRightRange)) {
        // PRIORITY 1: COMBAT ATTACK STATE (Target-Focused Fire + Forward Pressure / Outnumbered Regroup / Low-HP Repair Dock)
        this.aiState = 'ATTACK';
        this.evadeStateTimer = 0;
        this.stuckAccumTimer = 0;
        this.pathfindCooldownTimer = 0;

        fireLeft = inLeftRange;
        fireRight = inRightRange;

        // Lock upper-body aim onto focused `currentTarget` with slight lead
        const aimLead = Math.sin(this.strafeSwitchTimer * 2.0 + this.uid) * 0.14;
        _aimTargetPoint.set(
          targetPos.x - _toTargetDir.z * aimLead,
          0,
          targetPos.z + _toTargetDir.x * aimLead
        );

        // Compute lateral strafe vector perpendicular to target line
        _strafeDir.set(
          -_toTargetDir.z * this.currentStrafeSign,
          0,
          _toTargetDir.x * this.currentStrafeSign
        );

        if (this.strafeFlipCooldown <= 0) {
          const lateralClear = this.probeDirectionClearance(
            this.mesh.position.x,
            this.mesh.position.z,
            _strafeDir,
            3.8,
            0.8,
            obstacles
          );
          if (lateralClear < 2.2 || Math.random() < 0.6) {
            this.currentStrafeSign *= -1;
            _strafeDir.set(
              -_toTargetDir.z * this.currentStrafeSign,
              0,
              _toTargetDir.x * this.currentStrafeSign
            );
            // [Phase 75 Requirement 3] Trigger short 0.85s~1.4s evasive burst dash on strafe direction change when ready
            if (this.burstDashCooldownTimer <= 0.35 && this.burstDashActiveTimer <= 0) {
              this.burstDashActiveTimer = 0.85 + (this.uid % 4) * 0.18;
            }
          }
          this.strafeFlipCooldown = 2.0 + (this.uid % 4) * 0.35;
        }

        if (isLowHp) {
          if (nearestRepairStation) {
            // [Phase 72 Requirement 3 — 저체력(<=30%) 시 가장 가까운 활성 정비소로 이동하며 교전 사격]:
            const toStX = nearestRepairStation.x - this.mesh.position.x;
            const toStZ = nearestRepairStation.z - this.mesh.position.z;
            const toStLen = Math.hypot(toStX, toStZ);
            if (toStLen > 0.001) {
              _moveInputDir.set(toStX / toStLen, 0, toStZ / toStLen);
            } else {
              _moveInputDir.copy(_toTargetDir).multiplyScalar(-1.0);
            }
          } else {
            // [Phase 63 Requirement 4 — 활성 정비소가 없을 경우 기존 뒷걸음질 카이팅 사격]:
            _moveInputDir
              .copy(_toTargetDir)
              .multiplyScalar(-1.0)
              .addScaledVector(_strafeDir, 0.24)
              .normalize();
          }
          this.applyObstacleAvoidanceAndWallSliding(
            dt,
            _moveInputDir,
            obstacles,
            arenaLimit
          );
        } else if (this.isTeamTacticalRetreat || this.isOutnumbered) {
          // [Phase 73 & Phase 91 — 수적 열세(전장 전체 2인 이상 열세 또는 국지 열세) 시 전술 후퇴 & 후퇴 견제 사격]:
          // 상체 조준(`_aimTargetPoint`)과 사격(`fireLeft`, `fireRight`)은 추격하는 적에게 유지하면서,
          // 하체 이동 벡터(`_moveInputDir`)는 아군 후방 본진/합류 지점으로 안전하게 후퇴합니다.
          if (this.isTeamTacticalRetreat) {
            this.aiState = 'TACTICAL_RETREAT';
          }
          const retreatTarget = this.isTeamTacticalRetreat
            ? this.cachedTeamRetreatPos
            : this.cachedRegroupPos;
          const toAllyX = retreatTarget.x - this.mesh.position.x;
          const toAllyZ = retreatTarget.z - this.mesh.position.z;
          const toAllyLen = Math.hypot(toAllyX, toAllyZ);

          if (toAllyLen > (this.isTeamTacticalRetreat ? 5.5 : 2.5)) {
            _regroupDir.set(toAllyX / toAllyLen, 0, toAllyZ / toAllyLen);
            // If the retreat vector points directly through the enemy pack, blend with backpedal + lateral strafe
            const intoEnemyDot = _regroupDir.dot(_toTargetDir);
            if (intoEnemyDot > 0.35) {
              _moveInputDir
                .copy(_toTargetDir)
                .multiplyScalar(-0.72)
                .addScaledVector(_strafeDir, 0.55)
                .addScaledVector(_regroupDir, 0.42)
                .normalize();
            } else {
              _moveInputDir
                .copy(_regroupDir)
                .multiplyScalar(0.86)
                .addScaledVector(_strafeDir, 0.22)
                .normalize();
            }
          } else {
            // Already near safe rear regroup zone: maintain defensive backpedal/lateral spacing while firing
            _moveInputDir
              .copy(_toTargetDir)
              .multiplyScalar(dist < 26.0 ? -0.85 : -0.25)
              .addScaledVector(_strafeDir, 0.48)
              .normalize();
          }

          this.applyObstacleAvoidanceAndWallSliding(
            dt,
            _moveInputDir,
            obstacles,
            arenaLimit
          );
        } else {
          // Weapon-calibrated combat spacing dynamically clamped inside live camera bounds
          // so long-range bots never backpedal out of their own viewport and oscillate.
          const minViewHalfSpan = Math.min(_pvpBotViewHalfW, _pvpBotViewHalfV);
          const safeStandOffMax = Math.max(12.0, minViewHalfSpan - 1.5);
          const effMaxDist = Math.min(this.preferredMaxDistance, safeStandOffMax);
          const effStopDist = Math.min(
            this.preferredStopDistance,
            Math.max(10.0, effMaxDist - 2.0)
          );
          const effMinDist = Math.min(
            this.preferredMinDistance,
            Math.max(8.0, effStopDist - 2.5)
          );

          let radialFactor = 0;
          let strafeWeight = 0.68;
          if (dist > effMaxDist) {
            radialFactor = this.hasFlamethrower ? 0.92 : 0.78;
            strafeWeight = this.hasFlamethrower ? 0.42 : 0.58;
          } else if (dist < effMinDist) {
            radialFactor = -0.68;
            strafeWeight = 0.68;
          } else {
            radialFactor = THREE.MathUtils.clamp(
              (dist - effStopDist) * 0.08,
              -0.32,
              0.35
            );
            strafeWeight = 0.82;
          }

          _moveInputDir
            .copy(_strafeDir)
            .multiplyScalar(strafeWeight)
            .addScaledVector(_toTargetDir, radialFactor);

          // [Phase 77 Req 6] In Domination, bias combat positioning toward stepping inside/holding the target capture ring
          if (this.hasDominationObjective && this.dominationObjectiveNeedsCapture) {
            const toZoneX = this.cachedDominationTargetPos.x - this.mesh.position.x;
            const toZoneZ = this.cachedDominationTargetPos.z - this.mesh.position.z;
            const toZoneDist = Math.hypot(toZoneX, toZoneZ);
            if (toZoneDist > 3.5 && toZoneDist < 34.0) {
              _moveInputDir.x += (toZoneX / toZoneDist) * 0.72;
              _moveInputDir.z += (toZoneZ / toZoneDist) * 0.72;
            }
          }

          if (_moveInputDir.lengthSq() > 0.0001) {
            _moveInputDir.normalize();
          }
          this.applyObstacleAvoidanceAndWallSliding(
            dt,
            _moveInputDir,
            obstacles,
            arenaLimit
          );
        }
      } else {
        // PRIORITY 2: CHASE / OUTNUMBERED REGROUP / LOW-HP REPAIR STATION RETREAT STATE
        this.aiState = 'CHASE';
        _aimTargetPoint.copy(targetPos);

        if (isLowHp && nearestRepairStation) {
          // [Phase 72 Requirement 3] Navigate directly toward the nearest active Field Repair Station
          if (hasLos) {
            fireLeft = dist <= maxLeftRange;
            fireRight = dist <= maxRightRange;
          } else {
            _aimTargetPoint.set(
              nearestRepairStation.x,
              0,
              nearestRepairStation.z
            );
          }
          const toStX = nearestRepairStation.x - this.mesh.position.x;
          const toStZ = nearestRepairStation.z - this.mesh.position.z;
          const toStLen = Math.hypot(toStX, toStZ);
          if (toStLen > 0.001) {
            _moveInputDir.set(toStX / toStLen, 0, toStZ / toStLen);
          } else {
            _moveInputDir.copy(_toTargetDir).multiplyScalar(-1.0);
          }
        } else if (isLowHp && hasLos) {
          // Low HP (<= 30%) while in line-of-sight and no active station: backpedal away while keeping aim on target
          fireLeft = dist <= maxLeftRange;
          fireRight = dist <= maxRightRange;
          _moveInputDir.copy(_toTargetDir).multiplyScalar(-1.0);
        } else if (this.isTeamTacticalRetreat || this.isOutnumbered) {
          // [Phase 73 & Phase 91 — 수적 열세 시 무모한 단독 추격 중단 & 아군 후방 본진/합류 지점으로 전술 후퇴 + 견제 사격]:
          if (this.isTeamTacticalRetreat) {
            this.aiState = 'TACTICAL_RETREAT';
          }
          if (hasLos) {
            fireLeft = dist <= maxLeftRange;
            fireRight = dist <= maxRightRange;
          }
          const retreatTarget = this.isTeamTacticalRetreat
            ? this.cachedTeamRetreatPos
            : this.cachedRegroupPos;
          const toAllyX = retreatTarget.x - this.mesh.position.x;
          const toAllyZ = retreatTarget.z - this.mesh.position.z;
          const toAllyLen = Math.hypot(toAllyX, toAllyZ);
          if (toAllyLen > (this.isTeamTacticalRetreat ? 5.5 : 2.5)) {
            _regroupDir.set(toAllyX / toAllyLen, 0, toAllyZ / toAllyLen);
            const intoEnemyDot = _regroupDir.dot(_toTargetDir);
            if (intoEnemyDot > 0.4) {
              _strafeDir.set(
                -_toTargetDir.z * this.currentStrafeSign,
                0,
                _toTargetDir.x * this.currentStrafeSign
              );
              _moveInputDir
                .copy(_toTargetDir)
                .multiplyScalar(-0.7)
                .addScaledVector(_strafeDir, 0.5)
                .addScaledVector(_regroupDir, 0.4)
                .normalize();
            } else {
              _moveInputDir.copy(_regroupDir);
            }
          } else {
            _moveInputDir.copy(_toTargetDir).multiplyScalar(-1.0);
          }
        } else if (
          this.hasDominationObjective &&
          this.dominationObjectiveNeedsCapture
        ) {
          // [Phase 77 Req 6] Prioritize advancing onto the assigned Domination capture point while engaging targets along the way
          const toZoneX = this.cachedDominationTargetPos.x - this.mesh.position.x;
          const toZoneZ = this.cachedDominationTargetPos.z - this.mesh.position.z;
          const toZoneDist = Math.hypot(toZoneX, toZoneZ);
          if (toZoneDist > 2.5) {
            _moveInputDir
              .set(toZoneX / toZoneDist, 0, toZoneZ / toZoneDist)
              .multiplyScalar(0.75)
              .addScaledVector(_toTargetDir, 0.35)
              .normalize();
          } else {
            _moveInputDir.copy(_toTargetDir);
          }
        } else {
          // Directly advance toward the target with overwhelming forward weight
          _moveInputDir.copy(_toTargetDir);
        }

        this.applyObstacleAvoidanceAndWallSliding(
          dt,
          _moveInputDir,
          obstacles,
          arenaLimit
        );
      }
    } else {
      // =======================================================================
      // [Phase 65 Requirement 2 & Phase 72/73 — TDM 봇 3-Lane 전술 분산 + 저체력 정비소 / 수적 열세 아군 합류]:
      // 1. 체력이 30% 이하(`isLowHp`)이고 활성화된 정비소(`nearestRepairStation`)가 존재하면 최우선으로 해당 정비소 좌표로 이동합니다.
      // 2. 수적 열세(`this.isOutnumbered`)로 판정된 경우 가장 가까운 생존 아군(또는 아군 본진) 좌표로 합류 이동합니다.
      // 3. 평상시에는 3개의 전술 루트(TOP / MID / BOTTOM) 중 인원이 적은 곳을 1차 목표 지점으로 설정하고 이동하며,
      //    도착 시 적이 없으면 교전이 벌어지고 있는 다른 루트로 즉시 타겟 좌표를 변경(Smart Roaming)합니다.
      // =======================================================================
      this.aiState = 'PATROL';
      const myX = this.mesh.position.x;
      const myZ = this.mesh.position.z;

      if (this.hasDominationObjective) {
        // [Phase 77 Req 6] Domination Patrol: March directly to assigned Control Point (A/B/C or B during Lockdown)
        // and hold inside the 8.5m capture ring until captured
        this.patrolPushTarget.copy(this.cachedDominationTargetPos);
        this.hasPatrolPushTarget = true;

        const rushTargetX = nearestRepairStation
          ? nearestRepairStation.x
          : this.isOutnumbered
          ? this.cachedRegroupPos.x
          : this.cachedDominationTargetPos.x;
        const rushTargetZ = nearestRepairStation
          ? nearestRepairStation.z
          : this.isOutnumbered
          ? this.cachedRegroupPos.z
          : this.cachedDominationTargetPos.z;
        const toRushX = rushTargetX - myX;
        const toRushZ = rushTargetZ - myZ;
        const toRushDist = Math.hypot(toRushX, toRushZ);

        if (toRushDist > 1.8) {
          this.checkPatrolStuckAndForceEscape(dt, allBots, obstacles);
          _toTargetDir.set(toRushX / toRushDist, 0, toRushZ / toRushDist);
          _moveInputDir.copy(_toTargetDir);
          this.applyObstacleAvoidanceAndWallSliding(
            dt,
            _moveInputDir,
            obstacles,
            arenaLimit
          );
          _aimTargetPoint.set(rushTargetX, 0, rushTargetZ);
        } else {
          // Already inside the capture ring: hold ground and scan toward opposing spawn
          _moveInputDir.set(0, 0, 0);
          const scanX = this.team === 'blue' ? 92 : -92;
          const scanZ = this.team === 'blue' ? -92 : 92;
          _aimTargetPoint.set(scanX, 0, scanZ);
        }
      } else {
        if (!this.hasPatrolPushTarget) {
          this.selectMultiLanePatrolWaypoint(allBots, obstacles, false);
        }

        this.patrolWaypointTimer -= dt;
        const distToObjective = Math.hypot(
          this.patrolPushTarget.x - myX,
          this.patrolPushTarget.z - myZ
        );

        if (distToObjective <= 15.5 || this.patrolWaypointTimer <= 0) {
          this.selectSmartRoamingCombatTarget(playerMech, allBots, obstacles);
        }

        this.checkPatrolStuckAndForceEscape(dt, allBots, obstacles);

        if (this.isTeamTacticalRetreat && !nearestRepairStation) {
          this.aiState = 'TACTICAL_RETREAT';
        }

        const rushTargetX = nearestRepairStation
          ? nearestRepairStation.x
          : this.isTeamTacticalRetreat
          ? this.cachedTeamRetreatPos.x
          : this.isOutnumbered
          ? this.cachedRegroupPos.x
          : this.patrolPushTarget.x;
        const rushTargetZ = nearestRepairStation
          ? nearestRepairStation.z
          : this.isTeamTacticalRetreat
          ? this.cachedTeamRetreatPos.z
          : this.isOutnumbered
          ? this.cachedRegroupPos.z
          : this.patrolPushTarget.z;
        const toRushX = rushTargetX - myX;
        const toRushZ = rushTargetZ - myZ;
        const toRushDist = Math.hypot(toRushX, toRushZ);

        if (this.isTeamTacticalRetreat && !nearestRepairStation && toRushDist <= 5.5) {
          // Arrived at allied rear staging zone: hold defensive overwatch facing enemy approach until team regroups
          _moveInputDir.set(0, 0, 0);
          const watchX = this.team === 'blue' ? 40 : -40;
          const watchZ = this.team === 'blue' ? -40 : 40;
          _aimTargetPoint.set(watchX, 0, watchZ);
        } else {
          if (toRushDist > 0.5) {
            _toTargetDir.set(toRushX / toRushDist, 0, toRushZ / toRushDist);
            _moveInputDir.copy(_toTargetDir);
            this.applyObstacleAvoidanceAndWallSliding(
              dt,
              _moveInputDir,
              obstacles,
              arenaLimit
            );
          }

          _aimTargetPoint.set(rushTargetX, 0, rushTargetZ);
        }
      }
    }

    // Apply mode-specific steering avoidance (e.g., Power Plant core +1.6m margin in Assault)
    if (_moveInputDir.lengthSq() > 0.0001) {
      enemyManager.botObjectiveStrategy?.applyModeAvoidance?.(
        this.mesh.position.x,
        this.mesh.position.z,
        _moveInputDir
      );
    }

    // [Phase 75 Requirement 2] Strictly normalize final combined movement vector (forward/retreat + strafe + obstacle avoidance)
    // so opposing vector components never cancel out or diminish actual movement/booster velocity.
    _moveInputDir.y = 0;
    const rawMoveLenSq = _moveInputDir.lengthSq();
    if (rawMoveLenSq > 0.0001) {
      _moveInputDir.multiplyScalar(1.0 / Math.sqrt(rawMoveLenSq));
      // When patrolling/moving without an active combat target, orient upper body along actual travel heading
      if (!targetInCameraView) {
        _aimTargetPoint.set(
          this.mesh.position.x + _moveInputDir.x * 18.0,
          0,
          this.mesh.position.z + _moveInputDir.z * 18.0
        );
      }
    } else {
      _moveInputDir.set(0, 0, 0);
    }

    // Smoothly interpolate movement vector and aim point with snappy responsiveness
    if (!this.hasInitializedSmoothing) {
      this.smoothedMoveDir.copy(_moveInputDir);
      this.smoothedAimPoint.copy(_aimTargetPoint);
      this.hasInitializedSmoothing = true;
    } else {
      if (rawMoveLenSq > 0.0001) {
        // Snap faster if reversing direction (e.g., evasive strafe flip) so lerp never stalls near zero length
        const dotAlign =
          this.smoothedMoveDir.x * _moveInputDir.x +
          this.smoothedMoveDir.z * _moveInputDir.z;
        const moveLerpAlpha = Math.min(
          1.0,
          dt * (dotAlign < -0.15 ? 24.0 : 14.0)
        );
        this.smoothedMoveDir.lerp(_moveInputDir, moveLerpAlpha);
        this.smoothedMoveDir.y = 0;
        if (this.smoothedMoveDir.lengthSq() > 0.0001) {
          this.smoothedMoveDir.normalize();
        } else {
          this.smoothedMoveDir.copy(_moveInputDir);
        }
      } else {
        this.smoothedMoveDir.set(0, 0, 0);
      }

      const aimLerpAlpha = Math.min(1.0, dt * 14.0);
      this.smoothedAimPoint.lerp(_aimTargetPoint, aimLerpAlpha);
    }

    // [Phase 75 Requirement 2 & 3] Tactical Thruster Booster Operation & Burst-Dash State Machine:
    // - Automatically shut off booster when thruster gauge drops to <= 25% (`thrusterRatio <= 0.25`) to recover before overheat.
    // - Only ignite booster in 3 clear tactical situations:
    //   1) Emergency Retreat / Field Repair Station Navigation / Outnumbered Regroup
    //   2) Battlefield Join & Long-Range Gap Closing (outside effective firing range)
    //   3) Combat Evasive Burst Dash (0.85s ~ 1.45s short burst followed by cooldown pause)
    let useThruster = false;
    const maxT = Math.max(1, this.botMech.maxThruster);
    const thrusterRatio = this.botMech.thrusterGauge / maxT;
    const isMoving = this.smoothedMoveDir.lengthSq() > 0.01;
    const currentState = this.aiState as BotAIState;

    if (
      this.botMech.thrusterOverheated ||
      !isMoving ||
      thrusterRatio <= 0.25
    ) {
      // Shut off booster before overheating (<= 25% gauge) or when stationary/overheated
      useThruster = false;
      this.burstDashActiveTimer = 0;
    } else {
      const isEmergencyOrRegroup =
        isLowHp ||
        nearestRepairStation !== null ||
        this.isOutnumbered ||
        this.isTeamTacticalRetreat;

      if (isEmergencyOrRegroup) {
        // 1. 긴급 후퇴 / 정비소 이동 / 수적 열세 아군 합류·전술 후퇴 시
        useThruster = true;
      } else if (currentState === 'CHASE') {
        // 2-A. 전장 합류 및 사거리 밖 타겟과의 거리 좁히기 시 (화염방사기 등 근접 무장은 선호 사거리까지 적극 부스터 돌입)
        if (this.cachedTargetDist > this.preferredMaxDistance) {
          useThruster = true;
        }
      } else if (currentState === 'PATROL') {
        // 2-B. 전장 합류 기동 (목표 전술 구역과 거리가 멀고 스러스터 여유가 충분할 때만 점화)
        const distToLaneSq =
          (this.patrolPushTarget.x - this.mesh.position.x) *
            (this.patrolPushTarget.x - this.mesh.position.x) +
          (this.patrolPushTarget.z - this.mesh.position.z) *
            (this.patrolPushTarget.z - this.mesh.position.z);
        if (distToLaneSq > 26.0 * 26.0 && thrusterRatio >= 0.45) {
          useThruster = true;
        }
      } else if (currentState === 'ATTACK') {
        // [Phase 98 Req 4] Flamethrower units actively boost-close when engaging beyond close-quarters range (> 20m)
        if (
          this.hasFlamethrower &&
          this.cachedTargetDist > this.preferredMaxDistance &&
          thrusterRatio >= 0.35
        ) {
          useThruster = true;
        } else if (this.burstDashActiveTimer > 0) {
          // 3. 교전 중 순간 회피 (Burst Dash: 0.85초~1.45초 짧게 대시 후 쿨다운 휴지기)
          this.burstDashActiveTimer -= dt;
          useThruster = true;
          if (this.burstDashActiveTimer <= 0) {
            this.burstDashActiveTimer = 0;
            this.burstDashCooldownTimer = 1.65 + (this.uid % 4) * 0.28;
          }
        } else {
          this.burstDashCooldownTimer -= dt;
          if (this.burstDashCooldownTimer <= 0 && thrusterRatio >= 0.4) {
            this.burstDashActiveTimer = 0.85 + (this.uid % 4) * 0.18;
            useThruster = true;
          }
        }
      }
    }

    // Apply external knockback impulse to bot legs velocity
    const botLegs = this.botMech.getLegs();
    botLegs.velocity.x += this.knockbackVel.x * dt * 10;
    botLegs.velocity.z += this.knockbackVel.z * dt * 10;
    this.knockbackVel.multiplyScalar(Math.exp(-10 * dt));

    // Update underlying CoreMech using the movement direction, aim target point, and `useThruster`
    this.botMech.update(
      dt,
      this.smoothedMoveDir,
      this.smoothedAimPoint,
      fireLeft,
      fireRight,
      arenaLimit,
      obstacles,
      useThruster,
      particles
    );

    // Synchronize TdmBot HP with underlying CoreMech after update
    this.hp = this.botMech.hp;
    this.maxHp = this.botMech.maxHp;

    // Process OnFire DoT state
    this.updateBurnDotState(dt, particles);
    this.updateBoundingVolumes();
  }

  public dispose(): void {
    // [Phase 45 Requirement 1 & Phase 73 Requirement 2] Recursively traverse and dispose child geometries & materials (preserving shared geometries)
    disposeObject3D(this.mesh, _sharedEnemyGeometries);
    this.botMech.dispose();
    this.fireAuraMat.dispose();
  }
}

export type SurvivalEnemyRole = 'melee' | 'ranged' | 'artillery' | 'boss';
export type WaveState = 'WAVE_PLAYING' | 'WAVE_CLEAR_WAIT';

const _toPlayerDir = new THREE.Vector3();
const _survivalKiteBackDir = new THREE.Vector3();
const _survivalChargeDir = new THREE.Vector3();
const _softRepelVec = new THREE.Vector3();
const _survivalStepVel = new THREE.Vector3();
const _sniperMuzzleWorld = new THREE.Vector3();
const _sniperLocalMuzzle = new THREE.Vector3();
const _sniperShotDir = new THREE.Vector3();
const _sniperBeamEnd = new THREE.Vector3();
const _sniperRayOrigin = new THREE.Vector3();
const _sniperHitPt = new THREE.Vector3();
const _meleeHitPos = new THREE.Vector3();
const _mortarOriginWorld = new THREE.Vector3();
const _barrageShotDir = new THREE.Vector3();
const _customBboxCenter = new THREE.Vector3();
const _customBboxSize = new THREE.Vector3();
const _leapCandidateDir = new THREE.Vector3();
const _leapProbeCenter = new THREE.Vector3();
const _leapProbeSize = new THREE.Vector3();
const _leapProbeBox = new THREE.Box3();
const _hoverExhaustPos = new THREE.Vector3();
const _podLaunchWorld = new THREE.Vector3();

/**
 * [Phase 66 Requirement 2 & Phase 71 Requirement 3] Base Projectile Template for Artillery Multi-Missile Carpet Bombardment.
 * - Damage: `40` per missile (5-missile salvo deals up to 200 carpet-bombardment damage if not evaded).
 */
const _artilleryBarrageMissileSpec: ProjectileSpec = {
  speed: 38.0,
  damage: 40,
  maxLifetime: 1.2,
  radius: 0.34,
  length: 2.1,
  color: 0xfef08a,
  emissiveColor: 0xf97316,
  spreadAngleRad: 0,
  penetrating: false,
  ignoresObstacles: true,
  isExplosive: true,
  splashRadius: 6.4,
  hasMissileTrail: true,
};

/**
 * [Phase 55 Requirement 3 — 서바이벌 몹 장애물 우회(Steering) 민감도 대폭 하향]:
 * 허공에서 우왕좌왕하지 않도록 서바이벌 몹의 전방 장애물 감지 거리를 충돌 직전 수준(`1.45m`)으로 극단적으로 짧게 고정합니다.
 */
export const SURVIVAL_WALL_SLIDE_PROBE_DIST = 1.45;

// Shared Low-Poly Unit Laser Cylinder along +Z (0..1) for Survival Sniper Laser Pointer Sight (6 segments)
const _sharedSniperLaserGeo = (() => {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, false);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, 0.5);
  return geo;
})();

// [Phase 85] Shared Downward Reverse-Thruster Flame Cones for Survival Mobs & Boss Drop-In
const _sharedMobDropOuterConeGeo = (() => {
  const geo = new THREE.ConeGeometry(0.34, 2.1, 6);
  geo.rotateX(Math.PI);
  geo.translate(0, -1.05, 0);
  return geo;
})();
const _sharedMobDropInnerConeGeo = (() => {
  const geo = new THREE.ConeGeometry(0.19, 1.45, 6);
  geo.rotateX(Math.PI);
  geo.translate(0, -0.72, 0);
  return geo;
})();
const _sharedMobDropOuterMat = new THREE.MeshBasicMaterial({
  color: 0xff3b1d,
  transparent: true,
  opacity: 0.85,
  depthWrite: false,
});
const _sharedMobDropInnerMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a,
  transparent: true,
  opacity: 0.96,
  depthWrite: false,
});

const _sharedEnemyGeometries = new Set<THREE.BufferGeometry>([
  _sharedSniperLaserGeo,
  _sharedFireAuraGeo,
  _sharedMobDropOuterConeGeo,
  _sharedMobDropInnerConeGeo,
]);

/**
 * [Phase 71, Phase 81, Phase 82 & Phase 96 Req 3] Survival Mode Role Base HP, Normalized Scale & Speed Table:
 * - Melee ('melee' -> `MeleeEnemy` / STRIKE-UNIT): 480 HP, 1.25 scale, Phase 91 walk + booster dash, 15x2 dual-blade combo
 * - Ranged ('ranged' -> `SniperEnemy` / SNIPER-UNIT): 315 HP, 1.38 scale, 15.5 m/s speed, 60x2 alternating twin sniper + 3-stage mechanical booster leap
 * - Artillery ('artillery' -> `ArtilleryEnemy` / SIEGE-ARTILLERY): 3100 HP, 1.72 scale, 5.5 m/s walk / 9.0 m/s hover, Phase 93-94 8-shell vertical launch/plunge barrage
 * - Boss ('boss' -> `AnnihilatorBoss` / ANNIHILATOR): 10000 base HP (scales via round(baseHp * (1 + (playerCount - 1) * 0.65)))
 */
export const SURVIVAL_ROLE_CONFIG: Record<
  SurvivalEnemyRole,
  { baseHp: number; visualScale: number; speedScale: number; chargeSpeed: number }
> = {
  melee: {
    baseHp: 480,
    visualScale: 1.25,
    speedScale: 1.5,
    chargeSpeed: 19.5,
  },
  ranged: {
    baseHp: 315,
    visualScale: 1.38,
    speedScale: 1.17,
    chargeSpeed: 15.5,
  },
  artillery: {
    baseHp: 3100,
    visualScale: 1.72,
    speedScale: 0.38,
    chargeSpeed: 5.5,
  },
  boss: {
    baseHp: 10000,
    visualScale: 2.05,
    speedScale: 0.48,
    chargeSpeed: 6.5,
  },
};

/**
 * [Phase 66 Requirement 1 — PVE(서바이벌) 전용 독립 AI 베이스 클래스 (`SurvivalEnemy`)]:
 * - **`TdmBot`과 100% 아키텍처 분리**:
 *   `TdmBot`을 상속하지 않으며, TDM 전용 `CoreMech`, 양팔 무기, 3-Lane 분산, 진영, 페이크 닉네임 로직을 일체 포함하지 않습니다.
 * - 오직 서바이벌 웨이브의 3가지 기믹(근접 쇄도, 저격 및 후퇴 카이팅, 포격형 다발 미사일 융단폭격)과
 *   플레이어 일점사 타겟팅(`resolvePrimaryPlayerTarget`)에만 100% 집중하는 순수 PVE 엔티티입니다.
 */
export class SurvivalEnemy {
  public readonly uid: number;
  /** [Phase 99] Network entity identifier & control ownership (`'ai'` by default; `AnnihilatorBoss` uses `boss_<uid>`) */
  public readonly netId: string;
  public controlType: EntityControlType = 'ai';
  public readonly team: TeamId = 'red';
  public readonly callsign: string;
  public lastAttackerName = 'Vanguard_YOU';
  public readonly survivalRole: SurvivalEnemyRole;
  public readonly visualScale: number;
  public readonly chargeSpeed: number;
  public readonly mesh: THREE.Group;
  public readonly xrayMaterial: THREE.MeshBasicMaterial;
  protected readonly xrayMeshes: THREE.Mesh[] = [];
  protected isXRayVisible = false;
  public readonly velocity = new THREE.Vector3();

  public aiState: BotAIState = 'CHASE';
  public maxHp: number;
  public hp: number;
  public isDead = false;
  /** [Phase 88] True while boss has departed vertically into high-altitude aerial mode (untargetable & skips ground collisions) */
  public isAirborneUntargetable = false;

  /** Bounding volumes updated each frame from custom hitbox dimensions & `visualScale` */
  public readonly boundingBox = new THREE.Box3();
  public readonly boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.35);

  /** OnFire DoT (Damage over Time) state triggered by Flamethrower */
  public isOnFire = false;
  public burnRemainingTime = 0;
  public burnDamagePerSec = 0;
  protected burnParticleTick = 0;
  protected readonly fireAuraMat: THREE.MeshBasicMaterial;
  protected readonly fireAuraMesh: THREE.Mesh;
  protected readonly fireAuraGeo: THREE.CylinderGeometry;

  protected readonly knockbackVel = new THREE.Vector3();
  protected readonly bulletPool: BulletPoolManager;
  protected readonly particles: ParticlePoolManager;

  protected customHitboxRadius = 1.1;
  protected customHitboxHeight = 2.2;
  protected customHitboxHeightMultiplier = 1.0;
  /** [Phase 81] Explicit world-space hitbox dimensions (decoupled from visualScale for guaranteed weapon hit registration) */
  protected worldHitRadius = 0;
  protected worldHitHeight = 0;
  protected hitFlashTimer = 0;
  protected readonly customEmissiveMaterials: THREE.MeshStandardMaterial[] = [];
  protected readonly customBaseEmissiveHex: number[] = [];

  /** [Phase 85] Downward Reverse-Thruster Flame Group & Orbital Drop-In State Machine */
  protected readonly dropThrusterGroup = new THREE.Group();
  protected readonly dropThrusterNozzles: THREE.Group[] = [];
  public isDropSequenceActive = false;
  public dropPhase: 'IDLE' | 'WARNING' | 'DESCENDING' | 'COMPRESSION' = 'IDLE';
  protected dropDelayTimer = 0;
  protected dropElapsed = 0;
  protected dropDuration = 0.72;
  protected dropStartAltitude = 34.0;
  protected dropIsRespawnWarning = false;
  protected dropWarningRingSpawned = false;
  protected landingCompressionTimer = 0;
  protected readonly landingCompressionDuration = 0.44;
  protected dropExhaustAccum = 0;

  /** [Phase 97 Req 2] Tactical Patrol state while player is dead & awaiting respawn (non-Game-Over) */
  protected readonly patrolWaypoint = new THREE.Vector3();
  protected readonly patrolToWaypointScratch = new THREE.Vector3();
  protected readonly patrolMoveDirScratch = new THREE.Vector3();
  protected readonly patrolLastCheckPos = new THREE.Vector3();
  protected hasPatrolWaypoint = false;
  protected patrolScanTimer = 0;
  protected patrolScanDuration = 1.5;
  protected patrolScanElapsed = 0;
  protected patrolScanBaseYaw = 0;
  protected patrolStuckTimer = 0;
  protected patrolStuckInit = false;

  constructor(
    spawnPosition: THREE.Vector3,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    role: SurvivalEnemyRole = 'melee',
    waveHpMultiplier = 1.0
  ) {
    this.uid = _nextEnemyUid++;
    this.netId = role === 'boss' ? `boss_${this.uid}` : `pve_${role}_${this.uid}`;
    this.bulletPool = bulletPool;
    this.particles = particles;
    this.survivalRole = role;

    const roleCfg = SURVIVAL_ROLE_CONFIG[role];
    this.visualScale = roleCfg.visualScale;
    this.chargeSpeed = roleCfg.chargeSpeed;
    this.callsign =
      role === 'boss'
        ? 'ANNIHILATOR'
        : role === 'artillery'
        ? 'SIEGE-ARTILLERY'
        : role === 'ranged'
        ? 'SNIPER-UNIT'
        : 'STRIKE-UNIT';

    this.maxHp = Math.max(10, Math.round(roleCfg.baseHp * waveHpMultiplier));
    this.hp = this.maxHp;

    this.mesh = new THREE.Group();
    this.mesh.name = `SurvivalEnemy_${role}_${this.uid}`;
    this.mesh.position.copy(spawnPosition);
    this.mesh.scale.setScalar(this.visualScale);

    // [Phase 76 Requirement 1] Building-occluded X-Ray Silhouette Material (hidden by default until occluded behind obstacles)
    this.xrayMaterial = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.GreaterDepth,
      transparent: true,
      opacity: 0.5,
      visible: false,
      fog: false,
      toneMapped: false,
    });

    this.fireAuraGeo = _sharedFireAuraGeo;
    this.fireAuraMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.fireAuraMesh = new THREE.Mesh(this.fireAuraGeo, this.fireAuraMat);
    this.fireAuraMesh.visible = false;
    this.mesh.add(this.fireAuraMesh);

    // [Phase 85] Build reusable downward reverse-thruster flame nozzles under the chassis
    for (let i = 0; i < 2; i++) {
      const nozzle = new THREE.Group();
      const outerMesh = new THREE.Mesh(
        _sharedMobDropOuterConeGeo,
        _sharedMobDropOuterMat
      );
      const innerMesh = new THREE.Mesh(
        _sharedMobDropInnerConeGeo,
        _sharedMobDropInnerMat
      );
      outerMesh.castShadow = false;
      outerMesh.receiveShadow = false;
      innerMesh.castShadow = false;
      innerMesh.receiveShadow = false;
      nozzle.position.set(i === 0 ? -0.42 : 0.42, 0.95, 0);
      nozzle.add(outerMesh, innerMesh);
      this.dropThrusterNozzles.push(nozzle);
      this.dropThrusterGroup.add(nozzle);
    }
    this.dropThrusterGroup.visible = false;
    this.mesh.add(this.dropThrusterGroup);

    this.updateBoundingVolumes();
  }

  public get modelScale(): number {
    return this.visualScale;
  }

  public get collisionRadius(): number {
    if (this.worldHitRadius > 0) {
      return this.worldHitRadius;
    }
    return (this.customHitboxRadius || 1.1) * this.visualScale;
  }

  public get overheadBarHeight(): number {
    return this.boundingBox.max.y + 0.42;
  }

  protected registerCustomEmissiveMaterials(
    mats: readonly THREE.MeshStandardMaterial[]
  ): void {
    for (let i = 0; i < mats.length; i++) {
      this.customEmissiveMaterials.push(mats[i]);
      this.customBaseEmissiveHex.push(mats[i].emissive.getHex());
    }
  }

  protected registerXRayMeshes(meshes: readonly THREE.Mesh[]): void {
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].visible = this.isXRayVisible;
      this.xrayMeshes.push(meshes[i]);
    }
  }

  /**
   * [Phase 76 Requirement 1] Toggles all X-Ray silhouette meshes on this Survival Mob
   * exclusively when occluded behind buildings/obstacles from the camera.
   */
  public setXRayVisible(visible: boolean): void {
    if (this.isXRayVisible === visible) return;
    this.isXRayVisible = visible;
    this.xrayMaterial.visible = visible;
    for (let i = 0; i < this.xrayMeshes.length; i++) {
      this.xrayMeshes[i].visible = visible;
    }
  }

  public takeDamage(
    damage: number,
    knockbackDir?: THREE.Vector3,
    knockbackForce = 0,
    attackerName?: string
  ): void {
    if (this.isDead) return;
    if (attackerName) {
      this.lastAttackerName = attackerName;
    }
    this.hp = Math.max(0, this.hp - damage);

    if (knockbackDir && knockbackForce > 0) {
      const massResist =
        this.survivalRole === 'boss'
          ? 0.05
          : this.survivalRole === 'artillery'
          ? 0.25
          : this.survivalRole === 'melee'
          ? 1.15
          : 0.85;
      this.knockbackVel.x += knockbackDir.x * knockbackForce * massResist;
      this.knockbackVel.z += knockbackDir.z * knockbackForce * massResist;
    }

    this.hitFlashTimer = 0.09;
    for (let i = 0; i < this.customEmissiveMaterials.length; i++) {
      this.customEmissiveMaterials[i].emissive.setHex(0xffffff);
    }
  }

  public applyBurnDot(
    damagePerSec: number,
    duration: number,
    attackerName?: string
  ): void {
    if (this.isDead) return;
    if (attackerName) {
      this.lastAttackerName = attackerName;
    }
    this.isOnFire = true;
    this.burnDamagePerSec = Math.max(this.burnDamagePerSec, damagePerSec);
    this.burnRemainingTime = Math.max(this.burnRemainingTime, duration);
    this.fireAuraMesh.visible = true;
  }

  protected updateBurnDotState(
    dt: number,
    particles: ParticlePoolManager
  ): void {
    if (!this.isOnFire) return;
    this.burnRemainingTime -= dt;
    const burnDmg = this.burnDamagePerSec * dt;
    this.hp = Math.max(0, this.hp - burnDmg);

    this.fireAuraMesh.rotation.y += dt * 6.0;
    this.fireAuraMat.opacity =
      0.35 + Math.sin(this.burnRemainingTime * 22) * 0.2;

    this.burnParticleTick += dt;
    if (this.burnParticleTick >= 0.18) {
      this.burnParticleTick = 0;
      particles.spawnMuzzleFlash(
        this.boundingSphere.center,
        _upDir,
        0xf97316,
        0.55
      );
    }

    if (this.burnRemainingTime <= 0) {
      this.isOnFire = false;
      this.burnRemainingTime = 0;
      this.burnDamagePerSec = 0;
      this.fireAuraMesh.visible = false;
    }
  }

  protected updateCustomHitFlash(dt: number): void {
    if (this.hitFlashTimer <= 0) return;
    this.hitFlashTimer -= dt;
    if (this.hitFlashTimer <= 0) {
      for (let i = 0; i < this.customEmissiveMaterials.length; i++) {
        this.customEmissiveMaterials[i].emissive.setHex(
          this.customBaseEmissiveHex[i]
        );
      }
    }
  }

  protected hasClearLineOfSight(
    targetPos: THREE.Vector3,
    distToTarget: number,
    obstacles: readonly ObstacleEntity[]
  ): boolean {
    if (distToTarget <= 1.5) return true;
    _losOrigin.set(this.mesh.position.x, 1.35, this.mesh.position.z);
    _losDir
      .set(
        targetPos.x - this.mesh.position.x,
        0,
        targetPos.z - this.mesh.position.z
      )
      .normalize();

    _losRaycaster.set(_losOrigin, _losDir);
    _losRaycaster.near = 0;
    _losRaycaster.far = distToTarget;

    for (let i = 0; i < obstacles.length; i++) {
      const hit = _losRaycaster.ray.intersectBox(
        obstacles[i].boundingBox,
        _losHitPt
      );
      if (hit && _losOrigin.distanceTo(hit) < distToTarget - 0.6) {
        return false;
      }
    }
    return true;
  }

  protected computeObstacleWallNormal2D(
    obsBox: THREE.Box3,
    samplePos: THREE.Vector3,
    outNormal: THREE.Vector3
  ): THREE.Vector3 {
    const dMinX = Math.abs(samplePos.x - obsBox.min.x);
    const dMaxX = Math.abs(obsBox.max.x - samplePos.x);
    const dMinZ = Math.abs(samplePos.z - obsBox.min.z);
    const dMaxZ = Math.abs(obsBox.max.z - samplePos.z);

    const minDist = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);
    if (minDist === dMinX) {
      return outNormal.set(-1, 0, 0);
    } else if (minDist === dMaxX) {
      return outNormal.set(1, 0, 0);
    } else if (minDist === dMinZ) {
      return outNormal.set(0, 0, -1);
    } else {
      return outNormal.set(0, 0, 1);
    }
  }

  /**
   * [Phase 55 Requirement 1 & Phase 66 Requirement 1 — 서바이벌 몹 타겟 영구 고정(Focus)]:
   * 복잡한 색적 계산이나 시야 제한 없이 무조건 1순위로 `playerMech.rootGroup.position`
   * (멀티플레이 시 가장 가까운 유저 유닛)으로 타겟 좌표를 영구 고정합니다.
   */
  protected resolvePrimaryPlayerTarget(
    playerMech: CoreMech,
    _allBots?: readonly Enemy[]
  ): THREE.Vector3 {
    // 서바이벌 모드에서는 언제나 플레이어 본체 좌표를 100% 단일 타겟으로 고정
    return playerMech.rootGroup.position;
  }

  /**
   * [Phase 67 — 다이렉트 추적(Direct Pursuit) + 2D 유한 거리(Bounded Slab) 코너 우회 + 소프트 콜리전(Soft Collision)]:
   * 1. **다이렉트 추적 (Direct Pursuit)**:
   *    개활지에서는 어떠한 불필요한 회피/회전 연산도 개입하지 않으며, 100% 타겟(`desiredDir`)을 향해 일직선으로 돌진합니다.
   * 2. **Three.js `Ray.intersectBox` 무한 광선(Infinite Ray) 버그 완전 제거**:
   *    Three.js의 `Ray.intersectBox`가 `Raycaster.far`를 무시하고 맵 반대편(50m~150m 밖) 건물이나 외곽 경계벽을 히트하여
   *    개활지 한복판에서 몹이 90도 옆/반대 방향으로 꺾어버리던 치명적 결함을 제거하고,
   *    정확히 `probeDist`(`2.2m`) 이내 & 플레이어보다 앞쪽에 위치한 내부 건물만 검사하는 순수 2D XZ 유한 슬랩(Bounded Slab) 교차 판정을 사용합니다.
   * 3. **민코프스키 패딩 코너 웨이포인트(Minkowski-Padded Corner Waypoint) 돌파**:
   *    전방 `2.2m` 이내에 건물이 가로막고 있을 때만 해당 건물의 현재 도달 가능한 외곽 패딩 코너(`eMin/eMax ± 0.68m`) 중
   *    목표 지점까지의 우회 거리가 가장 짧은 코너를 향해 미끄러지듯 빠져나간 뒤, 코너를 돌자마자 즉시 플레이어에게 직진합니다.
   */
  protected computeSurvivalDirectChargeDir(
    desiredDir: THREE.Vector3,
    targetPos: THREE.Vector3,
    distToTarget: number,
    allBots: readonly Enemy[],
    obstacles: readonly ObstacleEntity[],
    outDir: THREE.Vector3
  ): THREE.Vector3 {
    outDir.copy(desiredDir);
    outDir.y = 0;
    if (outDir.lengthSq() < 0.0001) {
      outDir.set(0, 0, 1);
    } else {
      outDir.normalize();
    }

    const myX = this.mesh.position.x;
    const myZ = this.mesh.position.z;
    const myRadius = this.collisionRadius;

    // 1. 소프트 콜리전(Soft Collision): 플레이어 근접 타격권 밖에서만 약한 간격 유지 힘(최대 0.20) 적용
    if (distToTarget > myRadius + 3.4) {
      _softRepelVec.set(0, 0, 0);
      for (let i = 0; i < allBots.length; i++) {
        const other = allBots[i];
        if (other === this || other.isDead) continue;

        const dx = myX - other.mesh.position.x;
        const dz = myZ - other.mesh.position.z;
        const distSq = dx * dx + dz * dz;
        const softRadius = (myRadius + other.collisionRadius) * 1.15;
        const softRadiusSq = softRadius * softRadius;

        if (distSq < softRadiusSq) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.001) {
            const overlapRatio = 1.0 - dist / softRadius;
            _softRepelVec.x += (dx / dist) * overlapRatio * 0.2;
            _softRepelVec.z += (dz / dist) * overlapRatio * 0.2;
          } else {
            const splitAngle =
              ((this.uid * 0.618 + other.uid * 0.382) % 1.0) * Math.PI * 2;
            _softRepelVec.x += Math.cos(splitAngle) * 0.16;
            _softRepelVec.z += Math.sin(splitAngle) * 0.16;
          }
        }
      }

      const repelLen = _softRepelVec.length();
      if (repelLen > 0.2) {
        _softRepelVec.multiplyScalar(0.2 / repelLen);
      }

      outDir.x += _softRepelVec.x;
      outDir.z += _softRepelVec.z;
      outDir.y = 0;
      if (outDir.lengthSq() < 0.0001) {
        outDir.copy(desiredDir);
        outDir.y = 0;
      }
      outDir.normalize();
    }

    // 2. 순수 2D 유한 거리(Bounded Slab, <= 2.2m) 전방 건물 감지
    const halfExtent = Math.max(0.72, myRadius * 0.78);
    const detectMargin = halfExtent + 0.16;
    const maxLookAhead = 2.2 * Math.max(1.0, this.visualScale * 0.7);
    const isKiting =
      desiredDir.x * (targetPos.x - myX) + desiredDir.z * (targetPos.z - myZ) <
      0;
    const probeDist = isKiting
      ? maxLookAhead
      : Math.min(Math.max(0.25, distToTarget - 0.5), maxLookAhead);

    const dirX = outDir.x;
    const dirZ = outDir.z;

    let closestHitDist = probeDist;
    let hitObs: ObstacleEntity | null = null;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      // 외곽 경계벽(Boundary Wall)은 우회 대상이 아니므로 절대 건드리지 않음
      if (obs.isBoundaryWall) continue;

      const minX = obs.boundingBox.min.x - detectMargin;
      const maxX = obs.boundingBox.max.x + detectMargin;
      const minZ = obs.boundingBox.min.z - detectMargin;
      const maxZ = obs.boundingBox.max.z + detectMargin;

      // 빠른 거리 컬링: 몹과 건물 AABB 사이의 2D 최소 거리가 probeDist보다 멀면 즉시 스킵
      const clampedX = Math.max(minX, Math.min(myX, maxX));
      const clampedZ = Math.max(minZ, Math.min(myZ, maxZ));
      const distToBoxSq =
        (myX - clampedX) * (myX - clampedX) +
        (myZ - clampedZ) * (myZ - clampedZ);
      if (distToBoxSq > closestHitDist * closestHitDist) {
        continue;
      }

      // Case A: 몹이 이미 확장 AABB(detectMargin) 가장자리 내부에 걸쳐 있는 경우
      if (myX >= minX && myX <= maxX && myZ >= minZ && myZ <= maxZ) {
        const dLeft = myX - minX;
        const dRight = maxX - myX;
        const dBack = myZ - minZ;
        const dFront = maxZ - myZ;
        const minEdge = Math.min(dLeft, dRight, dBack, dFront);

        let nx = 0;
        let nz = 0;
        if (minEdge === dLeft) nx = -1;
        else if (minEdge === dRight) nx = 1;
        else if (minEdge === dBack) nz = -1;
        else nz = 1;

        // 진행 방향이 벽 바깥쪽으로 빠져나가는 중이 아니라면 즉시 우회 대상(거리 0)으로 채택
        if (dirX * nx + dirZ * nz < 0.12) {
          closestHitDist = 0;
          hitObs = obs;
          break;
        }
        continue;
      }

      // Case B: 순수 2D Slab Ray-AABB 유한 구간(0 <= t <= closestHitDist) 교차 검사
      let txMin = -Infinity;
      let txMax = Infinity;
      if (Math.abs(dirX) < 1e-6) {
        if (myX < minX || myX > maxX) continue;
      } else {
        const invDx = 1.0 / dirX;
        const t1 = (minX - myX) * invDx;
        const t2 = (maxX - myX) * invDx;
        txMin = Math.min(t1, t2);
        txMax = Math.max(t1, t2);
      }

      let tzMin = -Infinity;
      let tzMax = Infinity;
      if (Math.abs(dirZ) < 1e-6) {
        if (myZ < minZ || myZ > maxZ) continue;
      } else {
        const invDz = 1.0 / dirZ;
        const t1 = (minZ - myZ) * invDz;
        const t2 = (maxZ - myZ) * invDz;
        tzMin = Math.min(t1, t2);
        tzMax = Math.max(t1, t2);
      }

      const tEnter = Math.max(txMin, tzMin);
      const tExit = Math.min(txMax, tzMax);

      if (tExit >= Math.max(0, tEnter) && tEnter <= closestHitDist && tExit > 0) {
        closestHitDist = Math.max(0, tEnter);
        hitObs = obs;
      }
    }

    // 3. 전방 2.2m 이내에 가로막는 건물이 있을 때만 민코프스키 패딩 코너(Minkowski-Padded Corner)로 최단 우회
    if (hitObs) {
      const eMinX = hitObs.boundingBox.min.x - halfExtent;
      const eMaxX = hitObs.boundingBox.max.x + halfExtent;
      const eMinZ = hitObs.boundingBox.min.z - halfExtent;
      const eMaxZ = hitObs.boundingBox.max.z + halfExtent;

      const cornerPad = 0.68;
      const c0x = eMinX - cornerPad;
      const c0z = eMinZ - cornerPad;
      const c1x = eMaxX + cornerPad;
      const c1z = eMinZ - cornerPad;
      const c2x = eMaxX + cornerPad;
      const c2z = eMaxZ + cornerPad;
      const c3x = eMinX - cornerPad;
      const c3z = eMaxZ + cornerPad;

      let isWest = myX <= eMinX + 0.14;
      let isEast = myX >= eMaxX - 0.14;
      let isSouth = myZ <= eMinZ + 0.14;
      let isNorth = myZ >= eMaxZ - 0.14;

      if (!isWest && !isEast && !isSouth && !isNorth) {
        const dW = Math.abs(myX - eMinX);
        const dE = Math.abs(eMaxX - myX);
        const dS = Math.abs(myZ - eMinZ);
        const dN = Math.abs(eMaxZ - myZ);
        const minSide = Math.min(dW, dE, dS, dN);
        if (minSide === dW) isWest = true;
        else if (minSide === dE) isEast = true;
        else if (minSide === dS) isSouth = true;
        else isNorth = true;
      }

      const goalX = isKiting ? myX + desiredDir.x * 16.0 : targetPos.x;
      const goalZ = isKiting ? myZ + desiredDir.z * 16.0 : targetPos.z;

      let bestCornerX = goalX;
      let bestCornerZ = goalZ;
      let bestCost = Infinity;

      // C0 (West-South): reachable from West or South face
      if (isWest || isSouth) {
        const cost0 =
          Math.hypot(myX - c0x, myZ - c0z) +
          Math.hypot(goalX - c0x, goalZ - c0z);
        if (cost0 < bestCost) {
          bestCost = cost0;
          bestCornerX = c0x;
          bestCornerZ = c0z;
        }
      }
      // C1 (East-South): reachable from East or South face
      if (isEast || isSouth) {
        const cost1 =
          Math.hypot(myX - c1x, myZ - c1z) +
          Math.hypot(goalX - c1x, goalZ - c1z);
        if (cost1 < bestCost) {
          bestCost = cost1;
          bestCornerX = c1x;
          bestCornerZ = c1z;
        }
      }
      // C2 (East-North): reachable from East or North face
      if (isEast || isNorth) {
        const cost2 =
          Math.hypot(myX - c2x, myZ - c2z) +
          Math.hypot(goalX - c2x, goalZ - c2z);
        if (cost2 < bestCost) {
          bestCost = cost2;
          bestCornerX = c2x;
          bestCornerZ = c2z;
        }
      }
      // C3 (West-North): reachable from West or North face
      if (isWest || isNorth) {
        const cost3 =
          Math.hypot(myX - c3x, myZ - c3z) +
          Math.hypot(goalX - c3x, goalZ - c3z);
        if (cost3 < bestCost) {
          bestCost = cost3;
          bestCornerX = c3x;
          bestCornerZ = c3z;
        }
      }

      const toCornerX = bestCornerX - myX;
      const toCornerZ = bestCornerZ - myZ;
      const toCornerLen = Math.hypot(toCornerX, toCornerZ);
      if (toCornerLen > 0.001) {
        outDir.set(toCornerX / toCornerLen, 0, toCornerZ / toCornerLen);
      }
    }

    return outDir;
  }

  /**
   * [Phase 67 Requirement 1, 2 & 3 — 서바이벌 다이렉트 전진(`CHASE`), 정지 공격(`ATTACK`), 후퇴 회피(`EVADE`) 물리 이동 실행]:
   * - 로컬 스케일/쿼터니언 왜곡 방지를 위해 월드 좌표계(`position.x += moveDir.x * moveSpeed * dt`)에서 직접 직선 이동합니다.
   * - `CHASE` 상태: 목표 방향(`moveDir`)으로 기수를 즉시 정렬하고 딜레이 없이 전진합니다.
   * - `EVADE` 상태(`isEvadingBackward === true`, 저격형 카이팅): 기수(`this.mesh.rotation.y`)는 플레이어(`lookDir`)를 향한 채
   *   타겟 반대 방향(`moveDir`)으로 뒷걸음질 이동하여 안전 거리를 확보합니다.
   * - `ATTACK` 정지 상태(`moveSpeed === 0`): 플레이어(`lookDir`)를 정면으로 조준 고정합니다.
   */
  protected executeRelentlessForwardCharge(
    dt: number,
    moveDir: THREE.Vector3,
    lookDir: THREE.Vector3,
    moveSpeed: number,
    rigGroup: THREE.Group,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    isEvadingBackward = false
  ): number {
    const prevX = this.mesh.position.x;
    const prevZ = this.mesh.position.z;

    if (moveSpeed > 0.001 && moveDir.lengthSq() > 0.0001) {
      if (isEvadingBackward) {
        // [EVADE 상태 — 저격형 카이팅]: 플레이어(`lookDir`)를 바라본 채 반대 방향(`moveDir`)으로 후퇴!
        const lookYaw = Math.atan2(lookDir.x, lookDir.z);
        this.mesh.rotation.y = lookYaw;
        rigGroup.rotation.y = 0;
      } else {
        // [CHASE 상태 — 다이렉트 추적]: 딜레이 없이 이동 방향(`moveDir`)으로 기수를 돌려 최단 거리 전진!
        const chargeYaw = Math.atan2(moveDir.x, moveDir.z);
        this.mesh.rotation.y = chargeYaw;
        rigGroup.rotation.y = 0;
      }

      this.mesh.position.x += moveDir.x * moveSpeed * dt;
      this.mesh.position.z += moveDir.z * moveSpeed * dt;
    } else {
      // [ATTACK 정지 상태]: 즉시 플레이어 방향(`lookDir`)으로 기수 고정
      const lookYaw = Math.atan2(lookDir.x, lookDir.z);
      this.mesh.rotation.y = lookYaw;
      rigGroup.rotation.y = 0;
    }

    // 2. 피격 넉백(Knockback) 즉시 반영 및 감쇠
    if (this.knockbackVel.lengthSq() > 0.001) {
      this.mesh.position.x += this.knockbackVel.x * dt;
      this.mesh.position.z += this.knockbackVel.z * dt;
      this.knockbackVel.multiplyScalar(Math.exp(-12 * dt));
    } else {
      this.knockbackVel.set(0, 0, 0);
    }

    // 3. 건물 AABB 물리 침투 방지(벽면 밀어내기) 및 전장 외곽 경계 클램핑
    // (CollisionSystem.resolveUnitSeparation과 동일한 halfExtent = 0.78 * collisionRadius 사용)
    const dispX = this.mesh.position.x - prevX;
    const dispZ = this.mesh.position.z - prevZ;
    const halfExtent = Math.max(0.72, this.collisionRadius * 0.78);
    if (dt > 0.0001 && (Math.abs(dispX) > 0.00001 || Math.abs(dispZ) > 0.00001)) {
      this.mesh.position.x = prevX;
      this.mesh.position.z = prevZ;
      _survivalStepVel.set(dispX / dt, 0, dispZ / dt);
      CollisionSystem.resolvePredictiveObstacleMovement(
        this.mesh.position,
        _survivalStepVel,
        halfExtent,
        dt,
        obstacles
      );
    }

    this.mesh.position.x = THREE.MathUtils.clamp(
      this.mesh.position.x,
      -arenaLimit,
      arenaLimit
    );
    this.mesh.position.z = THREE.MathUtils.clamp(
      this.mesh.position.z,
      -arenaLimit,
      arenaLimit
    );

    const actualVx = dt > 0.0001 ? (this.mesh.position.x - prevX) / dt : 0;
    const actualVz = dt > 0.0001 ? (this.mesh.position.z - prevZ) / dt : 0;
    this.velocity.set(actualVx, 0, actualVz);

    return Math.hypot(actualVx, actualVz);
  }

  /**
   * [Phase 97 Req 2] Resets tactical patrol state immediately when a living player target returns.
   */
  protected resetPatrolState(): void {
    this.hasPatrolWaypoint = false;
    this.patrolScanTimer = 0;
    this.patrolScanElapsed = 0;
    this.patrolStuckTimer = 0;
    this.patrolStuckInit = false;
  }

  /**
   * [Phase 97 Req 2] Selects an unobstructed random patrol waypoint across the central-to-mid-outer open arena.
   */
  protected pickPatrolWaypoint(
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    const safeOuter = Math.max(12, Math.min(arenaLimit - 7.5, arenaLimit * 0.74));
    const minDistFromSelf = Math.min(18, safeOuter * 0.45);
    const clearance = Math.max(2.0, this.collisionRadius * 1.45);

    for (let attempt = 0; attempt < 26; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const r = THREE.MathUtils.lerp(4.0, safeOuter, Math.sqrt(Math.random()));
      const cx = Math.cos(angle) * r;
      const cz = Math.sin(angle) * r;

      if (attempt < 18) {
        const dx = cx - this.mesh.position.x;
        const dz = cz - this.mesh.position.z;
        if (dx * dx + dz * dz < minDistFromSelf * minDistFromSelf) {
          continue;
        }
      }

      let blocked = false;
      for (let i = 0; i < obstacles.length; i++) {
        const box = obstacles[i].boundingBox;
        if (
          cx >= box.min.x - clearance &&
          cx <= box.max.x + clearance &&
          cz >= box.min.z - clearance &&
          cz <= box.max.z + clearance
        ) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        this.patrolWaypoint.set(cx, 0, cz);
        this.hasPatrolWaypoint = true;
        this.patrolStuckTimer = 0;
        this.patrolLastCheckPos.copy(this.mesh.position);
        this.patrolStuckInit = true;
        return;
      }
    }

    // Fallback: patrol toward open central arena
    this.patrolWaypoint.set(
      THREE.MathUtils.clamp(-this.mesh.position.x * 0.45, -safeOuter, safeOuter),
      0,
      THREE.MathUtils.clamp(-this.mesh.position.z * 0.45, -safeOuter, safeOuter)
    );
    this.hasPatrolWaypoint = true;
    this.patrolStuckTimer = 0;
    this.patrolLastCheckPos.copy(this.mesh.position);
    this.patrolStuckInit = true;
  }

  /**
   * [Phase 97 Req 2] Executes natural obstacle-aware tactical patrol walking (55~70% base walk speed)
   * with smooth turning, stuck recovery, and 1.0~2.0s waypoint perimeter scan pauses.
   */
  protected executeTacticalPatrol(
    dt: number,
    patrolSpeed: number,
    allBots: readonly Enemy[],
    rigGroup: THREE.Group,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    turnRateRadPerSec = 3.6
  ): { speed: number; isScanning: boolean; scanYawOffset: number } {
    this.aiState = 'PATROL';
    if (!this.hasPatrolWaypoint) {
      this.pickPatrolWaypoint(arenaLimit, obstacles);
    }

    // Brief perimeter scan pause upon arriving at a waypoint or recovering from an obstruction
    if (this.patrolScanTimer > 0) {
      this.patrolScanTimer -= dt;
      this.patrolScanElapsed += dt;
      this.velocity.set(0, 0, 0);
      rigGroup.rotation.y = 0;

      const cycle =
        (this.patrolScanElapsed / Math.max(0.5, this.patrolScanDuration)) *
        Math.PI *
        2;
      const scanYawOffset = Math.sin(cycle) * 0.56;

      if (this.patrolScanTimer <= 0) {
        this.patrolScanTimer = 0;
        this.patrolScanElapsed = 0;
        this.pickPatrolWaypoint(arenaLimit, obstacles);
      }
      return { speed: 0, isScanning: true, scanYawOffset };
    }

    const toWp = this.patrolToWaypointScratch;
    toWp.set(
      this.patrolWaypoint.x - this.mesh.position.x,
      0,
      this.patrolWaypoint.z - this.mesh.position.z
    );
    const distToWp = toWp.length();
    const arriveRadius = Math.max(2.6, this.collisionRadius + 1.25);

    if (distToWp <= arriveRadius) {
      this.patrolScanDuration = 1.0 + Math.random() * 1.0;
      this.patrolScanTimer = this.patrolScanDuration;
      this.patrolScanElapsed = 0;
      this.patrolScanBaseYaw = this.mesh.rotation.y;
      this.patrolStuckTimer = 0;
      this.velocity.set(0, 0, 0);
      return { speed: 0, isScanning: true, scanYawOffset: 0 };
    }

    toWp.divideScalar(distToWp);

    const moveDir = this.patrolMoveDirScratch;
    this.computeSurvivalDirectChargeDir(
      toWp,
      this.patrolWaypoint,
      distToWp,
      allBots,
      obstacles,
      moveDir
    );

    // Smooth yaw alignment toward patrol travel vector
    const targetYaw = Math.atan2(moveDir.x, moveDir.z);
    let yawDiff = targetYaw - this.mesh.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const maxYawStep = turnRateRadPerSec * dt;
    this.mesh.rotation.y += THREE.MathUtils.clamp(yawDiff, -maxYawStep, maxYawStep);
    rigGroup.rotation.y = 0;

    const prevX = this.mesh.position.x;
    const prevZ = this.mesh.position.z;
    const halfExtent = Math.max(0.72, this.collisionRadius * 0.78);

    if (dt > 0.0001) {
      _survivalStepVel.set(moveDir.x * patrolSpeed, 0, moveDir.z * patrolSpeed);
      CollisionSystem.resolvePredictiveObstacleMovement(
        this.mesh.position,
        _survivalStepVel,
        halfExtent,
        dt,
        obstacles
      );
    }

    this.mesh.position.x = THREE.MathUtils.clamp(
      this.mesh.position.x,
      -arenaLimit,
      arenaLimit
    );
    this.mesh.position.z = THREE.MathUtils.clamp(
      this.mesh.position.z,
      -arenaLimit,
      arenaLimit
    );

    const actualVx = dt > 0.0001 ? (this.mesh.position.x - prevX) / dt : 0;
    const actualVz = dt > 0.0001 ? (this.mesh.position.z - prevZ) / dt : 0;
    this.velocity.set(actualVx, 0, actualVz);
    const actualSpeed = Math.hypot(actualVx, actualVz);

    // Stuck detection: if blocked by a building/container, briefly scan and pick a new unobstructed waypoint
    if (!this.patrolStuckInit) {
      this.patrolLastCheckPos.copy(this.mesh.position);
      this.patrolStuckInit = true;
      this.patrolStuckTimer = 0;
    } else {
      this.patrolStuckTimer += dt;
      if (this.patrolStuckTimer >= 0.85) {
        const movedSq =
          (this.mesh.position.x - this.patrolLastCheckPos.x) *
            (this.mesh.position.x - this.patrolLastCheckPos.x) +
          (this.mesh.position.z - this.patrolLastCheckPos.z) *
            (this.mesh.position.z - this.patrolLastCheckPos.z);
        this.patrolLastCheckPos.copy(this.mesh.position);
        this.patrolStuckTimer = 0;
        if (movedSq < 0.45 * 0.45) {
          this.patrolScanDuration = 1.0 + Math.random() * 0.7;
          this.patrolScanTimer = this.patrolScanDuration;
          this.patrolScanElapsed = 0;
          this.patrolScanBaseYaw = this.mesh.rotation.y;
        }
      }
    }

    return { speed: actualSpeed, isScanning: false, scanYawOffset: 0 };
  }

  public updateBoundingVolumes(): void {
    const r =
      this.worldHitRadius > 0
        ? this.worldHitRadius
        : (this.customHitboxRadius || 1.1) * (this.visualScale || 1.0);
    const h =
      this.worldHitHeight > 0
        ? this.worldHitHeight
        : (this.customHitboxHeight || 2.2) *
          (this.customHitboxHeightMultiplier || 1.0) *
          (this.visualScale || 1.0);

    // [Phase 81] Generous vertical span: grounded & hovering units always start at Y = 0.0m,
    // while mid-air leaping units track elevation smoothly so both hitscan Railgun (Y=1.25m) and projectiles register reliably.
    const baseY = this.mesh.position.y;
    const minY = baseY <= 0.65 ? 0 : Math.max(0, baseY - 0.45);
    const maxY = Math.max(minY + h, baseY + h);
    const spanY = maxY - minY;

    _customBboxCenter.set(
      this.mesh.position.x,
      minY + spanY * 0.5,
      this.mesh.position.z
    );
    _customBboxSize.set(r * 2, spanY, r * 2);

    this.boundingBox.setFromCenterAndSize(_customBboxCenter, _customBboxSize);
    this.boundingSphere.center.copy(_customBboxCenter);
    this.boundingSphere.radius = Math.hypot(r, spanY * 0.55);
  }

  /**
   * [Phase 85 Requirement 3 & 4] Initiates the high-altitude reverse-thruster drop-in sequence
   * for this Survival Mob or `ANNIHILATOR` Boss.
   */
  public startDropInSequence(
    delayOrWarningSec = 0,
    dropDurationSec = 0.72,
    startAltitude = 34.0,
    isRespawnWithWarning = false,
    forwardYaw?: number
  ): void {
    this.isDropSequenceActive = true;
    this.dropDelayTimer = Math.max(0, delayOrWarningSec);
    this.dropElapsed = 0;
    this.dropDuration = Math.max(0.25, dropDurationSec);
    this.dropStartAltitude = Math.max(12.0, startAltitude);
    this.dropIsRespawnWarning = isRespawnWithWarning;
    this.dropWarningRingSpawned = false;
    this.landingCompressionTimer = 0;
    this.dropExhaustAccum = 0;

    if (forwardYaw !== undefined) {
      this.mesh.rotation.y = forwardYaw;
    } else {
      const px = this.mesh.position.x;
      const pz = this.mesh.position.z;
      if (Math.abs(px) + Math.abs(pz) > 0.5) {
        this.mesh.rotation.y = Math.atan2(-px, -pz);
      }
    }

    this.mesh.position.y = this.dropStartAltitude;
    this.mesh.scale.setScalar(this.visualScale);

    if (this.dropDelayTimer > 0) {
      this.dropPhase = 'WARNING';
      this.dropThrusterGroup.visible = false;
    } else {
      this.dropPhase = 'DESCENDING';
      this.dropThrusterGroup.visible = true;
    }

    this.updateBoundingVolumes();
  }

  public cancelDropInSequence(): void {
    this.isDropSequenceActive = false;
    this.dropPhase = 'IDLE';
    this.dropDelayTimer = 0;
    this.dropElapsed = 0;
    this.dropWarningRingSpawned = false;
    this.landingCompressionTimer = 0;
    this.dropThrusterGroup.visible = false;
    if (this.mesh.position.y !== 0) {
      this.mesh.position.y = 0;
    }
    this.mesh.scale.setScalar(this.visualScale);
    this.updateBoundingVolumes();
  }

  /**
   * [Phase 85 Requirement 3 & 4] Ticks orbital descent, reverse-thruster flames,
   * touchdown dust shockwave ring, and hydraulic landing compression squat.
   * @returns true while airborne ('WARNING' or 'DESCENDING'), false once on the ground.
   */
  public updateDropInAndLanding(
    dt: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): boolean {
    if (!this.isDropSequenceActive || this.dropPhase === 'IDLE') {
      return false;
    }

    if (this.dropPhase === 'WARNING') {
      if (this.dropIsRespawnWarning && !this.dropWarningRingSpawned) {
        this.dropWarningRingSpawned = true;
        particles.spawnDropZoneWarningRing(
          this.mesh.position,
          2.6 * this.visualScale,
          Math.max(0.26, this.dropDelayTimer + 0.08),
          0xef4444
        );
      }
      this.dropDelayTimer -= dt;
      if (this.dropDelayTimer <= 0) {
        this.dropPhase = 'DESCENDING';
        this.dropThrusterGroup.visible = true;
      }
      return true;
    }

    if (this.dropPhase === 'DESCENDING') {
      this.dropElapsed += dt;
      const t = THREE.MathUtils.clamp(
        this.dropElapsed / this.dropDuration,
        0,
        1
      );
      const altitudeRatio = (1 - t) * (1 - 0.32 * t);
      this.mesh.position.y = Math.max(
        0,
        this.dropStartAltitude * altitudeRatio
      );

      this.dropThrusterGroup.visible = true;
      const flamePulse = 0.88 + Math.random() * 0.48;
      for (let i = 0; i < this.dropThrusterNozzles.length; i++) {
        this.dropThrusterNozzles[i].scale.set(1.0, flamePulse, 1.0);
      }

      this.dropExhaustAccum += dt;
      if (this.dropExhaustAccum >= 0.04) {
        this.dropExhaustAccum = 0;
        particles.spawnDropThrusterExhaust(
          this.mesh.position,
          this.visualScale
        );
      }

      if (t >= 1.0) {
        this.mesh.position.y = 0;
        this.dropThrusterGroup.visible = false;
        this.dropPhase = 'COMPRESSION';
        this.landingCompressionTimer = this.landingCompressionDuration;

        const isBoss = this.survivalRole === 'boss';
        const dustScale = this.visualScale * (isBoss ? 1.55 : 1.0);
        particles.spawnLandingDustShockwave(this.mesh.position, dustScale);

        if (isBoss) {
          onCameraShake?.(0.48, 0.34);
        }
      }

      this.updateBoundingVolumes();
      return t < 1.0;
    }

    if (this.dropPhase === 'COMPRESSION') {
      this.landingCompressionTimer = Math.max(
        0,
        this.landingCompressionTimer - dt
      );
      const progress =
        1.0 - this.landingCompressionTimer / this.landingCompressionDuration;

      let compressionFactor = 0;
      if (progress < 0.22) {
        compressionFactor = progress / 0.22;
      } else {
        const recoverT = (progress - 0.22) / 0.78;
        compressionFactor = Math.pow(1.0 - recoverT, 1.85);
      }

      const squatY = this.visualScale * (1.0 - 0.22 * compressionFactor);
      const widenXZ = this.visualScale * (1.0 + 0.08 * compressionFactor);
      this.mesh.scale.set(widenXZ, squatY, widenXZ);

      if (this.landingCompressionTimer <= 0) {
        this.mesh.scale.setScalar(this.visualScale);
        this.dropPhase = 'IDLE';
        this.isDropSequenceActive = false;
      }

      this.updateBoundingVolumes();
      return false;
    }

    return false;
  }

  /**
   * [Phase 85 Requirement 2 & 3] Ticks drop-in landing and combat-ready stance during pre-match COUNTDOWN.
   */
  public updateCountdownReadyStance(
    dt: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;
    if (this.isDropSequenceActive) {
      this.updateDropInAndLanding(dt, particles, onCameraShake);
    }
    this.updateCustomHitFlash(dt);
    this.updateBoundingVolumes();
  }

  public update(
    _dt: number,
    _playerMech: CoreMech,
    _allBots: readonly Enemy[],
    _enemyManager: EnemyManager,
    _arenaLimit: number,
    _obstacles: readonly ObstacleEntity[],
    _particles: ParticlePoolManager,
    _onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    // Implemented by MeleeEnemy, SniperEnemy, and ArtilleryEnemy subclasses
  }

  public dispose(): void {
    disposeObject3D(this.mesh, _sharedEnemyGeometries);
    this.xrayMaterial.dispose();
    this.fireAuraMat.dispose();
  }
}

/**
 * [Phase 81 & Phase 82] 근접형 몹 (`MeleeEnemy` — STRIKE-UNIT):
 * - 플레이어 경량형 메카(`STRIDER-X9`)의 약 85~95% 체급을 갖춘 고기동 강습 2족 보행 기체
 *   (`visualScale: 1.25`, `worldHitRadius: 1.65m`, `worldHitHeight: 3.35m`).
 * - 양팔에 2중 칼날(Dual Blades)을 장착하고 고속(`19.5 m/s`) 돌진 후,
 *   사거리(`4.4m`) 내에서 좌->우 교차 베기 2연타 콤보(`15 × 2 = 30` 데미지, 타격 간격 `0.18s`, 쿨타임 `0.95s`)를 구사합니다.
 */
const _meleeBoostVel = new THREE.Vector3();

export class MeleeEnemy extends SurvivalEnemy {
  private readonly strikerRig: MeleeStrikerModelRig;
  private readonly meleeStrikeRange = 4.4;
  private readonly meleeComboHitDamage = 15;
  private readonly meleeComboCooldown = 0.95;
  private readonly meleeComboDuration = 0.42;
  private readonly firstHitElapsed = 0.08;
  private readonly secondHitElapsed = 0.26; // 0.18s after first hit

  // [Phase 91] Long-range Heavy Bipedal Walk + Close-range Cooldown Booster Dash
  private locomotionMode: 'BIPEDAL_WALK' | 'BOOST_DASH' = 'BIPEDAL_WALK';
  private readonly dashTriggerMaxDist = 20.0;
  private readonly dashTriggerMinDist = 4.5;
  private readonly dashStopDist = 4.2;
  private readonly dashMaxDuration = 1.35; // 1.2s ~ 1.5s burst dash
  private readonly dashCooldownDuration: number; // 4.5s ~ 5.5s staggered per unit
  private readonly bipedalWalkSpeed = 12.2; // 11.5 ~ 13.0 m/s heavy march
  private readonly boostDashSpeed = 22.2; // 21.0 ~ 23.0 m/s close-range booster lunge
  private boostDashTimer = 0;
  private boostCooldownTimer = 0;
  private boostBlend = 0.0;
  private boostTrailTimer = 0;
  private boosterFlickerTime = 0;

  private meleeCooldownTimer = 0.1;
  private meleeComboElapsed = -1;
  private comboHitsLanded = 0;
  private legCyclePhase = 0;

  constructor(
    spawnPosition: THREE.Vector3,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    waveHpMultiplier = 1.0
  ) {
    super(spawnPosition, bulletPool, particles, 'melee', waveHpMultiplier);

    // [Phase 82] Normalized world-space hitbox matching enlarged 1.25 scale (radius 1.65m, Y: 0.0m ~ 3.35m)
    this.worldHitRadius = 1.65;
    this.worldHitHeight = 3.35;
    this.dashCooldownDuration = 4.6 + (this.uid % 4) * 0.28; // 4.6s ~ 5.44s
    this.boostCooldownTimer = 0.4 + (this.uid % 3) * 0.25;

    this.strikerRig = buildMeleeRemakeModel();
    this.mesh.add(this.strikerRig.group);
    this.registerCustomEmissiveMaterials(this.strikerRig.emissiveMaterials);
    this.registerXRayMeshes(
      attachXRaySilhouetteMeshes(this.strikerRig.group, this.xrayMaterial)
    );
    this.updateBoundingVolumes();
  }

  public override update(
    dt: number,
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    _enemyManager: EnemyManager,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;

    if (
      this.isDropSequenceActive &&
      this.updateDropInAndLanding(dt, particles, onCameraShake)
    ) {
      this.updateCustomHitFlash(dt);
      this.updateBoundingVolumes();
      return;
    }

    const playerAlive = playerMech.hp > 0 && playerMech.rootGroup.visible;
    const targetPos = this.resolvePrimaryPlayerTarget(playerMech, allBots);
    _toPlayerDir.set(
      targetPos.x - this.mesh.position.x,
      0,
      targetPos.z - this.mesh.position.z
    );
    const dist = _toPlayerDir.length();
    if (dist > 0.001) {
      _toPlayerDir.divideScalar(dist);
    } else {
      _toPlayerDir.set(0, 0, 1);
    }

    this.meleeCooldownTimer = Math.max(0, this.meleeCooldownTimer - dt);
    this.boostCooldownTimer = Math.max(0, this.boostCooldownTimer - dt);
    this.boosterFlickerTime += dt;

    let moveSpeed = 0;
    let patrolScanYaw = 0;

    if (!playerAlive) {
      // [Phase 97 Req 2] Player is waiting to respawn: cancel booster dash & patrol smoothly on foot
      this.locomotionMode = 'BIPEDAL_WALK';
      this.boostDashTimer = 0;
      const patrolRes = this.executeTacticalPatrol(
        dt,
        this.bipedalWalkSpeed * 0.6,
        allBots,
        this.strikerRig.group,
        arenaLimit,
        obstacles,
        3.8
      );
      moveSpeed = patrolRes.speed;
      patrolScanYaw = patrolRes.isScanning ? patrolRes.scanYawOffset : 0;
    } else {
      this.resetPatrolState();

      // [Phase 91] Default: Long-range Heavy Bipedal Walk (`> 20m`, cooldown active, or melee range)
      // Close-range Cooldown Booster Dash: `4.5m <= dist <= 20.0m` & cooldown ready -> 22.2 m/s lunge for 1.35s or until <= 4.2m
      if (this.locomotionMode === 'BOOST_DASH') {
        this.boostDashTimer -= dt;
        if (
          this.boostDashTimer <= 0 ||
          dist <= this.dashStopDist ||
          this.meleeComboElapsed >= 0
        ) {
          this.locomotionMode = 'BIPEDAL_WALK';
          this.boostDashTimer = 0;
          this.boostCooldownTimer = this.dashCooldownDuration;
          particles.spawnLandingDustShockwave(this.mesh.position, 0.65);
        }
      } else if (
        dist <= this.dashTriggerMaxDist &&
        dist >= this.dashTriggerMinDist &&
        this.boostCooldownTimer <= 0 &&
        this.meleeComboElapsed < 0
      ) {
        this.locomotionMode = 'BOOST_DASH';
        this.boostDashTimer = this.dashMaxDuration;
        this.boostTrailTimer = 0;
      }

      const playerRadius =
        playerMech.frameSpec.radiusBottom * 1.12 * playerMech.modelScale;
      const stopDist = playerRadius + this.collisionRadius + 0.32;

      // Trigger rapid Zealot-style 2-hit dual-blade combo within strike range
      if (dist <= this.meleeStrikeRange) {
        this.aiState = 'ATTACK';
        if (this.meleeComboElapsed < 0 && this.meleeCooldownTimer <= 0) {
          this.meleeCooldownTimer = this.meleeComboCooldown;
          this.meleeComboElapsed = 0;
          this.comboHitsLanded = 0;
        }
      } else {
        this.aiState = 'CHASE';
      }

      this.computeSurvivalDirectChargeDir(
        _toPlayerDir,
        targetPos,
        dist,
        allBots,
        obstacles,
        _survivalChargeDir
      );

      const desiredSpeed =
        this.locomotionMode === 'BOOST_DASH'
          ? this.boostDashSpeed
          : this.bipedalWalkSpeed;
      const activeChargeSpeed = dist > stopDist ? desiredSpeed : 0;

      moveSpeed = this.executeRelentlessForwardCharge(
        dt,
        _survivalChargeDir,
        _toPlayerDir,
        activeChargeSpeed,
        this.strikerRig.group,
        arenaLimit,
        obstacles,
        false
      );
    }

    // Smoothly blend between BOOST_DASH (1.0) and BIPEDAL_WALK (0.0)
    const isBoostActive =
      this.locomotionMode === 'BOOST_DASH' && moveSpeed > 0.5;
    const targetBoostBlend = isBoostActive ? 1.0 : 0.0;
    const blendRate = 1 - Math.exp(-15.0 * dt);
    this.boostBlend = THREE.MathUtils.lerp(
      this.boostBlend,
      targetBoostBlend,
      blendRate
    );

    // [Phase 91] Hover elevation during Booster Chase vs solid ground contact during Bipedal Walk
    const hoverBob = Math.sin(this.boosterFlickerTime * 11.0) * 0.04;
    this.strikerRig.group.position.y = this.boostBlend * (0.34 + hoverBob);

    // [Phase 91] Backpack & Calf Booster Flame Cones + Subtle Ground Heat/Dust Trail
    const flamesVisible = this.boostBlend > 0.08;
    const flames = this.strikerRig.boosterFlames;
    for (let f = 0; f < flames.length; f++) {
      const fg = flames[f];
      fg.visible = flamesVisible;
      if (flamesVisible) {
        const flicker =
          0.84 + 0.32 * Math.sin(this.boosterFlickerTime * 48.0 + f * 1.9);
        const widthScale = (0.78 + 0.22 * this.boostBlend) * (0.92 + 0.08 * flicker);
        const lenScale = this.boostBlend * flicker;
        fg.scale.set(widthScale, lenScale, widthScale);
      }
    }

    if (isBoostActive) {
      this.boostTrailTimer -= dt;
      if (this.boostTrailTimer <= 0) {
        this.boostTrailTimer = 0.075;
        _meleeBoostVel.set(
          _survivalChargeDir.x * moveSpeed,
          0,
          _survivalChargeDir.z * moveSpeed
        );
        particles.spawnThrusterBoostExhaust(
          this.mesh.position,
          this.strikerRig.group.quaternion,
          _meleeBoostVel
        );
      }
    } else {
      this.boostTrailTimer = 0;
    }

    // [Phase 91] Locked Rearward-Swept Glide Pose (BOOST_CHASE) vs Speed-Synced Heavy Mechanical Stride (BIPEDAL_WALK)
    const legsRig = this.strikerRig.legsRig;
    const baseHipY = 1.46;

    // Target walk leg angles (only advances proportional to actual walking distance traveled)
    let walkLeftHipX = 0;
    let walkLeftKneeX = 0;
    let walkLeftHipY = baseHipY;
    let walkLeftFootX = 0;

    let walkRightHipX = 0;
    let walkRightKneeX = 0;
    let walkRightHipY = baseHipY;
    let walkRightFootX = 0;

    let strideBob = 0;

    if (this.locomotionMode === 'BIPEDAL_WALK' && moveSpeed > 0.25) {
      // Weighty mechanical stride synchronized directly to travel distance (~1.32 steps/sec at 12.2 m/s)
      this.legCyclePhase += moveSpeed * dt * 0.68;
      const leftSin = Math.sin(this.legCyclePhase);
      const rightSin = -leftSin;
      const leftLift = Math.max(0, leftSin);
      const rightLift = Math.max(0, rightSin);

      walkLeftHipX = leftSin * 0.44 - leftLift * 0.12;
      walkLeftKneeX = leftLift * 0.54 + Math.abs(leftSin) * 0.06;
      walkLeftHipY = baseHipY + leftLift * 0.14;
      walkLeftFootX = -(walkLeftHipX + walkLeftKneeX) * 0.78;

      walkRightHipX = rightSin * 0.44 - rightLift * 0.12;
      walkRightKneeX = rightLift * 0.54 + Math.abs(rightSin) * 0.06;
      walkRightHipY = baseHipY + rightLift * 0.14;
      walkRightFootX = -(walkRightHipX + walkRightKneeX) * 0.78;

      strideBob = Math.abs(leftSin) * 0.065;
    }

    // Locked angular rearward-swept booster glide pose (zero leg oscillation)
    const boostLeftHipX = 0.46;
    const boostLeftKneeX = -0.64;
    const boostLeftHipY = baseHipY + 0.06;
    const boostLeftFootX = 0.34;

    const boostRightHipX = 0.26;
    const boostRightKneeX = -0.48;
    const boostRightHipY = baseHipY + 0.14;
    const boostRightFootX = 0.32;

    const b = this.boostBlend;
    const legSmooth = 1 - Math.exp(-14.0 * dt);

    legsRig.leftHip.rotation.x = THREE.MathUtils.lerp(
      legsRig.leftHip.rotation.x,
      THREE.MathUtils.lerp(walkLeftHipX, boostLeftHipX, b),
      legSmooth
    );
    legsRig.leftKnee.rotation.x = THREE.MathUtils.lerp(
      legsRig.leftKnee.rotation.x,
      THREE.MathUtils.lerp(walkLeftKneeX, boostLeftKneeX, b),
      legSmooth
    );
    legsRig.leftHip.position.y = THREE.MathUtils.lerp(
      legsRig.leftHip.position.y,
      THREE.MathUtils.lerp(walkLeftHipY, boostLeftHipY, b),
      legSmooth
    );
    legsRig.leftFoot.rotation.x = THREE.MathUtils.lerp(
      legsRig.leftFoot.rotation.x,
      THREE.MathUtils.lerp(walkLeftFootX, boostLeftFootX, b),
      legSmooth
    );

    legsRig.rightHip.rotation.x = THREE.MathUtils.lerp(
      legsRig.rightHip.rotation.x,
      THREE.MathUtils.lerp(walkRightHipX, boostRightHipX, b),
      legSmooth
    );
    legsRig.rightKnee.rotation.x = THREE.MathUtils.lerp(
      legsRig.rightKnee.rotation.x,
      THREE.MathUtils.lerp(walkRightKneeX, boostRightKneeX, b),
      legSmooth
    );
    legsRig.rightHip.position.y = THREE.MathUtils.lerp(
      legsRig.rightHip.position.y,
      THREE.MathUtils.lerp(walkRightHipY, boostRightHipY, b),
      legSmooth
    );
    legsRig.rightFoot.rotation.x = THREE.MathUtils.lerp(
      legsRig.rightFoot.rotation.x,
      THREE.MathUtils.lerp(walkRightFootX, boostRightFootX, b),
      legSmooth
    );

    // Dual-Blade Alternating 2-Hit Cross-Slash Animation & Damage Execution
    const torso = this.strikerRig.torsoGroup;
    const leftArm = this.strikerRig.leftArmPivot;
    const rightArm = this.strikerRig.rightArmPivot;
    const baseTorsoY = 1.98;

    if (this.meleeComboElapsed >= 0) {
      this.meleeComboElapsed += dt;

      // Hit 1: Left Arm Dual-Blade Slash (0.00s ~ 0.20s, impact at 0.08s)
      const hit1Phase = THREE.MathUtils.clamp(this.meleeComboElapsed / 0.2, 0, 1);
      const hit1Arc = Math.sin(hit1Phase * Math.PI);

      // Hit 2: Right Arm Dual-Blade Cross-Slash (0.18s ~ 0.40s, impact at 0.26s)
      const hit2Phase = THREE.MathUtils.clamp((this.meleeComboElapsed - 0.18) / 0.22, 0, 1);
      const hit2Arc = Math.sin(hit2Phase * Math.PI);

      // Torso snaps right during left slash, then snaps left during right cross-slash
      torso.rotation.y = hit1Arc * 0.44 - hit2Arc * 0.5;
      torso.rotation.x = 0.24 + (hit1Arc + hit2Arc) * 0.14;
      torso.position.z = 0.04 + Math.max(hit1Arc, hit2Arc) * 0.48;
      torso.position.y = baseTorsoY + Math.max(hit1Arc, hit2Arc) * 0.1;

      // Left arm slashes sharply inward-downward on Hit 1, pulls back ready on Hit 2
      leftArm.rotation.x = -0.35 - hit1Arc * 0.94 + hit2Arc * 0.35;
      leftArm.rotation.y = hit1Arc * 0.96 - hit2Arc * 0.22;
      leftArm.rotation.z = hit1Arc * 0.46;

      // Right arm cocks back on Hit 1, then slashes fiercely inward-downward on Hit 2
      rightArm.rotation.x = -0.35 + hit1Arc * 0.38 - hit2Arc * 0.98;
      rightArm.rotation.y = -hit2Arc * 0.98 + hit1Arc * 0.22;
      rightArm.rotation.z = -hit2Arc * 0.48;

      // Apply Hit 1 (15 dmg)
      if (this.comboHitsLanded === 0 && this.meleeComboElapsed >= this.firstHitElapsed) {
        this.comboHitsLanded = 1;
        if (dist <= this.meleeStrikeRange + 1.55 && playerMech.hp > 0 && playerMech.rootGroup.visible) {
          playerMech.applyDamage(this.meleeComboHitDamage, false, this.callsign);
          _meleeHitPos.set(
            (this.mesh.position.x + targetPos.x) * 0.5,
            1.65,
            (this.mesh.position.z + targetPos.z) * 0.5
          );
          particles.spawnImpactBurst(_meleeHitPos, 0xff2442, 4, 2.2);
          onCameraShake?.(0.18, 0.1);
        }
      }

      // Apply Hit 2 (15 dmg, 0.18s after Hit 1)
      if (this.comboHitsLanded === 1 && this.meleeComboElapsed >= this.secondHitElapsed) {
        this.comboHitsLanded = 2;
        if (dist <= this.meleeStrikeRange + 1.55 && playerMech.hp > 0 && playerMech.rootGroup.visible) {
          playerMech.applyDamage(this.meleeComboHitDamage, false, this.callsign);
          _meleeHitPos.set(
            (this.mesh.position.x + targetPos.x) * 0.5,
            1.78,
            (this.mesh.position.z + targetPos.z) * 0.5
          );
          particles.spawnImpactBurst(_meleeHitPos, 0xf97316, 5, 2.5);
          onCameraShake?.(0.26, 0.14);
        }
      }

      if (this.meleeComboElapsed >= this.meleeComboDuration) {
        this.meleeComboElapsed = -1;
      }
    } else {
      const relax = 1 - Math.exp(-12 * dt);
      // Forward torso pitch: ~18.5 deg (0.32 rad) in Close-Range Booster Dash, 0.16 rad in heavy walk, 0.05 rad idle
      const walkLean = moveSpeed > 0.25 ? 0.16 : 0.05;
      const targetTorsoPitch = THREE.MathUtils.lerp(walkLean, 0.32, b);
      const walkArmSwing =
        this.locomotionMode === 'BIPEDAL_WALK' && moveSpeed > 0.25
          ? Math.sin(this.legCyclePhase) * 0.22
          : 0;
      // Aerodynamic swept-back dual-blade stance during Booster Chase
      const targetLeftArmX = THREE.MathUtils.lerp(-0.22 - walkArmSwing, 0.34, b);
      const targetRightArmX = THREE.MathUtils.lerp(-0.22 + walkArmSwing, 0.34, b);

      torso.rotation.y = THREE.MathUtils.lerp(
        torso.rotation.y,
        patrolScanYaw,
        relax
      );
      torso.rotation.x = THREE.MathUtils.lerp(torso.rotation.x, targetTorsoPitch, relax);
      torso.position.z = THREE.MathUtils.lerp(torso.position.z, 0.04 + b * 0.12, relax);
      torso.position.y = THREE.MathUtils.lerp(
        torso.position.y,
        baseTorsoY + strideBob * (1 - b),
        relax
      );

      leftArm.rotation.x = THREE.MathUtils.lerp(leftArm.rotation.x, targetLeftArmX, relax);
      leftArm.rotation.y = THREE.MathUtils.lerp(leftArm.rotation.y, 0.14 - b * 0.22, relax);
      leftArm.rotation.z = THREE.MathUtils.lerp(leftArm.rotation.z, 0.08 + b * 0.18, relax);

      rightArm.rotation.x = THREE.MathUtils.lerp(rightArm.rotation.x, targetRightArmX, relax);
      rightArm.rotation.y = THREE.MathUtils.lerp(rightArm.rotation.y, -0.14 + b * 0.22, relax);
      rightArm.rotation.z = THREE.MathUtils.lerp(rightArm.rotation.z, -0.08 - b * 0.18, relax);
    }

    this.updateCustomHitFlash(dt);
    this.updateBurnDotState(dt, particles);
    this.updateBoundingVolumes();
  }

  public override dispose(): void {
    this.strikerRig.instanceMaterials.forEach((m) => m.dispose());
    super.dispose();
  }
}

/**
 * [Phase 81 & Phase 82] 저격형 몹 (`SniperEnemy` — SNIPER-UNIT):
 * - 메탈레이지 '팬텀' 컨셉의 4족 다각 중장갑 메카 기체 (`visualScale: 1.38`, `worldHitRadius: 2.25m`, `worldHitHeight: 3.20m`).
 *   플레이어 표준/중량형 메카(`VANGUARD-M2` / `COLOSSUS-G0`)의 110~125% 너비에 달하는 육중한 하체를 갖춥니다.
 * - 양옆 대형 스나이퍼 캐논으로 **좌측 1발(60 dmg) -> 0.6s -> 우측 1발(60 dmg) -> 2.2s 재장전** 교대 사격 수행.
 * - **[Phase 82] 3단계 중장갑 메카니컬 부스터 도약(3-Stage Mechanical Booster Leap)**:
 *   1. **예열 및 유압 압축 (`PREP`, `0.18s`)**: 4개의 다리 유압 관절을 낮게 굽혀 차체를 압축하고 하부 부스터 예열 링(`leapPreheatRing`) 점화.
 *   2. **부스터 분사 추진 (`AIR`, `0.60s`)**: 하부 부스터에서 강력한 화염 기둥(`leapFlameGroup`)을 뿜으며 `15m ~ 18m` 포물선 추진.
 *      체공 중에는 4개의 다리가 흔들리지 않고 **기계적으로 접혀 고정된 각진 자세(Locked Pose)**를 엄격히 유지합니다.
 *   3. **중량 착지 충격 흡수 (`LAND`, `0.15s`)**: 착지 순간 4개의 다리가 바깥으로 단단히 버티며 유압 실린더로 충격을 흡수하고
 *      바닥에 원형 먼지 충격파(**Dust Ring**)를 발생시킵니다.
 */
export class SniperEnemy extends SurvivalEnemy {
  private readonly sniperRig: QuadSniperModelRig;
  private readonly sniperEffectiveRange = 32.0;
  private readonly sniperSafeDistance = 14.0;

  /** Alternating Twin Cannon Timings: Left (1.15s aim) -> 0.60s Right follow-up -> 2.20s reload */
  private readonly sniperFirstAimDuration = 1.15;
  private readonly sniperSecondAimDuration = 0.6;
  private readonly sniperReloadDuration = 2.2;
  private readonly sniperDamage = 60;

  private sniperAimTimer = 0;
  private sniperCooldownTimer = 0.35;
  /** 0 = Left Cannon ready, 1 = Right Cannon follow-up shot */
  private sniperBurstStage: 0 | 1 = 0;
  private readonly sniperLockedTarget = new THREE.Vector3();
  private hasLockedAim = false;

  /** [Phase 82] 3-Stage Heavy Mechanical Booster Leap State */
  private readonly leapCooldownDuration = 6.0;
  private readonly leapPrepDuration = 0.18;
  private readonly leapAirDuration = 0.6;
  private readonly leapLandDuration = 0.15;
  private readonly leapPeakHeight = 3.85;
  private leapCooldownTimer = 0.8;
  private leapPhase: 'NONE' | 'PREP' | 'AIR' | 'LAND' = 'NONE';
  private leapStageTimer = 0;
  private leapExhaustTick = 0;
  private readonly leapHorizontalVel = new THREE.Vector3();

  private walkPhase = 0;
  private readonly sniperLaserMat: THREE.MeshBasicMaterial;
  private readonly sniperLaserMesh: THREE.Mesh;

  constructor(
    spawnPosition: THREE.Vector3,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    waveHpMultiplier = 1.0
  ) {
    super(spawnPosition, bulletPool, particles, 'ranged', waveHpMultiplier);

    // [Phase 82] Wide 4-legged heavy mech hitbox matching 1.38 scale (radius 2.25m, Y: 0.0m ~ 3.20m)
    this.worldHitRadius = 2.25;
    this.worldHitHeight = 3.2;

    this.sniperRig = buildSniperRemakeModel();
    this.sniperRig.leapThrusterGroup.visible = false;
    this.mesh.add(this.sniperRig.group);
    this.registerCustomEmissiveMaterials(this.sniperRig.emissiveMaterials);
    this.registerXRayMeshes(
      attachXRaySilhouetteMeshes(this.sniperRig.group, this.xrayMaterial)
    );

    this.sniperLaserMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.sniperLaserMesh = new THREE.Mesh(
      _sharedSniperLaserGeo,
      this.sniperLaserMat
    );
    this.sniperLaserMesh.castShadow = false;
    this.sniperLaserMesh.receiveShadow = false;
    this.sniperLaserMesh.visible = false;
    this.sniperLaserMesh.renderOrder = 3;
    this.mesh.add(this.sniperLaserMesh);

    this.updateBoundingVolumes();
  }

  /**
   * Computes a validated, unobstructed retreat vector (15m ~ 18m) away from the player
   * and starts Stage 1 (Hydraulic Pre-Charge / 0.18s) of the Mechanical Booster Leap.
   */
  private tryInitiateBoosterLeap(
    awayDir: THREE.Vector3,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager
  ): boolean {
    const baseYaw = Math.atan2(awayDir.x, awayDir.z);
    const angleOffsets = [0, 0.42, -0.42, 0.84, -0.84, 1.25, -1.25];
    const desiredDist = 16.8; // Target 15m ~ 18m disengage leap
    const halfExtent = Math.max(0.95, this.collisionRadius * 0.78);
    const safeLimit = Math.max(10, arenaLimit - 2.2);
    _leapProbeSize.set(halfExtent * 2, 2.5, halfExtent * 2);

    let bestDist = 0;
    let bestDirX = awayDir.x;
    let bestDirZ = awayDir.z;

    for (let a = 0; a < angleOffsets.length; a++) {
      const yaw = baseYaw + angleOffsets[a];
      const dx = Math.sin(yaw);
      const dz = Math.cos(yaw);

      let clearDist = 0;
      const steps = 8;
      for (let s = 1; s <= steps; s++) {
        const testDist = (desiredDist * s) / steps;
        const tx = this.mesh.position.x + dx * testDist;
        const tz = this.mesh.position.z + dz * testDist;

        if (Math.abs(tx) > safeLimit || Math.abs(tz) > safeLimit) {
          break;
        }

        _leapProbeCenter.set(tx, 1.25, tz);
        _leapProbeBox.setFromCenterAndSize(_leapProbeCenter, _leapProbeSize);
        let blocked = false;
        for (let o = 0; o < obstacles.length; o++) {
          if (_leapProbeBox.intersectsBox(obstacles[o].boundingBox)) {
            blocked = true;
            break;
          }
        }
        if (blocked) {
          break;
        }
        clearDist = testDist;
      }

      if (clearDist > bestDist) {
        bestDist = clearDist;
        bestDirX = dx;
        bestDirZ = dz;
        if (clearDist >= desiredDist - 0.1) {
          break;
        }
      }
    }

    // Require at least 7.0m of clear retreat corridor to launch leap
    if (bestDist < 7.0) {
      return false;
    }

    const finalLeapDist = THREE.MathUtils.clamp(bestDist, 7.0, 17.8);
    const horizSpeed = finalLeapDist / this.leapAirDuration;
    this.leapHorizontalVel.set(bestDirX * horizSpeed, 0, bestDirZ * horizSpeed);
    this.leapPhase = 'PREP';
    this.leapStageTimer = 0;
    this.leapExhaustTick = 0;
    this.leapCooldownTimer = this.leapCooldownDuration;

    // Cancel any partial laser aim while preparing booster leap
    this.sniperAimTimer = 0;
    this.sniperBurstStage = 0;
    this.hasLockedAim = false;
    this.sniperLaserMesh.visible = false;

    // Stage 1: Ignite under-chassis pre-heat glow ring (flame pillar stays off until Stage 2)
    this.sniperRig.leapThrusterGroup.visible = true;
    this.sniperRig.leapPreheatRing.visible = true;
    this.sniperRig.leapFlameGroup.visible = false;

    _hoverExhaustPos.set(this.mesh.position.x, 0.3, this.mesh.position.z);
    particles.spawnImpactBurst(_hoverExhaustPos, 0x38bdf8, 5, 2.2);
    return true;
  }

  /**
   * Spawns a 360-degree radial Ground Dust Shockwave Ring on heavy mechanical landing.
   */
  private spawnLandingDustRing(particles: ParticlePoolManager): void {
    const ringPoints = 8;
    const ringRadius = 1.65;
    for (let i = 0; i < ringPoints; i++) {
      const angle = (i / ringPoints) * Math.PI * 2;
      _hoverExhaustPos.set(
        this.mesh.position.x + Math.cos(angle) * ringRadius,
        0.18,
        this.mesh.position.z + Math.sin(angle) * ringRadius
      );
      particles.spawnImpactBurst(
        _hoverExhaustPos,
        i % 2 === 0 ? 0xd6b98c : 0x94a3b8,
        2,
        2.1
      );
    }
    _hoverExhaustPos.set(this.mesh.position.x, 0.22, this.mesh.position.z);
    particles.spawnImpactBurst(_hoverExhaustPos, 0xf59e0b, 6, 3.0);
  }

  public override update(
    dt: number,
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    _enemyManager: EnemyManager,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;

    if (
      this.isDropSequenceActive &&
      this.updateDropInAndLanding(dt, particles, onCameraShake)
    ) {
      this.updateCustomHitFlash(dt);
      this.updateBoundingVolumes();
      return;
    }

    this.leapCooldownTimer = Math.max(0, this.leapCooldownTimer - dt);

    const targetPos = this.resolvePrimaryPlayerTarget(playerMech, allBots);
    _toPlayerDir.set(
      targetPos.x - this.mesh.position.x,
      0,
      targetPos.z - this.mesh.position.z
    );
    const dist = _toPlayerDir.length();
    if (dist > 0.001) {
      _toPlayerDir.divideScalar(dist);
    } else {
      _toPlayerDir.set(0, 0, 1);
    }

    const baseChassisY = 1.18;

    // ---- STATE A: 3-STAGE HEAVY MECHANICAL BOOSTER LEAP SEQUENCE ----
    if (this.leapPhase !== 'NONE') {
      this.aiState = 'EVADE';
      this.leapStageTimer += dt;

      // Always face player while executing mechanical disengage
      const lookYaw = Math.atan2(_toPlayerDir.x, _toPlayerDir.z);
      this.mesh.rotation.y = lookYaw;
      this.sniperRig.turretGroup.rotation.set(0, 0, 0);

      // Recover cannon recoil smoothly
      const recoilLerp = 1 - Math.exp(-12 * dt);
      this.sniperRig.leftCannonPivot.position.z = THREE.MathUtils.lerp(
        this.sniperRig.leftCannonPivot.position.z,
        0.08,
        recoilLerp
      );
      this.sniperRig.rightCannonPivot.position.z = THREE.MathUtils.lerp(
        this.sniperRig.rightCannonPivot.position.z,
        0.08,
        recoilLerp
      );

      if (this.leapPhase === 'PREP') {
        // [Stage 1: Hydraulic Pre-Charge & Crouch (0.18s)]
        const prepProgress = THREE.MathUtils.clamp(
          this.leapStageTimer / this.leapPrepDuration,
          0,
          1
        );
        this.velocity.set(0, 0, 0);
        this.mesh.position.y = 0;

        // Compress chassis down on hydraulic cylinders & brace 4 legs outward
        this.sniperRig.chassisGroup.position.y =
          baseChassisY - prepProgress * 0.34;
        this.sniperRig.chassisGroup.rotation.x = prepProgress * 0.12;

        for (let i = 0; i < this.sniperRig.spiderLegs.length; i++) {
          const leg = this.sniperRig.spiderLegs[i];
          leg.hipPivot.rotation.y = leg.baseYaw;
          leg.hipPivot.rotation.x = -prepProgress * 0.32;
          leg.kneePivot.rotation.x = prepProgress * 0.48;
        }

        // Expand cyan/red under-chassis pre-heat glow ring
        this.sniperRig.leapThrusterGroup.visible = true;
        this.sniperRig.leapPreheatRing.visible = true;
        this.sniperRig.leapFlameGroup.visible = false;
        this.sniperRig.leapPreheatRing.scale.setScalar(
          0.7 + prepProgress * 0.65
        );

        if (this.leapStageTimer >= this.leapPrepDuration) {
          // Transition to Stage 2: Explosive Booster Propulsion!
          this.leapPhase = 'AIR';
          this.leapStageTimer = 0;
          this.sniperRig.leapFlameGroup.visible = true;
          _hoverExhaustPos.set(
            this.mesh.position.x,
            0.35,
            this.mesh.position.z
          );
          particles.spawnImpactBurst(_hoverExhaustPos, 0xf97316, 8, 3.4);
          particles.spawnImpactBurst(_hoverExhaustPos, 0x38bdf8, 6, 2.8);
        }
      } else if (this.leapPhase === 'AIR') {
        // [Stage 2: Booster Propulsion & Rigid Locked Pose (0.60s)]
        const t = THREE.MathUtils.clamp(
          this.leapStageTimer / this.leapAirDuration,
          0,
          1
        );

        const prevX = this.mesh.position.x;
        const prevZ = this.mesh.position.z;
        const halfExtent = Math.max(0.95, this.collisionRadius * 0.78);

        CollisionSystem.resolvePredictiveObstacleMovement(
          this.mesh.position,
          this.leapHorizontalVel,
          halfExtent,
          dt,
          obstacles
        );
        this.mesh.position.x = THREE.MathUtils.clamp(
          this.mesh.position.x,
          -arenaLimit,
          arenaLimit
        );
        this.mesh.position.z = THREE.MathUtils.clamp(
          this.mesh.position.z,
          -arenaLimit,
          arenaLimit
        );

        // Parabolic booster trajectory
        this.mesh.position.y = Math.sin(t * Math.PI) * this.leapPeakHeight;
        this.sniperRig.chassisGroup.position.y = baseChassisY;
        this.sniperRig.chassisGroup.rotation.x = -Math.sin(t * Math.PI) * 0.24;

        const actualVx = dt > 0.0001 ? (this.mesh.position.x - prevX) / dt : 0;
        const actualVz = dt > 0.0001 ? (this.mesh.position.z - prevZ) / dt : 0;
        this.velocity.set(actualVx, 0, actualVz);

        // Mechanical Locked Pose: all 4 legs fold rigidly under/rearward with ZERO biological waving
        const lockLerp = 1 - Math.exp(-26 * dt);
        for (let i = 0; i < this.sniperRig.spiderLegs.length; i++) {
          const leg = this.sniperRig.spiderLegs[i];
          const lockedYaw = leg.baseYaw * 1.12;
          leg.hipPivot.rotation.y = THREE.MathUtils.lerp(
            leg.hipPivot.rotation.y,
            lockedYaw,
            lockLerp
          );
          leg.hipPivot.rotation.x = THREE.MathUtils.lerp(
            leg.hipPivot.rotation.x,
            0.46,
            lockLerp
          );
          leg.kneePivot.rotation.x = THREE.MathUtils.lerp(
            leg.kneePivot.rotation.x,
            -0.78,
            lockLerp
          );
        }

        // Intense booster flame pillar under chassis
        this.sniperRig.leapThrusterGroup.visible = true;
        this.sniperRig.leapPreheatRing.visible = true;
        this.sniperRig.leapFlameGroup.visible = true;
        const flamePulse = 0.92 + Math.sin(this.leapStageTimer * 62) * 0.26;
        this.sniperRig.leapFlameGroup.scale.set(1.05, flamePulse, 1.05);

        this.leapExhaustTick += dt;
        if (this.leapExhaustTick >= 0.04) {
          this.leapExhaustTick = 0;
          _hoverExhaustPos.set(
            this.mesh.position.x,
            Math.max(0.25, this.mesh.position.y + 0.35),
            this.mesh.position.z
          );
          particles.spawnImpactBurst(
            _hoverExhaustPos,
            Math.random() > 0.4 ? 0xf97316 : 0x38bdf8,
            2,
            1.8
          );
        }

        if (t >= 1.0) {
          // Transition to Stage 3: Heavy Hydraulic Landing & Ground Dust Shockwave Ring!
          this.leapPhase = 'LAND';
          this.leapStageTimer = 0;
          this.mesh.position.y = 0;
          this.velocity.set(0, 0, 0);
          this.sniperRig.leapFlameGroup.visible = false;
          this.spawnLandingDustRing(particles);
        }
      } else if (this.leapPhase === 'LAND') {
        // [Stage 3: Heavy Hydraulic Shock-Absorption Landing (0.15s)]
        const landProgress = THREE.MathUtils.clamp(
          this.leapStageTimer / this.leapLandDuration,
          0,
          1
        );
        // Hydraulic compression curve: deep impact crouch at t=0.25, smooth piston recovery to 1.0
        const shockCurve = Math.sin(landProgress * Math.PI);
        this.mesh.position.y = 0;
        this.velocity.set(0, 0, 0);

        this.sniperRig.chassisGroup.position.y =
          baseChassisY - shockCurve * 0.38;
        this.sniperRig.chassisGroup.rotation.x = shockCurve * 0.14;

        // 4 legs splay outward and absorb vertical load via hydraulic dampers
        for (let i = 0; i < this.sniperRig.spiderLegs.length; i++) {
          const leg = this.sniperRig.spiderLegs[i];
          leg.hipPivot.rotation.y = THREE.MathUtils.lerp(
            leg.hipPivot.rotation.y,
            leg.baseYaw,
            0.35 + landProgress * 0.65
          );
          leg.hipPivot.rotation.x = -shockCurve * 0.36;
          leg.kneePivot.rotation.x = shockCurve * 0.52;
        }

        this.sniperRig.leapPreheatRing.scale.setScalar(
          1.2 * (1.0 - landProgress * 0.6)
        );

        if (this.leapStageTimer >= this.leapLandDuration) {
          this.leapPhase = 'NONE';
          this.sniperRig.chassisGroup.position.y = baseChassisY;
          this.sniperRig.chassisGroup.rotation.x = 0;
          this.sniperRig.leapThrusterGroup.visible = false;
          this.sniperCooldownTimer = Math.min(this.sniperCooldownTimer, 0.22);
        }
      }

      this.updateCustomHitFlash(dt);
      this.updateBurnDotState(dt, particles);
      this.updateBoundingVolumes();
      return;
    }

    // ---- STATE B: PATROL (NO LIVING TARGET) OR NORMAL COMBAT, KITING, OR LEAP TRIGGER ----
    const playerAlive = playerMech.hp > 0 && playerMech.rootGroup.visible;
    let speed = 0;
    let isKitingBackward = false;
    let isPatrolling = false;
    let patrolScanYaw = 0;

    if (!playerAlive) {
      // [Phase 97 Req 2] Player awaiting respawn: drop sniper aim/laser & patrol calmly with 4-legged walk
      isPatrolling = true;
      this.sniperAimTimer = 0;
      this.sniperBurstStage = 0;
      this.hasLockedAim = false;
      this.sniperLaserMesh.visible = false;

      const patrolRes = this.executeTacticalPatrol(
        dt,
        this.chargeSpeed * 0.62,
        allBots,
        this.sniperRig.group,
        arenaLimit,
        obstacles,
        3.2
      );
      speed = patrolRes.speed;
      patrolScanYaw = patrolRes.isScanning ? patrolRes.scanYawOffset : 0;
    } else {
      this.resetPatrolState();

      const hasLos = this.hasClearLineOfSight(targetPos, dist, obstacles);
      let activeMoveSpeed = 0;

      // Trigger 3-Stage Mechanical Booster Leap immediately if player intrudes inside 14m and leap cooldown is ready
      if (dist < this.sniperSafeDistance && this.leapCooldownTimer <= 0) {
        _leapCandidateDir.copy(_toPlayerDir).multiplyScalar(-1.0);
        if (
          this.tryInitiateBoosterLeap(
            _leapCandidateDir,
            arenaLimit,
            obstacles,
            particles
          )
        ) {
          this.updateCustomHitFlash(dt);
          this.updateBurnDotState(dt, particles);
          this.updateBoundingVolumes();
          return;
        }
      }

      if (hasLos && dist <= this.sniperEffectiveRange) {
        if (dist < this.sniperSafeDistance) {
          // Leap is on cooldown -> fall back to mechanical quadrupedal kiting
          this.aiState = 'EVADE';
          isKitingBackward = true;
          _survivalKiteBackDir.copy(_toPlayerDir).multiplyScalar(-1.0);
          this.computeSurvivalDirectChargeDir(
            _survivalKiteBackDir,
            targetPos,
            dist,
            allBots,
            obstacles,
            _survivalChargeDir
          );
          activeMoveSpeed = this.chargeSpeed;
        } else {
          this.aiState = 'ATTACK';
          isKitingBackward = false;
          activeMoveSpeed = 0;
        }

        if (this.sniperCooldownTimer > 0) {
          this.sniperCooldownTimer = Math.max(0, this.sniperCooldownTimer - dt);
          this.sniperLaserMesh.visible = false;
          _aimTargetPoint.copy(targetPos);
        } else {
          const currentAimDuration =
            this.sniperBurstStage === 0
              ? this.sniperFirstAimDuration
              : this.sniperSecondAimDuration;
          this.sniperAimTimer += dt;
          const lockThreshold = currentAimDuration - 0.24;

          if (this.sniperAimTimer < lockThreshold) {
            if (!this.hasLockedAim) {
              this.sniperLockedTarget.copy(targetPos);
              this.hasLockedAim = true;
            } else {
              this.sniperLockedTarget.lerp(
                targetPos,
                1 - Math.exp(-14.0 * dt)
              );
            }
          }
          _aimTargetPoint.copy(this.sniperLockedTarget);
        }
      } else {
        this.aiState = 'CHASE';
        this.sniperAimTimer = 0;
        this.sniperBurstStage = 0;
        this.hasLockedAim = false;
        this.sniperLaserMesh.visible = false;
        _aimTargetPoint.copy(targetPos);

        this.computeSurvivalDirectChargeDir(
          _toPlayerDir,
          targetPos,
          dist,
          allBots,
          obstacles,
          _survivalChargeDir
        );
        activeMoveSpeed = this.chargeSpeed;
      }

      speed = this.executeRelentlessForwardCharge(
        dt,
        _survivalChargeDir,
        _toPlayerDir,
        activeMoveSpeed,
        this.sniperRig.group,
        arenaLimit,
        obstacles,
        isKitingBackward
      );
    }

    // 4-Legged Heavy Mechanical Quadruped Step-and-Lock Gait Animation (crisp hydraulic actuation)
    this.sniperRig.chassisGroup.rotation.x = THREE.MathUtils.lerp(
      this.sniperRig.chassisGroup.rotation.x,
      0,
      1 - Math.exp(-10 * dt)
    );

    if (speed > 0.2) {
      const strideSign = isKitingBackward ? -1.0 : 1.0;
      this.walkPhase += dt * (5.6 + speed * 1.15) * strideSign;

      for (let i = 0; i < this.sniperRig.spiderLegs.length; i++) {
        const leg = this.sniperRig.spiderLegs[i];
        const phase = this.walkPhase + leg.phaseOffset;
        // Quantized/steepened mechanical hydraulic wave instead of soft organic sine wave
        const rawSin = Math.sin(phase);
        const mechSwing = Math.sign(rawSin) * Math.pow(Math.abs(rawSin), 0.65);
        const lift = Math.max(0, Math.cos(phase));
        const mechLift = Math.pow(lift, 0.75);

        leg.hipPivot.rotation.y = leg.baseYaw + mechSwing * 0.2;
        leg.hipPivot.rotation.x = -mechLift * 0.22;
        leg.kneePivot.rotation.x = mechLift * 0.34;
      }

      this.sniperRig.chassisGroup.position.y =
        baseChassisY + Math.abs(Math.sin(this.walkPhase * 2.0)) * 0.04;
    } else {
      const idleLerp = 1 - Math.exp(-14 * dt);
      for (let i = 0; i < this.sniperRig.spiderLegs.length; i++) {
        const leg = this.sniperRig.spiderLegs[i];
        leg.hipPivot.rotation.y = THREE.MathUtils.lerp(leg.hipPivot.rotation.y, leg.baseYaw, idleLerp);
        leg.hipPivot.rotation.x = THREE.MathUtils.lerp(leg.hipPivot.rotation.x, 0, idleLerp);
        leg.kneePivot.rotation.x = THREE.MathUtils.lerp(leg.kneePivot.rotation.x, 0, idleLerp);
      }
      this.sniperRig.chassisGroup.position.y = THREE.MathUtils.lerp(
        this.sniperRig.chassisGroup.position.y,
        baseChassisY,
        idleLerp
      );
    }

    // Track upper twin-cannon turret smoothly toward target (or scan left/right during patrol pauses)
    if (isPatrolling) {
      this.sniperRig.turretGroup.rotation.set(
        0,
        THREE.MathUtils.lerp(
          this.sniperRig.turretGroup.rotation.y,
          patrolScanYaw,
          1 - Math.exp(-6.5 * dt)
        ),
        0
      );
    } else {
      const aimWorldYaw = Math.atan2(
        _aimTargetPoint.x - this.mesh.position.x,
        _aimTargetPoint.z - this.mesh.position.z
      );
      this.sniperRig.turretGroup.rotation.set(
        0,
        aimWorldYaw - this.mesh.rotation.y,
        0
      );
    }

    // Recover Left & Right sniper cannon recoil smoothly
    const cannonRecoilLerp = 1 - Math.exp(-12 * dt);
    this.sniperRig.leftCannonPivot.position.z = THREE.MathUtils.lerp(
      this.sniperRig.leftCannonPivot.position.z,
      0.08,
      cannonRecoilLerp
    );
    this.sniperRig.rightCannonPivot.position.z = THREE.MathUtils.lerp(
      this.sniperRig.rightCannonPivot.position.z,
      0.08,
      cannonRecoilLerp
    );

    // Alternating Twin Cannon Laser Sight & Hitscan Sniper Shot (Left 60 dmg -> 0.6s -> Right 60 dmg -> 2.2s reload)
    if (this.sniperAimTimer > 0 && !this.isDead) {
      const currentAimDuration =
        this.sniperBurstStage === 0
          ? this.sniperFirstAimDuration
          : this.sniperSecondAimDuration;
      const activeMuzzle =
        this.sniperBurstStage === 0
          ? this.sniperRig.leftMuzzlePoint
          : this.sniperRig.rightMuzzlePoint;

      const invScale = 1.0 / this.visualScale;
      this.mesh.updateMatrixWorld(true);
      activeMuzzle.getWorldPosition(_sniperMuzzleWorld);

      _sniperShotDir.set(
        this.sniperLockedTarget.x - _sniperMuzzleWorld.x,
        0,
        this.sniperLockedTarget.z - _sniperMuzzleWorld.z
      );
      const beamLenWorld = Math.max(1.0, _sniperShotDir.length());
      _sniperShotDir.divideScalar(beamLenWorld);

      const lockThreshold = currentAimDuration - 0.24;
      const isFinalWarning = this.sniperAimTimer >= lockThreshold;

      _sniperLocalMuzzle.copy(_sniperMuzzleWorld);
      this.mesh.worldToLocal(_sniperLocalMuzzle);
      this.sniperLaserMesh.position.copy(_sniperLocalMuzzle);
      this.sniperLaserMesh.lookAt(
        this.sniperLockedTarget.x,
        _sniperMuzzleWorld.y,
        this.sniperLockedTarget.z
      );

      const localThickness = (isFinalWarning ? 0.08 : 0.04) * invScale;
      const localBeamLen = beamLenWorld * invScale;
      this.sniperLaserMesh.scale.set(
        localThickness,
        localThickness,
        localBeamLen
      );
      this.sniperLaserMat.color.setHex(isFinalWarning ? 0xfef08a : 0xff2244);
      this.sniperLaserMat.opacity = isFinalWarning
        ? Math.floor(this.sniperAimTimer * 32) % 2 === 0
          ? 1.0
          : 0.35
        : 0.85;
      this.sniperLaserMesh.visible = true;

      if (this.sniperAimTimer >= currentAimDuration) {
        this.sniperAimTimer = 0;
        this.hasLockedAim = false;
        this.sniperLaserMesh.visible = false;

        // Kick active cannon barrel back for crisp alternating visual feedback
        if (this.sniperBurstStage === 0) {
          this.sniperRig.leftCannonPivot.position.z = -0.36;
          this.sniperBurstStage = 1; // Immediately follow up with Right Cannon after 0.60s!
          this.sniperCooldownTimer = 0;
        } else {
          this.sniperRig.rightCannonPivot.position.z = -0.36;
          this.sniperBurstStage = 0;
          this.sniperCooldownTimer = this.sniperReloadDuration; // 2.2s full reload
        }

        particles.spawnMuzzleFlash(
          _sniperMuzzleWorld,
          _sniperShotDir,
          0x38bdf8,
          1.85
        );

        const maxBeamDist = 82.0;
        let hitDist = maxBeamDist;
        _sniperRayOrigin.set(_sniperMuzzleWorld.x, 1.35, _sniperMuzzleWorld.z);
        _losRaycaster.set(_sniperRayOrigin, _sniperShotDir);
        _losRaycaster.near = 0;
        _losRaycaster.far = maxBeamDist;

        for (let i = 0; i < obstacles.length; i++) {
          const hit = _losRaycaster.ray.intersectBox(
            obstacles[i].boundingBox,
            _sniperHitPt
          );
          if (hit) {
            const d = _sniperRayOrigin.distanceTo(hit);
            if (d < hitDist) {
              hitDist = d;
            }
          }
        }

        if (playerMech.hp > 0 && playerMech.rootGroup.visible) {
          const playerHit = _losRaycaster.ray.intersectBox(
            playerMech.boundingBox,
            _sniperHitPt
          );
          if (playerHit) {
            const pDist = _sniperRayOrigin.distanceTo(playerHit);
            if (pDist <= hitDist) {
              const shouldShake = playerMech.applyDamage(
                this.sniperDamage,
                false,
                this.callsign
              );
              if (shouldShake) {
                onCameraShake?.(0.28, 0.16);
              }
            }
          }
        }

        _sniperBeamEnd
          .copy(_sniperMuzzleWorld)
          .addScaledVector(_sniperShotDir, hitDist);
        particles.spawnSniperBeamTrail(_sniperMuzzleWorld, _sniperBeamEnd);
      }
    }

    this.updateCustomHitFlash(dt);
    this.updateBurnDotState(dt, particles);
    this.updateBoundingVolumes();
  }

  public override dispose(): void {
    this.sniperLaserMat.dispose();
    this.sniperRig.instanceMaterials.forEach((m) => m.dispose());
    super.dispose();
  }
}

/**
 * [Phase 81 & Phase 82] 포격형 중장갑 몹 (`ArtilleryEnemy` — SIEGE-ARTILLERY):
 * - 양팔 대신 두꺼운 측면 중장갑판, 등 뒤 **전방 상향(`55°~65°` 고각)을 조준하는 좌/우 4연장 클러스터 캐논 포드(총 8문)**를
 *   탑재한 2족 보행 중형 화포 기체 (`visualScale: 1.72`, `worldHitRadius: 2.65m`, `worldHitHeight: 5.20m`, `2,500 HP`).
 * - **[Phase 82] 고각 곡사 포격(High-Arc Parabolic Artillery) + 붉은 탄착 경고 원**:
 *   등짝의 4연장 클러스터 포신들이 개별 반동(Individual Barrel Recoil)하며 하늘 높이 곡사 포탄을 쏘아 올리고,
 *   플레이어 주변 바닥에 **`0.92초` 동안 붉은색 탄착 경고 원(Warning Circle)**이 표시된 뒤
 *   하늘에서 포탄이 가파른 각도로 내리꽂히며 범위 폭발(`40` AOE 데미지 × 5발)을 일으킵니다.
 * - **[Phase 82] 근접 호버 모드 및 다리 완전 수납**:
 *   플레이어가 `18m` 이내로 접근하면 2개의 다리 관절(고관절/무릎/발목)을 차체 하부 뒤쪽으로 완전히 접어 수납(Retraction)하고,
 *   하부 호버 스러스터 화염 및 지면 먼지 링을 뿜으며 `9.0 m/s`로 미끄러지듯 안전 거리(`26m`)까지 호버링 이탈합니다.
 */
export class ArtilleryEnemy extends SurvivalEnemy {
  private readonly artilleryRig: ClusterArtilleryModelRig;
  private readonly artilleryEffectiveRange = 54.0;
  private readonly hoverEnterDistance = 18.0;
  private readonly hoverExitDistance = 26.0;
  private readonly hoverMoveSpeed = 9.0;

  private readonly mortarCycleInterval = 3.8;
  private mortarCooldownTimer = 0.85;
  private siegeAnimTimer = 0;
  private readonly siegeAnimDuration = 1.25;
  private mortarFiredInCycle = false;

  /** [Phase 93 & 94] 8-Shell Vertical Launch & Plunge Wide-Spread Salvo Queue (matching 2x4 dorsal cluster barrels) */
  private salvoRemainingCount = 0;
  private salvoShotTimer = 0;
  private readonly salvoShotInterval = 0.085;
  private readonly salvoTotalCount = 8;
  private salvoCurrentIndex = 0;
  private readonly salvoTargetSnapshot = new THREE.Vector3();

  /** Hover Mode Switching & Leg Retraction state */
  private isHoverMode = false;
  private hoverBlend = 0;
  private hoverAnimTime = 0;
  private hoverExhaustTick = 0;
  private legStepPhase = 0;

  constructor(
    spawnPosition: THREE.Vector3,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    waveHpMultiplier = 1.0
  ) {
    super(spawnPosition, bulletPool, particles, 'artillery', waveHpMultiplier);

    // [Phase 82] Generous heavy-armor hitbox matching 1.72 scale (radius 2.65m, Y: 0.0m ~ 5.20m)
    this.worldHitRadius = 2.65;
    this.worldHitHeight = 5.2;

    this.artilleryRig = buildArtilleryRemakeModel();
    this.mesh.add(this.artilleryRig.group);
    this.registerCustomEmissiveMaterials(this.artilleryRig.emissiveMaterials);
    this.registerXRayMeshes(
      attachXRaySilhouetteMeshes(this.artilleryRig.group, this.xrayMaterial)
    );
    this.updateBoundingVolumes();
  }

  /**
   * [Phase 82] Fires a single high-arc parabolic artillery shell from one of the 8 individual
   * forward-upward dorsal cluster barrels, kicking that specific barrel back and spawning a
   * pooled Red Ground Warning Circle (`0.92s`) with a 3D falling artillery shell!
   */
  private fireSingleBarrageMissileInSalvo(
    salvoIdx: number,
    _salvoTotal: number,
    targetPos: THREE.Vector3,
    enemyManager: EnemyManager,
    arenaLimit: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    this.artilleryRig.group.updateMatrixWorld(true);
    const useLeftPod = salvoIdx % 2 === 0;
    const barrelSlot = Math.floor(salvoIdx / 2) % 4;

    const activeBarrels = useLeftPod
      ? this.artilleryRig.leftBarrels
      : this.artilleryRig.rightBarrels;
    const activeMuzzles = useLeftPod
      ? this.artilleryRig.leftMuzzles
      : this.artilleryRig.rightMuzzles;

    const barrelGroup = activeBarrels[barrelSlot] ?? activeBarrels[0];
    const muzzleNode = activeMuzzles[barrelSlot] ?? activeMuzzles[0];
    muzzleNode.getWorldPosition(_podLaunchWorld);

    // Kick ONLY the firing barrel backward along its local elevation axis
    if (barrelGroup) {
      barrelGroup.position.y = 0.05;
    }

    // [Phase 93] Pure vertical skyward muzzle blast (+Y) matching 85° dorsal cluster cannon elevation
    const forwardYaw = this.mesh.rotation.y;
    _barrageShotDir.set(0, 1, 0);

    particles.spawnMuzzleFlash(
      _podLaunchWorld,
      _barrageShotDir,
      0xf97316,
      2.35
    );
    particles.spawnMortarSkywardLaunch(_podLaunchWorld);
    if (salvoIdx === 0) {
      onCameraShake?.(0.32, 0.2);
    }

    // [Phase 94 Req 1] Wide-Spread 8-Shell Carpet Bombardment (10m ~ 14m outer zone, zero stacked overlap)
    // Shell 0 targets player center; Shells 1..7 evenly fan across mid (6.5~9m) and wide outer (10.5~13.8m) rings
    let impactX = targetPos.x;
    let impactZ = targetPos.z;
    if (salvoIdx === 0) {
      impactX += (Math.random() - 0.5) * 2.4;
      impactZ += (Math.random() - 0.5) * 2.4;
    } else {
      const outerCount = Math.max(1, _salvoTotal - 1);
      const clusterAngle =
        ((salvoIdx - 1) / outerCount) * Math.PI * 2 +
        forwardYaw +
        (Math.random() - 0.5) * 0.34;
      const isWideOuter = salvoIdx % 2 === 0;
      const clusterRadius = isWideOuter
        ? 10.5 + Math.random() * 3.3
        : 6.5 + Math.random() * 2.5;
      impactX += Math.cos(clusterAngle) * clusterRadius;
      impactZ += Math.sin(clusterAngle) * clusterRadius;
    }

    const safeBound = Math.max(10, arenaLimit - 2.5);
    _mortarOriginWorld.set(
      THREE.MathUtils.clamp(impactX, -safeBound, safeBound),
      0.04,
      THREE.MathUtils.clamp(impactZ, -safeBound, safeBound)
    );

    // Spawn 0.92s Red Ground Warning Circle + Phase 93 Vertical Ascent & 90° Vertical Plunge Shell (40 AOE damage per shell)
    enemyManager.spawnOrbitalStrikeZone(
      _mortarOriginWorld,
      4.4,
      0.92,
      40,
      _podLaunchWorld,
      this.callsign
    );
  }

  public override update(
    dt: number,
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    enemyManager: EnemyManager,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;

    if (
      this.isDropSequenceActive &&
      this.updateDropInAndLanding(dt, particles, onCameraShake)
    ) {
      this.updateCustomHitFlash(dt);
      this.updateBoundingVolumes();
      return;
    }

    const targetPos = this.resolvePrimaryPlayerTarget(playerMech, allBots);
    _toPlayerDir.set(
      targetPos.x - this.mesh.position.x,
      0,
      targetPos.z - this.mesh.position.z
    );
    const dist = _toPlayerDir.length();
    if (dist > 0.001) {
      _toPlayerDir.divideScalar(dist);
    } else {
      _toPlayerDir.set(0, 0, 1);
    }

    const playerAlive = playerMech.hp > 0 && playerMech.rootGroup.visible;
    let speed = 0;

    if (!playerAlive) {
      // [Phase 97 Req 2] Player awaiting respawn: stop hovering & artillery salvos, patrol on heavy bipedal legs
      this.isHoverMode = false;
      this.salvoRemainingCount = 0;
      this.siegeAnimTimer = 0;
      this.mortarFiredInCycle = false;

      const patrolRes = this.executeTacticalPatrol(
        dt,
        this.chargeSpeed * 0.64,
        allBots,
        this.artilleryRig.group,
        arenaLimit,
        obstacles,
        2.4
      );
      speed = patrolRes.speed;
      if (patrolRes.isScanning) {
        this.artilleryRig.hullGroup.rotation.y = THREE.MathUtils.lerp(
          this.artilleryRig.hullGroup.rotation.y,
          patrolRes.scanYawOffset * 0.55,
          1 - Math.exp(-5.0 * dt)
        );
      } else {
        this.artilleryRig.hullGroup.rotation.y = THREE.MathUtils.lerp(
          this.artilleryRig.hullGroup.rotation.y,
          0,
          1 - Math.exp(-7.0 * dt)
        );
      }
    } else {
      this.resetPatrolState();
      this.artilleryRig.hullGroup.rotation.y = THREE.MathUtils.lerp(
        this.artilleryRig.hullGroup.rotation.y,
        0,
        1 - Math.exp(-8.0 * dt)
      );

      // 1. Hover Mode Hysteresis Switch (Enter <= 18m, Exit >= 26m)
      if (!this.isHoverMode && dist <= this.hoverEnterDistance) {
        this.isHoverMode = true;
      } else if (this.isHoverMode && dist >= this.hoverExitDistance) {
        this.isHoverMode = false;
      }

      // 2. Process Active High-Arc Cluster Bombardment Salvo
      if (this.salvoRemainingCount > 0) {
        this.salvoShotTimer -= dt;
        if (this.salvoShotTimer <= 0) {
          this.salvoShotTimer = this.salvoShotInterval;
          this.fireSingleBarrageMissileInSalvo(
            this.salvoCurrentIndex,
            this.salvoTotalCount,
            this.salvoTargetSnapshot,
            enemyManager,
            arenaLimit,
            particles,
            onCameraShake
          );
          this.salvoCurrentIndex++;
          this.salvoRemainingCount--;
        }
      }

      const inArtilleryRange = dist <= this.artilleryEffectiveRange;
      if (this.siegeAnimTimer <= 0 && inArtilleryRange) {
        this.mortarCooldownTimer -= dt;
        if (this.mortarCooldownTimer <= 0) {
          this.mortarCooldownTimer = this.mortarCycleInterval;
          this.siegeAnimTimer = this.siegeAnimDuration;
          this.mortarFiredInCycle = false;
        }
      }

      if (this.siegeAnimTimer > 0) {
        this.siegeAnimTimer = Math.max(0, this.siegeAnimTimer - dt);
        const progress = 1.0 - this.siegeAnimTimer / this.siegeAnimDuration;
        if (progress >= 0.3 && !this.mortarFiredInCycle) {
          this.mortarFiredInCycle = true;
          this.salvoTargetSnapshot.copy(targetPos);
          this.salvoCurrentIndex = 0;
          this.salvoRemainingCount = this.salvoTotalCount;
          this.salvoShotTimer = 0;
        }
      }

      // 3. Movement Strategy: Hover Disengage (9.0 m/s) vs Bipedal Artillery Stance / Advance (5.5 m/s)
      let activeMoveSpeed = 0;
      let isKitingBackward = false;

      if (this.isHoverMode) {
        this.aiState = 'EVADE';
        isKitingBackward = true;
        _survivalKiteBackDir.copy(_toPlayerDir).multiplyScalar(-1.0);
        this.computeSurvivalDirectChargeDir(
          _survivalKiteBackDir,
          targetPos,
          dist,
          allBots,
          obstacles,
          _survivalChargeDir
        );
        activeMoveSpeed = THREE.MathUtils.lerp(
          this.chargeSpeed,
          this.hoverMoveSpeed,
          this.hoverBlend
        );
      } else if (inArtilleryRange) {
        this.aiState = 'ATTACK';
        activeMoveSpeed = 0;
      } else {
        this.aiState = 'CHASE';
        this.computeSurvivalDirectChargeDir(
          _toPlayerDir,
          targetPos,
          dist,
          allBots,
          obstacles,
          _survivalChargeDir
        );
        activeMoveSpeed = this.chargeSpeed;
      }

      speed = this.executeRelentlessForwardCharge(
        dt,
        _survivalChargeDir,
        _toPlayerDir,
        activeMoveSpeed,
        this.artilleryRig.group,
        arenaLimit,
        obstacles,
        isKitingBackward
      );
    }

    // 4. Smooth Hover Blend, Individual 4-Barrel Recoil Recovery & Forward-Upward Pod Elevation
    const targetHover = this.isHoverMode ? 1.0 : 0.0;
    this.hoverBlend = THREE.MathUtils.lerp(
      this.hoverBlend,
      targetHover,
      1 - Math.exp(-7.5 * dt)
    );
    this.hoverAnimTime += dt;

    // Recover individual barrel recoil across all 8 cluster cannon barrels
    const recoilLerp = 1 - Math.exp(-11 * dt);
    for (let b = 0; b < 4; b++) {
      const lb = this.artilleryRig.leftBarrels[b];
      if (lb) {
        lb.position.y = THREE.MathUtils.lerp(lb.position.y, 0.38, recoilLerp);
      }
      const rb = this.artilleryRig.rightBarrels[b];
      if (rb) {
        rb.position.y = THREE.MathUtils.lerp(rb.position.y, 0.38, recoilLerp);
      }
    }

    // [Phase 93] Dorsal pod elevation: pitch nearly vertical (0.08 rad ≈ 85.4° skyward) during artillery firing,
    // relaxing to angled travel stance (0.52 rad) when idle or hovering
    const salvoLiftPitch =
      this.siegeAnimTimer > 0 || this.salvoRemainingCount > 0 ? 0.08 : 0.52;
    this.artilleryRig.leftPodPivot.rotation.x = THREE.MathUtils.lerp(
      this.artilleryRig.leftPodPivot.rotation.x,
      salvoLiftPitch,
      recoilLerp
    );
    this.artilleryRig.rightPodPivot.rotation.x = THREE.MathUtils.lerp(
      this.artilleryRig.rightPodPivot.rotation.x,
      salvoLiftPitch,
      recoilLerp
    );

    // Toggle & pulse under-chassis Hover Thruster Glow Ring
    const hoverActiveVisual = this.hoverBlend > 0.06;
    this.artilleryRig.hoverThrusterGroup.visible = hoverActiveVisual;
    this.artilleryRig.hoverGroundHalo.visible = hoverActiveVisual;
    if (hoverActiveVisual) {
      const pulse = 0.92 + Math.sin(this.hoverAnimTime * 24) * 0.14;
      this.artilleryRig.hoverThrusterGroup.scale.set(
        this.hoverBlend * pulse,
        this.hoverBlend * (0.9 + Math.sin(this.hoverAnimTime * 36) * 0.22),
        this.hoverBlend * pulse
      );
      this.artilleryRig.hoverGroundHalo.scale.setScalar(
        0.82 + this.hoverBlend * 0.38 * pulse
      );
      this.artilleryRig.hoverRingMat.opacity = 0.88 * this.hoverBlend;

      // Ground dust ring & thruster exhaust particles while hovering
      this.hoverExhaustTick += dt;
      if (this.hoverExhaustTick >= 0.055) {
        this.hoverExhaustTick = 0;
        if (speed > 0.8) {
          particles.spawnThrusterBoostExhaust(
            this.mesh.position,
            this.mesh.quaternion,
            this.velocity
          );
        }
        const dustAngle = Math.random() * Math.PI * 2;
        const dustRadius = 1.25 + Math.random() * 0.95;
        _hoverExhaustPos.set(
          this.mesh.position.x + Math.cos(dustAngle) * dustRadius,
          0.22,
          this.mesh.position.z + Math.sin(dustAngle) * dustRadius
        );
        particles.spawnImpactBurst(
          _hoverExhaustPos,
          Math.random() > 0.4 ? 0x38bdf8 : 0xd6b98c,
          2,
          1.45
        );
      }
    }

    // 5. Hull & Complete Hover Mode Leg Retraction Animation (고관절·무릎·발목 완전 접힘 수납)
    const legsRig = this.artilleryRig.legsRig;
    const isMoving = speed > 0.12;
    if (isMoving && this.hoverBlend < 0.65) {
      this.legStepPhase += dt * (2.6 + speed * 0.95);
    }

    const walkSinL = isMoving ? Math.sin(this.legStepPhase) : 0;
    const walkSinR = -walkSinL;
    const walkLiftL = Math.max(0, walkSinL);
    const walkLiftR = Math.max(0, walkSinR);

    // Bipedal walk angles
    const walkHipL = walkSinL * 0.28 - walkLiftL * 0.12;
    const walkKneeL = walkLiftL * 0.36;
    const walkFootL = -(walkHipL + walkKneeL) * 0.7;

    const walkHipR = walkSinR * 0.28 - walkLiftR * 0.12;
    const walkKneeR = walkLiftR * 0.36;
    const walkFootR = -(walkHipR + walkKneeR) * 0.7;

    // Complete Hover Retraction angles: fold hip up/back, tuck lower leg & foot completely under/behind hull
    const foldHip = 1.22;
    const foldKnee = -1.94;
    const foldFoot = 0.88;

    const hb = this.hoverBlend;
    const retractedHipY = THREE.MathUtils.lerp(-0.12, 0.28, hb);
    const retractedHipZ = THREE.MathUtils.lerp(0.02, -0.34, hb);

    legsRig.leftHip.position.y = retractedHipY;
    legsRig.leftHip.position.z = retractedHipZ;
    legsRig.rightHip.position.y = retractedHipY;
    legsRig.rightHip.position.z = retractedHipZ;

    legsRig.leftHip.rotation.x = THREE.MathUtils.lerp(walkHipL, foldHip, hb);
    legsRig.leftKnee.rotation.x = THREE.MathUtils.lerp(walkKneeL, foldKnee, hb);
    legsRig.leftFoot.rotation.x = THREE.MathUtils.lerp(walkFootL, foldFoot, hb);

    legsRig.rightHip.rotation.x = THREE.MathUtils.lerp(walkHipR, foldHip, hb);
    legsRig.rightKnee.rotation.x = THREE.MathUtils.lerp(walkKneeR, foldKnee, hb);
    legsRig.rightFoot.rotation.x = THREE.MathUtils.lerp(walkFootR, foldFoot, hb);

    // Smooth hull elevation from bipedal stance (1.38) to Hover Mode (+0.62 lift + bobbing)
    const walkBounce =
      isMoving && hb < 0.5 ? Math.abs(Math.sin(this.legStepPhase * 2.0)) * 0.055 : 0;
    const hoverBob = Math.sin(this.hoverAnimTime * 5.6) * 0.06 * hb;
    this.artilleryRig.hullGroup.position.y = 1.38 + hb * 0.62 + walkBounce + hoverBob;
    this.artilleryRig.hullGroup.rotation.x = THREE.MathUtils.lerp(
      this.artilleryRig.hullGroup.rotation.x,
      hb > 0.3 ? -0.15 * hb : this.siegeAnimTimer > 0 ? -0.08 : 0,
      1 - Math.exp(-8 * dt)
    );
    this.artilleryRig.hullGroup.rotation.z = THREE.MathUtils.lerp(
      this.artilleryRig.hullGroup.rotation.z,
      isMoving && hb < 0.5 ? Math.sin(this.legStepPhase) * 0.035 : 0,
      1 - Math.exp(-8 * dt)
    );

    this.updateCustomHitFlash(dt);
    this.updateBurnDotState(dt, particles);
    this.updateBoundingVolumes();
  }

  public override dispose(): void {
    this.artilleryRig.instanceMaterials.forEach((m) => m.dispose());
    super.dispose();
  }
}

const _bossGatlingMuzzleWorld = new THREE.Vector3();
const _bossGatlingShotDir = new THREE.Vector3();
const _bossSawSparkWorld = new THREE.Vector3();
const _bossFootDustWorld = new THREE.Vector3();
const _bossNapalmOriginScratch = new THREE.Vector3();
const _bossNapalmLaunchDir = new THREE.Vector3(0, 1, 0);
const _bossLandingCandidate = new THREE.Vector3();
const _bossThrusterExhaustWorld = new THREE.Vector3();

const _annihilatorGatlingBulletSpec: ProjectileSpec = {
  speed: 105.0,
  damage: 18,
  maxLifetime: 0.9,
  radius: 0.22,
  length: 2.2,
  color: 0xfef08a,
  emissiveColor: 0xff3b1d,
  spreadAngleRad: 0.028,
  penetrating: false,
  ignoresObstacles: false,
  isExplosive: false,
  splashRadius: 0,
  hasMissileTrail: false,
};

type AnnihilatorFlightPhase =
  | 'GROUND'
  | 'TAKEOFF'
  | 'AIRBORNE'
  | 'LANDING_WARNING'
  | 'SLAM_DESCENT'
  | 'LANDING_RECOVERY';

/**
 * [Phase 84 & Phase 88] 보스급 기체 '섬멸형' (`AnnihilatorBoss` / 콜사인: `ANNIHILATOR`):
 * - 전용 고디테일 리메이크 모델(`buildAnnihilatorRemakeModel`):
 *   · 다층 경사 장갑판, 중앙 코어 발광 슬릿, 상부 방열구, 리브 볼트 디테일.
 *   · 4족 대형 유압 다리 & 3발 갈퀴 발(`Claw Foot`) — 대각선 교차 보행 + 무게중심 침하/반동 + 착지 흙먼지.
 *   · 오른팔: 8연장 개틀링 4정 묶음(`Quad-Cluster 8-Barrel Gatling`, `11m~42m` 중거리 추적 집중 연사).
 *   · 왼팔: 2겹 역회전 원형 톱날(`Dual-Layer Circular Saw`, `11m` 이내 근접 갈아버리기 + 스파크).
 *   · 등부 백팩: 상향 경사 6연장 포격형 네이팜 런처 + 하향 고출력 비행 부스터.
 * - 체력 구간(`75%`, `50%`, `25%`) 도달 시:
 *   1) 다리 수납 후 수직 비행 이탈 + 외곽 격납 컨테이너 증원 출격.
 *   2) 상공 체공 중 `4.5~5.5초` 간격으로 플레이어 위치에 공중 네이팜 포격(1초 예고 -> 4초 반경 4.5m 화염 장판).
 *   3) 소환 증원 병력 전멸 즉시 착지 구역 예고(1.5초, 반경 13m) 후 고속 강하 충격파 착지(85 피해 + 외곽 넉백)로 전장 재진입.
 */
export class AnnihilatorBoss extends SurvivalEnemy {
  private readonly bossRig: AnnihilatorRemakeModelRig;
  private readonly closeSawRange = 11.0;
  private readonly midGatlingMaxRange = 42.0;

  private readonly gatlingBurstDuration = 2.5;
  private readonly gatlingCoolingDuration = 1.8;
  private readonly gatlingFireInterval = 0.085;
  private gatlingState: 'BURST' | 'COOLING' = 'BURST';
  private gatlingPhaseTimer = 2.5;
  private gatlingShotTimer = 0;
  private gatlingSpinSpeed = 6.0;
  private gatlingRecoilOffset = 0;

  private readonly sawGrindDamage = 65;
  // [Phase 92] Heavy Armored 3-Stage Melee Cleave State Machine (WINDUP -> SWEEP -> RECOVERY)
  private sawMeleeStage: 'IDLE' | 'WINDUP' | 'SWEEP' | 'RECOVERY' = 'IDLE';
  private sawMeleeStageTimer = 0;
  private sawMeleeCooldown = 0.15;
  private sawMeleeHitApplied = false;
  private sawMeleeSparkTimer = 0;
  private sawBladeSpinSpeed = 24.0;
  private readonly sawWindupDuration = 0.34;
  private readonly sawSweepDuration = 0.26;
  private readonly sawRecoveryDuration = 0.38;
  private readonly sawBetweenSwingsCooldown = 0.16;

  // Heavy 4-legged alternating quadruped stomp walk state
  private legWalkCycle = 0;
  private prevPairSwingPositive: [boolean, boolean] = [false, false];
  private bodyWeightDip = 0;
  private bodyRollImpulse = 0;
  private corePulseTime = 0;

  // Phase 88 & 90: Flight Departure -> Aerial Napalm Support -> 17m AoE Shockwave Slam Landing State Machine
  private flightPhase: AnnihilatorFlightPhase = 'GROUND';
  private flightPhaseTimer = 0;
  private flightFoldBlend = 0;
  private airborneGraceTimer = 0;
  private aerialNapalmTimer = 2.0;
  private aerialNapalmSalvoRemaining = 0;
  private aerialNapalmSalvoSpacing = 0;
  private aerialNapalmSalvoIndex = 0;
  private readonly aerialNapalmTargets: readonly THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  private exhaustParticleTimer = 0;
  private readonly landingTargetPos = new THREE.Vector3();
  private readonly landingShockwaveRadius = 17.0;
  private readonly landingShockwaveDamage = 85;
  private readonly flightCruiseAltitude = 52.0;

  // [Phase 90, 93 & 94] Ground Combat Vertical Napalm Barrage (7.5~9.0s cooldown, 6 shells, 1.0s warn -> 4.0s R=5.2m pool)
  private groundNapalmTimer = 6.2;
  private groundNapalmSalvoRemaining = 0;
  private groundNapalmSalvoSpacing = 0;
  private groundNapalmSalvoIndex = 0;
  private napalmLauncherRecoil = 0;
  private readonly groundNapalmTargets: readonly THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];

  // [Phase 90] Boss Intro Cutscene tracking state
  private introTouchdownTriggered = false;
  private introWarningRingTriggered = false;
  private introSparkTimer = 0;

  public triggered75 = false;
  public triggered50 = false;
  public triggered25 = false;

  constructor(
    spawnPosition: THREE.Vector3,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    playerCount = 1
  ) {
    const safePlayers = Math.max(1, Math.round(playerCount));
    const playerHpScale = 1 + (safePlayers - 1) * 0.65;
    super(spawnPosition, bulletPool, particles, 'boss', playerHpScale);

    // [Phase 90] Generous 3D bounding volume covering 2-tier 4-legged lower chassis + raised upper torso & dorsal launcher
    this.worldHitRadius = 3.25;
    this.worldHitHeight = 6.4;

    this.bossRig = buildAnnihilatorRemakeModel();
    this.mesh.add(this.bossRig.group);

    this.registerCustomEmissiveMaterials(this.bossRig.emissiveMaterials);
    const xraySilhouettes = attachXRaySilhouetteMeshes(
      this.bossRig.group,
      this.xrayMaterial
    );
    this.registerXRayMeshes(xraySilhouettes);
    this.updateBoundingVolumes();
  }

  /**
   * [Phase 90 Req 3] Initializes ANNIHILATOR high above the central landing pad for the 4.3s Boss Intro Cutscene.
   */
  public prepareForIntroCutscene(): void {
    this.cancelDropInSequence();
    this.flightPhase = 'GROUND';
    this.isAirborneUntargetable = false;
    this.introTouchdownTriggered = false;
    this.introWarningRingTriggered = false;
    this.introSparkTimer = 0;
    this.mesh.visible = false;
    this.mesh.position.y = 48.0;
    this.mesh.rotation.y = 0;
    this.bossRig.waistPivot.rotation.y = 0;
    this.bossRig.hullGroup.position.y = 1.52;
    this.bossRig.hullGroup.rotation.set(0, 0, 0);
    this.bossRig.upperTorsoGroup.rotation.set(0, 0, 0);
    this.bossRig.rightArmPivot.rotation.set(0.08, 0, 0.04);
    this.bossRig.rightElbowPivot.rotation.set(-0.18, 0, 0);
    this.bossRig.rightGatlingBarrelAssembly.position.z = 1.28;
    this.bossRig.leftArmPivot.rotation.set(0.08, 0.06, -0.06);
    this.bossRig.leftElbowPivot.rotation.set(-0.22, -0.08, 0);
    this.bossRig.sawSlashArcMesh.visible = false;
    this.bossRig.sawSlashArcMat.opacity = 0;
    this.bossRig.coreGlowMat.emissiveIntensity = 1.4;
    this.bossRig.flightThrusterGroup.visible = false;
    this.bossRig.upperFlightThrusterGroup.visible = false;
    this.flightFoldBlend = 1.0;
  }

  /**
   * [Phase 90 Req 3] Drives the 4.3s Boss Intro Cutscene animation:
   * - 0.00s~0.90s: Red ground drop shadow/warning ring expands on arena center while camera sweeps in.
   * - 0.90s~1.48s: Reverse-thruster high-altitude plunge (`Y = +48m -> 0m`) with roaring plasma cones.
   * - 1.48s: Heavy touchdown dust shockwave + blast ring + camera shake + hydraulic crouch compression.
   * - 1.48s~3.65s: Legs spread & lock, upper torso rises upright, waist sweeps & locks forward,
   *                gatling spools up, dual saw blades rev with orange sparks, chest reactor core flares bright crimson.
   * - 3.65s~4.30s: Combat-ready idle stance while camera smoothly returns to player deployment zone.
   */
  public updateIntroCutscene(
    elapsedSec: number,
    dt: number,
    enemyManager: EnemyManager,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    this.corePulseTime += dt;
    this.bossRig.reactorCoreMesh.rotation.y += dt * 4.5;

    // Beat 1: Ground Drop Warning Ring (0.00s ~ 0.90s)
    if (!this.introWarningRingTriggered && elapsedSec >= 0.08) {
      this.introWarningRingTriggered = true;
      enemyManager.triggerBossIntroDropWarning(this.mesh.position, 11.5, 1.4);
    }

    if (elapsedSec < 0.9) {
      this.mesh.visible = false;
      this.mesh.position.y = 48.0;
      this.flightFoldBlend = 1.0;
      this.applyLegPoses(dt, false, 1.0, particles, 99);
      this.updateFlightThrusters(dt, 0, particles);
      return;
    }

    // Beat 2: High-Altitude Reverse-Thruster Plunge (0.90s ~ 1.48s)
    if (elapsedSec < 1.48) {
      const t = Math.min(1, (elapsedSec - 0.9) / 0.58);
      const easeDrop = t * t;
      this.mesh.visible = true;
      this.mesh.position.y = THREE.MathUtils.lerp(48.0, 0.0, easeDrop);
      this.flightFoldBlend = t > 0.55 ? 1 - (t - 0.55) / 0.45 : 1.0;
      this.applyLegPoses(dt, false, this.flightFoldBlend, particles, 99);
      this.updateFlightThrusters(dt, 1.25, particles);
      this.bossRig.upperTorsoGroup.rotation.x = 0.24;
      this.bossRig.waistPivot.rotation.y = -0.35;
      this.bossRig.coreGlowMat.emissiveIntensity = 2.0 + t * 1.4;
      this.updateBoundingVolumes();
      return;
    }

    // Touchdown Impact Trigger at t = 1.48s
    if (!this.introTouchdownTriggered) {
      this.introTouchdownTriggered = true;
      this.mesh.visible = true;
      this.mesh.position.y = 0;
      this.flightFoldBlend = 0;
      this.bodyWeightDip = -0.52;
      this.bossRig.flightThrusterGroup.visible = false;
      this.bossRig.upperFlightThrusterGroup.visible = false;

      enemyManager.triggerBossLandingShockwave(this.mesh.position, 14.5, 1.05);
      particles.spawnOrbitalStrikeExplosion(this.mesh.position, 12.0);
      particles.spawnImpactBurst(this.mesh.position, 0xff5500, 20, 3.8);
      particles.spawnImpactBurst(this.mesh.position, 0xc2b29b, 22, 3.6);
      onCameraShake?.(0.85, 0.48);
    }

    // Beat 3 & 4: Hydraulic Rise -> Weapon Rev-Up -> Core Ignition -> Forward Aim Lock (1.48s ~ 4.30s)
    this.mesh.visible = true;
    this.mesh.position.y = 0;
    this.updateFlightThrusters(dt, 0, particles);
    this.applyLegPoses(dt, false, 0, particles, 99);

    const riseT = Math.min(1, Math.max(0, (elapsedSec - 1.48) / 0.85));
    const riseEase = 1 - Math.pow(1 - riseT, 3);
    this.bodyWeightDip = THREE.MathUtils.lerp(-0.52, 0, riseEase);
    this.bossRig.hullGroup.position.y = 1.52 + this.bodyWeightDip;
    this.bossRig.upperTorsoGroup.rotation.x = THREE.MathUtils.lerp(
      0.24,
      -0.04,
      riseEase
    );

    // Waist sweeps dramatically from left (-0.35) -> slight right (+0.18) -> forward lock (0.0)
    const sweepT = Math.min(1, Math.max(0, (elapsedSec - 1.75) / 1.45));
    const waistYaw =
      sweepT < 0.55
        ? THREE.MathUtils.lerp(-0.35, 0.22, sweepT / 0.55)
        : THREE.MathUtils.lerp(0.22, 0.0, (sweepT - 0.55) / 0.45);
    this.bossRig.waistPivot.rotation.y = waistYaw;

    // Weapon intimidation pose: right quad-gatling raises & spools up; left articulated dual-saw flares wide & sparks
    const weaponRevT = Math.min(1, Math.max(0, (elapsedSec - 1.85) / 1.1));
    this.bossRig.rightArmPivot.rotation.set(
      THREE.MathUtils.lerp(0.24, -0.04, weaponRevT),
      0,
      0.04
    );
    this.bossRig.rightElbowPivot.rotation.set(
      THREE.MathUtils.lerp(-0.32, -0.06, weaponRevT),
      0,
      0
    );
    this.bossRig.leftArmPivot.rotation.set(
      THREE.MathUtils.lerp(0.18, -0.14, weaponRevT),
      THREE.MathUtils.lerp(0.32, -0.16, weaponRevT),
      THREE.MathUtils.lerp(-0.18, -0.06, weaponRevT)
    );
    this.bossRig.leftElbowPivot.rotation.set(
      THREE.MathUtils.lerp(-0.34, -0.16, weaponRevT),
      THREE.MathUtils.lerp(0.18, -0.1, weaponRevT),
      0
    );

    const gatSpin = THREE.MathUtils.lerp(6.0, 40.0, weaponRevT);
    for (let c = 0; c < this.bossRig.gatlingClusters.length; c++) {
      this.bossRig.gatlingClusters[c].rotation.z +=
        dt * gatSpin * (c % 2 === 0 ? 1 : -1);
    }

    const sawSpin = THREE.MathUtils.lerp(20.0, 56.0, weaponRevT);
    this.bossRig.sawBladeOuter.rotation.x += dt * sawSpin;
    this.bossRig.sawBladeInner.rotation.x -= dt * sawSpin * 1.18;

    // Chest reactor core & visor crimson surge during roar beat (2.0s ~ 3.5s)
    const coreFlare =
      elapsedSec >= 2.0 && elapsedSec <= 3.6
        ? 4.2 + Math.sin((elapsedSec - 2.0) * 9.0) * 1.1
        : 3.4;
    this.bossRig.coreGlowMat.emissiveIntensity = coreFlare;

    // Revving metallic sparks from dual circular saw during showcase beat
    if (elapsedSec >= 2.1 && elapsedSec <= 3.5) {
      this.introSparkTimer -= dt;
      if (this.introSparkTimer <= 0) {
        this.introSparkTimer = 0.14;
        this.mesh.updateMatrixWorld(true);
        this.bossRig.sawTipPoint.getWorldPosition(_bossSawSparkWorld);
        particles.spawnImpactBurst(_bossSawSparkWorld, 0xfef08a, 5, 2.0);
      }
    }

    this.updateBoundingVolumes();
  }

  /**
   * [Phase 90 Req 3] Snaps ANNIHILATOR cleanly into grounded combat-ready pose when Boss Intro ends or is skipped.
   */
  public finalizeIntroCutscenePose(): void {
    this.cancelDropInSequence();
    this.flightPhase = 'GROUND';
    this.isAirborneUntargetable = false;
    this.mesh.visible = true;
    this.mesh.position.y = 0;
    this.mesh.rotation.y = 0;
    this.flightFoldBlend = 0;
    this.bodyWeightDip = 0;
    this.bodyRollImpulse = 0;
    this.bossRig.hullGroup.position.y = 1.52;
    this.bossRig.hullGroup.rotation.set(0, 0, 0);
    this.bossRig.waistPivot.rotation.y = 0;
    this.bossRig.upperTorsoGroup.rotation.set(0, 0, 0);
    this.bossRig.rightArmPivot.rotation.set(0.06, 0, 0.04);
    this.bossRig.rightElbowPivot.rotation.set(-0.14, 0, 0);
    this.bossRig.rightGatlingBarrelAssembly.position.z = 1.28;
    this.bossRig.leftArmPivot.rotation.set(0.08, 0.06, -0.06);
    this.bossRig.leftElbowPivot.rotation.set(-0.22, -0.08, 0);
    this.bossRig.sawSlashArcMesh.visible = false;
    this.bossRig.sawSlashArcMat.opacity = 0;
    this.sawMeleeStage = 'IDLE';
    this.sawMeleeStageTimer = 0;
    this.bossRig.coreGlowMat.emissiveIntensity = 3.4;
    this.bossRig.flightThrusterGroup.visible = false;
    this.bossRig.upperFlightThrusterGroup.visible = false;
    for (let i = 0; i < this.bossRig.legs.length; i++) {
      const leg = this.bossRig.legs[i];
      leg.hipPivot.rotation.set(0, leg.baseYaw, 0);
      leg.kneePivot.rotation.set(0, 0, 0);
      leg.anklePivot.rotation.set(0, 0, 0);
    }
    this.updateBoundingVolumes();
  }

  public override takeDamage(
    amount: number,
    knockbackDir?: THREE.Vector3,
    knockbackForce = 0,
    attackerName?: string
  ): void {
    // Untargetable while ascended in high-altitude flight mode
    if (this.isAirborneUntargetable) return;
    super.takeDamage(amount, knockbackDir, knockbackForce, attackerName);
  }

  public override applyBurnDot(
    dps: number,
    durationSec: number,
    attackerName?: string
  ): void {
    if (this.isAirborneUntargetable) return;
    super.applyBurnDot(dps, durationSec, attackerName);
  }

  public override updateCountdownReadyStance(
    dt: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;
    this.corePulseTime += dt;
    this.bossRig.sawBladeOuter.rotation.x += dt * 18.0;
    this.bossRig.sawBladeInner.rotation.x -= dt * 21.0;
    this.bossRig.reactorCoreMesh.rotation.y += dt * 3.0;
    for (let i = 0; i < this.bossRig.gatlingClusters.length; i++) {
      this.bossRig.gatlingClusters[i].rotation.z +=
        dt * 5.0 * (i % 2 === 0 ? 1 : -1);
    }
    super.updateCountdownReadyStance(dt, particles, onCameraShake);
  }

  /** Selects an obstacle-free arena landing coordinate near the player (or arena center fallback) */
  private selectCleanLandingPosition(
    playerPos: THREE.Vector3,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    outPos: THREE.Vector3
  ): void {
    const safeBound = Math.max(20, arenaLimit - 16);
    const candidateOffsets: readonly [number, number][] = [
      [0, 0],
      [8, 0],
      [-8, 0],
      [0, 8],
      [0, -8],
      [11, 11],
      [-11, 11],
      [11, -11],
      [-11, -11],
      [0, -24],
    ];

    for (let c = 0; c < candidateOffsets.length; c++) {
      const cx = THREE.MathUtils.clamp(
        playerPos.x + candidateOffsets[c][0],
        -safeBound,
        safeBound
      );
      const cz = THREE.MathUtils.clamp(
        playerPos.z + candidateOffsets[c][1],
        -safeBound,
        safeBound
      );

      let blocked = false;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        const minX = obs.boundingBox.min.x - 4.6;
        const maxX = obs.boundingBox.max.x + 4.6;
        const minZ = obs.boundingBox.min.z - 4.6;
        const maxZ = obs.boundingBox.max.z + 4.6;
        if (cx >= minX && cx <= maxX && cz >= minZ && cz <= maxZ) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        outPos.set(cx, 0, cz);
        return;
      }
    }

    // Fallback: central open deck of the Mech Production Zone
    outPos.set(0, 0, -24);
  }

  /** Animates the 4 heavy quadruped legs blending smoothly between ground stance/stomp and tucked flight fold */
  private applyLegPoses(
    dt: number,
    isMoving: boolean,
    foldBlend: number,
    particles: ParticlePoolManager,
    distToPlayer: number,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    const legs = this.bossRig.legs;

    // Detect exact diagonal-pair touchdown zero crossings while grounded & walking
    if (isMoving && foldBlend < 0.15) {
      for (let p = 0; p < 2; p++) {
        const phase = this.legWalkCycle + (p === 1 ? Math.PI : 0);
        const swingSin = Math.sin(phase);
        const isSwingUp = swingSin > 0;
        if (this.prevPairSwingPositive[p] && !isSwingUp) {
          // Heavy footfall impact! Trigger hull weight-shift dip, subtle lateral roll & dust puffs under both stomping claws
          this.bodyWeightDip = -0.14;
          this.bodyRollImpulse = p === 0 ? -0.048 : 0.048;

          this.mesh.updateMatrixWorld(true);
          for (let i = 0; i < legs.length; i++) {
            if (legs[i].diagPair === p) {
              legs[i].footTipPoint.getWorldPosition(_bossFootDustWorld);
              _bossFootDustWorld.y = 0.14;
              particles.spawnImpactBurst(
                _bossFootDustWorld,
                0xc2b29b,
                5,
                1.95
              );
            }
          }
          if (distToPlayer < 26.0) {
            onCameraShake?.(0.085, 0.09);
          }
        }
        this.prevPairSwingPositive[p] = isSwingUp;
      }
    } else {
      this.prevPairSwingPositive[0] = false;
      this.prevPairSwingPositive[1] = false;
    }

    // Fold target angles: tuck tibia cleanly inward under the pelvis without piercing torso
    const foldHipX = 0.42;
    const foldKneeX = 1.18;
    const foldAnkleX = -0.62;

    const lerpFactor = 1 - Math.exp(-10 * dt);
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      const pairPhase = this.legWalkCycle + (leg.diagPair === 1 ? Math.PI : 0);

      // Ground walk target angles (deliberate lift + heavy vertical stomp)
      let groundYaw = leg.baseYaw;
      let groundHipX = 0;
      let groundHipZ = 0;
      let groundKneeX = 0;
      let groundAnkleX = 0;

      if (isMoving && foldBlend < 0.5) {
        const liftRaw = Math.max(0, Math.sin(pairPhase));
        const lift = Math.pow(liftRaw, 0.82); // Deliberate high arc, firm snap onto ground
        const stride = Math.cos(pairPhase) * 0.25;
        groundYaw = leg.baseYaw + stride * leg.side;
        groundHipX = -lift * 0.34;
        groundHipZ = lift * 0.22 * -leg.side;
        groundKneeX = lift * 0.48;
        groundAnkleX = -lift * 0.24;
      }

      const targetYaw = THREE.MathUtils.lerp(
        groundYaw,
        leg.baseYaw * 0.88,
        foldBlend
      );
      const targetHipX = THREE.MathUtils.lerp(groundHipX, foldHipX, foldBlend);
      const targetHipZ = THREE.MathUtils.lerp(groundHipZ, 0, foldBlend);
      const targetKneeX = THREE.MathUtils.lerp(
        groundKneeX,
        foldKneeX,
        foldBlend
      );
      const targetAnkleX = THREE.MathUtils.lerp(
        groundAnkleX,
        foldAnkleX,
        foldBlend
      );

      if (isMoving && foldBlend < 0.05) {
        leg.hipPivot.rotation.y = targetYaw;
        leg.hipPivot.rotation.x = targetHipX;
        leg.hipPivot.rotation.z = targetHipZ;
        leg.kneePivot.rotation.x = targetKneeX;
        leg.anklePivot.rotation.x = targetAnkleX;
      } else {
        leg.hipPivot.rotation.y = THREE.MathUtils.lerp(
          leg.hipPivot.rotation.y,
          targetYaw,
          lerpFactor
        );
        leg.hipPivot.rotation.x = THREE.MathUtils.lerp(
          leg.hipPivot.rotation.x,
          targetHipX,
          lerpFactor
        );
        leg.hipPivot.rotation.z = THREE.MathUtils.lerp(
          leg.hipPivot.rotation.z,
          targetHipZ,
          lerpFactor
        );
        leg.kneePivot.rotation.x = THREE.MathUtils.lerp(
          leg.kneePivot.rotation.x,
          targetKneeX,
          lerpFactor
        );
        leg.anklePivot.rotation.x = THREE.MathUtils.lerp(
          leg.anklePivot.rotation.x,
          targetAnkleX,
          lerpFactor
        );
      }
    }
  }

  /** Animates downward flight thruster cones (ventral + upper backpack) & spawns heated exhaust bursts */
  private updateFlightThrusters(
    dt: number,
    intensity: number,
    particles: ParticlePoolManager
  ): void {
    const active = intensity > 0.02;
    this.bossRig.flightThrusterGroup.visible = active;
    this.bossRig.upperFlightThrusterGroup.visible = active;
    if (!active) return;

    const flicker = 0.86 + Math.sin(this.corePulseTime * 42.0) * 0.18;
    this.bossRig.flightFlameMat.opacity = Math.min(0.95, 0.85 * intensity);
    for (let i = 0; i < this.bossRig.flightFlameCones.length; i++) {
      const cone = this.bossRig.flightFlameCones[i];
      cone.scale.set(
        0.85 + intensity * 0.35,
        (0.65 + intensity * 0.95) * flicker,
        0.85 + intensity * 0.35
      );
    }

    this.exhaustParticleTimer -= dt;
    if (this.exhaustParticleTimer <= 0 && this.mesh.visible) {
      this.exhaustParticleTimer = 0.065;
      _bossThrusterExhaustWorld.set(
        this.mesh.position.x + (Math.random() - 0.5) * 2.4,
        Math.max(0.25, this.mesh.position.y + 0.6),
        this.mesh.position.z + (Math.random() - 0.5) * 2.4
      );
      particles.spawnImpactBurst(
        _bossThrusterExhaustWorld,
        Math.random() > 0.35 ? 0xff7a1a : 0xd6b98c,
        3,
        2.1
      );
    }
  }

  /** Begins the vertical takeoff sequence for a triggered HP threshold (75% / 50% / 25%) */
  private beginFlightDeparture(
    thresholdPercent: 75 | 50 | 25,
    enemyManager: EnemyManager,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    this.flightPhase = 'TAKEOFF';
    this.flightPhaseTimer = 0;
    this.airborneGraceTimer = 0.75;
    this.aerialNapalmTimer = 1.9;
    this.aerialNapalmSalvoRemaining = 0;
    this.aerialNapalmSalvoSpacing = 0;
    this.aerialNapalmSalvoIndex = 0;
    this.groundNapalmSalvoRemaining = 0;
    this.isAirborneUntargetable = true;
    this.velocity.set(0, 0, 0);
    this.knockbackVel.set(0, 0, 0);

    // Reset melee swing visuals cleanly on liftoff
    this.sawMeleeStage = 'IDLE';
    this.sawMeleeStageTimer = 0;
    this.bossRig.sawSlashArcMesh.visible = false;
    this.bossRig.sawSlashArcMat.opacity = 0;
    this.bossRig.upperTorsoGroup.rotation.set(0, 0, 0);

    // Extinguish ground burn aura while ascending into high altitude
    this.isOnFire = false;
    this.burnRemainingTime = 0;
    this.fireAuraMesh.visible = false;

    // Trigger perimeter container reinforcements + tactical takeoff alert banner
    enemyManager.triggerBossFlightReinforcements(thresholdPercent);

    // Liftoff ground shock dust & roar shake
    _bossThrusterExhaustWorld.set(
      this.mesh.position.x,
      0.35,
      this.mesh.position.z
    );
    particles.spawnImpactBurst(_bossThrusterExhaustWorld, 0xff7a1a, 14, 3.2);
    particles.spawnImpactBurst(_bossThrusterExhaustWorld, 0xd6c7b2, 12, 2.8);
    onCameraShake?.(0.45, 0.28);
  }

  /**
   * [Phase 94 Req 2] Populates 6 tactical napalm strike coordinates wrapping the player's
   * current position and predicted movement trajectory without stacking pools on one point.
   */
  private populateSixNapalmTargets(
    targets: readonly THREE.Vector3[],
    pPos: THREE.Vector3,
    pVel: THREE.Vector3,
    safeBound: number,
    ringMinRadius: number,
    ringMaxRadius: number
  ): void {
    const velMag = Math.hypot(pVel.x, pVel.z);
    const baseAngle =
      velMag > 0.8 ? Math.atan2(pVel.z, pVel.x) : Math.random() * Math.PI * 2;
    const leadX = velMag > 0.8 ? pVel.x * 0.82 : Math.cos(baseAngle) * 8.2;
    const leadZ = velMag > 0.8 ? pVel.z * 0.82 : Math.sin(baseAngle) * 8.2;

    // Shell 0: Player's immediate position
    targets[0].set(
      THREE.MathUtils.clamp(pPos.x + (Math.random() - 0.5) * 2.2, -safeBound, safeBound),
      0,
      THREE.MathUtils.clamp(pPos.z + (Math.random() - 0.5) * 2.2, -safeBound, safeBound)
    );
    // Shell 1: Predicted movement trajectory lead
    targets[1].set(
      THREE.MathUtils.clamp(pPos.x + leadX, -safeBound, safeBound),
      0,
      THREE.MathUtils.clamp(pPos.z + leadZ, -safeBound, safeBound)
    );
    // Shells 2..5: 4 evenly-distributed flanking cutoff strikes enclosing escape vectors
    const centerX = pPos.x + leadX * 0.45;
    const centerZ = pPos.z + leadZ * 0.45;
    const ringSpan = Math.max(0.5, ringMaxRadius - ringMinRadius);
    for (let i = 2; i < 6; i++) {
      const flankAngle =
        baseAngle +
        ((i - 2) * Math.PI) * 0.5 +
        Math.PI * 0.25 +
        (Math.random() - 0.5) * 0.32;
      const flankRadius = ringMinRadius + Math.random() * ringSpan;
      targets[i].set(
        THREE.MathUtils.clamp(
          centerX + Math.cos(flankAngle) * flankRadius,
          -safeBound,
          safeBound
        ),
        0,
        THREE.MathUtils.clamp(
          centerZ + Math.sin(flankAngle) * flankRadius,
          -safeBound,
          safeBound
        )
      );
    }
  }

  public override update(
    dt: number,
    playerMech: CoreMech,
    allBots: readonly Enemy[],
    enemyManager: EnemyManager,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    if (this.isDead) return;

    this.corePulseTime += dt;
    this.bossRig.reactorCoreMesh.rotation.y += dt * 3.4;

    // Pre-match / boss-entry orbital drop-in animation
    if (
      this.isDropSequenceActive &&
      this.updateDropInAndLanding(dt, particles, onCameraShake)
    ) {
      this.bossRig.sawBladeOuter.rotation.x += dt * 20.0;
      this.bossRig.sawBladeInner.rotation.x -= dt * 23.0;
      this.updateCustomHitFlash(dt);
      this.updateBoundingVolumes();
      return;
    }

    // ── PHASE 88: FLIGHT / AERIAL NAPALM / SHOCKWAVE SLAM LANDING STATE MACHINE ──
    if (this.flightPhase !== 'GROUND') {
      this.flightPhaseTimer += dt;
      this.bossRig.sawBladeOuter.rotation.x += dt * 22.0;
      this.bossRig.sawBladeInner.rotation.x -= dt * 25.0;

      if (this.flightPhase === 'TAKEOFF') {
        const takeoffDur = 1.25;
        const t = Math.min(1, this.flightPhaseTimer / takeoffDur);
        this.flightFoldBlend = Math.min(1, t * 2.1);

        // Smooth accelerating vertical liftoff out of camera view (Y: 0 -> +52m)
        const easeIn = t * t * t;
        this.mesh.position.y = easeIn * this.flightCruiseAltitude;
        this.bossRig.hullGroup.position.y = 1.52 + Math.sin(t * Math.PI) * 0.14;
        this.bossRig.hullGroup.rotation.x = THREE.MathUtils.lerp(
          this.bossRig.hullGroup.rotation.x,
          -0.14,
          1 - Math.exp(-8 * dt)
        );
        this.bossRig.waistPivot.rotation.y = THREE.MathUtils.lerp(
          this.bossRig.waistPivot.rotation.y,
          0,
          1 - Math.exp(-8 * dt)
        );
        this.bossRig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
          this.bossRig.rightArmPivot.rotation.x,
          0.22,
          1 - Math.exp(-8 * dt)
        );
        this.bossRig.leftArmPivot.rotation.set(
          THREE.MathUtils.lerp(this.bossRig.leftArmPivot.rotation.x, 0.22, 1 - Math.exp(-8 * dt)),
          THREE.MathUtils.lerp(this.bossRig.leftArmPivot.rotation.y, 0.14, 1 - Math.exp(-8 * dt)),
          THREE.MathUtils.lerp(this.bossRig.leftArmPivot.rotation.z, -0.12, 1 - Math.exp(-8 * dt))
        );

        this.applyLegPoses(dt, false, this.flightFoldBlend, particles, 99);
        this.updateFlightThrusters(dt, 1.0, particles);

        if (t >= 1) {
          this.flightPhase = 'AIRBORNE';
          this.flightPhaseTimer = 0;
          this.mesh.visible = false;
          this.bossRig.flightThrusterGroup.visible = false;
          this.bossRig.upperFlightThrusterGroup.visible = false;
        }
        this.updateCustomHitFlash(dt);
        this.updateBoundingVolumes();
        return;
      }

      if (this.flightPhase === 'AIRBORNE') {
        this.mesh.visible = false;
        this.mesh.position.y = this.flightCruiseAltitude;
        this.isAirborneUntargetable = true;

        if (this.airborneGraceTimer > 0) {
          this.airborneGraceTimer -= dt;
        }

        // [Phase 94 Req 2] Stage 2: 6-Shell Aerial Napalm Barrage wrapping player position & escape trajectory
        const playerAlive = playerMech.hp > 0 && playerMech.rootGroup.visible;
        if (playerAlive) {
          if (this.aerialNapalmSalvoRemaining > 0) {
            this.aerialNapalmSalvoSpacing -= dt;
            if (this.aerialNapalmSalvoSpacing <= 0) {
              this.aerialNapalmSalvoSpacing = 0.14;
              const targetIdx = Math.min(
                this.aerialNapalmTargets.length - 1,
                this.aerialNapalmSalvoIndex
              );
              enemyManager.spawnBossNapalmStrike(
                this.aerialNapalmTargets[targetIdx]
              );
              this.aerialNapalmSalvoIndex++;
              this.aerialNapalmSalvoRemaining--;
            }
          } else {
            this.aerialNapalmTimer -= dt;
            if (this.aerialNapalmTimer <= 0) {
              this.aerialNapalmTimer = 5.4 + Math.random() * 1.1;
              const pPos = playerMech.rootGroup.position;
              const pVel = playerMech.getLegs().velocity;
              const safeBound = Math.max(18, arenaLimit - 10);
              this.populateSixNapalmTargets(
                this.aerialNapalmTargets,
                pPos,
                pVel,
                safeBound,
                9.5,
                13.5
              );
              this.aerialNapalmSalvoRemaining = 6;
              this.aerialNapalmSalvoIndex = 0;
              this.aerialNapalmSalvoSpacing = 0;
            }
          }
        } else {
          // [Phase 97 Req 2] Player died while boss is airborne: pause aerial napalm & hold aloft until respawn
          this.aerialNapalmSalvoRemaining = 0;
          this.aerialNapalmTimer = Math.max(this.aerialNapalmTimer, 0.9);
        }

        // Stage 3 Trigger: The instant all reinforcements for this cycle are eliminated AND a player is alive -> Shockwave Slam Landing!
        if (
          playerAlive &&
          this.airborneGraceTimer <= 0 &&
          enemyManager.countActiveGeneralMobs() === 0 &&
          enemyManager.bossReinforcementQueue.length === 0
        ) {
          this.aerialNapalmSalvoRemaining = 0;
          this.selectCleanLandingPosition(
            playerMech.rootGroup.position,
            arenaLimit,
            obstacles,
            this.landingTargetPos
          );
          this.mesh.position.set(
            this.landingTargetPos.x,
            this.flightCruiseAltitude,
            this.landingTargetPos.z
          );
          // Face toward player for dramatic landing
          const dx = playerMech.rootGroup.position.x - this.landingTargetPos.x;
          const dz = playerMech.rootGroup.position.z - this.landingTargetPos.z;
          if (dx * dx + dz * dz > 0.01) {
            this.mesh.rotation.y = Math.atan2(dx, dz);
          }

          enemyManager.triggerBossLandingWarning(
            this.landingTargetPos,
            this.landingShockwaveRadius,
            1.5
          );
          this.flightPhase = 'LANDING_WARNING';
          this.flightPhaseTimer = 0;
        }
        return;
      }

      if (this.flightPhase === 'LANDING_WARNING') {
        // Hold off-screen for 1.12s while the 1.5s red 13m shockwave warning ring fills, then plunge for final 0.38s!
        this.mesh.visible = false;
        this.mesh.position.set(
          this.landingTargetPos.x,
          this.flightCruiseAltitude,
          this.landingTargetPos.z
        );
        if (this.flightPhaseTimer >= 1.12) {
          this.flightPhase = 'SLAM_DESCENT';
          this.flightPhaseTimer = 0;
          this.mesh.visible = true;
        }
        return;
      }

      if (this.flightPhase === 'SLAM_DESCENT') {
        const descentDur = 0.38;
        const t = Math.min(1, this.flightPhaseTimer / descentDur);
        const dropEase = t * t;
        this.mesh.visible = true;
        this.mesh.position.set(
          this.landingTargetPos.x,
          THREE.MathUtils.lerp(this.flightCruiseAltitude, 0, dropEase),
          this.landingTargetPos.z
        );

        // Unfold legs rapidly in final stretch before impact
        this.flightFoldBlend = t > 0.55 ? 1 - (t - 0.55) / 0.45 : 1.0;
        this.applyLegPoses(dt, false, this.flightFoldBlend, particles, 99);
        this.updateFlightThrusters(dt, 1.15, particles);

        if (t >= 1) {
          // TOUCHDOWN! Trigger AoE Shockwave Explosion + 85 DMG + Strong Outward Knockback!
          this.mesh.position.set(
            this.landingTargetPos.x,
            0,
            this.landingTargetPos.z
          );
          this.flightFoldBlend = 0;
          this.bossRig.flightThrusterGroup.visible = false;
          this.bossRig.upperFlightThrusterGroup.visible = false;

          enemyManager.triggerBossLandingShockwave(
            this.landingTargetPos,
            this.landingShockwaveRadius,
            0.8
          );
          particles.spawnOrbitalStrikeExplosion(
            this.landingTargetPos,
            this.landingShockwaveRadius * 0.92
          );
          particles.spawnImpactBurst(this.landingTargetPos, 0xff5500, 18, 3.6);
          particles.spawnImpactBurst(this.landingTargetPos, 0xc2b29b, 16, 3.2);
          onCameraShake?.(0.75, 0.42);

          // Apply 85 AoE Shockwave Damage & Strong Outward Knockback to Player inside 13m radius
          if (playerMech.hp > 0 && playerMech.rootGroup.visible) {
            const dx =
              playerMech.rootGroup.position.x - this.landingTargetPos.x;
            const dz =
              playerMech.rootGroup.position.z - this.landingTargetPos.z;
            const dist = Math.hypot(dx, dz);
            if (dist <= this.landingShockwaveRadius + 0.65) {
              playerMech.applyDamage(
                this.landingShockwaveDamage,
                false,
                this.callsign
              );
              const invD = dist > 0.01 ? 1 / dist : 1;
              const nx = dist > 0.01 ? dx * invD : 0;
              const nz = dist > 0.01 ? dz * invD : 1;
              const legsVel = playerMech.getLegs().velocity;
              legsVel.x += nx * 28.0;
              legsVel.z += nz * 28.0;

              _bossLandingCandidate.copy(playerMech.rootGroup.position);
              _bossLandingCandidate.y += 1.4;
              particles.spawnImpactBurst(_bossLandingCandidate, 0xff3b1d, 12, 2.5);
            }
          }

          this.flightPhase = 'LANDING_RECOVERY';
          this.flightPhaseTimer = 0;
          this.bodyWeightDip = -0.44;
          this.isAirborneUntargetable = false;
        }
        this.updateCustomHitFlash(dt);
        this.updateBoundingVolumes();
        return;
      }

      if (this.flightPhase === 'LANDING_RECOVERY') {
        const recDur = 0.55;
        const t = Math.min(1, this.flightPhaseTimer / recDur);
        this.flightFoldBlend = 0;
        this.bodyWeightDip = THREE.MathUtils.lerp(-0.44, 0, t * t);
        this.bossRig.hullGroup.position.y = 1.52 + this.bodyWeightDip;
        this.bossRig.hullGroup.rotation.x = THREE.MathUtils.lerp(
          0.14 * (1 - t),
          0,
          t
        );
        this.applyLegPoses(dt, false, 0, particles, 99);
        this.updateFlightThrusters(dt, 0, particles);
        this.updateCustomHitFlash(dt);
        this.updateBurnDotState(dt, particles);
        this.updateBoundingVolumes();

        if (t >= 1) {
          this.flightPhase = 'GROUND';
          this.flightPhaseTimer = 0;
          this.bodyWeightDip = 0;
        }
        return;
      }
    }

    // ── GROUND COMBAT MODE ──
    this.isAirborneUntargetable = false;
    this.mesh.visible = true;
    this.mesh.position.y = 0;
    this.bossRig.flightThrusterGroup.visible = false;
    this.bossRig.upperFlightThrusterGroup.visible = false;

    // 1. Check HP Thresholds (75% / 50% / 25%) — trigger ONE flight departure cycle at a time
    const hpRatio = this.hp / Math.max(1, this.maxHp);
    if (!this.triggered75 && hpRatio <= 0.75) {
      this.triggered75 = true;
      this.beginFlightDeparture(75, enemyManager, particles, onCameraShake);
      return;
    }
    if (!this.triggered50 && hpRatio <= 0.5) {
      this.triggered50 = true;
      this.beginFlightDeparture(50, enemyManager, particles, onCameraShake);
      return;
    }
    if (!this.triggered25 && hpRatio <= 0.25) {
      this.triggered25 = true;
      this.beginFlightDeparture(25, enemyManager, particles, onCameraShake);
      return;
    }

    const targetPos = this.resolvePrimaryPlayerTarget(playerMech, allBots);
    _toPlayerDir.set(
      targetPos.x - this.mesh.position.x,
      0,
      targetPos.z - this.mesh.position.z
    );
    const distToPlayer = _toPlayerDir.length();
    if (distToPlayer > 0.0001) {
      _toPlayerDir.divideScalar(distToPlayer);
    } else {
      _toPlayerDir.set(0, 0, 1);
    }

    const playerAlive = playerMech.hp > 0 && playerMech.rootGroup.visible;

    // 2. Always Counter-Rotate Left Arm Dual-Layer Circular Saw Blades (accelerates to max RPM during Windup/Sweep)
    const isCloseGrindZone = playerAlive && distToPlayer <= this.closeSawRange;
    const isMidGatlingZone =
      playerAlive &&
      distToPlayer > this.closeSawRange &&
      distToPlayer <= this.midGatlingMaxRange;

    const targetSawSpinRate =
      this.sawMeleeStage === 'WINDUP' || this.sawMeleeStage === 'SWEEP'
        ? 82.0
        : isCloseGrindZone
        ? 52.0
        : 24.0;
    this.sawBladeSpinSpeed = THREE.MathUtils.lerp(
      this.sawBladeSpinSpeed,
      targetSawSpinRate,
      1 - Math.exp(-10 * dt)
    );
    this.bossRig.sawBladeOuter.rotation.x += dt * this.sawBladeSpinSpeed;
    this.bossRig.sawBladeInner.rotation.x -= dt * (this.sawBladeSpinSpeed * 1.2);

    // 3. Movement & Composite Attack State Machine (or Phase 97 Heavy Quadruped Patrol while player respawns)
    let actualSpeed = 0;
    let patrolScanYaw = 0;

    if (!playerAlive) {
      // [Phase 97 Req 2] Heavy 4-legged tactical patrol (~60% speed) + upper waist turret scan on pause
      this.groundNapalmSalvoRemaining = 0;
      const patrolRes = this.executeTacticalPatrol(
        dt,
        this.chargeSpeed * 0.6,
        allBots,
        this.bossRig.group,
        arenaLimit,
        obstacles,
        2.1
      );
      actualSpeed = patrolRes.speed;
      patrolScanYaw = patrolRes.isScanning ? patrolRes.scanYawOffset : 0;
    } else {
      this.resetPatrolState();
      let desiredMoveSpeed = this.chargeSpeed; // 6.5 m/s
      if (isCloseGrindZone) {
        this.aiState = 'ATTACK';
        desiredMoveSpeed = distToPlayer > 5.8 ? 4.4 : 0;
      } else if (isMidGatlingZone) {
        this.aiState = 'ATTACK';
        desiredMoveSpeed = this.chargeSpeed;
      } else {
        this.aiState = 'CHASE';
        desiredMoveSpeed = this.chargeSpeed;
      }

      this.computeSurvivalDirectChargeDir(
        _toPlayerDir,
        targetPos,
        distToPlayer,
        allBots,
        obstacles,
        _survivalChargeDir
      );

      actualSpeed = this.executeRelentlessForwardCharge(
        dt,
        _survivalChargeDir,
        _toPlayerDir,
        desiredMoveSpeed,
        this.bossRig.group,
        arenaLimit,
        obstacles,
        false
      );
    }

    // [Phase 90 Req 1 & Phase 97 Req 2] Heavy Hydraulic Waist Turret Pivot tracks player (or scans left/right during patrol pauses)
    if (playerAlive && distToPlayer > 0.25) {
      const targetWorldYaw = Math.atan2(_toPlayerDir.x, _toPlayerDir.z);
      let desiredLocalWaistYaw = targetWorldYaw - this.mesh.rotation.y;
      while (desiredLocalWaistYaw > Math.PI) desiredLocalWaistYaw -= Math.PI * 2;
      while (desiredLocalWaistYaw < -Math.PI) desiredLocalWaistYaw += Math.PI * 2;
      desiredLocalWaistYaw = THREE.MathUtils.clamp(
        desiredLocalWaistYaw,
        -Math.PI * 0.78,
        Math.PI * 0.78
      );
      let waistDelta =
        desiredLocalWaistYaw - this.bossRig.waistPivot.rotation.y;
      while (waistDelta > Math.PI) waistDelta -= Math.PI * 2;
      while (waistDelta < -Math.PI) waistDelta += Math.PI * 2;
      const maxWaistStep = 3.2 * dt;
      this.bossRig.waistPivot.rotation.y += THREE.MathUtils.clamp(
        waistDelta,
        -maxWaistStep,
        maxWaistStep
      );
    } else {
      this.bossRig.waistPivot.rotation.y = THREE.MathUtils.lerp(
        this.bossRig.waistPivot.rotation.y,
        patrolScanYaw,
        1 - Math.exp(-5 * dt)
      );
    }

    // 4. [Phase 92 Req 2] Close-Range (<= 11m): Articulated Heavy 3-Stage Dual-Saw Cleave
    //    Stage 1 (WINDUP 0.34s): Twist torso left, draw extended left arm wide/rearward, rev dual saws to max RPM with sparks.
    //    Stage 2 (SWEEP 0.26s): Explosive semicircular horizontal/diagonal cleave across front with glowing slash arc & sparks; deals 65 DMG on hit beat.
    //    Stage 3 (RECOVERY 0.38s): Hydraulic recoil settle & smooth return to combat guard stance.
    if (this.sawMeleeCooldown > 0) {
      this.sawMeleeCooldown -= dt;
    }

    if (
      this.sawMeleeStage === 'IDLE' &&
      isCloseGrindZone &&
      this.sawMeleeCooldown <= 0
    ) {
      this.sawMeleeStage = 'WINDUP';
      this.sawMeleeStageTimer = 0;
      this.sawMeleeHitApplied = false;
      this.sawMeleeSparkTimer = 0;
    }

    // Default combat guard targets for upper torso twist & left articulated arm
    let targetTorsoYaw = 0;
    let targetTorsoPitch = 0;
    let targetLeftArmX = 0.08;
    let targetLeftArmY = 0.06;
    let targetLeftArmZ = -0.06;
    let targetLeftElbowX = -0.22;
    let targetLeftElbowY = -0.08;
    let armPoseSnap = 1 - Math.exp(-9 * dt);

    if (this.sawMeleeStage === 'WINDUP') {
      this.sawMeleeStageTimer += dt;
      const t = Math.min(1, this.sawMeleeStageTimer / this.sawWindupDuration);
      const ease = 1 - Math.pow(1 - t, 2);

      // Twist upper torso left & lean back slightly while cocking the extended left arm wide/rearward
      targetTorsoYaw = THREE.MathUtils.lerp(0, 0.36, ease);
      targetTorsoPitch = THREE.MathUtils.lerp(0, -0.09, ease);
      targetLeftArmX = THREE.MathUtils.lerp(0.08, -0.34, ease);
      targetLeftArmY = THREE.MathUtils.lerp(0.06, 0.84, ease);
      targetLeftArmZ = THREE.MathUtils.lerp(-0.06, -0.28, ease);
      targetLeftElbowX = THREE.MathUtils.lerp(-0.22, -0.36, ease);
      targetLeftElbowY = THREE.MathUtils.lerp(-0.08, 0.42, ease);
      armPoseSnap = 1 - Math.exp(-16 * dt);

      this.bossRig.sawSlashArcMesh.visible = false;
      this.bossRig.sawSlashArcMat.opacity = 0;

      // Intense orange/yellow rev-up sparks from saw blades during windup telegraph
      this.sawMeleeSparkTimer -= dt;
      if (this.sawMeleeSparkTimer <= 0) {
        this.sawMeleeSparkTimer = 0.075;
        this.mesh.updateMatrixWorld(true);
        this.bossRig.sawTipPoint.getWorldPosition(_bossSawSparkWorld);
        particles.spawnImpactBurst(_bossSawSparkWorld, 0xfef08a, 6, 2.2);
        particles.spawnImpactBurst(_bossSawSparkWorld, 0xff5a1f, 4, 1.8);
      }

      if (t >= 1) {
        this.sawMeleeStage = 'SWEEP';
        this.sawMeleeStageTimer = 0;
        this.sawMeleeSparkTimer = 0;
        this.sawMeleeHitApplied = false;
      }
    } else if (this.sawMeleeStage === 'SWEEP') {
      this.sawMeleeStageTimer += dt;
      const t = Math.min(1, this.sawMeleeStageTimer / this.sawSweepDuration);
      // Fast heavy-cleave acceleration curve
      const sweepEase = 1 - Math.pow(1 - t, 3);

      // Torso drives violently right into the cleave; left arm & elbow whip forward into full-reach semicircular sweep
      targetTorsoYaw = THREE.MathUtils.lerp(0.36, -0.4, sweepEase);
      targetTorsoPitch = THREE.MathUtils.lerp(-0.09, 0.17, sweepEase);
      targetLeftArmX = THREE.MathUtils.lerp(-0.34, 0.24, sweepEase);
      targetLeftArmY = THREE.MathUtils.lerp(0.84, -1.02, sweepEase);
      targetLeftArmZ = THREE.MathUtils.lerp(-0.28, 0.32, sweepEase);
      targetLeftElbowX = THREE.MathUtils.lerp(-0.36, 0.06, sweepEase);
      targetLeftElbowY = THREE.MathUtils.lerp(0.42, -0.2, sweepEase);
      armPoseSnap = 1.0; // Direct crisp cleave kinematics

      // Illuminate sweeping crimson-orange crescent slash arc for clear hitbox readability
      this.bossRig.sawSlashArcMesh.visible = true;
      this.bossRig.sawSlashArcMesh.rotation.y = THREE.MathUtils.lerp(
        0.55,
        -0.55,
        sweepEase
      );
      this.bossRig.sawSlashArcMat.opacity = Math.sin(t * Math.PI) * 0.68;

      // Continuous glowing spark ribbon along the sweeping saw tip trajectory
      this.sawMeleeSparkTimer -= dt;
      if (this.sawMeleeSparkTimer <= 0) {
        this.sawMeleeSparkTimer = 0.042;
        this.mesh.updateMatrixWorld(true);
        this.bossRig.sawTipPoint.getWorldPosition(_bossSawSparkWorld);
        particles.spawnImpactBurst(_bossSawSparkWorld, 0xff4d14, 7, 2.5);
        particles.spawnImpactBurst(_bossSawSparkWorld, 0xfef08a, 5, 2.1);
      }

      // Impact damage check at peak forward sweep crossing (`t >= 0.42`)
      if (!this.sawMeleeHitApplied && t >= 0.42) {
        this.sawMeleeHitApplied = true;
        if (playerAlive && distToPlayer <= this.closeSawRange + 0.75) {
          playerMech.applyDamage(this.sawGrindDamage, false, this.callsign);
          onCameraShake?.(0.42, 0.22);

          this.mesh.updateMatrixWorld(true);
          this.bossRig.sawTipPoint.getWorldPosition(_bossSawSparkWorld);
          particles.spawnImpactBurst(_bossSawSparkWorld, 0xfef08a, 16, 2.9);
          particles.spawnMuzzleFlash(
            _bossSawSparkWorld,
            _toPlayerDir,
            0xf97316,
            1.75
          );

          _meleeHitPos.copy(playerMech.rootGroup.position);
          _meleeHitPos.y += 1.35;
          particles.spawnImpactBurst(_meleeHitPos, 0xff3b1d, 16, 3.0);
        }
      }

      if (t >= 1) {
        this.sawMeleeStage = 'RECOVERY';
        this.sawMeleeStageTimer = 0;
      }
    } else if (this.sawMeleeStage === 'RECOVERY') {
      this.sawMeleeStageTimer += dt;
      const t = Math.min(1, this.sawMeleeStageTimer / this.sawRecoveryDuration);
      const easeOut = 1 - Math.pow(1 - t, 2);
      // Brief hydraulic over-travel bounce at the beginning of recovery
      const recoilBounce = Math.sin(Math.min(1, t * 2.5) * Math.PI) * 0.08;

      targetTorsoYaw = THREE.MathUtils.lerp(-0.4 - recoilBounce, 0, easeOut);
      targetTorsoPitch = THREE.MathUtils.lerp(0.17, 0, easeOut);
      targetLeftArmX = THREE.MathUtils.lerp(0.24, 0.08, easeOut);
      targetLeftArmY = THREE.MathUtils.lerp(-1.02 - recoilBounce, 0.06, easeOut);
      targetLeftArmZ = THREE.MathUtils.lerp(0.32, -0.06, easeOut);
      targetLeftElbowX = THREE.MathUtils.lerp(0.06, -0.22, easeOut);
      targetLeftElbowY = THREE.MathUtils.lerp(-0.2, -0.08, easeOut);
      armPoseSnap = 1 - Math.exp(-12 * dt);

      const arcFade = Math.max(0, 1 - t * 3.5);
      this.bossRig.sawSlashArcMat.opacity = arcFade * 0.35;
      this.bossRig.sawSlashArcMesh.visible = arcFade > 0.02;

      if (t >= 1) {
        this.sawMeleeStage = 'IDLE';
        this.sawMeleeStageTimer = 0;
        this.sawMeleeCooldown = this.sawBetweenSwingsCooldown;
        this.bossRig.sawSlashArcMesh.visible = false;
        this.bossRig.sawSlashArcMat.opacity = 0;
      }
    } else {
      this.bossRig.sawSlashArcMesh.visible = false;
      this.bossRig.sawSlashArcMat.opacity = 0;
    }

    this.bossRig.upperTorsoGroup.rotation.y = THREE.MathUtils.lerp(
      this.bossRig.upperTorsoGroup.rotation.y,
      targetTorsoYaw,
      armPoseSnap
    );
    this.bossRig.upperTorsoGroup.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.upperTorsoGroup.rotation.x,
      targetTorsoPitch,
      armPoseSnap
    );
    this.bossRig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.leftArmPivot.rotation.x,
      targetLeftArmX,
      armPoseSnap
    );
    this.bossRig.leftArmPivot.rotation.y = THREE.MathUtils.lerp(
      this.bossRig.leftArmPivot.rotation.y,
      targetLeftArmY,
      armPoseSnap
    );
    this.bossRig.leftArmPivot.rotation.z = THREE.MathUtils.lerp(
      this.bossRig.leftArmPivot.rotation.z,
      targetLeftArmZ,
      armPoseSnap
    );
    this.bossRig.leftElbowPivot.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.leftElbowPivot.rotation.x,
      targetLeftElbowX,
      armPoseSnap
    );
    this.bossRig.leftElbowPivot.rotation.y = THREE.MathUtils.lerp(
      this.bossRig.leftElbowPivot.rotation.y,
      targetLeftElbowY,
      armPoseSnap
    );

    // 5. Mid-Range (11m ~ 42m): [Phase 92 Req 3] Remade Right Arm Quad-Cluster Heavy Gatling Tracking Fire
    this.gatlingPhaseTimer -= dt;
    if (this.gatlingPhaseTimer <= 0) {
      if (this.gatlingState === 'BURST') {
        this.gatlingState = 'COOLING';
        this.gatlingPhaseTimer = this.gatlingCoolingDuration;
      } else {
        this.gatlingState = 'BURST';
        this.gatlingPhaseTimer = this.gatlingBurstDuration;
        this.gatlingShotTimer = 0;
      }
    }

    const canFireGatling =
      isMidGatlingZone &&
      this.gatlingState === 'BURST' &&
      this.hasClearLineOfSight(targetPos, distToPlayer, obstacles);

    const targetBarrelSpin = canFireGatling
      ? 42.0
      : this.gatlingState === 'BURST' && isMidGatlingZone
      ? 22.0
      : 4.5;
    this.gatlingSpinSpeed = THREE.MathUtils.lerp(
      this.gatlingSpinSpeed,
      targetBarrelSpin,
      1 - Math.exp(-10 * dt)
    );
    for (let c = 0; c < this.bossRig.gatlingClusters.length; c++) {
      this.bossRig.gatlingClusters[c].rotation.z +=
        dt * this.gatlingSpinSpeed * (c % 2 === 0 ? 1 : -1);
    }

    const desiredPitch = THREE.MathUtils.clamp(
      1.35 / Math.max(8.0, distToPlayer),
      0.02,
      0.22
    );
    this.gatlingRecoilOffset = THREE.MathUtils.lerp(
      this.gatlingRecoilOffset,
      0,
      1 - Math.exp(-20 * dt)
    );
    const firingVib =
      canFireGatling ? Math.sin(this.corePulseTime * 68.0) * 0.024 : 0;

    // Shoulder holds steady heavy posture; articulated elbow aims cannon & absorbs hydraulic recoil kick
    this.bossRig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.rightArmPivot.rotation.x,
      0.06 + desiredPitch * 0.35,
      1 - Math.exp(-10 * dt)
    );
    this.bossRig.rightArmPivot.rotation.z = 0.04;
    this.bossRig.rightElbowPivot.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.rightElbowPivot.rotation.x,
      desiredPitch * 0.65 - this.gatlingRecoilOffset * 0.35,
      1 - Math.exp(-14 * dt)
    );
    // Recoil & micro-vibration applied directly to the extended barrel/shroud assembly (shoulder stays anchored!)
    this.bossRig.rightGatlingBarrelAssembly.position.z =
      1.28 - this.gatlingRecoilOffset + firingVib;

    if (canFireGatling) {
      this.gatlingShotTimer -= dt;
      if (this.gatlingShotTimer <= 0) {
        this.gatlingShotTimer = this.gatlingFireInterval;
        this.gatlingRecoilOffset = 0.16;

        this.mesh.updateMatrixWorld(true);
        this.bossRig.gatlingMuzzle.getWorldPosition(_bossGatlingMuzzleWorld);

        _bossGatlingShotDir.set(
          targetPos.x - _bossGatlingMuzzleWorld.x,
          1.25 - _bossGatlingMuzzleWorld.y,
          targetPos.z - _bossGatlingMuzzleWorld.z
        );
        if (_bossGatlingShotDir.lengthSq() > 0.0001) {
          _bossGatlingShotDir.normalize();
        } else {
          _bossGatlingShotDir.copy(_toPlayerDir);
        }

        // Slight quad-rotary dispersion
        _bossGatlingShotDir.x += (Math.random() - 0.5) * 0.048;
        _bossGatlingShotDir.z += (Math.random() - 0.5) * 0.048;
        _bossGatlingShotDir.normalize();

        this.bulletPool.spawnBullet(
          _bossGatlingMuzzleWorld,
          _bossGatlingShotDir,
          _annihilatorGatlingBulletSpec,
          false,
          'enemy',
          1.0,
          this.team,
          this.callsign
        );

        particles.spawnMuzzleFlash(
          _bossGatlingMuzzleWorld,
          _bossGatlingShotDir,
          0xff5522,
          1.15
        );
      }
    }

    // 5.5 [Phase 90, 93 & 94] Ground Combat Backpack Napalm Artillery Barrage (every 7.5~9.0s, 6 vertical-launch shells)
    // Fires all 6 dorsal tubes staggered across player position & escape trajectory (1.0s warning -> 4.0s R=5.2m pool)
    if (playerAlive) {
      if (this.groundNapalmSalvoRemaining > 0) {
        this.groundNapalmSalvoSpacing -= dt;
        if (this.groundNapalmSalvoSpacing <= 0) {
          this.groundNapalmSalvoSpacing = 0.17;
          const targetIdx = Math.min(
            this.groundNapalmTargets.length - 1,
            this.groundNapalmSalvoIndex
          );
          const muzzleArr = this.bossRig.napalmMuzzlePoints;
          const muzzleObj =
            muzzleArr[this.groundNapalmSalvoIndex % Math.max(1, muzzleArr.length)];

          this.mesh.updateMatrixWorld(true);
          if (muzzleObj) {
            muzzleObj.getWorldPosition(_bossNapalmOriginScratch);
          } else {
            _bossNapalmOriginScratch.set(
              this.mesh.position.x,
              4.4,
              this.mesh.position.z
            );
          }

          enemyManager.spawnBossGroundNapalmStrike(
            this.groundNapalmTargets[targetIdx],
            _bossNapalmOriginScratch
          );
          particles.spawnMuzzleFlash(
            _bossNapalmOriginScratch,
            _bossNapalmLaunchDir,
            0xff6b00,
            1.65
          );
          particles.spawnMortarSkywardLaunch(_bossNapalmOriginScratch);
          particles.spawnImpactBurst(
            _bossNapalmOriginScratch,
            0xe2e8f0,
            5,
            1.65
          );
          this.napalmLauncherRecoil = 0.18;
          this.groundNapalmSalvoIndex++;
          this.groundNapalmSalvoRemaining--;
        }
      } else {
        this.groundNapalmTimer -= dt;
        if (this.groundNapalmTimer <= 0) {
          this.groundNapalmTimer = 7.5 + Math.random() * 1.5;
          const pPos = playerMech.rootGroup.position;
          const pVel = playerMech.getLegs().velocity;
          const safeBound = Math.max(18, arenaLimit - 8);
          this.populateSixNapalmTargets(
            this.groundNapalmTargets,
            pPos,
            pVel,
            safeBound,
            9.2,
            13.0
          );

          this.groundNapalmSalvoRemaining = 6;
          this.groundNapalmSalvoIndex = 0;
          this.groundNapalmSalvoSpacing = 0.18;
        }
      }
    }

    // [Phase 93] Smoothly elevate dorsal napalm launcher nearly vertical (~85° skyward) while firing,
    // and recover recoil smoothly
    this.napalmLauncherRecoil = THREE.MathUtils.lerp(
      this.napalmLauncherRecoil,
      0,
      1 - Math.exp(-14 * dt)
    );
    this.bossRig.napalmLauncherPivot.position.y =
      0.64 - this.napalmLauncherRecoil;
    const targetNapalmPitch =
      this.groundNapalmSalvoRemaining > 0 || this.napalmLauncherRecoil > 0.015
        ? -1.48
        : -0.88;
    this.bossRig.napalmLauncherPivot.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.napalmLauncherPivot.rotation.x,
      targetNapalmPitch,
      1 - Math.exp(-12 * dt)
    );

    // 6. Heavy Deliberate 4-Legged Quadruped Stomp Animation & Hull Weight Shift
    const isMoving = actualSpeed > 0.22;
    if (isMoving) {
      this.legWalkCycle += dt * (actualSpeed * 0.88);
    }

    this.applyLegPoses(
      dt,
      isMoving,
      0,
      particles,
      playerAlive ? distToPlayer : 99,
      onCameraShake
    );

    // Smoothly spring-recover hull weight-shift dip & roll impulse
    this.bodyWeightDip = THREE.MathUtils.lerp(
      this.bodyWeightDip,
      0,
      1 - Math.exp(-8.5 * dt)
    );
    this.bodyRollImpulse = THREE.MathUtils.lerp(
      this.bodyRollImpulse,
      0,
      1 - Math.exp(-7.0 * dt)
    );

    const idleBreath = isMoving ? 0 : Math.sin(this.corePulseTime * 3.0) * 0.025;
    this.bossRig.hullGroup.position.y = 1.52 + this.bodyWeightDip + idleBreath;
    this.bossRig.hullGroup.rotation.z = this.bodyRollImpulse;
    this.bossRig.hullGroup.rotation.x = THREE.MathUtils.lerp(
      this.bossRig.hullGroup.rotation.x,
      isMoving ? 0.045 : 0,
      1 - Math.exp(-7 * dt)
    );

    this.updateCustomHitFlash(dt);
    this.updateBurnDotState(dt, particles);
    this.updateBoundingVolumes();
  }

  public override dispose(): void {
    this.bossRig.instanceMaterials.forEach((m) => m.dispose());
    super.dispose();
  }
}

// Shared module-scope low-poly unit geometries (radius = 1.0) for Pooled OrbitalStrikeZone & Vertical Artillery Shell (Zero runtime allocation)
const _sharedOrbitalDiskGeo = (() => {
  const geo = new THREE.CircleGeometry(1.0, 16);
  geo.rotateX(-Math.PI / 2);
  geo.userData.shared = true;
  return geo;
})();

const _sharedOrbitalOuterRingGeo = (() => {
  const geo = new THREE.RingGeometry(0.94, 1.0, 16);
  geo.rotateX(-Math.PI / 2);
  geo.userData.shared = true;
  return geo;
})();

const _sharedOrbitalCrossHGeo = (() => {
  const geo = new THREE.PlaneGeometry(1.9, 0.025);
  geo.rotateX(-Math.PI / 2);
  geo.userData.shared = true;
  return geo;
})();

const _sharedOrbitalCrossVGeo = (() => {
  const geo = new THREE.PlaneGeometry(0.025, 1.9);
  geo.rotateX(-Math.PI / 2);
  geo.userData.shared = true;
  return geo;
})();

// Nose points along +Z (rotX = -PI/2 -> straight UP +Y; rotX = +PI/2 -> straight DOWN -Y)
const _sharedArtilleryShellBodyGeo = (() => {
  const geo = new THREE.CylinderGeometry(0.14, 0.24, 1.2, 8);
  geo.rotateX(Math.PI / 2);
  geo.userData.shared = true;
  return geo;
})();

// Elongated fiery vertical trail cone extending along -Z behind shell body
const _sharedArtilleryShellPlumeGeo = (() => {
  const geo = new THREE.ConeGeometry(0.28, 3.4, 8);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, -2.1);
  geo.userData.shared = true;
  return geo;
})();

const _sharedArtilleryShellBodyMat = new THREE.MeshStandardMaterial({
  color: 0xd97706,
  emissive: 0xff2442,
  emissiveIntensity: 1.5,
  roughness: 0.3,
  metalness: 0.75,
});

const _sharedArtilleryShellPlumeMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a,
  transparent: true,
  opacity: 0.92,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

/**
 * [Phase 17 Req 3 & Phase 93 Req 1] Strictly Object-Pooled Red Ground Warning Zone Decal
 * with integrated 2-Stage Vertical Launch (+Y out of viewport) & 90° Vertical Plunge (-Y from Y=50m).
 */
export class OrbitalStrikeZone implements Poolable {
  public active = false;
  public readonly group = new THREE.Group();
  public readonly decalGroup = new THREE.Group();
  public readonly shellGroup = new THREE.Group();
  public readonly position = new THREE.Vector3();
  public readonly launchOrigin = new THREE.Vector3();
  public readonly boundingBox = new THREE.Box3();
  public radius = 7.5;
  public duration = 2.5;
  public damage = 200;
  public elapsed = 0;
  public attackerCallsign = 'SIEGE-ARTILLERY';
  public hasVerticalShell = false;
  private shellPhase: 'NONE' | 'ASCENT' | 'WAIT_OVERHEAD' | 'PLUNGE' = 'NONE';
  private readonly ascentDuration = 0.38;
  private smokeTick = 0;

  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly baseDiskMat: THREE.MeshBasicMaterial;
  private readonly innerFillMat: THREE.MeshBasicMaterial;
  private readonly innerFillMesh: THREE.Mesh;

  constructor() {
    this.baseDiskMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const baseDiskMesh = new THREE.Mesh(_sharedOrbitalDiskGeo, this.baseDiskMat);
    baseDiskMesh.castShadow = false;
    baseDiskMesh.receiveShadow = false;
    this.decalGroup.add(baseDiskMesh);

    this.innerFillMat = new THREE.MeshBasicMaterial({
      color: 0xff2442,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.innerFillMesh = new THREE.Mesh(_sharedOrbitalDiskGeo, this.innerFillMat);
    this.innerFillMesh.castShadow = false;
    this.innerFillMesh.receiveShadow = false;
    this.innerFillMesh.position.y = 0.01;
    this.innerFillMesh.scale.setScalar(0.05);
    this.decalGroup.add(this.innerFillMesh);

    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xff2442,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(_sharedOrbitalOuterRingGeo, this.outerRingMat);
    ringMesh.castShadow = false;
    ringMesh.receiveShadow = false;
    ringMesh.position.y = 0.02;
    this.decalGroup.add(ringMesh);

    const crossH = new THREE.Mesh(_sharedOrbitalCrossHGeo, this.outerRingMat);
    const crossV = new THREE.Mesh(_sharedOrbitalCrossVGeo, this.outerRingMat);
    crossH.castShadow = false;
    crossH.receiveShadow = false;
    crossV.castShadow = false;
    crossV.receiveShadow = false;
    crossH.position.y = 0.02;
    crossV.position.y = 0.02;
    this.decalGroup.add(crossH, crossV);
    this.group.add(this.decalGroup);

    // Pooled 3D Vertical Artillery Shell Mesh (unscaled by decal radius)
    const shellBody = new THREE.Mesh(
      _sharedArtilleryShellBodyGeo,
      _sharedArtilleryShellBodyMat
    );
    const shellPlume = new THREE.Mesh(
      _sharedArtilleryShellPlumeGeo,
      _sharedArtilleryShellPlumeMat
    );
    this.shellGroup.add(shellBody, shellPlume);
    this.shellGroup.visible = false;
    this.group.add(this.shellGroup);

    this.group.visible = false;
  }

  public spawn(
    targetPos: THREE.Vector3,
    radius = 7.5,
    duration = 2.5,
    damage = 200,
    launchOrigin?: THREE.Vector3,
    attackerCallsign = 'SIEGE-ARTILLERY'
  ): void {
    this.position.set(targetPos.x, 0.04, targetPos.z);
    this.radius = radius;
    this.duration = duration;
    this.damage = damage;
    this.elapsed = 0;
    this.smokeTick = 0;
    this.attackerCallsign = attackerCallsign;

    this.group.position.copy(this.position);
    this.group.scale.set(1, 1, 1);
    this.decalGroup.scale.set(radius, 1.0, radius);
    this.innerFillMesh.scale.setScalar(0.05);

    if (launchOrigin) {
      // [Phase 93] Stage 1: Rocket straight UP (+Y) out of viewport before showing warning ring
      this.hasVerticalShell = true;
      this.shellPhase = 'ASCENT';
      this.launchOrigin.copy(launchOrigin);
      this.decalGroup.visible = false;
      this.shellGroup.visible = true;
      this.shellGroup.position.set(
        launchOrigin.x - this.position.x,
        launchOrigin.y - this.position.y,
        launchOrigin.z - this.position.z
      );
      this.shellGroup.rotation.set(-Math.PI * 0.5, 0, 0); // Nose pointing straight UP (+Y)
      this.shellGroup.scale.set(1.0, 1.0, 1.0);
    } else {
      // Direct overhead strike: show warning ring immediately, then plunge 90° straight DOWN (-Y)
      this.hasVerticalShell = false;
      this.shellPhase = 'WAIT_OVERHEAD';
      this.decalGroup.visible = true;
      this.shellGroup.visible = false;
      this.shellGroup.position.set(0, 50.0, 0);
      this.shellGroup.rotation.set(Math.PI * 0.5, 0, 0); // Nose pointing straight DOWN (-Y)
      this.shellGroup.scale.set(1.15, 1.15, 1.65);
    }

    _zoneBboxSize.set((radius + 1.0) * 2, 10.0, (radius + 1.0) * 2);
    this.boundingBox.setFromCenterAndSize(this.position, _zoneBboxSize);

    this.group.visible = true;
  }

  public update(dt: number, particles?: ParticlePoolManager): boolean {
    this.elapsed += dt;

    // ── STAGE 1: VERTICAL ASCENT (+Y out of camera view, Y -> 50m) ──
    if (this.shellPhase === 'ASCENT') {
      const ascentT = Math.min(1.0, this.elapsed / this.ascentDuration);
      const startRelX = this.launchOrigin.x - this.position.x;
      const startRelY = this.launchOrigin.y - this.position.y;
      const startRelZ = this.launchOrigin.z - this.position.z;
      const curY = THREE.MathUtils.lerp(
        startRelY,
        50.0,
        Math.pow(ascentT, 1.35)
      );

      this.shellGroup.visible = true;
      this.shellGroup.position.set(startRelX, curY, startRelZ);
      this.shellGroup.rotation.set(-Math.PI * 0.5, 0, 0);

      if (particles) {
        this.smokeTick += dt;
        if (this.smokeTick >= 0.032) {
          this.smokeTick = 0;
          _hoverExhaustPos.set(
            this.launchOrigin.x,
            Math.max(0.5, this.position.y + curY - 1.0),
            this.launchOrigin.z
          );
          particles.spawnImpactBurst(
            _hoverExhaustPos,
            Math.random() > 0.45 ? 0xe2e8f0 : 0xf97316,
            2,
            1.25
          );
        }
      }

      if (this.elapsed >= this.ascentDuration) {
        // Shell cleared upper viewport -> lock on red ground warning circle (full duration)
        this.shellPhase = 'WAIT_OVERHEAD';
        this.elapsed = 0;
        this.smokeTick = 0;
        this.shellGroup.visible = false;
        this.decalGroup.visible = true;
        this.innerFillMesh.scale.setScalar(0.05);
      }
      return false;
    }

    // ── STAGE 2: GROUND WARNING RING + 90° VERTICAL PLUNGE (-Y from Y=50m) ──
    const progress = Math.min(1.0, this.elapsed / this.duration);

    this.innerFillMesh.scale.setScalar(0.05 + 0.95 * progress);

    const pulseFreq = progress > 0.65 ? 32.0 : 12.0;
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * pulseFreq);
    this.baseDiskMat.opacity = 0.2 + 0.28 * progress;
    this.innerFillMat.opacity = 0.35 + 0.4 * pulse;
    this.outerRingMat.color.setHex(
      progress > 0.68 && pulse > 0.5 ? 0xfef08a : 0xff2442
    );

    const plungeWindow = Math.min(0.3, this.duration * 0.5);
    const timeLeft = this.duration - this.elapsed;
    if (timeLeft <= plungeWindow) {
      this.shellPhase = 'PLUNGE';
      const plungeT = Math.min(1.0, Math.max(0.0, 1.0 - timeLeft / plungeWindow));
      const curY = THREE.MathUtils.lerp(50.0, 0.35, plungeT * plungeT);

      this.shellGroup.visible = true;
      this.shellGroup.position.set(0, curY, 0);
      this.shellGroup.rotation.set(Math.PI * 0.5, 0, 0); // Nose pointing 90° straight DOWN (-Y)
      this.shellGroup.scale.set(1.15, 1.15, 1.65);

      if (particles) {
        this.smokeTick += dt;
        if (this.smokeTick >= 0.028) {
          this.smokeTick = 0;
          _hoverExhaustPos.set(
            this.position.x,
            this.position.y + curY + 1.2,
            this.position.z
          );
          particles.spawnImpactBurst(
            _hoverExhaustPos,
            Math.random() > 0.35 ? 0xf97316 : 0xfef08a,
            2,
            1.35
          );
        }
      }
    } else {
      this.shellGroup.visible = false;
    }

    return this.elapsed >= this.duration;
  }

  public reset(): void {
    this.group.visible = false;
    this.decalGroup.visible = false;
    this.shellGroup.visible = false;
    this.hasVerticalShell = false;
    this.shellPhase = 'NONE';
    this.elapsed = 0;
    this.smokeTick = 0;
  }

  public dispose(): void {
    this.outerRingMat.dispose();
    this.baseDiskMat.dispose();
    this.innerFillMat.dispose();
  }
}

/**
 * [Phase 84 Requirement 4] 참가 인원(`playerCount`) 비례 동시 활성 일반 몹 상한선(`MAX_ACTIVE_MOBS`) 계산:
 * - 1인 기준: 필드 위 동시 활성 일반 몹 최대 `9`기 (`8 ~ 10`기 범위 준수)
 * - 인원 추가 시: 1명당 `+3`기씩 완만하게 증가하되, 최대 상한선(Cap)은 절대 `18`기를 넘지 않음 (보스 본체 제외).
 */
export function computeMaxActiveMobs(playerCount: number): number {
  const safePlayers = Math.max(1, Math.round(playerCount));
  return Math.min(18, 9 + (safePlayers - 1) * 3);
}

/**
 * [Phase 84 Requirement 4] 참가 인원(`playerCount`) 비례 웨이브/증원 총 스폰량 완만한 스케일링 공식:
 * - `Math.round(baseCount * (1 + (playerCount - 1) * 0.5))`
 */
export function computeScaledMobQuota(
  baseCount: number,
  playerCount: number
): number {
  const safePlayers = Math.max(1, Math.round(playerCount));
  return Math.max(1, Math.round(baseCount * (1 + (safePlayers - 1) * 0.5)));
}

/**
 * [Phase 18, Phase 55 Req 4 & Phase 84 Req 4 — 멀티플레이어 호환 인원 비례 웨이브 스케일링 및 동시 활성 상한(`WaveManager`)]:
 * 1. **접속 플레이어 수(`humanPlayersCount`) 비례 완만한 스케일링 (`computeScaledMobQuota`)**:
 *    - 웨이브당 생성되는 몹의 총량(`totalWaveQuota`)은 `1 + (playerCount - 1) * 0.5` 공식으로 완만하게 증가합니다.
 * 2. **동시 활성 몹 상한선(`MAX_ACTIVE_MOBS`) 및 스폰 대기열(`spawnQueue`)**:
 *    - 필드 위에 동시에 존재할 수 있는 일반 몹의 최대 개수는 1인 기준 `9`기, 인원 추가 시 `+3`기, 절대 상한 `18`기(`computeMaxActiveMobs`)로 엄격히 제한됩니다.
 *    - 상한선을 초과하는 남은 물량은 `spawnQueue`에 대기했다가 기존 몹이 격파되어 빈자리가 생길 때마다 순차적으로 스폰됩니다.
 */
export class WaveManager {
  public currentWave = 1;
  public waveState: WaveState = 'WAVE_PLAYING';
  public intermissionTimer = 0;
  public readonly intermissionDuration = 60.0; // [Phase 19 Req 2] 60.0s Re-armament Wait Timer between waves

  public totalWaveQuota = 0;
  public spawnedInWave = 0;

  /** [Phase 55 Req 4 & Phase 84 Req 4] Dynamic Multiplayer Wave Scaling Fields */
  public humanPlayersCount = 1;
  public baseSinglePlayerQuota = 6;
  private readonly baseStaggerSpawnInterval = 1.6;
  public staggerSpawnInterval = 1.6;
  public maxConcurrentActive = 9;

  private readonly spawnQueue: SurvivalEnemyRole[] = [];
  private staggerSpawnTimer = 0;

  /**
   * [Phase 69 Requirement 2 & 3] Preserves exact configured Survival Mob HP values.
   */
  public getWaveHpMultiplier(_wave = this.currentWave): number {
    return 1.0;
  }

  /**
   * Returns total remaining enemies in the current wave (currently alive on map + waiting in spawnQueue).
   */
  public getRemainingWaveEnemies(activeEnemyCount: number): number {
    return activeEnemyCount + this.spawnQueue.length;
  }

  public clearQueue(): void {
    this.spawnQueue.length = 0;
    this.totalWaveQuota = 0;
    this.spawnedInWave = 0;
  }

  public reset(): void {
    this.currentWave = 1;
    this.waveState = 'WAVE_PLAYING';
    this.intermissionTimer = 0;
    this.totalWaveQuota = 0;
    this.spawnedInWave = 0;
    this.spawnQueue.length = 0;
    this.staggerSpawnTimer = 0;
    this.recomputeScalingParameters(this.humanPlayersCount);
  }

  /**
   * [Phase 84 Requirement 4] Computes `maxConcurrentActive` (`MAX_ACTIVE_MOBS`: 1P=9, +3/player, cap=18)
   * and `staggerSpawnInterval` scaled by `humanPlayersCount`.
   */
  private recomputeScalingParameters(playersCount: number): void {
    const safePlayers = Math.max(1, Math.round(playersCount));
    this.humanPlayersCount = safePlayers;
    this.maxConcurrentActive = computeMaxActiveMobs(safePlayers);
    this.staggerSpawnInterval = Math.max(
      0.55,
      this.baseStaggerSpawnInterval / (1 + (safePlayers - 1) * 0.35)
    );
  }

  /**
   * [Phase 55 Req 4 & Phase 84 Req 4 — 중도 퇴장(Disconnect) 및 인원 변동 실시간 밸런싱]:
   */
  public syncHumanPlayersCount(newPlayersCount: number): void {
    const clampedNew = Math.max(1, Math.round(newPlayersCount));
    const oldPlayers = Math.max(1, this.humanPlayersCount);
    if (clampedNew === oldPlayers) return;

    this.recomputeScalingParameters(clampedNew);

    if (this.waveState === 'WAVE_PLAYING' && this.spawnQueue.length > 0) {
      const oldMult = 1 + (oldPlayers - 1) * 0.5;
      const newMult = 1 + (clampedNew - 1) * 0.5;
      const scaleRatio = newMult / oldMult;

      if (clampedNew < oldPlayers) {
        const adjustedRemainingCount = Math.max(
          1,
          Math.round(this.spawnQueue.length * scaleRatio)
        );
        this.spawnQueue.length = adjustedRemainingCount;
      } else {
        const additionalUnits = Math.max(
          0,
          Math.round(this.spawnQueue.length * (scaleRatio - 1))
        );
        for (let i = 0; i < additionalUnits; i++) {
          const roleToAdd: SurvivalEnemyRole =
            this.currentWave >= 3 && i % 3 === 2 ? 'ranged' : 'melee';
          this.spawnQueue.push(roleToAdd);
        }
      }
      this.totalWaveQuota = this.spawnedInWave + this.spawnQueue.length;
    }
  }

  /**
   * Builds the wave-gated spawn queue for `wave` scaled by `humanPlayersCount` and spawns the initial batch.
   */
  public startWave(
    wave: number,
    enemyManager: EnemyManager,
    obstacles: readonly ObstacleEntity[],
    playerPos?: THREE.Vector3,
    humanPlayers = enemyManager.blueHumanPlayersCount
  ): void {
    this.currentWave = wave;
    this.waveState = 'WAVE_PLAYING';
    this.intermissionTimer = 0;
    this.staggerSpawnTimer = 0;
    this.spawnedInWave = 0;
    this.recomputeScalingParameters(humanPlayers);

    // [Phase 84 Req 3] Wave 10 is the final Boss Sector wave (handled by Boss Arena transition)
    if (wave >= 10) {
      this.spawnQueue.length = 0;
      this.totalWaveQuota = 1;
      return;
    }

    this.buildWaveSpawnQueue(wave, this.humanPlayersCount);
    this.totalWaveQuota = this.spawnQueue.length;

    // Spawn the first staggered batch immediately up to MAX_ACTIVE_MOBS
    this.spawnNextStaggeredBatch(enemyManager, obstacles, playerPos);
  }

  /**
   * [Phase 19 Requirement 4] F5 Ready / Skip Timer:
   * Immediately skips the 60s `WAVE_CLEAR_WAIT` timer and starts the next wave.
   */
  public skipClearWaitTimer(
    enemyManager: EnemyManager,
    obstacles: readonly ObstacleEntity[],
    playerPos?: THREE.Vector3
  ): boolean {
    if (this.waveState !== 'WAVE_CLEAR_WAIT') return false;
    this.intermissionTimer = 0;
    this.startWave(
      this.currentWave + 1,
      enemyManager,
      obstacles,
      playerPos,
      enemyManager.blueHumanPlayersCount
    );
    return true;
  }

  /**
   * [Phase 18 Req 3 & Phase 84 Req 4] Populates `this.spawnQueue` using `computeScaledMobQuota`:
   * - Wave 1 ~ 2: ONLY `'melee'`
   * - Wave 3 ~ 4: `'melee'` majority + `'ranged'` Snipers
   * - Wave 5 ~ 9: `'melee'` + `'ranged'` + `'artillery'` Siege units
   */
  private buildWaveSpawnQueue(
    wave: number,
    humanPlayersCount = this.humanPlayersCount
  ): void {
    this.spawnQueue.length = 0;
    const safePlayers = Math.max(1, Math.round(humanPlayersCount));

    if (wave <= 2) {
      const baseMelee = wave === 1 ? 6 : 8;
      this.baseSinglePlayerQuota = baseMelee;
      const scaledMeleeCount = computeScaledMobQuota(baseMelee, safePlayers);
      for (let i = 0; i < scaledMeleeCount; i++) {
        this.spawnQueue.push('melee');
      }
      return;
    }

    if (wave <= 4) {
      const baseMelee = wave === 3 ? 7 : 8;
      const baseRanged = wave === 3 ? 3 : 4;
      this.baseSinglePlayerQuota = baseMelee + baseRanged;
      this.interleaveMeleeAndRanged(
        computeScaledMobQuota(baseMelee, safePlayers),
        computeScaledMobQuota(baseRanged, safePlayers)
      );
      return;
    }

    // [Wave 5 ~ 9]: Balanced general mob quota capped cleanly while enforcing MAX_ACTIVE_MOBS on the field
    const baseTotalCount = Math.min(26, 13 + (wave - 4) * 2);
    this.baseSinglePlayerQuota = baseTotalCount;
    const scaledTotalCount = computeScaledMobQuota(baseTotalCount, safePlayers);
    const baseArtillery = wave >= 7 ? 2 : 1;
    const artilleryCount = computeScaledMobQuota(baseArtillery, safePlayers);
    const remaining = Math.max(0, scaledTotalCount - artilleryCount);
    const rangedCount = Math.round(remaining * 0.38);
    const meleeCount = remaining - rangedCount;

    this.interleaveMeleeAndRanged(meleeCount, rangedCount);

    for (let a = 0; a < artilleryCount; a++) {
      const ratio = (a + 1) / (artilleryCount + 1);
      const insertIdx = Math.min(
        this.spawnQueue.length,
        Math.max(2, Math.floor(this.spawnQueue.length * ratio))
      );
      this.spawnQueue.splice(insertIdx, 0, 'artillery');
    }
  }

  private interleaveMeleeAndRanged(
    meleeCount: number,
    rangedCount: number
  ): void {
    let mLeft = meleeCount;
    let rLeft = rangedCount;
    while (mLeft > 0 || rLeft > 0) {
      if (mLeft > 0) {
        this.spawnQueue.push('melee');
        mLeft--;
      }
      if (mLeft > 0 && mLeft >= rLeft) {
        this.spawnQueue.push('melee');
        mLeft--;
      }
      if (rLeft > 0) {
        this.spawnQueue.push('ranged');
        rLeft--;
      }
    }
  }

  /**
   * [Phase 84 Req 4] Spawns a batch of enemies from `this.spawnQueue` strictly respecting `maxConcurrentActive` (`MAX_ACTIVE_MOBS`).
   */
  private spawnNextStaggeredBatch(
    enemyManager: EnemyManager,
    obstacles: readonly ObstacleEntity[],
    playerPos?: THREE.Vector3
  ): void {
    if (this.spawnQueue.length === 0) return;

    const currentActiveMobs = enemyManager.countActiveGeneralMobs();
    const availableSlots = Math.max(
      0,
      this.maxConcurrentActive - currentActiveMobs
    );
    if (availableSlots <= 0) return;

    const baseBatch = this.currentWave <= 2 ? 2 : 3;
    const scaledBatchSize = computeScaledMobQuota(
      baseBatch,
      this.humanPlayersCount
    );
    const batchCount = Math.min(
      scaledBatchSize,
      this.spawnQueue.length,
      availableSlots
    );
    const hpMult = this.getWaveHpMultiplier(this.currentWave);

    for (let i = 0; i < batchCount; i++) {
      const nextRole = this.spawnQueue.shift()!;
      enemyManager.spawnSurvivalEnemyWithRole(
        nextRole,
        hpMult,
        obstacles,
        playerPos,
        i,
        batchCount
      );
      this.spawnedInWave++;
    }
  }

  /**
   * Updates wave progression, real-time player count scaling, staggered batch spawning, and 60.0s `WAVE_CLEAR_WAIT` countdown.
   */
  public update(
    dt: number,
    enemyManager: EnemyManager,
    obstacles: readonly ObstacleEntity[],
    playerPos: THREE.Vector3
  ): void {
    if (this.humanPlayersCount !== enemyManager.blueHumanPlayersCount) {
      this.syncHumanPlayersCount(enemyManager.blueHumanPlayersCount);
    }

    // Wave 10 Boss Arena battle does not use normal wave intermission loop
    if (enemyManager.isBossArenaActive) {
      return;
    }

    if (this.waveState === 'WAVE_CLEAR_WAIT') {
      this.intermissionTimer = Math.max(0, this.intermissionTimer - dt);
      if (this.intermissionTimer <= 0) {
        this.startWave(
          this.currentWave + 1,
          enemyManager,
          obstacles,
          playerPos,
          enemyManager.blueHumanPlayersCount
        );
      }
      return;
    }

    // WAVE_PLAYING state: Sequential spawning from queue whenever active mobs < maxConcurrentActive (MAX_ACTIVE_MOBS)
    if (this.spawnQueue.length > 0) {
      this.staggerSpawnTimer += dt;
      if (
        this.staggerSpawnTimer >= this.staggerSpawnInterval &&
        enemyManager.countActiveGeneralMobs() < this.maxConcurrentActive
      ) {
        this.staggerSpawnTimer = 0;
        this.spawnNextStaggeredBatch(enemyManager, obstacles, playerPos);
      }
    } else if (enemyManager.enemies.length === 0) {
      // All enemies in this wave have been spawned and destroyed -> Enter 60.0s WAVE_CLEAR_WAIT!
      this.waveState = 'WAVE_CLEAR_WAIT';
      this.intermissionTimer = this.intermissionDuration;
    }
  }
}

export class EnemyManager {
  private readonly scene: THREE.Scene;
  private readonly bulletPool: BulletPoolManager;
  private readonly particles: ParticlePoolManager;
  public readonly enemies: Enemy[] = [];
  /** [Phase 17 Req 3] ObjectPool for Orbital Strike Warning Zones (Zero runtime new THREE.Mesh) */
  private readonly orbitalZonePool: ObjectPool<OrbitalStrikeZone>;
  private readonly allCreatedZones: OrbitalStrikeZone[] = [];

  /** [Phase 18 Requirement 2, 3 & 4] Dedicated Survival Wave Manager */
  public readonly waveManager = new WaveManager();
  /** [Phase 72 Requirement 3] Reference to Field Repair Station Manager (attached only by active PvP modes) */
  public repairStationManager: RepairStationManager | null = null;
  /** [Phase 77 Requirement 6] Reference to Domination Control Point Manager (attached only by DominationMode) */
  public dominationManager: DominationManager | null = null;
  /** [Phase 77-2 Requirement 2] Strategy Pattern objective provider injected by active game mode */
  public botObjectiveStrategy: BotObjectiveStrategy | null = null;
  public pvpSubMode: PvpSubMode = 'tdm';

  public gameMode: GameMode = 'survival';
  public totalDestroyedCount = 0;
  /** TDM Scoreboard counters */
  public blueTeamScore = 0;
  public redTeamScore = 0;

  /** Real-time TDM Kill Feed Notification Entries (displayed at top-right of screen) */
  public readonly killFeed: KillFeedEntry[] = [];
  private nextKillFeedId = 1;
  private readonly killFeedMaxLifetime = 6.0;
  private readonly killFeedMaxItems = 5;

  private tdmRespawnTimer = 0;
  /** [Phase 22 Req 5 & Phase 54 Req 2] Max players per team (Default: 5, configurable 5 ~ 8) */
  public tdmTeamSize = DEFAULT_MAX_TEAM_PLAYERS;
  /**
   * [Phase 54 Requirement 2 & Phase 55 Requirement 4] Connected Human Players Count:
   * - `blueHumanPlayersCount` (`humanPlayersCount`): Connected real players on Blue Team / PVE Co-op Squad.
   * - `redHumanPlayersCount`: Connected real players on Red Team (Mercenary).
   */
  public blueHumanPlayersCount = 1;
  public redHumanPlayersCount = 0;
  public playerTeam: TeamId = 'blue';
  private readonly spawnRadius: number;

  /** [Phase 84 & Phase 88] Boss Arena (Mech Production Zone) & Perimeter Deployment Container Reinforcement State */
  public isBossArenaActive = false;
  public bossDefeated = false;
  public readonly bossReinforcementQueue: SurvivalEnemyRole[] = [];
  private bossReinforcementSpawnTimer = 0;
  private nextContainerIndex = 0;
  public bossAlertBannerType: 'entry' | 'reinforcement' | 'takeoff' | 'landing' | null = null;
  public bossAlertBannerTimer = 0;
  public containerBeaconAlertTimer = 0;

  /** [Phase 88 & Phase 91] Lazily initialized Boss Aerial Napalm Pools & Slam Landing Shockwave Effects */
  private napalmStrikePool: NapalmStrikePool | null = null;
  private bossShockwaveEffect: BossShockwaveEffect | null = null;

  /** [Phase 87 Requirement 1] Live Combat Statistics Tracker (K/D/A, Captures, Combat Score) & Stable PvP Squad Callsigns */
  public readonly combatStats = new CombatStatsTracker();
  private readonly usedCallsigns = new Set<string>();
  private readonly deadBotSlotQueue: Record<
    TeamId,
    {
      callsign: string;
      frameType: MainFrameType;
      camoId: CamoId;
      leftWeaponType: WeaponType;
      rightWeaponType: WeaponType;
    }[]
  > = {
    blue: [],
    red: [],
  };

  constructor(
    scene: THREE.Scene,
    bulletPool: BulletPoolManager,
    particles: ParticlePoolManager,
    _obstacles: readonly ObstacleEntity[],
    spawnRadius = 135,
    initialMode: GameMode = 'survival'
  ) {
    this.scene = scene;
    this.bulletPool = bulletPool;
    this.particles = particles;
    this.spawnRadius = spawnRadius;
    this.gameMode = initialMode;

    // [Phase 91] Lazy Initialization: 0 initial OrbitalStrikeZones, Napalm pools, or Boss shockwaves at Title boot.
    // Warmed up strictly when Survival / Boss Battle mode deploys.
    this.orbitalZonePool = new ObjectPool<OrbitalStrikeZone>(() => {
      const zone = new OrbitalStrikeZone();
      this.allCreatedZones.push(zone);
      this.scene.add(zone.group);
      return zone;
    }, 0);
  }

  /** [Phase 91 & 94] Lazily pre-allocates OrbitalStrikeZones (20 slots to support simultaneous 8-shell barrages) */
  public ensureSurvivalPools(): void {
    this.orbitalZonePool.preallocate(20);
  }

  /** [Phase 91 & 94] Lazily instantiates Boss Napalm (14 slots for overlapping 6-shell barrages) & Slam Shockwave VFX pools */
  public ensureBossVfxPools(): {
    napalmStrikePool: NapalmStrikePool;
    bossShockwaveEffect: BossShockwaveEffect;
  } {
    if (!this.napalmStrikePool) {
      this.napalmStrikePool = new NapalmStrikePool(this.scene, 14);
    }
    if (!this.bossShockwaveEffect) {
      this.bossShockwaveEffect = new BossShockwaveEffect(this.scene);
    }
    return {
      napalmStrikePool: this.napalmStrikePool,
      bossShockwaveEffect: this.bossShockwaveEffect,
    };
  }

  /**
   * [Phase 84 Req 1] Returns the currently active `AnnihilatorBoss` on the battlefield (or `null` if none / destroyed).
   */
  public getActiveBoss(): AnnihilatorBoss | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.isDead && e instanceof AnnihilatorBoss) {
        return e;
      }
    }
    return null;
  }

  /**
   * [Phase 84 Req 4] Counts active non-boss general mobs currently on the field (for `MAX_ACTIVE_MOBS` cap enforcement).
   */
  public countActiveGeneralMobs(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.isDead && !(e instanceof AnnihilatorBoss)) {
        count++;
      }
    }
    return count;
  }

  /**
   * [Phase 22 Requirement 5 & Phase 54 Requirement 2] Sets the Max Players per Team (`5` minimum up to `8` maximum).
   */
  public setTdmTeamSize(size: number): void {
    this.tdmTeamSize = Math.max(5, Math.min(8, Math.round(size)));
  }

  /**
   * [Phase 63 Requirement 2] Synchronizes the Player's Team ('blue' for Corporate, 'red' for Mercenary)
   * and updates the human player slot allocation so Allied Bots = `tdmTeamSize - 1` and Enemy Bots = `tdmTeamSize`.
   */
  public setPlayerTeam(team: TeamId): void {
    this.playerTeam = team;
    if (this.gameMode === 'tdm') {
      if (team === 'red') {
        this.setHumanPlayersCount(0, 1);
      } else {
        this.setHumanPlayersCount(1, 0);
      }
    } else {
      this.setHumanPlayersCount(1, 0);
    }
  }

  /**
   * [Phase 54 Requirement 2 & Phase 55 Requirement 4] Updates connected human player counts
   * and immediately synchronizes `WaveManager` dynamic scaling & mid-game disconnect rebalancing!
   */
  public setHumanPlayersCount(blueHumans: number, redHumans = 0): void {
    this.blueHumanPlayersCount = Math.max(
      0,
      Math.min(this.tdmTeamSize, Math.round(blueHumans))
    );
    this.redHumanPlayersCount = Math.max(
      0,
      Math.min(this.tdmTeamSize, Math.round(redHumans))
    );
    this.waveManager.syncHumanPlayersCount(
      Math.max(1, this.blueHumanPlayersCount + this.redHumanPlayersCount)
    );
  }

  /**
   * [Phase 54 Requirement 2 & Phase 63 Requirement 2] Dynamic AI Bot Backfill Formula:
   * `[해당 진영의 최대 인원수 - 접속한 플레이어 수 = 스폰할 AI 봇의 수]`
   */
  public getRequiredBotCount(team: TeamId): number {
    const connectedHumans =
      team === 'blue' ? this.blueHumanPlayersCount : this.redHumanPlayersCount;
    return Math.max(0, this.tdmTeamSize - connectedHumans);
  }

  /**
   * [Phase 54 Req 2 & Phase 98 Req 1/2/3] Spawns the exact `requiredBotCount` of PvP Bots for the given `team`
   * using balanced 3-frame shuffle pools (1~2 Lightweight, 2~3 Balanced, 1~2 Heavyweight per 6-unit team),
   * deduplicated frame-class 6-weapon preset queues (with L/R mirroring), and shuffled 6-camo chroma distribution.
   */
  public spawnBots(
    team: TeamId,
    requiredBotCount: number,
    obstacles: readonly ObstacleEntity[],
    playerMech: CoreMech | null = null
  ): void {
    const count = Math.max(0, Math.floor(requiredBotCount));
    if (count === 0) return;

    const humanFrame =
      playerMech && playerMech.team === team
        ? playerMech.getMainFrameType()
        : undefined;
    const framePool = buildBalancedTeamFramePool(
      this.tdmTeamSize,
      count,
      humanFrame
    );

    const weaponQueues: Record<MainFrameType, BotWeaponPair[]> = {
      lightweight: shuffleArrayInPlace([...BOT_FRAME_WEAPON_PRESETS.lightweight]),
      balanced: shuffleArrayInPlace([...BOT_FRAME_WEAPON_PRESETS.balanced]),
      heavyweight: shuffleArrayInPlace([...BOT_FRAME_WEAPON_PRESETS.heavyweight]),
    };
    const weaponCursor: Record<MainFrameType, number> = {
      lightweight: 0,
      balanced: 0,
      heavyweight: 0,
    };

    const camoPool = shuffleArrayInPlace([...ALL_BOT_CAMOS]);

    for (let i = 0; i < count; i++) {
      const assignedFrame = framePool[i];
      const q = weaponQueues[assignedFrame];
      const preset = q[weaponCursor[assignedFrame] % q.length];
      weaponCursor[assignedFrame] += 1;

      const mirrorArms = preset[0] !== preset[1] && Math.random() < 0.5;
      const leftWeaponType = mirrorArms ? preset[1] : preset[0];
      const rightWeaponType = mirrorArms ? preset[0] : preset[1];
      const camoId = camoPool[i % camoPool.length];

      this.spawnTeamBotAtBase(team, i, obstacles, playerMech, false, {
        frameType: assignedFrame,
        camoId,
        leftWeaponType,
        rightWeaponType,
      });
    }
  }

  /**
   * Pushes a real-time kill notification entry (`'Ally X destroyed Hostile Y'` or `'Hostile X destroyed Ally Y'`)
   * to the TDM Kill Feed stack.
   */
  public recordKillFeed(
    killerName: string,
    killerTeam: TeamId,
    victimName: string,
    victimTeam: TeamId
  ): void {
    this.killFeed.unshift({
      id: this.nextKillFeedId++,
      killerName,
      killerTeam,
      victimName,
      victimTeam,
      age: 0,
    });
    if (this.killFeed.length > this.killFeedMaxItems) {
      this.killFeed.length = this.killFeedMaxItems;
    }
  }

  /**
   * Acquires a pooled `OrbitalStrikeZone` from `ObjectPool` and activates it at `targetPos`
   * (with optional high-arc parabolic artillery shell flight from `launchOrigin`).
   */
  public spawnOrbitalStrikeZone(
    targetPos: THREE.Vector3,
    radius = 7.5,
    duration = 2.5,
    damage = 200,
    launchOrigin?: THREE.Vector3,
    attackerCallsign = 'SIEGE-ARTILLERY'
  ): void {
    const zone = this.orbitalZonePool.acquire();
    zone.spawn(
      targetPos,
      radius,
      duration,
      damage,
      launchOrigin,
      attackerCallsign
    );
  }

  /**
   * Removes all bots from the scene, releases all pooled orbital strike zones,
   * resets scores & WaveManager, and optionally spawns the initial lineup for the selected `GameMode`.
   */
  public resetAll(
    obstacles: readonly ObstacleEntity[],
    mode: GameMode = this.gameMode,
    respawnLineup = true,
    playerMech: CoreMech | null = null
  ): void {
    this.gameMode = mode;
    this.tdmRespawnTimer = 0;
    this.totalDestroyedCount = 0;
    this.blueTeamScore = 0;
    this.redTeamScore = 0;
    this.killFeed.length = 0;
    _nextBlueUnitSeq = 1;
    _nextRedUnitSeq = 1;
    this.isBossArenaActive = false;
    this.bossDefeated = false;
    this.bossReinforcementQueue.length = 0;
    this.bossReinforcementSpawnTimer = 0;
    this.bossAlertBannerType = null;
    this.bossAlertBannerTimer = 0;
    this.containerBeaconAlertTimer = 0;
    this.waveManager.reset();

    // [Phase 87 Requirement 1] Reset match scoreboard, unique callsign pool, and dead-slot recycle queues
    this.combatStats.reset(this.pvpSubMode);
    this.usedCallsigns.clear();
    this.deadBotSlotQueue.blue.length = 0;
    this.deadBotSlotQueue.red.length = 0;
    if (playerMech && mode === 'tdm') {
      this.usedCallsigns.add(playerMech.callsign);
      this.combatStats.registerUnit(
        playerMech.callsign,
        playerMech.team,
        playerMech.getMainFrameType(),
        true
      );
    }

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const bot = this.enemies[i];
      this.scene.remove(bot.mesh);
      bot.dispose();
    }
    this.enemies.length = 0;

    this.orbitalZonePool.releaseAll();
    this.napalmStrikePool?.releaseAll();
    this.bossShockwaveEffect?.reset();

    if (respawnLineup) {
      this.initGameMode(
        mode,
        obstacles,
        playerMech,
        this.blueHumanPlayersCount,
        this.redHumanPlayersCount
      );
    }
  }

  /**
   * [Phase 54 Requirement 2 & 3 + Phase 55 Requirement 4] Strictly separated Mode Environment Initialization (`initGameMode`):
   */
  public initGameMode(
    mode: GameMode,
    obstacles: readonly ObstacleEntity[],
    playerMech: CoreMech | null = null,
    blueHumans = this.blueHumanPlayersCount,
    redHumans = this.redHumanPlayersCount
  ): void {
    this.gameMode = mode;
    this.setHumanPlayersCount(blueHumans, redHumans);

    if (this.gameMode === 'tdm') {
      this.isBossArenaActive = false;
      this.waveManager.reset();
      const requiredBlueBots = this.getRequiredBotCount('blue');
      const requiredRedBots = this.getRequiredBotCount('red');
      this.spawnBots('blue', requiredBlueBots, obstacles, playerMech);
      this.spawnBots('red', requiredRedBots, obstacles, playerMech);
    } else {
      this.isBossArenaActive = false;
      this.waveManager.startWave(
        1,
        this,
        obstacles,
        playerMech?.rootGroup.position,
        this.blueHumanPlayersCount
      );
    }
  }

  public spawnInitialLineup(
    obstacles: readonly ObstacleEntity[],
    playerMech: CoreMech | null = null
  ): void {
    this.initGameMode(
      this.gameMode,
      obstacles,
      playerMech,
      this.blueHumanPlayersCount,
      this.redHumanPlayersCount
    );
  }

  /**
   * [Phase 84 & Phase 90] Spawns the final heavy boss `AnnihilatorBoss` (`ANNIHILATOR`)
   * in the Mech Production Zone. When `startForIntroCutscene = true`, places it cleanly at the
   * open central-north deck `(0, 0, -24)` in intro-cutscene drop state (without normal entry banner yet).
   */
  public spawnAnnihilatorBoss(
    obstacles: readonly ObstacleEntity[],
    playerCount = this.blueHumanPlayersCount,
    startForIntroCutscene = false
  ): AnnihilatorBoss {
    this.isBossArenaActive = true;
    this.bossReinforcementQueue.length = 0;
    this.bossReinforcementSpawnTimer = 0;
    this.waveManager.clearQueue();
    this.waveManager.currentWave = 10;
    this.waveManager.waveState = 'WAVE_PLAYING';

    // Remove any remaining pre-boss mobs
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const bot = this.enemies[i];
      this.scene.remove(bot.mesh);
      bot.dispose();
    }
    this.enemies.length = 0;
    this.orbitalZonePool.releaseAll();
    this.ensureSurvivalPools();
    const { napalmStrikePool, bossShockwaveEffect } = this.ensureBossVfxPools();
    napalmStrikePool.releaseAll();
    bossShockwaveEffect.reset();

    if (startForIntroCutscene) {
      _spawnScratchPos.set(0, 0, -20);
      if (this.overlapsAnyObstacle(_spawnScratchPos, obstacles, 2.5)) {
        _spawnScratchPos.set(0, 0, -28);
      }
    } else {
      _spawnScratchPos.set(0, 0, -40);
      if (this.overlapsAnyObstacle(_spawnScratchPos, obstacles, 2.0)) {
        _spawnScratchPos.set(0, 0, -32);
      }
    }

    const boss = new AnnihilatorBoss(
      _spawnScratchPos,
      this.bulletPool,
      this.particles,
      Math.max(1, playerCount)
    );
    boss.mesh.rotation.y = 0; // Face south toward player at (0, 0, 56)

    if (startForIntroCutscene) {
      boss.prepareForIntroCutscene();
      this.bossAlertBannerType = null;
      this.bossAlertBannerTimer = 0;
    } else {
      // [Phase 85 Requirement 3] Heavy high-altitude reverse-thruster drop-in for ANNIHILATOR Boss
      boss.startDropInSequence(0.12, 0.82, 38.0, false, 0);
      this.bossAlertBannerType = 'entry';
      this.bossAlertBannerTimer = 3.2;
    }

    this.scene.add(boss.mesh);
    this.enemies.push(boss);

    return boss;
  }

  /**
   * [Phase 84 Requirement 2 & 4] Triggered when `ANNIHILATOR` HP drops to 75%, 50%, or 25%:
   * - Flashes the 4 perimeter Deployment Container beacon LEDs red for 4.5s.
   * - Displays the top-center tactical alert banner: `외곽 격납 컨테이너 개방 — 증원 기체 출격`.
   * - Queues player-count scaled Melee, Sniper, and Artillery reinforcement units into `bossReinforcementQueue`
   *   so they deploy sequentially from the perimeter containers while strictly obeying `MAX_ACTIVE_MOBS`.
   */
  public triggerBossContainerReinforcements(
    thresholdPercent: 75 | 50 | 25
  ): void {
    this.bossAlertBannerType = 'reinforcement';
    this.bossAlertBannerTimer = 3.2;
    this.containerBeaconAlertTimer = 4.8;
    this.enqueueBossReinforcements(thresholdPercent);
  }

  /**
   * [Phase 88] Triggered when `ANNIHILATOR` initiates vertical flight departure at 75% / 50% / 25% HP:
   * - Displays in-universe aerial barrage warning banner (`고위험 기체 [ANNIHILATOR] 상공 이탈 — 공중 포격 경계`).
   * - Opens perimeter deployment containers & queues player-scaled reinforcement units.
   */
  public triggerBossFlightReinforcements(
    thresholdPercent: 75 | 50 | 25
  ): void {
    this.bossAlertBannerType = 'takeoff';
    this.bossAlertBannerTimer = 3.6;
    this.containerBeaconAlertTimer = 5.0;
    this.enqueueBossReinforcements(thresholdPercent);
  }

  /** [Phase 88, 93 & 94] Spawns a pooled Aerial Napalm Strike (1.0s warning -> 4.0s radius 5.6m burning pool) */
  public spawnBossNapalmStrike(targetPos: THREE.Vector3): void {
    this.ensureBossVfxPools().napalmStrikePool.spawnStrike(
      targetPos,
      1.0,
      4.0,
      5.6,
      18,
      0.45,
      'ANNIHILATOR'
    );
  }

  /** [Phase 90, 93 & 94] Spawns a pooled Ground-Launched Vertical Napalm Strike (1.0s warning -> 4.0s radius 5.2m burning pool) */
  public spawnBossGroundNapalmStrike(
    targetPos: THREE.Vector3,
    launchOrigin: THREE.Vector3
  ): void {
    this.ensureBossVfxPools().napalmStrikePool.spawnStrike(
      targetPos,
      1.0,
      4.0,
      5.2,
      16,
      0.45,
      'ANNIHILATOR',
      launchOrigin
    );
  }

  /** [Phase 90 Req 3] Displays the red ground drop warning ring during Boss Intro Cutscene (no HUD banner) */
  public triggerBossIntroDropWarning(
    targetPos: THREE.Vector3,
    radius = 11.5,
    duration = 1.4
  ): void {
    this.ensureBossVfxPools().bossShockwaveEffect.startWarning(
      targetPos,
      radius,
      duration
    );
  }

  /** [Phase 88 & 90] Displays the 1.5s 17m Shockwave Slam Landing warning ring & tactical evacuation alert banner */
  public triggerBossLandingWarning(
    targetPos: THREE.Vector3,
    radius = 17.0,
    duration = 1.5
  ): void {
    this.bossAlertBannerType = 'landing';
    this.bossAlertBannerTimer = 3.2;
    this.ensureBossVfxPools().bossShockwaveEffect.startWarning(
      targetPos,
      radius,
      duration
    );
  }

  /** [Phase 88, 90 & 97] Triggers the expanding orange-red blast shockwave ring on ANNIHILATOR slam touchdown */
  public triggerBossLandingShockwave(
    targetPos: THREE.Vector3,
    radius = 17.0,
    blastDuration = 0.8
  ): void {
    this.ensureBossVfxPools().bossShockwaveEffect.triggerBlast(
      targetPos,
      radius,
      blastDuration
    );
  }

  /** [Phase 97 Req 1] Immediately hides & clears any lingering boss intro/landing shockwave warning or blast decal */
  public clearBossShockwaveEffect(): void {
    this.bossShockwaveEffect?.reset();
  }

  /** [Phase 90 Req 3] Advances shockwave warning/blast VFX during BOSS_INTRO cutscene */
  public updateBossShockwaveEffect(dt: number): void {
    this.bossShockwaveEffect?.update(dt);
  }

  /** [Phase 90 Req 3] Triggers the standard entry alert banner once combat actually engages after Boss Intro */
  public triggerBossEntryAlertBanner(): void {
    this.bossAlertBannerType = 'entry';
    this.bossAlertBannerTimer = 3.2;
  }

  private enqueueBossReinforcements(thresholdPercent: 75 | 50 | 25): void {
    const playerCount = Math.max(1, this.blueHumanPlayersCount);
    const baseMelee = thresholdPercent === 25 ? 4 : 3;
    const baseRanged = 2;
    const baseArtillery = thresholdPercent === 75 ? 1 : 2;

    const scaledMelee = computeScaledMobQuota(baseMelee, playerCount);
    const scaledRanged = computeScaledMobQuota(baseRanged, playerCount);
    const scaledArtillery = computeScaledMobQuota(baseArtillery, playerCount);

    let mLeft = scaledMelee;
    let rLeft = scaledRanged;
    let aLeft = scaledArtillery;

    while (mLeft > 0 || rLeft > 0 || aLeft > 0) {
      if (mLeft > 0) {
        this.bossReinforcementQueue.push('melee');
        mLeft--;
      }
      if (rLeft > 0) {
        this.bossReinforcementQueue.push('ranged');
        rLeft--;
      }
      if (mLeft > 0) {
        this.bossReinforcementQueue.push('melee');
        mLeft--;
      }
      if (aLeft > 0) {
        this.bossReinforcementQueue.push('artillery');
        aLeft--;
      }
    }
  }

  /**
   * [Phase 84 Requirement 2 & 4] Deploys queued reinforcement units sequentially from the 4 perimeter Deployment Containers
   * at North `(0, -108)`, South `(0, 108)`, West `(-108, 0)`, and East `(108, 0)` while strictly respecting `MAX_ACTIVE_MOBS`.
   */
  public updateBossArenaSystems(
    dt: number,
    obstacles: readonly ObstacleEntity[]
  ): void {
    if (this.bossAlertBannerTimer > 0) {
      this.bossAlertBannerTimer = Math.max(0, this.bossAlertBannerTimer - dt);
      if (this.bossAlertBannerTimer <= 0) {
        this.bossAlertBannerType = null;
      }
    }

    if (this.containerBeaconAlertTimer > 0) {
      this.containerBeaconAlertTimer = Math.max(
        0,
        this.containerBeaconAlertTimer - dt
      );
    }

    if (!this.isBossArenaActive || this.bossReinforcementQueue.length === 0) {
      return;
    }

    const maxActiveMobs = computeMaxActiveMobs(this.blueHumanPlayersCount);
    const currentActiveMobs = this.countActiveGeneralMobs();
    if (currentActiveMobs >= maxActiveMobs) {
      return;
    }

    this.bossReinforcementSpawnTimer += dt;
    if (this.bossReinforcementSpawnTimer < 0.55) {
      return;
    }
    this.bossReinforcementSpawnTimer = 0;

    // 4 Perimeter Deployment Container Front Bays (North, South, West, East)
    const role = this.bossReinforcementQueue.shift()!;
    const bayIdx = this.nextContainerIndex % BOSS_CONTAINER_BAYS.length;
    this.nextContainerIndex++;
    const [bayX, bayZ] = BOSS_CONTAINER_BAYS[bayIdx];
    const visualScale = SURVIVAL_ROLE_CONFIG[role].visualScale;

    for (let attempt = 0; attempt < 12; attempt++) {
      const lateralJitter = attempt === 0 ? 0 : (Math.random() - 0.5) * 14;
      const inwardOffset = attempt * 1.4;
      const rawX =
        bayX === 0
          ? bayX + lateralJitter
          : bayX > 0
          ? bayX - inwardOffset
          : bayX + inwardOffset;
      const rawZ =
        bayZ === 0
          ? bayZ + lateralJitter
          : bayZ > 0
          ? bayZ - inwardOffset
          : bayZ + inwardOffset;

      _spawnScratchPos.set(
        THREE.MathUtils.clamp(rawX, -this.spawnRadius, this.spawnRadius),
        0,
        THREE.MathUtils.clamp(rawZ, -this.spawnRadius, this.spawnRadius)
      );

      if (!this.overlapsAnyObstacle(_spawnScratchPos, obstacles, visualScale)) {
        break;
      }
    }

    let unit: SurvivalEnemy;
    if (role === 'melee') {
      unit = new MeleeEnemy(_spawnScratchPos, this.bulletPool, this.particles, 1.0);
    } else if (role === 'ranged') {
      unit = new SniperEnemy(_spawnScratchPos, this.bulletPool, this.particles, 1.0);
    } else {
      unit = new ArtilleryEnemy(
        _spawnScratchPos,
        this.bulletPool,
        this.particles,
        1.0
      );
    }

    // Flash particles at the container exit bay as the reinforcement unit deploys
    this.particles.spawnImpactBurst(_spawnScratchPos, 0xff3b1d, 8, 2.2);
    this.scene.add(unit.mesh);
    this.enemies.push(unit);
  }

  /**
   * [Phase 84 Requirement 5] 능동형 안전지대 스폰(Dynamic Safe-Zone Spawn) 시스템 (`findSafeSpawnPoint`):
   * - 서바이벌, 보스 배틀, TDM, 도미네이션 모든 모드에서 공통으로 사용할 수 있는 범용 안전 스폰 탐색 함수입니다.
   * - 맵 전체의 유효 스폰 후보지(건물/장애물 및 외곽 벽과 충돌하지 않는 개방 좌표 28곳)를 샘플링합니다.
   * - 현재 필드에 살아있는 모든 적 유닛(보스 `ANNIHILATOR` 및 근접형 `MeleeEnemy`에 추가 위험 가중치 부여)과의 거리를 계산하여,
   *   일반 적들과 최소 안전 거리(`>= 18m`), 보스와 최소 안전 거리(`>= 25m`) 이상 떨어진 가장 한적한 안전지대 좌표를 탐색합니다.
   * - 만약 전장이 적들로 가득 차 최소 안전 거리를 만족하는 지점이 없을 경우,
   *   가장 가까운 적과의 거리가 최대화(Max-Min Distance)되는 좌표를 차선책으로 선택합니다.
   */
  public findSafeSpawnPoint(
    team: TeamId,
    playerMech: CoreMech | null,
    obstacles: readonly ObstacleEntity[],
    slotIndex = 0
  ): THREE.Vector3 {
    const [ox, oz] = SPAWN_SLOT_OFFSETS[slotIndex % SPAWN_SLOT_OFFSETS.length];

    const isPveMode = this.gameMode === 'survival' || this.isBossArenaActive;
    const MIN_SAFE_ENEMY_DIST = 18.0;
    const MIN_SAFE_BOSS_DIST = 25.0;

    let bestSafeX = team === 'blue' ? -92 : 92;
    let bestSafeZ = team === 'blue' ? 92 : -92;
    let bestSafeScore = -Infinity;
    let foundStrictSafeZone = false;

    let fallbackMaxMinX = bestSafeX;
    let fallbackMaxMinZ = bestSafeZ;
    let fallbackMaxMinScore = -Infinity;

    for (let cIdx = 0; cIdx < SAFE_SPAWN_CANDIDATES.length; cIdx++) {
      const [baseCx, baseCz] = SAFE_SPAWN_CANDIDATES[cIdx];

      // Resolve an obstacle-free coordinate near this candidate
      let validCoordFound = false;
      let sampleX = baseCx;
      let sampleZ = baseCz;

      for (let attempt = 0; attempt < 8; attempt++) {
        const jx = attempt === 0 ? ox : ox + (Math.random() - 0.5) * 16;
        const jz = attempt === 0 ? oz : oz + (Math.random() - 0.5) * 16;
        const testX = THREE.MathUtils.clamp(
          baseCx + jx,
          -this.spawnRadius,
          this.spawnRadius
        );
        const testZ = THREE.MathUtils.clamp(
          baseCz + jz,
          -this.spawnRadius,
          this.spawnRadius
        );
        _spawnScratchPos.set(testX, 0, testZ);
        if (!this.overlapsAnyObstacle(_spawnScratchPos, obstacles, 1.05)) {
          sampleX = testX;
          sampleZ = testZ;
          validCoordFound = true;
          break;
        }
      }

      if (!validCoordFound) continue;

      let minGeneralDist = Infinity;
      let minBossDist = Infinity;
      let minEffectiveThreatDist = Infinity;
      let anyLivingHostile = false;

      // 1. Evaluate distance against all living hostile units
      for (let i = 0; i < this.enemies.length; i++) {
        const other = this.enemies[i];
        if (other.isDead) continue;
        if (!isPveMode && other.team === team) continue;

        anyLivingHostile = true;
        const d = Math.hypot(
          other.mesh.position.x - sampleX,
          other.mesh.position.z - sampleZ
        );

        const isBoss =
          other instanceof AnnihilatorBoss ||
          (other instanceof SurvivalEnemy && other.survivalRole === 'boss');
        const isMelee =
          other instanceof SurvivalEnemy && other.survivalRole === 'melee';

        if (isBoss) {
          if (d < minBossDist) minBossDist = d;
          // Boss carries higher danger weight (effective distance scaled by 0.72 so 25m boss ~= 18m general)
          const effectiveBossDist = d * 0.72;
          if (effectiveBossDist < minEffectiveThreatDist) {
            minEffectiveThreatDist = effectiveBossDist;
          }
        } else {
          if (d < minGeneralDist) minGeneralDist = d;
          // Melee striker rushes fast (19.5 m/s), so give it extra threat weight (0.85)
          const effectiveDist = isMelee ? d * 0.85 : d;
          if (effectiveDist < minEffectiveThreatDist) {
            minEffectiveThreatDist = effectiveDist;
          }
        }
      }

      // 2. In PvP modes, if the Player Mech is on the opposing team, include living Player Mech
      if (
        !isPveMode &&
        playerMech &&
        playerMech.team !== team &&
        playerMech.hp > 0 &&
        playerMech.rootGroup.visible
      ) {
        anyLivingHostile = true;
        const pPos = playerMech.rootGroup.position;
        const dPlayer = Math.hypot(pPos.x - sampleX, pPos.z - sampleZ);
        if (dPlayer < minGeneralDist) minGeneralDist = dPlayer;
        if (dPlayer < minEffectiveThreatDist) minEffectiveThreatDist = dPlayer;
      }

      // 3. When no hostile units exist yet (initial spawn), prefer home base in PvP or South safe zone in Boss Arena
      if (!anyLivingHostile) {
        const homeX = isPveMode ? 0 : team === 'blue' ? -92 : 92;
        const homeZ = isPveMode ? 56 : team === 'blue' ? 92 : -92;
        const homeScore = 300 - Math.hypot(sampleX - homeX, sampleZ - homeZ);
        if (homeScore > bestSafeScore) {
          bestSafeScore = homeScore;
          bestSafeX = sampleX;
          bestSafeZ = sampleZ;
          foundStrictSafeZone = true;
        }
        continue;
      }

      // Subtle frontline bias in PvP so teams maintain distinct territories when equally safe
      let frontlineBonus = 0;
      if (!isPveMode) {
        const homeBaseX = team === 'blue' ? -92 : 92;
        const homeBaseZ = team === 'blue' ? 92 : -92;
        frontlineBonus = -Math.hypot(sampleX - homeBaseX, sampleZ - homeBaseZ) * 0.14;
      }

      const satisfiesSafeThresholds =
        minGeneralDist >= MIN_SAFE_ENEMY_DIST &&
        minBossDist >= MIN_SAFE_BOSS_DIST;

      const candidateScore = minEffectiveThreatDist + frontlineBonus;

      if (satisfiesSafeThresholds) {
        if (!foundStrictSafeZone || candidateScore > bestSafeScore) {
          foundStrictSafeZone = true;
          bestSafeScore = candidateScore;
          bestSafeX = sampleX;
          bestSafeZ = sampleZ;
        }
      }

      // Track Max-Min Distance fallback in case battlefield is saturated
      if (minEffectiveThreatDist + frontlineBonus * 0.5 > fallbackMaxMinScore) {
        fallbackMaxMinScore = minEffectiveThreatDist + frontlineBonus * 0.5;
        fallbackMaxMinX = sampleX;
        fallbackMaxMinZ = sampleZ;
      }
    }

    if (foundStrictSafeZone) {
      _safeSpawnResultPos.set(bestSafeX, 0, bestSafeZ);
    } else {
      _safeSpawnResultPos.set(fallbackMaxMinX, 0, fallbackMaxMinZ);
    }

    return _safeSpawnResultPos;
  }

  /**
   * [Phase 32 Req 3 & Phase 84 Req 5] Delegates to the unified Dynamic Safe-Zone Spawn System (`findSafeSpawnPoint`).
   */
  public getSafeSpawnPoint(
    team: TeamId,
    playerMech: CoreMech | null,
    obstacles: readonly ObstacleEntity[],
    slotIndex = 0
  ): THREE.Vector3 {
    return this.findSafeSpawnPoint(team, playerMech, obstacles, slotIndex);
  }

  /**
   * [Phase 32 Requirement 3 & Phase 66 Requirement 1] Spawns a Blue or Red `TdmBot` at the dynamically evaluated
   * safest spawn point (`getSafeSpawnPoint`) furthest away from hostile units.
   */
  private acquireUniqueSquadCallsign(): string {
    for (let attempt = 0; attempt < FAKE_PLAYER_NICKNAMES.length; attempt++) {
      const candidate = pickRandomFakeNickname();
      if (!this.usedCallsigns.has(candidate)) {
        this.usedCallsigns.add(candidate);
        return candidate;
      }
    }
    const fallback = `Unit-${this.usedCallsigns.size + 1}`;
    this.usedCallsigns.add(fallback);
    return fallback;
  }

  public spawnTeamBotAtBase(
    team: TeamId,
    slotIndex: number,
    obstacles: readonly ObstacleEntity[],
    playerMech: CoreMech | null = null,
    isMidMatchRespawn = false,
    loadoutOverride?: {
      frameType?: MainFrameType;
      camoId?: CamoId;
      leftWeaponType?: WeaponType;
      rightWeaponType?: WeaponType;
    }
  ): TdmBot {
    const safePos = this.findSafeSpawnPoint(
      team,
      playerMech,
      obstacles,
      slotIndex + 1
    );
    _spawnScratchPos.copy(safePos);

    // [Phase 87 Req 1 & Phase 98] Recycle dead squad slot's callsign, frame, camo & weapons on respawn
    // so PvP scoreboard & balanced squad composition remain persistent throughout the match
    const recycledSlot =
      isMidMatchRespawn && this.deadBotSlotQueue[team].length > 0
        ? this.deadBotSlotQueue[team].shift()
        : undefined;
    const assignedCallsign =
      recycledSlot?.callsign ?? this.acquireUniqueSquadCallsign();
    const assignedFrame = recycledSlot?.frameType ?? loadoutOverride?.frameType;
    const assignedCamo = recycledSlot?.camoId ?? loadoutOverride?.camoId;
    const assignedLeftWeapon =
      recycledSlot?.leftWeaponType ?? loadoutOverride?.leftWeaponType;
    const assignedRightWeapon =
      recycledSlot?.rightWeaponType ?? loadoutOverride?.rightWeaponType;

    const bot = new TdmBot(
      _spawnScratchPos,
      this.bulletPool,
      this.particles,
      team,
      assignedFrame,
      assignedCamo,
      assignedLeftWeapon,
      assignedRightWeapon,
      assignedCallsign
    );
    this.combatStats.registerUnit(bot.callsign, bot.team, bot.frameType, false);
    bot.selectMultiLanePatrolWaypoint(this.enemies, obstacles, false);

    // [Phase 85 Requirement 3 & 4] Apply high-altitude reverse-thruster drop-in sequence
    if (isMidMatchRespawn) {
      bot.startDropInSequence(0.3, 0.55, 32.0, true, 0);
    } else {
      const staggerDelay = 0.04 + (slotIndex % 5) * 0.07;
      const startAltitude = 32.0 + (slotIndex % 4) * 2.0;
      bot.startDropInSequence(staggerDelay, 0.72, startAltitude, false, 0);
    }

    this.scene.add(bot.mesh);
    this.enemies.push(bot);
    return bot;
  }

  /**
   * [Phase 18 Requirement 3 & 4] Spawns a `SurvivalEnemy` with the exact `role` and `hpMultiplier`
   * dictated by `WaveManager`. Artillery bosses spawn further out at the map perimeter (`62m ~ 86m`).
   */
  public spawnSurvivalEnemyWithRole(
    role: SurvivalEnemyRole,
    hpMultiplier: number,
    obstacles: readonly ObstacleEntity[],
    playerPos?: THREE.Vector3,
    batchSlot = 0,
    batchTotal = 1
  ): SurvivalEnemy {
    const anchorX = playerPos ? playerPos.x : 0;
    const anchorZ = playerPos ? playerPos.z : 0;
    const visualScale = SURVIVAL_ROLE_CONFIG[role].visualScale;

    const baseSectorAngle =
      (batchSlot / Math.max(1, batchTotal)) * Math.PI * 2 +
      Math.random() * 1.15;

    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = baseSectorAngle + attempt * 0.45;
      const distance =
        role === 'artillery'
          ? 62 + Math.random() * 26
          : 38 + Math.random() * 34;

      const rawX = THREE.MathUtils.clamp(
        anchorX + Math.cos(angle) * distance,
        -this.spawnRadius,
        this.spawnRadius
      );
      const rawZ = THREE.MathUtils.clamp(
        anchorZ + Math.sin(angle) * distance,
        -this.spawnRadius,
        this.spawnRadius
      );
      _spawnScratchPos.set(rawX, 0, rawZ);

      if (playerPos && _spawnScratchPos.distanceToSquared(playerPos) < 26 * 26) {
        _spawnScratchPos.set(
          THREE.MathUtils.clamp(-rawX, -this.spawnRadius, this.spawnRadius),
          0,
          THREE.MathUtils.clamp(-rawZ, -this.spawnRadius, this.spawnRadius)
        );
      }

      if (!this.overlapsAnyObstacle(_spawnScratchPos, obstacles, visualScale)) {
        break;
      }
    }

    let survivalEnemy: SurvivalEnemy;
    if (role === 'boss') {
      survivalEnemy = new AnnihilatorBoss(
        _spawnScratchPos,
        this.bulletPool,
        this.particles,
        this.blueHumanPlayersCount
      );
    } else if (role === 'melee') {
      survivalEnemy = new MeleeEnemy(
        _spawnScratchPos,
        this.bulletPool,
        this.particles,
        hpMultiplier
      );
    } else if (role === 'ranged') {
      survivalEnemy = new SniperEnemy(
        _spawnScratchPos,
        this.bulletPool,
        this.particles,
        hpMultiplier
      );
    } else {
      survivalEnemy = new ArtilleryEnemy(
        _spawnScratchPos,
        this.bulletPool,
        this.particles,
        hpMultiplier
      );
    }

    // [Phase 85 Requirement 3] Apply high-altitude reverse-thruster drop-in sequence on initial & wave spawns
    const isInitialWaveBatch =
      this.waveManager.currentWave === 1 && this.waveManager.spawnedInWave < 6;
    if (isInitialWaveBatch) {
      const staggerDelay = 0.05 + (batchSlot % 5) * 0.07;
      survivalEnemy.startDropInSequence(
        staggerDelay,
        0.72,
        33.0 + (batchSlot % 3) * 2.0,
        false
      );
    } else {
      survivalEnemy.startDropInSequence(0.24, 0.54, 30.0, true);
    }

    this.scene.add(survivalEnemy.mesh);
    this.enemies.push(survivalEnemy);
    return survivalEnemy;
  }

  private overlapsAnyObstacle(
    pos: THREE.Vector3,
    obstacles: readonly ObstacleEntity[],
    scaleMultiplier = 1.0
  ): boolean {
    const span = 3.0 * scaleMultiplier;
    _candidateCenter.set(pos.x, 1.2 * scaleMultiplier, pos.z);
    _candidateSize.set(span, 2.4 * scaleMultiplier, span);
    _candidateBox.setFromCenterAndSize(_candidateCenter, _candidateSize);
    for (let i = 0; i < obstacles.length; i++) {
      if (_candidateBox.intersectsBox(obstacles[i].boundingBox)) {
        return true;
      }
    }
    return false;
  }

  public destroyEnemyAt(
    index: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void,
    killerNameOverride?: string
  ): void {
    const bot = this.enemies[index];
    if (!bot || bot.isDead) return;

    bot.isDead = true;
    const killerTeam: TeamId = bot.team === 'red' ? 'blue' : 'red';
    const resolvedKillerName =
      killerNameOverride ||
      bot.lastAttackerName ||
      'Vanguard_X';

    if (this.gameMode === 'survival' || bot.team !== this.playerTeam) {
      this.totalDestroyedCount += 1;
    }

    if (bot.team === 'red') {
      this.blueTeamScore += 1;
    } else {
      this.redTeamScore += 1;
    }

    if (
      bot instanceof AnnihilatorBoss ||
      (bot instanceof SurvivalEnemy && bot.survivalRole === 'boss')
    ) {
      this.bossDefeated = true;
      // [Phase 88] Clean up any lingering boss napalm pools or shockwave warnings on boss elimination
      this.napalmStrikePool?.releaseAll();
      this.bossShockwaveEffect?.reset();
    }

    if (this.gameMode === 'tdm') {
      if (bot instanceof TdmBot) {
        bot.collectRecentAssists(
          resolvedKillerName,
          ASSIST_WINDOW_SEC,
          _botAssistScratch
        );
        this.combatStats.recordElimination(
          resolvedKillerName,
          killerTeam,
          bot.callsign,
          bot.team,
          _botAssistScratch
        );
        this.deadBotSlotQueue[bot.team].push({
          callsign: bot.callsign,
          frameType: bot.frameType,
          camoId: bot.camoId,
          leftWeaponType: bot.leftWeaponType,
          rightWeaponType: bot.rightWeaponType,
        });
      }
      this.recordKillFeed(
        resolvedKillerName,
        killerTeam,
        bot.callsign,
        bot.team
      );
    }

    const blastRadius = 4.5 * (bot.modelScale || 1.0);
    particles.spawnMissileExplosion(bot.boundingSphere.center, blastRadius);
    onCameraShake?.(0.38, 0.22);

    this.scene.remove(bot.mesh);
    bot.dispose();
    this.enemies.splice(index, 1);
  }

  public countLivingTeamBots(team: TeamId): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (!this.enemies[i].isDead && this.enemies[i].team === team) {
        count++;
      }
    }
    return count;
  }

  /** [Phase 77-2] Ages and expires PvP Kill Feed entries (called exclusively by PvP modes). */
  public updateKillFeed(dt: number): void {
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].age += dt;
      if (this.killFeed[i].age >= this.killFeedMaxLifetime) {
        this.killFeed.splice(i, 1);
      }
    }
  }

  /** [Phase 77-2] Dynamic AI Bot Backfill respawn tick (called exclusively by PvP modes). */
  public updatePvpBotBackfill(
    dt: number,
    playerMech: CoreMech,
    obstacles: readonly ObstacleEntity[]
  ): void {
    this.tdmRespawnTimer += dt;
    if (this.tdmRespawnTimer >= 4.0) {
      this.tdmRespawnTimer = 0;
      const blueBots = this.countLivingTeamBots('blue');
      const redBots = this.countLivingTeamBots('red');
      const requiredBlueBots = this.getRequiredBotCount('blue');
      const requiredRedBots = this.getRequiredBotCount('red');
      if (blueBots < requiredBlueBots) {
        this.spawnTeamBotAtBase('blue', blueBots, obstacles, playerMech, true);
      }
      if (redBots < requiredRedBots) {
        this.spawnTeamBotAtBase('red', redBots, obstacles, playerMech, true);
      }
    }
  }

  /**
   * [Phase 85 Requirement 2 & 3] Ticks orbital drop-in descent, hydraulic touchdown compression,
   * dust shockwaves, and combat-ready stances for all active units during pre-match COUNTDOWN.
   */
  public updateCountdownUnits(
    dt: number,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const unit = this.enemies[i];
      if (!unit.isDead) {
        unit.updateCountdownReadyStance(dt, particles, onCameraShake);
      }
    }
  }

  /**
   * [Phase 85 Requirement 2 & 5] Finalizes any remaining countdown drop-in offsets when ENGAGE fires.
   */
  public finalizeAllDropSequences(): void {
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].cancelDropInSequence();
    }
  }

  /** [Phase 77-2] Survival WaveManager tick (called exclusively by SurvivalMode). */
  public updateSurvivalWave(
    dt: number,
    playerMech: CoreMech,
    obstacles: readonly ObstacleEntity[]
  ): void {
    this.waveManager.update(
      dt,
      this,
      obstacles,
      playerMech.rootGroup.position
    );
  }

  /** [Phase 77-2] Updates all currently active units in the scene (shared by active mode). */
  public updateActiveUnits(
    dt: number,
    playerMech: CoreMech,
    arenaLimit: number,
    obstacles: readonly ObstacleEntity[],
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const bot = this.enemies[i];
      bot.update(
        dt,
        playerMech,
        this.enemies,
        this,
        arenaLimit,
        obstacles,
        particles,
        onCameraShake
      );

      if (bot.hp <= 0) {
        this.destroyEnemyAt(i, particles, onCameraShake);
      }
    }
  }

  /** [Phase 77-2, Phase 82 & Phase 88] Updates pooled Orbital Strike Zones, Boss Aerial Napalm Pools, and Boss Slam Shockwave Effects */
  public updateOrbitalZones(
    dt: number,
    playerMech: CoreMech,
    particles: ParticlePoolManager,
    onCameraShake?: (intensity: number, duration: number) => void
  ): void {
    // [Phase 88 & 91] Tick lazily initialized Boss Napalm flame pools & Landing Shockwave effects if allocated
    this.napalmStrikePool?.update(dt, playerMech, particles, onCameraShake);
    this.bossShockwaveEffect?.update(dt);

    const activeZones = this.orbitalZonePool.getActiveItems();
    if (activeZones.length === 0) return;

    const playerPos = playerMech.rootGroup.position;
    for (let i = activeZones.length - 1; i >= 0; i--) {
      const zone = activeZones[i];
      if (zone.update(dt, particles)) {
        if (zone.hasVerticalShell) {
          particles.spawnMissileExplosion(zone.position, zone.radius);
          onCameraShake?.(0.38, 0.24);
        } else {
          particles.spawnOrbitalStrikeExplosion(zone.position, zone.radius);
          onCameraShake?.(0.55, 0.34);
        }

        if (
          playerMech.hp > 0 &&
          playerMech.rootGroup.visible &&
          playerMech.boundingBox.intersectsBox(zone.boundingBox)
        ) {
          const dx = playerPos.x - zone.position.x;
          const dz = playerPos.z - zone.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= zone.radius + 0.85) {
            const falloff = zone.hasVerticalShell
              ? 1.0
              : Math.max(0.6, 1.0 - (dist / (zone.radius + 0.85)) * 0.4);
            playerMech.applyDamage(
              Math.round(zone.damage * falloff),
              false,
              zone.attackerCallsign
            );
          }
        }

        this.orbitalZonePool.release(zone);
      }
    }
  }

  public dispose(): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const bot = this.enemies[i];
      this.scene.remove(bot.mesh);
      bot.dispose();
    }
    this.enemies.length = 0;

    this.orbitalZonePool.releaseAll();
    this.napalmStrikePool?.dispose();
    this.bossShockwaveEffect?.dispose();
    this.allCreatedZones.forEach((z) => {
      this.scene.remove(z.group);
      z.dispose();
    });
    _sharedOrbitalDiskGeo.dispose();
    _sharedOrbitalOuterRingGeo.dispose();
    _sharedOrbitalCrossHGeo.dispose();
    _sharedOrbitalCrossVGeo.dispose();
    _sharedSniperLaserGeo.dispose();
  }
}

