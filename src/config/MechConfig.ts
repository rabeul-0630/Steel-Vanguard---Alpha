/**
 * @file MechConfig.ts
 * @description Data-Driven Design (DDD) configuration for Phase 13 Overhaul:
 * 1. Unified Main Frame System (`MainFrameType = 'balanced' | 'lightweight' | 'heavyweight'`):
 *    - Replaces separate Core + Legs selection and removes Hover/Tank classes.
 *    - All movement is unified into 2-legged Bipedal locomotion with distinct frame-tier stats.
 * 2. 3-Tier Frame Balance:
 *    - Balanced (VANGUARD-M2): Speed Tier 2 / Durability Tier 2 (1000 AP)
 *    - Lightweight (STRIDER-X9): Speed Tier 3 (Very Fast) / Durability Tier 1 (650 AP)
 *    - Heavyweight (COLOSSUS-G0): Speed Tier 1 (Very Slow) / Durability Tier 3 (1650 AP)
 * 3. Camo / Color Palette Variations (`CamoId` & `CAMO_PALETTES`):
 *    - Desert Tan, Urban Grey, Olive Drab, and Crimson Ops palettes for Player & Enemy Bots.
 */

export type MainFrameType = 'balanced' | 'lightweight' | 'heavyweight';

/** Kept as alias so existing telemetry fields referencing LegType / MainFrameType stay type-safe */
export type LegType = MainFrameType;

export type CamoId =
  | 'desertTan'
  | 'urbanGrey'
  | 'oliveDrab'
  | 'crimsonOps'
  | 'arcticWhite'
  | 'obsidianOps';

export interface CamoPalette {
  readonly id: CamoId;
  readonly name: string;
  readonly nameKo: string;
  /** Primary armor plate color */
  readonly primaryHex: number;
  /** Secondary structural gunmetal frame color */
  readonly secondaryHex: number;
  /** Recessed vent / rivet / seam dark steel color */
  readonly greebleHex: number;
  /** Hazard / markings accent color */
  readonly accentHex: number;
  /** Combat sensor visor / optic glow color */
  readonly visorHex: number;
  /** CSS swatch hex for UI buttons */
  readonly swatchCss: string;
}

export const CAMO_PALETTES: Record<CamoId, CamoPalette> = {
  desertTan: {
    id: 'desertTan',
    name: 'DESERT TAN',
    nameKo: '데저트 탄 (사막 위장)',
    primaryHex: 0x8a7658,
    secondaryHex: 0x22272e,
    greebleHex: 0x13171d,
    accentHex: 0xf59e0b,
    visorHex: 0xfbbf24,
    swatchCss: '#8a7658',
  },
  urbanGrey: {
    id: 'urbanGrey',
    name: 'URBAN GREY',
    nameKo: '어반 그레이 (도심 위장)',
    primaryHex: 0x64748b,
    secondaryHex: 0x1e293b,
    greebleHex: 0x0f172a,
    accentHex: 0x38bdf8,
    visorHex: 0x22d3ee,
    swatchCss: '#64748b',
  },
  oliveDrab: {
    id: 'oliveDrab',
    name: 'OLIVE DRAB',
    nameKo: '올리브 드랩 (국방색)',
    primaryHex: 0x4d5d42,
    secondaryHex: 0x1c241e,
    greebleHex: 0x111713,
    accentHex: 0xeab308,
    visorHex: 0xfacc15,
    swatchCss: '#4d5d42',
  },
  crimsonOps: {
    id: 'crimsonOps',
    name: 'CRIMSON OPS',
    nameKo: '크림슨 가드 (특수부대)',
    primaryHex: 0x7f1d1d,
    secondaryHex: 0x1f242b,
    greebleHex: 0x111318,
    accentHex: 0xf97316,
    visorHex: 0xff2a2a,
    swatchCss: '#7f1d1d',
  },
  arcticWhite: {
    id: 'arcticWhite',
    name: 'ARCTIC WHITE',
    nameKo: '아크틱 화이트 (설원 위장)',
    primaryHex: 0xe2e8f0,
    secondaryHex: 0x334155,
    greebleHex: 0x1e293b,
    accentHex: 0x38bdf8,
    visorHex: 0x38bdf8,
    swatchCss: '#e2e8f0',
  },
  obsidianOps: {
    id: 'obsidianOps',
    name: 'OBSIDIAN OPS',
    nameKo: '옵시디언 블랙 (특수작전)',
    primaryHex: 0x1f2937,
    secondaryHex: 0x111827,
    greebleHex: 0x090d14,
    accentHex: 0xf97316,
    visorHex: 0xf97316,
    swatchCss: '#1f2937',
  },
};

