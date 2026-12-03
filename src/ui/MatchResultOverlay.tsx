/**
 * @file MatchResultOverlay.tsx
 * @description [Phase 87 Requirement 3] Post-Match Victory / Defeat Result UI Overhaul:
 * - PvP (TDM / Domination): Automatic MVP (winning faction #1) & SMVP (losing faction #1) highlight cards,
 *   final faction scores, and full two-faction combat statistics table (Callsign, Frame, K/D/A, Captures, Score).
 * - PvE (Survival / Boss Battle): Unified Operation Score formula
 *   `(Max Wave × 1,000) + (Total Kills × 100) + (ANNIHILATOR Defeated ? 3,000 : 0)`,
 *   bold S / A / B / C / D Operation Rank emblem, itemized score breakdown, and clear time.
 * - Bottom Actions: `재출격` (Redeploy) and `메인 화면 복귀` (Return to Main — Phase 79 transition + cleanup).
 * - Zero meta/debug text: strictly in-universe military copy and tactical callsigns.
 */

import { useMemo } from 'react';
import type { EngineTelemetry } from '../core/GameEngine';
import {
  CombatStatsEntry,
  computeSurvivalResultSummary,
  OperationRank,
  selectMatchMvps,
} from '../core/CombatStatsTracker';
import { MAIN_FRAMES_CONFIG } from '../config/MechConfig';
import { t } from '../config/i18n';
import { Award, Play, RotateCcw, Shield, Star, Swords } from 'lucide-react';

interface MatchResultOverlayProps {
  telemetry: EngineTelemetry;
  isMercenaryTheme: boolean;
  currentFrameLocalizedName: string;
  currentCamoLocalizedName: string;
  onRedeploy: () => void;
  onReturnToTitle: () => void;
}

const FRAME_SHORT_CODE: Record<CombatStatsEntry['frameType'], string> = {
  lightweight: MAIN_FRAMES_CONFIG.lightweight.name,
  balanced: MAIN_FRAMES_CONFIG.balanced.name,
  heavyweight: MAIN_FRAMES_CONFIG.heavyweight.name,
};

const RANK_STYLE: Record<
  OperationRank,
  { border: string; text: string; bg: string; glow: string }
> = {
  S: {
    border: 'border-amber-400',
    text: 'text-amber-300',
    bg: 'bg-amber-500/15',
    glow: 'shadow-[0_0_32px_rgba(251,191,36,0.45)]',
  },
  A: {
    border: 'border-cyan-400',
    text: 'text-cyan-300',
    bg: 'bg-cyan-500/15',
    glow: 'shadow-[0_0_28px_rgba(34,211,238,0.4)]',
  },
  B: {
    border: 'border-emerald-400',
    text: 'text-emerald-300',
    bg: 'bg-emerald-500/15',
    glow: 'shadow-[0_0_24px_rgba(52,211,153,0.35)]',
  },
  C: {
    border: 'border-orange-400',
    text: 'text-orange-300',
    bg: 'bg-orange-500/15',
    glow: 'shadow-[0_0_20px_rgba(251,146,60,0.3)]',
  },
  D: {
    border: 'border-slate-500',
    text: 'text-slate-300',
    bg: 'bg-slate-700/20',
    glow: '',
  },
};

