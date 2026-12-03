/**
 * @file CombatStatsTracker.ts
 * @description [Phase 87 Requirement 1 & 3] Combat Statistics (K/D/A, Domination Captures,
 * Live Combat Score), Survival Operation Score/Rank Calculator, and PvP MVP/SMVP Selector.
 *
 * - Zero per-frame allocations: maintains pre-allocated sorted snapshot arrays updated only when dirty.
 * - Assist window: 7.0 seconds (`ASSIST_WINDOW_SEC`).
 * - TDM Score Formula: `max(0, Kill * 100 + Assist * 40 - Death * 20)`.
 * - Domination Score Formula: `max(0, Kill * 100 + Assist * 40 + Capture * 150 - Death * 20)`.
 */

import type { MainFrameType } from '../config/MechConfig';
import type { PvpSubMode, TeamId } from '../config/SceneConfig';

export const ASSIST_WINDOW_SEC = 7.0;

export type OperationRank = 'S' | 'A' | 'B' | 'C' | 'D';

export interface CombatStatsEntry {
  callsign: string;
  team: TeamId;
  frameType: MainFrameType;
  isPlayer: boolean;
  kills: number;
  deaths: number;
  assists: number;
  captures: number;
  combatScore: number;
}

export interface SurvivalResultSummary {
  maxWave: number;
  totalKills: number;
  bossDefeated: boolean;
  waveScore: number;
  killScore: number;
  bossBonus: number;
  totalScore: number;
  rank: OperationRank;
}

export interface MatchMvpResult {
  mvp: CombatStatsEntry | null;
  smvp: CombatStatsEntry | null;
}

export function compareCombatEntries(
  a: CombatStatsEntry,
  b: CombatStatsEntry
): number {
  if (b.combatScore !== a.combatScore) return b.combatScore - a.combatScore;
  if (b.kills !== a.kills) return b.kills - a.kills;
  if (b.assists !== a.assists) return b.assists - a.assists;
  if (a.deaths !== b.deaths) return a.deaths - b.deaths;
  if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
  return a.callsign.localeCompare(b.callsign);
}

/**
 * [Phase 87 Requirement 3] Converts Survival / Boss Battle operation results
 * into a unified Operation Score and S/A/B/C/D Rank.
 */
export function computeSurvivalResultSummary(
  maxWave: number,
  totalKills: number,
  bossDefeated: boolean
): SurvivalResultSummary {
  const safeWave = Math.max(1, Math.floor(maxWave));
  const safeKills = Math.max(0, Math.floor(totalKills));
  const waveScore = safeWave * 1000;
  const killScore = safeKills * 100;
  const bossBonus = bossDefeated ? 3000 : 0;
  const totalScore = waveScore + killScore + bossBonus;

  let rank: OperationRank = 'D';
  if (totalScore >= 10000) {
    rank = 'S';
  } else if (totalScore >= 7000) {
    rank = 'A';
  } else if (totalScore >= 4500) {
    rank = 'B';
  } else if (totalScore >= 2500) {
    rank = 'C';
  }

  return {
    maxWave: safeWave,
    totalKills: safeKills,
    bossDefeated,
    waveScore,
    killScore,
    bossBonus,
    totalScore,
    rank,
  };
}

/**
 * [Phase 87 Requirement 3] Selects MVP (highest Combat Score on Winning Faction)
 * and SMVP (highest Combat Score on Losing Faction).
 */
export function selectMatchMvps(
  entries: readonly CombatStatsEntry[],
  winner: 'BLUE' | 'RED' | 'DRAW' | null
): MatchMvpResult {
  if (entries.length === 0) {
    return { mvp: null, smvp: null };
  }

  const blueEntries = entries
    .filter((e) => e.team === 'blue')
    .sort(compareCombatEntries);
  const redEntries = entries
    .filter((e) => e.team === 'red')
    .sort(compareCombatEntries);

  if (winner === 'BLUE') {
    return {
      mvp: blueEntries[0] ?? null,
      smvp: redEntries[0] ?? null,
    };
  }
  if (winner === 'RED') {
    return {
      mvp: redEntries[0] ?? null,
      smvp: blueEntries[0] ?? null,
    };
  }

  // DRAW fallback: pick overall top scorer as MVP and top scorer of the opposite faction as SMVP
  const topBlue = blueEntries[0] ?? null;
  const topRed = redEntries[0] ?? null;
  if (!topBlue) return { mvp: topRed, smvp: null };
  if (!topRed) return { mvp: topBlue, smvp: null };

  if (compareCombatEntries(topBlue, topRed) <= 0) {
    return { mvp: topBlue, smvp: topRed };
  }
  return { mvp: topRed, smvp: topBlue };
}

export class CombatStatsTracker {
  private readonly entriesByCallsign = new Map<string, CombatStatsEntry>();
  private cachedSnapshot: CombatStatsEntry[] = [];
  private isDirty = true;
  private scoringSubMode: PvpSubMode = 'tdm';