export const CAMO_KEYS: readonly CamoId[] = [
  'desertTan',
  'urbanGrey',
  'oliveDrab',
  'crimsonOps',
  'arcticWhite',
  'obsidianOps',
];

export interface MainFrameSpec {
  readonly id: MainFrameType;
  readonly codeName: string;
  readonly name: string;
  readonly nameKo: string;
  readonly descriptionKo: string;
  /** Speed Tier (1 = Slow, 2 = Medium, 3 = Very Fast) */
  readonly speedTier: 1 | 2 | 3;
  /** Durability Tier (1 = Low, 2 = Medium, 3 = Very High) */
  readonly durabilityTier: 1 | 2 | 3;
  /** Maximum Armor Integrity (HP) */
  readonly maxHp: number;
  /** [Phase 30 Req 3 & Phase 49 Req 1] Frame-specific Maximum Thruster / Booster Capacity (Doubled: 130 / 200 / 300) */
  readonly maxThruster: number;
  /** [Phase 49 Req 1] Thruster fuel drain rate per second while boosting */
  readonly thrusterDrainRate: number;
  /** [Phase 30 Req 3 & Phase 49 Req 1] Normal Thruster Gauge regeneration rate per second */
  readonly thrusterRegenRate: number;
  /** [Phase 30 Req 3 & Phase 49 Req 1] Overheated Thruster Gauge regeneration rate per second */
  readonly thrusterOverheatRegenRate: number;
  /** Maximum travel speed (m/s) */
  readonly maxSpeed: number;
  /** Linear acceleration rate when WASD is held (m/s²) */
  readonly acceleration: number;
  /** Exponential velocity decay rate when WASD is released */
  readonly friction: number;
  /** Lateral velocity damping while cornering */
  readonly lateralGrip: number;
  /** Lower-body rotation slerp speed (rad/s) */
  readonly turnSpeed: number;
  /** Upper-torso aiming slerp speed (rad/s) */
  readonly aimTurnSpeed: number;
  /** Walk cycle frequency multiplier */
  readonly walkFrequencyBase: number;
  readonly walkFrequencyScale: number;
  /** Hydraulic footstep sink depth (m) */
  readonly stompSinkDepth: number;
  /** Collision cylinder & elevation parameters */
  readonly radiusTop: number;
  readonly radiusBottom: number;
  readonly legHeight: number;
  readonly coreWidth: number;
  readonly coreHeight: number;
  readonly coreDepth: number;
  readonly coreScale: number;
  readonly legScale: readonly [number, number, number];
  readonly leftArmOffset: readonly [number, number, number];
  readonly rightArmOffset: readonly [number, number, number];
}

export interface ArmSpec {
  readonly side: 'left' | 'right';
  readonly width: number;
  readonly height: number;
  readonly length: number;
  readonly color: number;
}

export const ARM_CONFIGS: Record<'left' | 'right', ArmSpec> = {
  left: {
    side: 'left',
    width: 0.55,
    height: 0.55,
    length: 3.1,
    color: 0x334155,
  },
  right: {
    side: 'right',
    width: 0.55,
    height: 0.55,
    length: 3.1,
    color: 0x334155,
  },
};