function formatClearTime(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped - Math.floor(clamped)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function MatchResultOverlay({
  telemetry,
  isMercenaryTheme,
  currentFrameLocalizedName,
  currentCamoLocalizedName,
  onRedeploy,
  onReturnToTitle,
}: MatchResultOverlayProps) {
  const isPvp = telemetry.gameMode === 'tdm';
  const isDomination = isPvp && telemetry.pvpSubMode === 'domination';
  const isAssault = isPvp && telemetry.pvpSubMode === 'assault';
  const showCapturesColumn = isDomination || isAssault;

  const { blueRows, redRows, mvp, smvp } = useMemo(() => {
    if (!isPvp) {
      return {
        blueRows: [] as CombatStatsEntry[],
        redRows: [] as CombatStatsEntry[],
        mvp: null as CombatStatsEntry | null,
        smvp: null as CombatStatsEntry | null,
      };
    }
    const blue: CombatStatsEntry[] = [];
    const red: CombatStatsEntry[] = [];
    for (let i = 0; i < telemetry.combatStats.length; i++) {
      const row = telemetry.combatStats[i];
      if (row.team === 'blue') blue.push(row);
      else red.push(row);
    }
    const mvps = selectMatchMvps(telemetry.combatStats, telemetry.tdmWinner);
    return { blueRows: blue, redRows: red, mvp: mvps.mvp, smvp: mvps.smvp };
  }, [isPvp, telemetry.combatStats, telemetry.tdmWinner]);

  // ===========================================================================
  // PVP (TDM / DOMINATION) RESULT SCREEN
  // ===========================================================================
  if (isPvp) {
    const playerWinCode = isMercenaryTheme ? 'RED' : 'BLUE';
    const isVictory = telemetry.tdmWinner === playerWinCode;
    const isDefeat =
      telemetry.tdmWinner !== null &&
      telemetry.tdmWinner !== 'DRAW' &&
      telemetry.tdmWinner !== playerWinCode;

    const frameBorder = isVictory
      ? 'border-cyan-400/90 shadow-[0_0_48px_rgba(34,211,238,0.32)]'
      : isDefeat
      ? 'border-rose-500/90 shadow-[0_0_48px_rgba(244,63,94,0.32)]'
      : 'border-amber-400/90 shadow-[0_0_48px_rgba(245,158,11,0.3)]';

    const bannerColor = isVictory
      ? 'text-cyan-300 hud-glow-cyan'
      : isDefeat
      ? 'text-rose-500 hud-glow-crimson'
      : 'text-amber-300 hud-glow-amber';

    const bannerText = isVictory
      ? t('result_victory_banner')
      : isDefeat
      ? t('result_defeat_banner')
      : t('result_draw_banner');

    const bannerSubText = isVictory ? 'VICTORY' : isDefeat ? 'DEFEAT' : 'DRAW';

    const renderTeamScoreboard = (
      rows: readonly CombatStatsEntry[],
      team: 'blue' | 'red'
    ) => {
      const isBlue = team === 'blue';
      return (
        <div className="flex flex-col bg-[#080d17] border border-slate-700/80 overflow-hidden">
          <div
            className={`flex items-center justify-between px-3.5 py-2 border-b ${
              isBlue
                ? 'border-sky-500/45 bg-sky-950/35 text-sky-300'
                : 'border-rose-500/45 bg-rose-950/35 text-rose-300'
            }`}
          >
            <div className="flex items-center gap-1.5">
              {isBlue ? (
                <Shield className="w-3.5 h-3.5 text-sky-400" />
              ) : (
                <Swords className="w-3.5 h-3.5 text-rose-400" />
              )}
              <span className="font-display text-xs font-extrabold tracking-[0.16em]">
                {isBlue
                  ? t('faction_corporate_name')
                  : t('faction_mercenary_name')}
              </span>
            </div>
            <span className="font-display text-base font-extrabold font-mono-tabular text-white">
              {isBlue ? telemetry.blueTeamScore : telemetry.redTeamScore}
            </span>
          </div>

          <div
            className={`grid ${
              showCapturesColumn
                ? 'grid-cols-[1.55fr_0.95fr_0.9fr_0.48fr_0.75fr]'
                : 'grid-cols-[1.65fr_1.0fr_0.95fr_0.8fr]'
            } gap-2 px-3 py-1.5 text-[10px] font-mono-tabular font-bold tracking-[0.12em] text-slate-400 bg-[#050810] border-b border-slate-800`}
          >
            <span>{t('tab_col_callsign')}</span>
            <span>{t('tab_col_frame')}</span>
            <span className="text-center">{t('tab_col_kda')}</span>
            {showCapturesColumn && (
              <span className="text-center">{t('tab_col_captures')}</span>
            )}
            <span className="text-right">{t('tab_col_score')}</span>
          </div>

          <div className="max-h-[210px] overflow-y-auto divide-y divide-slate-800/80">
            {rows.map((entry) => {
              const isMvp = mvp?.callsign === entry.callsign;
              const isSmvp = smvp?.callsign === entry.callsign;
              return (
                <div
                  key={entry.callsign}
                  className={`grid ${
                    showCapturesColumn
                      ? 'grid-cols-[1.55fr_0.95fr_0.9fr_0.48fr_0.75fr]'
                      : 'grid-cols-[1.65fr_1.0fr_0.95fr_0.8fr]'
                  } gap-2 px-3 py-1.5 items-center text-xs font-mono-tabular ${
                    entry.isPlayer
                      ? isBlue
                        ? 'bg-sky-500/20 text-white font-bold'
                        : 'bg-rose-500/20 text-white font-bold'
                      : 'text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate font-bold">{entry.callsign}</span>
                    {isMvp && (
                      <span className="shrink-0 px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider bg-amber-400 text-slate-950">
                        MVP
                      </span>
                    )}
                    {!isMvp && isSmvp && (
                      <span className="shrink-0 px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider bg-cyan-400 text-slate-950">
                        SMVP
                      </span>
                    )}
                    {entry.isPlayer && (
                      <span className="shrink-0 px-1 py-0.5 text-[9px] font-extrabold bg-slate-200 text-slate-950">
                        {t('tab_you_badge')}
                      </span>
                    )}
                  </div>

                  <span className="text-[10px] text-slate-400 truncate">
                    {FRAME_SHORT_CODE[entry.frameType]}
                  </span>

                  <span className="text-center text-slate-100">
                    {entry.kills}
                    <span className="text-slate-500">/</span>
                    {entry.deaths}
                    <span className="text-slate-500">/</span>
                    {entry.assists}
                  </span>

                  {showCapturesColumn && (
                    <span className="text-center text-amber-300 font-bold">
                      {entry.captures}
                    </span>
                  )}

                  <span className="text-right font-extrabold text-amber-300">
                    {entry.combatScore.toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      );
    };

    return (
      <div
        className={`hud-clip-cyber-card hud-panel-shadow w-full max-w-[1060px] max-h-[92vh] overflow-y-auto bg-[#060a12]/96 border-2 p-5 md:p-6 flex flex-col gap-4 ${frameBorder}`}
      >
        {/* Top Victory / Defeat Header */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <div className="flex flex-col items-center md:items-start gap-1">
            <span className="text-[11px] font-mono-tabular font-extrabold tracking-[0.22em] text-slate-400">
              {isAssault
                ? t('result_assault_report_badge')
                : isDomination
                ? t('result_domination_report_badge')
                : t('result_tdm_report_badge')}
            </span>
            <div className="flex items-baseline gap-3">
              <h2
                className={`font-display text-[clamp(2.0rem,3.1vw,3.1rem)] font-extrabold tracking-[0.14em] leading-none ${bannerColor}`}
              >
                {bannerText}
              </h2>
              <span className="font-mono-tabular text-sm font-extrabold tracking-[0.24em] text-slate-400">
                {bannerSubText}
              </span>
            </div>
            <p className="text-xs text-slate-300 font-mono-tabular">
              {isAssault
                ? telemetry.assault?.baseDestroyedVictory
                  ? t('result_assault_base_destroyed_desc')
                  : t('result_assault_time_expired_desc')
                : telemetry.blueTeamScore >= telemetry.tdmTargetScore ||
                  telemetry.redTeamScore >= telemetry.tdmTargetScore
                ? `${
                    isDomination
                      ? t('result_domination_target_reached_desc')
                      : t('result_tdm_target_reached_desc')
                  } (${telemetry.tdmTargetScore})`
                : t('result_tdm_time_expired_desc')}
            </p>
          </div>

          {/* Final Faction Score / Base Integrity Counter */}
          <div className="flex items-center gap-4 bg-[#090f1b] border border-slate-700/80 px-5 py-2.5 font-mono-tabular">
            <div className="flex flex-col items-center">
              <span className="text-[10px] font-extrabold tracking-widest text-sky-400">
                {isAssault ? t('hud_assault_base_corp') : t('faction_corporate_name')}
              </span>
              <span className="font-display text-2xl font-extrabold text-white">
                {isAssault && telemetry.assault
                  ? telemetry.assault.corporateBase.hp.toLocaleString()
                  : telemetry.blueTeamScore}
              </span>
            </div>
            <span className="text-slate-600 font-display font-extrabold text-lg">
              :
            </span>
            <div className="flex flex-col items-center">
              <span className="text-[10px] font-extrabold tracking-widest text-rose-400">
                {isAssault ? t('hud_assault_base_merc') : t('faction_mercenary_name')}
              </span>
              <span className="font-display text-2xl font-extrabold text-white">
                {isAssault && telemetry.assault
                  ? telemetry.assault.mercenaryBase.hp.toLocaleString()
                  : telemetry.redTeamScore}
              </span>
            </div>
          </div>
        </div>

        {/* MVP & SMVP Highlight Cards */}
        {(mvp || smvp) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* MVP Card (Gold) */}
            {mvp && (
              <div className="bg-gradient-to-r from-amber-950/40 via-[#0c111d] to-[#080d17] border border-amber-400/75 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 flex items-center justify-center bg-amber-400/15 border border-amber-400/80 text-amber-300">
                    <Award className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 text-[10px] font-extrabold bg-amber-400 text-slate-950 tracking-widest font-mono-tabular">
                        MVP
                      </span>
                      <span className="text-[11px] font-mono-tabular font-bold text-amber-300/90 tracking-wider truncate">
                        {t('result_mvp_title')}
                      </span>
                    </div>
                    <span className="font-display text-lg font-extrabold text-white truncate mt-0.5">
                      {mvp.callsign}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-slate-400">
                      {mvp.team === 'blue'
                        ? t('faction_corporate_name')
                        : t('faction_mercenary_name')}{' '}
                      · {FRAME_SHORT_CODE[mvp.frameType]}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-end font-mono-tabular shrink-0">
                  <span className="font-display text-xl font-extrabold text-amber-300">
                    {mvp.combatScore.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-slate-300">
                    {mvp.kills}K / {mvp.deaths}D / {mvp.assists}A
                    {showCapturesColumn ? ` · ${mvp.captures}C` : ''}
                  </span>
                </div>
              </div>
            )}

            {/* SMVP Card (Silver / Cyan) */}
            {smvp && (
              <div className="bg-gradient-to-r from-cyan-950/35 via-[#0c111d] to-[#080d17] border border-cyan-400/70 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 flex items-center justify-center bg-cyan-400/15 border border-cyan-400/75 text-cyan-300">
                    <Star className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 text-[10px] font-extrabold bg-cyan-300 text-slate-950 tracking-widest font-mono-tabular">
                        SMVP
                      </span>
                      <span className="text-[11px] font-mono-tabular font-bold text-cyan-300/90 tracking-wider truncate">
                        {t('result_smvp_title')}
                      </span>
                    </div>
                    <span className="font-display text-lg font-extrabold text-white truncate mt-0.5">
                      {smvp.callsign}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-slate-400">
                      {smvp.team === 'blue'
                        ? t('faction_corporate_name')
                        : t('faction_mercenary_name')}{' '}
                      · {FRAME_SHORT_CODE[smvp.frameType]}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-end font-mono-tabular shrink-0">
                  <span className="font-display text-xl font-extrabold text-cyan-300">
                    {smvp.combatScore.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-slate-300">
                    {smvp.kills}K / {smvp.deaths}D / {smvp.assists}A
                    {showCapturesColumn ? ` · ${smvp.captures}C` : ''}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Full Two-Team Combat Record */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {renderTeamScoreboard(blueRows, 'blue')}
          {renderTeamScoreboard(redRows, 'red')}
        </div>

        {/* Bottom Action Row: Redeploy + Return to Main */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={onRedeploy}
            className={`py-3 px-5 text-slate-950 font-display text-sm font-extrabold tracking-[0.16em] flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-95 ${
              isVictory
                ? 'bg-cyan-400 hover:bg-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.45)]'
                : 'bg-amber-400 hover:bg-amber-300 shadow-[0_0_24px_rgba(245,158,11,0.45)]'
            }`}
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{t('result_redeploy_btn')}</span>
          </button>

          <button
            type="button"
            onClick={onReturnToTitle}
            className="py-3 px-5 bg-[#101827] hover:bg-slate-800 text-slate-100 border border-slate-600 hover:border-slate-400 font-display text-sm font-extrabold tracking-[0.16em] flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-95"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{t('result_return_main_btn')}</span>
          </button>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // PVE (SURVIVAL / BOSS BATTLE) RESULT SCREEN — SCORE + S/A/B/C/D RANK
  // ===========================================================================
  const isPveVictory = telemetry.tdmWinner === 'BLUE';
  const isBossOperation =
    telemetry.pveSubMode === 'boss' || telemetry.isBossArena || isPveVictory;
  const effectiveBossDefeated = telemetry.bossDefeated || isPveVictory;

  const summary = computeSurvivalResultSummary(
    telemetry.maxWaveSurvived,
    telemetry.enemiesDestroyed,
    effectiveBossDefeated
  );
  const rankPalette = RANK_STYLE[summary.rank];

  return (
    <div
      className={`hud-clip-cyber-card hud-panel-shadow w-full max-w-[680px] max-h-[92vh] overflow-y-auto bg-[#060a12]/96 border-2 p-6 flex flex-col gap-5 ${
        isPveVictory
          ? 'border-amber-400/95 shadow-[0_0_48px_rgba(245,158,11,0.42)]'
          : 'border-rose-500/90 shadow-[0_0_48px_rgba(244,63,94,0.4)]'
      }`}
    >
      {/* Top Victory / Defeat Header */}
      <div className="flex flex-col items-center text-center gap-1.5 pb-3 border-b border-slate-800">
        <span
          className={`text-[11px] font-mono-tabular font-extrabold tracking-[0.22em] ${
            isPveVictory ? 'text-amber-400' : 'text-rose-400'
          }`}
        >
          {isBossOperation
            ? t('result_boss_report_badge')
            : t('result_surv_report_badge')}
        </span>

        <div className="flex items-baseline gap-3">
          <h2
            className={`font-display text-[clamp(2.1rem,3.3vw,3.3rem)] font-extrabold tracking-[0.14em] leading-none ${
              isPveVictory
                ? 'text-amber-300 hud-glow-amber'
                : 'text-rose-500 hud-glow-crimson'
            }`}
          >
            {isPveVictory
              ? t('result_victory_banner')
              : t('result_defeat_banner')}
          </h2>
          <span className="font-mono-tabular text-sm font-extrabold tracking-[0.24em] text-slate-400">
            {isPveVictory ? 'VICTORY' : 'DEFEAT'}
          </span>
        </div>

        <p className="text-xs text-slate-300 font-mono-tabular max-w-[520px]">
          {isPveVictory
            ? t('result_boss_victory_desc')
            : isBossOperation
            ? t('result_boss_defeat_desc')
            : t('result_surv_defeat_desc')}
        </p>
      </div>

      {/* Rank Badge + Total Operation Score Hero Row */}
      <div className="grid grid-cols-[136px_1fr] gap-4 items-stretch">
        {/* Operation Rank Emblem (S / A / B / C / D) */}
        <div
          className={`flex flex-col items-center justify-center p-4 border-2 ${rankPalette.border} ${rankPalette.bg} ${rankPalette.glow}`}
        >
          <span className="text-[10px] font-mono-tabular font-bold tracking-[0.18em] text-slate-300">
            {t('result_op_rank_label')}
          </span>
          <span
            className={`font-display text-6xl font-extrabold leading-none mt-1 ${rankPalette.text}`}
          >
            {summary.rank}
          </span>
        </div>

        {/* Total Operation Score & Breakdown */}
        <div className="flex flex-col justify-between bg-[#090f1b] border border-slate-700/80 p-4 font-mono-tabular">
          <div className="flex items-baseline justify-between border-b border-slate-800 pb-2.5">
            <span className="text-xs font-bold tracking-[0.16em] text-slate-300">
              {t('result_total_op_score')}
            </span>
            <span className="font-display text-3xl font-extrabold text-amber-300">
              {summary.totalScore.toLocaleString()}
              <span className="text-xs text-amber-400/80 ml-1.5">PTS</span>
            </span>
          </div>

          <div className="flex flex-col gap-1.5 pt-2.5 text-xs">
            <div className="flex items-center justify-between text-slate-200">
              <span className="text-slate-400">
                {t('result_wave_score_label')} (WAVE {summary.maxWave} × 1,000)
              </span>
              <span className="font-bold text-cyan-300">
                +{summary.waveScore.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-200">
              <span className="text-slate-400">
                {t('result_kill_score_label')} ({summary.totalKills} × 100)
              </span>
              <span className="font-bold text-emerald-300">
                +{summary.killScore.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center justify-between text-slate-200">
              <span className="text-slate-400">
                {t('result_boss_bonus_label')}
              </span>
              <span
                className={`font-bold ${
                  summary.bossBonus > 0 ? 'text-amber-300' : 'text-slate-500'
                }`}
              >
                {summary.bossBonus > 0
                  ? `+${summary.bossBonus.toLocaleString()}`
                  : t('result_boss_not_cleared')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Operation Telemetry Strip (Clear Time / Max Wave / Loadout) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono-tabular">
        <div className="flex items-center justify-between bg-[#080d17] border border-slate-800 px-3.5 py-2">
          <span className="text-slate-400">
            {isBossOperation
              ? t('result_clear_time_label')
              : t('result_max_wave_label')}
          </span>
          <strong className="text-cyan-300">
            {isBossOperation
              ? formatClearTime(telemetry.bossClearTimeSec)
              : `WAVE ${summary.maxWave}`}
          </strong>
        </div>

        <div className="flex items-center justify-between bg-[#080d17] border border-slate-800 px-3.5 py-2">
          <span className="text-slate-400">{t('result_loadout_frame_label')}</span>
          <strong className="text-amber-300 truncate ml-2">
            {currentFrameLocalizedName} ({currentCamoLocalizedName})
          </strong>
        </div>
      </div>

      {/* Bottom Action Row: Redeploy + Return to Main */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <button
          type="button"
          onClick={onRedeploy}
          className={`py-3 px-5 text-slate-950 font-display text-sm font-extrabold tracking-[0.16em] flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-95 ${
            isPveVictory
              ? 'bg-amber-400 hover:bg-amber-300 shadow-[0_0_24px_rgba(245,158,11,0.5)]'
              : 'bg-cyan-400 hover:bg-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.45)]'
          }`}
        >
          <Play className="w-4 h-4 fill-current" />
          <span>{t('result_redeploy_btn')}</span>
        </button>

        <button
          type="button"
          onClick={onReturnToTitle}
          className="py-3 px-5 bg-[#101827] hover:bg-slate-800 text-slate-100 border border-slate-600 hover:border-slate-400 font-display text-sm font-extrabold tracking-[0.16em] flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-95"
        >
          <RotateCcw className="w-4 h-4" />
          <span>{t('result_return_main_btn')}</span>
        </button>
      </div>
    </div>
  );
}
