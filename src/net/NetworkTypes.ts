/**
 * @file NetworkTypes.ts
 * @description [Phase 99] Shared Multiplayer Network Packet & State Schema.
 * Pure TypeScript definitions with zero external runtime dependencies so the game
 * transitions cleanly from LocalLoopbackTransport to WebSocket / Colyseus servers.
 */

import type { CamoId, MainFrameType } from '../config/MechConfig';
import type { FactionId, TeamId } from '../config/SceneConfig';
import type { WeaponType } from '../config/WeaponConfig';
import type { ActiveModeKey, BossStagingPhase } from '../modes/BaseGameMode';

/** Authoritative control ownership of any Mech or Enemy entity in the simulation */
export type EntityControlType = 'local' | 'remote' | 'ai';

/**
 * Unified per-tick pilot input command structure.
 * Both local keyboard/mouse controls and future remote network packets flow
 * into `CoreMech.applyInputState(input, dt)` through this identical schema.
 */
export interface PlayerInputState {
  moveX: number;
  moveZ: number;
  aimX: number;
  aimZ: number;
  fireL: boolean;
  fireR: boolean;
  boost: boolean;
  reload: boolean;
  seq: number;
  timestamp: number;
}

/**
 * Replicated physical & combat state snapshot of a single Mech entity.
 */
export interface MechSyncSnapshot {
  netId: string;
  faction: FactionId;
  frameType: MainFrameType;
  camoId: CamoId;
  leftWeapon: WeaponType;
  rightWeapon: WeaponType;
  x: number;
  y: number;
  z: number;
  legYaw: number;
  torsoYaw: number;
  hp: number;
  maxHp: number;
  thruster: number;
  isAlive: boolean;
  isInvincible: boolean;
  team?: TeamId;
  callsign?: string;
  controlType?: EntityControlType;
  timestamp?: number;
}

/** Domination control point (A / B / C) replicated state */
export interface DominationPointSyncState {
  owner: TeamId | 'neutral';
  progress: number;
  contested: boolean;
}

/**
 * Authoritative match-wide state snapshot broadcast by the Host / Server.
 */
export interface MatchSyncSnapshot {
  modeKey: ActiveModeKey;
  timeRemaining: number;
  blueScore: number;
  redScore: number;
  dominationPoints?: {
    A: DominationPointSyncState;
    B: DominationPointSyncState;
    C: DominationPointSyncState;
  };
  survivalWave: number;
  survivalRemainingEnemies: number;
  bossActive: boolean;
  bossHp: number;
  bossMaxHp: number;
  bossPhase: BossStagingPhase;
  connectedPlayerCount: number;
  readyPlayerCount: number;
  mechs?: readonly MechSyncSnapshot[];
  serverTimestamp: number;
}

export type CombatEventType =
  | 'FIRE'
  | 'HIT'
  | 'KILL'
  | 'RESPAWN'
  | 'BOSS_EVENT'
  | 'PLAYER_READY';

export interface CombatEventBase {
  type: CombatEventType;
  senderNetId: string;
  timestamp: number;
}

export interface FireCombatEvent extends CombatEventBase {
  type: 'FIRE';
  hand: 'left' | 'right';
  weaponType: WeaponType;
  originX: number;
  originY: number;
  originZ: number;
  dirX: number;
  dirY: number;
  dirZ: number;
}

export interface HitCombatEvent extends CombatEventBase {
  type: 'HIT';
  targetNetId: string;
  damage: number;
  remainingHp: number;
  weaponType?: WeaponType;
}

export interface KillCombatEvent extends CombatEventBase {
  type: 'KILL';
  killerNetId: string;
  victimNetId: string;
  weaponType?: WeaponType;
}

export interface RespawnCombatEvent extends CombatEventBase {
  type: 'RESPAWN';
  targetNetId: string;
  x: number;
  y: number;
  z: number;
}

export interface BossCombatEvent extends CombatEventBase {
  type: 'BOSS_EVENT';
  action: 'intro' | 'takeoff' | 'landing' | 'reinforcement' | 'defeated';
  bossNetId?: string;
  phaseRatio?: number;
}

export interface PlayerReadyCombatEvent extends CombatEventBase {
  type: 'PLAYER_READY';
  isReady: boolean;
}

export type CombatEventPacket =
  | FireCombatEvent
  | HitCombatEvent
  | KillCombatEvent
  | RespawnCombatEvent
  | BossCombatEvent
  | PlayerReadyCombatEvent;