export const MAIN_FRAMES_CONFIG: Record<MainFrameType, MainFrameSpec> = {
  lightweight: {
    id: 'lightweight',
    codeName: 'STRIDER-X9',
    name: 'Lightweight Recon Frame',
    nameKo: '경량형 (STRIDER-X9)',
    descriptionKo: '이동속도 3단계(쾌속) · 내구도 1000 · 부스터 130(소형 대시 탱크) · 고기동 맹금류형 역관절 프레임',
    speedTier: 3,
    durabilityTier: 1,
    maxHp: 1000,
    maxThruster: 130,
    thrusterDrainRate: 36.0,
    thrusterRegenRate: 48.0,
    thrusterOverheatRegenRate: 36.0,
    maxSpeed: 16.2,
    acceleration: 40.0,
    friction: 9.5,
    lateralGrip: 9.2,
    turnSpeed: 7.2,
    aimTurnSpeed: 14.0,
    walkFrequencyBase: 2.35,
    walkFrequencyScale: 4.85,
    stompSinkDepth: 0.07,
    radiusTop: 0.82,
    radiusBottom: 1.02,
    legHeight: 1.54,
    coreWidth: 1.38,
    coreHeight: 0.92,
    coreDepth: 1.65,
    coreScale: 0.78,
    legScale: [1.04, 1.12, 1.04],
    leftArmOffset: [-1.42, 0.06, -0.05],
    rightArmOffset: [1.42, 0.06, -0.05],
  },
  balanced: {
    id: 'balanced',
    codeName: 'VANGUARD-M2',
    name: 'Balanced Combat Frame',
    nameKo: '밸런스형 (VANGUARD-M2)',
    descriptionKo: '이동속도 2단계(표준) · 내구도 1500 · 부스터 200 · 범용 주력 전투 프레임',
    speedTier: 2,
    durabilityTier: 2,
    maxHp: 1500,
    maxThruster: 200,
    thrusterDrainRate: 36.0,
    thrusterRegenRate: 54.0,
    thrusterOverheatRegenRate: 42.0,
    maxSpeed: 10.6,
    acceleration: 27.5,
    friction: 8.5,
    lateralGrip: 8.0,
    turnSpeed: 5.0,
    aimTurnSpeed: 9.8,
    walkFrequencyBase: 1.45,
    walkFrequencyScale: 2.85,
    stompSinkDepth: 0.22,
    radiusTop: 0.98,
    radiusBottom: 1.22,
    legHeight: 1.48,
    coreWidth: 1.65,
    coreHeight: 1.05,
    coreDepth: 1.8,
    coreScale: 0.82,
    legScale: [1.06, 1.08, 1.06],
    leftArmOffset: [-1.68, 0.08, -0.08],
    rightArmOffset: [1.68, 0.08, -0.08],
  },
  heavyweight: {
    id: 'heavyweight',
    codeName: 'COLOSSUS-G0',
    name: 'Heavyweight Siege Frame',
    nameKo: '중량형 (COLOSSUS-G0)',
    descriptionKo: '이동속도 1단계(중장갑) · 내구도 2000 · 부스터 300(대형 연료탱크) · 초중량 요새 프레임',
    speedTier: 1,
    durabilityTier: 3,
    maxHp: 2000,
    maxThruster: 300,
    thrusterDrainRate: 36.0,
    thrusterRegenRate: 64.0,
    thrusterOverheatRegenRate: 48.0,
    maxSpeed: 6.5,
    acceleration: 15.5,
    friction: 11.5,
    lateralGrip: 11.0,
    turnSpeed: 3.0,
    aimTurnSpeed: 6.8,
    walkFrequencyBase: 0.78,
    walkFrequencyScale: 1.38,
    stompSinkDepth: 0.42,
    radiusTop: 1.12,
    radiusBottom: 1.38,
    legHeight: 1.78,
    coreWidth: 1.62,
    coreHeight: 1.12,
    coreDepth: 1.58,
    coreScale: 0.76,
    legScale: [1.14, 1.16, 1.14],
    leftArmOffset: [-1.64, 0.1, -0.06],
    rightArmOffset: [1.64, 0.1, -0.06],
  },
};

export const MAIN_FRAME_KEYS: readonly MainFrameType[] = [
  'lightweight',
  'balanced',
  'heavyweight',
];

/** Legacy & Phase 50 aliases for compatibility */
export const LEGS_CONFIG = MAIN_FRAMES_CONFIG;
export const FRAME_TYPES = MAIN_FRAMES_CONFIG;
