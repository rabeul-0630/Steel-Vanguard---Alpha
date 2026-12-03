/**
 * @file TabStatusOverlay.tsx
 * @description [Phase 87 Requirement 2] In-Game `TAB` Key Toggle Tactical Status Overlay:
 * - Mounted ONLY while `isOpen && gameState === 'PLAYING'`, guaranteeing 0% DOM / Canvas cost when closed.
 * - Refreshes scoreboard & Survival expanded tactical radar at a strict 0.25s (4Hz) throttle interval.
 * - Non-blocking (`pointer-events-none`) so player camera/controls/combat continue uninterrupted.
 * - Zero meta/debug text: all units displayed strictly via tactical callsigns and in-universe military copy.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineTelemetry, GameEngine } from '../core/GameEngine';
import type { CombatStatsEntry } from '../core/CombatStatsTracker';
import { MAIN_FRAMES_CONFIG } from '../config/MechConfig';
import { t } from '../config/i18n';
import { Shield, Swords, Lock, Crosshair, Radar } from 'lucide-react';

interface TabStatusOverlayProps {
  engineRef: React.RefObject<GameEngine | null>;
  telemetry: EngineTelemetry;
}

const FRAME_SHORT_CODE: Record<CombatStatsEntry['frameType'], string> = {
  lightweight: MAIN_FRAMES_CONFIG.lightweight.name,
  balanced: MAIN_FRAMES_CONFIG.balanced.name,
  heavyweight: MAIN_FRAMES_CONFIG.heavyweight.name,
};

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TabStatusOverlay({
  engineRef,
  telemetry,
}: TabStatusOverlayProps) {
  const expandedRadarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestTelemetryRef = useRef<EngineTelemetry>(telemetry);
  latestTelemetryRef.current = telemetry;

  // Throttled snapshot refreshed strictly at 0.25s (250ms) intervals while open
  const [snapshot, setSnapshot] = useState<EngineTelemetry>(telemetry);

  useEffect(() => {
    // Immediate sync & initial expanded radar render on mount
    setSnapshot(latestTelemetryRef.current);
    const canvas = expandedRadarCanvasRef.current;
    if (canvas && engineRef.current) {
      engineRef.current.renderExpandedRadarToCanvas(canvas);
    }

    const timerId = window.setInterval(() => {
      setSnapshot(latestTelemetryRef.current);
      const activeCanvas = expandedRadarCanvasRef.current;
      if (activeCanvas && engineRef.current) {
        engineRef.current.renderExpandedRadarToCanvas(activeCanvas);
      }
    }, 250);

    return () => {
      window.clearInterval(timerId);
    };
  }, [engineRef]);

  const isPvp = snapshot.gameMode === 'tdm';
  const isDomination = isPvp && snapshot.pvpSubMode === 'domination';
  const isAssault = isPvp && snapshot.pvpSubMode === 'assault';
  const showCapturesColumn = isDomination || isAssault;

  const { blueRows, redRows } = useMemo(() => {
    const blue: CombatStatsEntry[] = [];
    const red: CombatStatsEntry[] = [];
    for (let i = 0; i < snapshot.combatStats.length; i++) {
      const row = snapshot.combatStats[i];
      if (row.team === 'blue') blue.push(row);
      else red.push(row);
    }
    return { blueRows: blue, redRows: red };
  }, [snapshot.combatStats]);

  if (!isPvp) {
    // =========================================================================
    // PVE SURVIVAL / BOSS BATTLE — EXPANDED TACTICAL RADAR + DEFENSE STATUS
    // =========================================================================
    const isBossMode = snapshot.pveSubMode === 'boss' || snapshot.isBossArena;
    const bossHpPct =
      snapshot.bossMaxHp > 0
        ? Math.max(0, Math.min(100, (snapshot.bossHp / snapshot.bossMaxHp) * 100))
        : 0;

    return (
      <div className="fixed inset-0 z-30 flex items-center justify-center p-6 pointer-events-none">
        <div className="w-full max-w-[820px] bg-[#060a12]/90 backdrop-blur-md border border-slate-600/75 shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden">
          {/* Header Bar */}
          <div className="flex items-center justify-between px-5 py-3 bg-[#0a101c]/95 border-b border-slate-700/70">
            <div className="flex items-center gap-2.5">
              <Radar className="w-4 h-4 text-emerald-400" />
              <span className="font-display text-sm font-extrabold tracking-[0.18em] text-slate-100">
                {t('tab_overlay_title_pve')}
              </span>
              <span className="text-[11px] font-mono-tabular text-slate-400 tracking-wider">
                {isBossMode ? t('mode_boss_play') : t(`map_${snapshot.mapType}`)}
              </span>
            </div>
            <span className="text-[11px] font-mono-tabular font-bold tracking-[0.14em] text-slate-400">
              [{t('tab_close_hint')}]
            </span>
          </div>

          {/* Body: Left Expanded Tactical Radar Canvas + Right Core Metrics */}
          <div className="grid grid-cols-[minmax(320px,430px)_1fr] gap-5 p-5 items-stretch">
            {/* Expanded 2D Tactical Radar */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-slate-300">
                <span className="font-bold tracking-[0.14em] text-emerald-300">
                  {t('tab_surv_expanded_radar')}
                </span>
                <span className="text-slate-400">
                  X:{snapshot.mechX.toFixed(0)} / Z:{snapshot.mechZ.toFixed(0)}
                </span>
              </div>

              <div className="relative aspect-square w-full border border-slate-600/80 bg-[#05080f] shadow-inner overflow-hidden">
                <canvas
                  ref={expandedRadarCanvasRef}
                  width={440}
                  height={440}
                  className="w-full h-full block"
                />
              </div>

              {/* Compact Tactical Legend */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] font-mono-tabular text-slate-300 px-1 pt-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400 border border-white" />
                  {t('tab_radar_legend_player')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block w-2.5 h-2.5 rounded-full bg-red-500 border border-white" />
                  {t('tab_radar_legend_melee')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block w-2.5 h-2.5 rotate-45 bg-orange-500 border border-white" />
                  {t('tab_radar_legend_sniper')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block w-2.5 h-2.5 bg-purple-500 border border-white" />
                  {t('tab_radar_legend_artillery')}
                </span>
                {isBossMode && (
                  <span className="inline-flex items-center gap-1.5 text-amber-300 font-bold">
                    <i className="inline-block w-2.5 h-2.5 rounded-full bg-red-600 border border-amber-300" />
                    {t('tab_radar_legend_boss')}
                  </span>
                )}
              </div>
            </div>

            {/* Right Defense Status Cards */}
            <div className="flex flex-col justify-between gap-3">
              {/* 1. Current Wave */}
              <div className="bg-[#0b111d]/95 border border-slate-700/80 p-4 flex flex-col justify-between">
                <span className="text-[11px] font-mono-tabular font-bold tracking-[0.18em] text-cyan-400">
                  {t('tab_surv_current_wave')}
                </span>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-display text-3xl font-extrabold tracking-wider text-white font-mono-tabular">
                    {isBossMode
                      ? 'WAVE 10'
                      : `WAVE ${String(snapshot.currentWave).padStart(2, '0')}`}
                  </span>
                  <span className="text-xs font-mono-tabular font-bold text-slate-400">
                    {isBossMode ? 'ANNIHILATOR' : t(`diff_${snapshot.survivalDifficulty}`)}
                  </span>
                </div>
              </div>

              {/* 2. Remaining Hostiles */}
              <div className="bg-[#0b111d]/95 border border-slate-700/80 p-4 flex flex-col justify-between">
                <span className="text-[11px] font-mono-tabular font-bold tracking-[0.18em] text-rose-400">
                  {t('tab_surv_remaining_hostiles')}
                </span>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-display text-3xl font-extrabold text-rose-300 font-mono-tabular">
                    {snapshot.waveRemainingEnemies}
                  </span>
                  <span className="text-xs font-mono-tabular text-slate-400">
                    / {snapshot.waveTotalQuota}
                  </span>
                </div>
              </div>

              {/* 3. Total Eliminations */}
              <div className="bg-[#0b111d]/95 border border-slate-700/80 p-4 flex flex-col justify-between">
                <span className="text-[11px] font-mono-tabular font-bold tracking-[0.18em] text-amber-400">
                  {t('tab_surv_total_kills')}
                </span>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-display text-3xl font-extrabold text-amber-300 font-mono-tabular">
                    {snapshot.enemiesDestroyed}
                  </span>
                  <Crosshair className="w-4 h-4 text-amber-400/75" />
                </div>
              </div>

              {/* 4. Boss Hull Bar (if active) or Reserve Units */}
              {snapshot.bossActive ? (
                <div className="bg-[#160b0f]/95 border border-rose-500/60 p-3.5 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular font-extrabold">
                    <span className="text-amber-300 tracking-[0.14em]">
                      {snapshot.bossCallsign}
                    </span>
                    <span className="text-rose-300">
                      {snapshot.bossHp.toLocaleString()} / {snapshot.bossMaxHp.toLocaleString()}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-900 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-rose-600 to-amber-400 transition-all duration-200"
                      style={{ width: `${bossHpPct}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="bg-[#0b111d]/95 border border-slate-700/80 px-4 py-3 flex items-center justify-between font-mono-tabular">
                  <span className="text-[11px] font-bold tracking-[0.16em] text-slate-400">
                    {t('tab_surv_reserve_units')}
                  </span>
                  <span className="text-sm font-extrabold text-emerald-300">
                    {snapshot.survivalLives} / {snapshot.survivalMaxLives}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // PVP (TDM / DOMINATION) — CORPORATE vs MERCENARY LIVE SCOREBOARD
  // ===========================================================================
  const renderFactionTable = (
    rows: readonly CombatStatsEntry[],
    team: 'blue' | 'red'
  ) => {
    const isBlue = team === 'blue';
    const headerBorder = isBlue
      ? 'border-sky-500/50 bg-sky-950/35 text-sky-300'
      : 'border-rose-500/50 bg-rose-950/35 text-rose-300';
    const teamScore = isBlue ? snapshot.blueTeamScore : snapshot.redTeamScore;
    const factionLabel = isBlue
      ? t('faction_corporate_name')
      : t('faction_mercenary_name');

    return (
      <div className="flex flex-col bg-[#080d17]/95 border border-slate-700/75 overflow-hidden">
        {/* Faction Subheader */}
        <div
          className={`flex items-center justify-between px-3.5 py-2.5 border-b ${headerBorder}`}
        >
          <div className="flex items-center gap-2">
            {isBlue ? (
              <Shield className="w-4 h-4 text-sky-400" />
            ) : (
              <Swords className="w-4 h-4 text-rose-400" />
            )}
            <span className="font-display text-xs font-extrabold tracking-[0.16em]">
              {factionLabel}
            </span>
          </div>
          <span className="font-display text-lg font-extrabold font-mono-tabular text-white">
            {teamScore}
          </span>
        </div>

        {/* Column Header */}
        <div
          className={`grid ${
            showCapturesColumn
              ? 'grid-cols-[1.5fr_1.05fr_0.95fr_0.5fr_0.75fr]'
              : 'grid-cols-[1.6fr_1.1fr_1.0fr_0.8fr]'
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

        {/* Unit Rows */}
        <div className="divide-y divide-slate-800/80">
          {rows.map((entry) => {
            const isPlayerRow = entry.isPlayer;
            return (
              <div
                key={entry.callsign}
                className={`grid ${
                  showCapturesColumn
                    ? 'grid-cols-[1.5fr_1.05fr_0.95fr_0.5fr_0.75fr]'
                    : 'grid-cols-[1.6fr_1.1fr_1.0fr_0.8fr]'
                } gap-2 px-3 py-2 items-center text-xs font-mono-tabular ${
                  isPlayerRow
                    ? isBlue
                      ? 'bg-sky-500/20 text-white font-bold'
                      : 'bg-rose-500/20 text-white font-bold'
                    : 'text-slate-200'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate font-bold">{entry.callsign}</span>
                  {isPlayerRow && (
                    <span className="shrink-0 text-[9px] font-extrabold px-1 py-0.5 bg-amber-400 text-slate-950 tracking-wider">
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
    <div className="fixed inset-0 z-30 flex items-center justify-center p-5 pointer-events-none">
      <div className="w-full max-w-[1040px] bg-[#060a12]/92 backdrop-blur-md border border-slate-600/80 shadow-[0_24px_64px_rgba(0,0,0,0.78)] overflow-hidden">
        {/* Top Bar: Mode, Clock, Target Score, Close Hint */}
        <div className="flex items-center justify-between px-5 py-3 bg-[#0a101c]/96 border-b border-slate-700/75">
          <div className="flex items-center gap-3">
            <span className="font-display text-sm font-extrabold tracking-[0.18em] text-white">
              {t('tab_overlay_title_pvp')}
            </span>
            <span className="text-xs font-mono-tabular font-bold text-cyan-300 tracking-wider">
              {isAssault
                ? t('mode_assault')
                : isDomination
                ? t('mode_domination')
                : t('mode_tdm')}
            </span>
            <span className="text-xs font-mono-tabular text-slate-400">
              {t(`map_${snapshot.mapType}`)}
            </span>
          </div>

          <div className="flex items-center gap-5 font-mono-tabular">
            <span className="text-sm font-extrabold text-amber-300 tracking-widest">
              {formatClock(snapshot.tdmTimeRemaining)}
            </span>
            {!isAssault && (
              <span className="text-xs text-slate-400">
                TARGET {snapshot.tdmTargetScore}
              </span>
            )}
            <span className="text-[11px] font-bold tracking-[0.14em] text-slate-400">
              [{t('tab_close_hint')}]
            </span>
          </div>
        </div>

        {/* Domination-Only Live Control Points [A] [B] [C] Bar */}
        {isDomination && snapshot.dominationZones.length > 0 && (
          <div className="flex items-center justify-between px-5 py-2.5 bg-[#070c16] border-b border-slate-800">
            <span className="text-[11px] font-mono-tabular font-bold tracking-[0.16em] text-slate-300">
              {t('tab_dom_zones_header')}
            </span>

            <div className="flex items-center gap-3">
              {snapshot.dominationZones.map((zone) => {
                const absProgress = Math.min(100, Math.round(Math.abs(zone.progress)));
                const zoneStyle = zone.isLocked
                  ? zone.owner === 'blue'
                    ? 'border-blue-500 bg-blue-950/60 text-blue-200'
                    : 'border-red-600 bg-red-950/60 text-red-200'
                  : zone.isContested
                  ? 'border-amber-400 bg-amber-950/55 text-amber-300 animate-pulse'
                  : zone.owner === 'blue'
                  ? 'border-sky-400 bg-sky-950/50 text-sky-300'
                  : zone.owner === 'red'
                  ? 'border-rose-500 bg-rose-950/50 text-rose-300'
                  : 'border-slate-600 bg-slate-900/70 text-slate-300';

                const statusText = zone.isLocked
                  ? t('tab_dom_zone_locked')
                  : zone.isContested
                  ? t('tab_dom_zone_contested')
                  : zone.owner === 'blue'
                  ? t('faction_corporate_name')
                  : zone.owner === 'red'
                  ? t('faction_mercenary_name')
                  : `${t('tab_dom_zone_neutral')} ${absProgress}%`;

                return (
                  <div
                    key={zone.id}
                    className={`flex items-center gap-2 px-3 py-1 border font-mono-tabular text-xs ${zoneStyle}`}
                  >
                    <span className="font-display font-extrabold text-sm">
                      [{zone.id}]
                    </span>
                    <span className="text-[11px] font-bold">{statusText}</span>
                    {zone.isLocked && <Lock className="w-3 h-3 text-amber-300" />}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Assault-Only Power Plant Grid & Base Integrity Bar */}
        {isAssault && snapshot.assault && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 bg-[#070c16] border-b border-slate-800 font-mono-tabular">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-bold text-sky-300">
                {t('hud_assault_base_corp')}:{' '}
                {snapshot.assault.corporateBase.hp.toLocaleString()}
              </span>
              <span className="text-slate-600">|</span>
              <span className="font-bold text-rose-300">
                {t('hud_assault_base_merc')}:{' '}
                {snapshot.assault.mercenaryBase.hp.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-[10px] font-bold tracking-[0.14em] text-slate-400">
                {t('tab_assault_plants_header')}
              </span>
              {snapshot.assault.powerPlants.map((plant) => {
                const absProgress = Math.min(
                  100,
                  Math.round(Math.abs(plant.captureProgress))
                );
                const plantStyle = plant.isLocked
                  ? 'border-rose-500 bg-rose-950/65 text-rose-200'
                  : plant.isContested
                  ? 'border-amber-400 bg-amber-950/55 text-amber-300 animate-pulse'
                  : plant.owner === 'corporate'
                  ? 'border-sky-400 bg-sky-950/50 text-sky-300'
                  : plant.owner === 'mercenary'
                  ? 'border-orange-500 bg-orange-950/50 text-orange-300'
                  : 'border-slate-600 bg-slate-900/70 text-slate-300';

                const statusText = plant.isLocked
                  ? t('tab_dom_zone_locked')
                  : plant.isContested
                  ? t('tab_dom_zone_contested')
                  : plant.owner === 'corporate'
                  ? t('faction_corporate_name')
                  : plant.owner === 'mercenary'
                  ? t('faction_mercenary_name')
                  : `${t('tab_dom_zone_neutral')} ${absProgress}%`;

                return (
                  <div
                    key={plant.id}
                    className={`flex items-center gap-1.5 px-2.5 py-1 border text-xs ${plantStyle}`}
                  >
                    <span className="font-display font-extrabold">
                      [{plant.id}]
                    </span>
                    <span className="text-[11px] font-bold">{statusText}</span>
                    {plant.isLocked && (
                      <Lock className="w-3 h-3 text-rose-300" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Dual-Column Corporate (Left) vs Mercenary (Right) Tables */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4">
          {renderFactionTable(blueRows, 'blue')}
          {renderFactionTable(redRows, 'red')}
        </div>
      </div>
    </div>
  );
}