  public reset(pvpSubMode: PvpSubMode = 'tdm'): void {
    this.entriesByCallsign.clear();
    this.cachedSnapshot = [];
    this.scoringSubMode = pvpSubMode;
    this.isDirty = true;
  }

  public setScoringSubMode(pvpSubMode: PvpSubMode): void {
    if (this.scoringSubMode === pvpSubMode) return;
    this.scoringSubMode = pvpSubMode;
    this.entriesByCallsign.forEach((entry) => {
      this.recomputeScore(entry);
    });
    this.isDirty = true;
  }

  public registerUnit(
    callsign: string,
    team: TeamId,
    frameType: MainFrameType,
    isPlayer = false
  ): void {
    if (!callsign) return;
    const existing = this.entriesByCallsign.get(callsign);
    if (existing) {
      let changed = false;
      if (existing.team !== team) {
        existing.team = team;
        changed = true;
      }
      if (existing.frameType !== frameType) {
        existing.frameType = frameType;
        changed = true;
      }
      if (isPlayer && !existing.isPlayer) {
        existing.isPlayer = true;
        changed = true;
      }
      if (changed) {
        this.isDirty = true;
      }
      return;
    }

    this.entriesByCallsign.set(callsign, {
      callsign,
      team,
      frameType,
      isPlayer,
      kills: 0,
      deaths: 0,
      assists: 0,
      captures: 0,
      combatScore: 0,
    });
    this.isDirty = true;
  }

  private recomputeScore(entry: CombatStatsEntry): void {
    const capturePoints =
      this.scoringSubMode === 'domination' || this.scoringSubMode === 'assault'
        ? entry.captures * 150
        : 0;
    const raw =
      entry.kills * 100 +
      entry.assists * 40 +
      capturePoints -
      entry.deaths * 20;
    entry.combatScore = raw > 0 ? raw : 0;
  }

  /**
   * Credits Kill +1 to killer, Death +1 to victim, and Assist +1 to all unique
   * allied attackers who damaged the victim within the recent assist window.
   */
  public recordElimination(
    killerCallsign: string,
    killerTeam: TeamId,
    victimCallsign: string,
    victimTeam: TeamId,
    assistCallsigns: readonly string[]
  ): void {
    // 1. Victim Death +1
    if (victimCallsign) {
      const victim = this.entriesByCallsign.get(victimCallsign);
      if (victim) {
        victim.deaths += 1;
        this.recomputeScore(victim);
      }
    }

    // 2. Killer Kill +1 (skip self-inflicted)
    if (killerCallsign && killerCallsign !== victimCallsign) {
      let killer = this.entriesByCallsign.get(killerCallsign);
      if (!killer) {
        this.registerUnit(killerCallsign, killerTeam, 'balanced', false);
        killer = this.entriesByCallsign.get(killerCallsign);
      }
      if (killer && killer.team === killerTeam) {
        killer.kills += 1;
        this.recomputeScore(killer);
      }
    }

    // 3. Assists +1 for each unique recent attacker on the killer's team (excluding killer & victim)
    for (let i = 0; i < assistCallsigns.length; i++) {
      const assisterName = assistCallsigns[i];
      if (
        !assisterName ||
        assisterName === killerCallsign ||
        assisterName === victimCallsign
      ) {
        continue;
      }
      const assister = this.entriesByCallsign.get(assisterName);
      if (assister && assister.team === killerTeam) {
        assister.assists += 1;
        this.recomputeScore(assister);
      }
    }

    this.isDirty = true;
  }

  /**
   * [Phase 87 Requirement 1] Credits Capture +1 to every living unit of the capturing
   * faction present inside the zone capture radius upon zone capture/recapture completion.
   */
  public recordZoneCaptures(
    team: TeamId,
    capturerCallsigns: readonly string[]
  ): void {
    if (capturerCallsigns.length === 0) return;

    for (let i = 0; i < capturerCallsigns.length; i++) {
      const callsign = capturerCallsigns[i];
      if (!callsign) continue;
      const entry = this.entriesByCallsign.get(callsign);
      if (entry && entry.team === team) {
        entry.captures += 1;
        this.recomputeScore(entry);
        this.isDirty = true;
      }
    }
  }

  /**
   * Returns a read-only sorted snapshot of all registered combat participants.
   * Rebuilds only when stats have mutated since the last read.
   */
  public getSnapshot(): readonly CombatStatsEntry[] {
    if (!this.isDirty) {
      return this.cachedSnapshot;
    }

    const next: CombatStatsEntry[] = [];
    this.entriesByCallsign.forEach((entry) => {
      next.push({
        callsign: entry.callsign,
        team: entry.team,
        frameType: entry.frameType,
        isPlayer: entry.isPlayer,
        kills: entry.kills,
        deaths: entry.deaths,
        assists: entry.assists,
        captures: entry.captures,
        combatScore: entry.combatScore,
      });
    });

    next.sort(compareCombatEntries);
    this.cachedSnapshot = next;
    this.isDirty = false;
    return this.cachedSnapshot;
  }
}
