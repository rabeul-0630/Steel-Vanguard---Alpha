/**
 * @file index.ts
 * @description Barrel exports for Domination: Assault 3D structure classes and shared types.
 */

export {
  ASSAULT_FACTION_PALETTES,
  disposeAssaultSharedAssets,
  type AssaultFaction,
  type AssaultPowerTier,
  type FactionVisualPalette,
  type PowerPlantOwner,
} from './AssaultStructureShared';

export {
  CommandBase,
  type CommandBaseDamageSource,
  type CommandBaseOptions,
} from './CommandBase';

export {
  BaseDefenseTurret,
  type BaseDefenseTurretOptions,
  type TurretState,
} from './BaseDefenseTurret';

export {
  PowerPlantNode,
  type PowerPlantNodeId,
  type PowerPlantNodeOptions,
} from './PowerPlantNode';
