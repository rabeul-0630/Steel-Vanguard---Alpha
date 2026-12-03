/**
 * @file SceneConfig.ts
 * @description Data-Driven Design (DDD) configuration for Phase 14:
 * Supports selectable Map Environments (`MapType = 'urban' | 'desert'`) and Game Modes (`GameMode = 'survival' | 'tdm'`).
 */

export type MapType = 'urban' | 'desert';
export type GameMode = 'survival' | 'tdm';
export type MajorModeCategory = 'pvp' | 'pve';
export type PvpSubMode = 'tdm' | 'domination' | 'assault';
export type PveSubMode = 'solo' | 'multiplayer' | 'boss';
export type TeamId = 'blue' | 'red';
export type FactionId = 'corporate' | 'mercenary';
export type SurvivalDifficulty = 'easy' | 'normal' | 'hard';
export type SurvivalPhaseState =
  | 'WAVE_PLAYING'
  | 'WAVE_CLEAR_WAIT'
  | 'BOSS_STAGING_PREP'
  | 'RESPAWN_WAIT'
  | 'GAME_OVER';

/** [Phase 54 Requirement 2] Default max players per team for multiplayer AI backfill calculation */
export const DEFAULT_MAX_TEAM_PLAYERS = 5;

export interface FactionSpec {
  readonly id: FactionId;
  readonly team: TeamId;
  readonly nameKo: string;
  readonly nameEn: string;
  readonly corpTitle: string;
  readonly badge: string;
  readonly descKo: string;
}

/**
 * [Phase 54 Requirement 1 & 3] PVP Faction Definitions:
 * - Blue Team (Allied): 기업 (Corporate)
 * - Red Team (Hostile): 용병 (Mercenary)
 */
export const FACTION_CONFIG: Record<TeamId, FactionSpec> = {
  blue: {
    id: 'corporate',
    team: 'blue',
    nameKo: '기업 (Corporate)',
    nameEn: 'CORPORATE',
    corpTitle: 'MEGA INDUSTRY',
    badge: '기업 · CORPORATE [ALLY]',
    descKo: '군수전문기업 [메가 인더스트리]소속 기동특무부대',
  },
  red: {
    id: 'mercenary',
    team: 'red',
    nameKo: '용병 (Mercenary)',
    nameEn: 'MERCENARY',
    corpTitle: 'APEX PMC',
    badge: '용병 · MERCENARY [HOSTILE]',
    descKo: '민간군사기업 [에이펙 PMC]휘하 특수목적 용병부대',
  },
};

export interface SurvivalDifficultySpec {
  readonly id: SurvivalDifficulty;
  readonly nameKo: string;
  readonly badge: string;
  readonly initialLives: number;
  readonly descKo: string;
}

export const SURVIVAL_DIFFICULTY_CONFIG: Record<
  SurvivalDifficulty,
  SurvivalDifficultySpec
> = {
  easy: {
    id: 'easy',
    nameKo: '이지 (EASY)',
    badge: '5 LIVES',
    initialLives: 5,
    descKo: '목숨 5개 · 여유로운 부활 및 무장 재편성',
  },
  normal: {
    id: 'normal',
    nameKo: '노멀 (NORMAL)',
    badge: '3 LIVES',
    initialLives: 3,
    descKo: '목숨 3개 · 표준 서바이벌 전술 난이도',
  },
  hard: {
    id: 'hard',
    nameKo: '하드 (HARD)',
    badge: '1 LIFE',
    initialLives: 1,
    descKo: '목숨 1개 · 극한의 하드코어 생존 작전',
  },
};


export interface CameraConfig {
  readonly frustumSize: number;
  readonly minFrustumSize: number;
  readonly maxFrustumSize: number;
  readonly near: number;
  readonly far: number;
  /** Offset vector from target in true isometric angle */
  readonly isoOffset: readonly [number, number, number];
  /** Exponential damping lambda for smooth camera tracking */
  readonly dampingLambda: number;
}

export interface LightingConfig {
  readonly backgroundColor: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly keyLight: {
    readonly color: number;
    readonly intensity: number;
    readonly position: readonly [number, number, number];
    readonly shadowMapSize: number;
    readonly shadowFrustum: number;
    readonly shadowBias: number;
    readonly shadowNormalBias: number;
  };
  readonly fillLight: {
    readonly skyColor: number;
    readonly groundColor: number;
    readonly intensity: number;
  };
  readonly rimLight: {
    readonly color: number;
    readonly intensity: number;
    readonly position: readonly [number, number, number];
  };
}

export interface GroundConfig {
  readonly arenaSize: number;
  readonly tileDivision: number;
  readonly baseColor: string;
  readonly gridMajorColor: string;
  readonly gridMinorColor: string;
  readonly hazardAccentColor: string;
  readonly pylonCount: number;
  /** Playable half-extent inside the 300x300 perimeter */
  readonly pylonRadius: number;
}

export interface MapEnvironmentPreset {
  readonly id: MapType;
  readonly nameKo: string;
  readonly codeName: string;
  readonly descriptionKo: string;
  readonly lighting: LightingConfig;
  readonly ground: GroundConfig;
}

export const MAP_PRESETS: Record<MapType, MapEnvironmentPreset> = {
  urban: {
    id: 'urban',
    nameKo: '도심지 (URBAN RUINS)',
    codeName: 'SECTOR-07 METROPOLIS',
    descriptionKo: '비대칭 빌딩 블록과 중앙 개활지가 공존하는 폐허 시가지 전장',
    lighting: {
      backgroundColor: 0x1a1f29,
      fogColor: 0x1a1f29,
      fogDensity: 0.0058,
      keyLight: {
        color: 0xffdfb0,
        intensity: 3.1,
        position: [88, 44, 64],
        shadowMapSize: 1024,
        shadowFrustum: 110,
        shadowBias: -0.0004,
        shadowNormalBias: 0.028,
      },
      fillLight: {
        skyColor: 0x64748b,
        groundColor: 0x1e242b,
        intensity: 0.9,
      },
      rimLight: {
        color: 0x38bdf8,
        intensity: 1.35,
        position: [-45, 28, -45],
      },
    },
    ground: {
      arenaSize: 300,
      tileDivision: 30,
      baseColor: '#22262e',
      gridMajorColor: '#333944',
      gridMinorColor: '#292e37',
      hazardAccentColor: '#eab308',
      pylonCount: 34,
      pylonRadius: 142,
    },
  },
  desert: {
    id: 'desert',
    nameKo: '사막 (DESERT EXPANSE)',
    codeName: 'SCORCHED BASIN-04',
    descriptionKo: '탁 트인 모래 평원과 불규칙한 바위산·모래언덕(Dune)이 펼쳐진 사막 전장',
    lighting: {
      backgroundColor: 0xc29b6c,
      fogColor: 0xc29b6c,
      fogDensity: 0.0042, // Lighter sand-haze for wide desert visibility
      keyLight: {
        color: 0xfff1d0,
        intensity: 3.45,
        position: [92, 54, 58],
        shadowMapSize: 1024,
        shadowFrustum: 115,
        shadowBias: -0.0004,
        shadowNormalBias: 0.028,
      },
      fillLight: {
        skyColor: 0xfde68a,
        groundColor: 0x785532,
        intensity: 1.05,
      },
      rimLight: {
        color: 0xf59e0b,
        intensity: 1.25,
        position: [-50, 32, -45],
      },
    },
    ground: {
      arenaSize: 300,
      tileDivision: 24,
      baseColor: '#c9a675', // Warm Desert Sand
      gridMajorColor: '#b08d5b',
      gridMinorColor: '#bd9b68',
      hazardAccentColor: '#d97706',
      pylonCount: 24,
      pylonRadius: 142,
    },
  },
};

export interface SceneDataSchema {
  readonly camera: CameraConfig;
  readonly lighting: LightingConfig;
  readonly ground: GroundConfig;
}

export const SCENE_CONFIG: SceneDataSchema = {
  camera: {
    frustumSize: 36,
    minFrustumSize: 36,
    maxFrustumSize: 36,
    near: 0.1,
    far: 550,
    isoOffset: [44, 52, 44],
    dampingLambda: 8.0,
  },
  lighting: MAP_PRESETS.urban.lighting,
  ground: MAP_PRESETS.urban.ground,
};
