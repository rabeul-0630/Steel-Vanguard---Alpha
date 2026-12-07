import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineTelemetry } from '../core/GameEngine';
import type { FactionId } from '../config/SceneConfig';
import {
  CAMO_KEYS,
  CAMO_PALETTES,
  CamoId,
  MAIN_FRAMES_CONFIG,
  MAIN_FRAME_KEYS,
  MainFrameType,
} from '../config/MechConfig';
import { WEAPONS_CONFIG, WeaponType } from '../config/WeaponConfig';
import { LanguageCode, t } from '../config/i18n';
import {
  LoadoutHoverInspector,
  LoadoutInspectorTarget,
  computeWeaponCardSummary,
  computeWeaponDpsDelta,
} from './LoadoutHoverInspector';

export type HangarTabId = 'frame' | 'leftArm' | 'rightArm' | 'camo';

export interface HangarLoadoutOverlayProps {
  mode: 'PRE_MATCH' | 'SWAP_MENU';
  isOpen: boolean;
  lang: LanguageCode;
  telemetry: EngineTelemetry;
  activeFaction: FactionId;
  isMercenaryTheme: boolean;
  currentMapShortName: string;
  activeTab: HangarTabId;
  onChangeTab: (tab: HangarTabId) => void;
  inspector: LoadoutHoverInspector | null;
  onSelectFrame: (frameType: MainFrameType) => void;
  onSelectLeftWeapon: (weaponType: WeaponType) => void;
  onSelectRightWeapon: (weaponType: WeaponType) => void;
  onSelectCamo: (camoId: CamoId) => void;
  onReturnToFactionSelect: () => void;
  onReturnToModeSelect: () => void;
  onDeploy: () => void;
  onTriggerTdmRespawn: () => void;
  onSurvivalQuickAction: () => void;
  onCloseArmory: () => void;
}

const WEAPON_ORDER: readonly WeaponType[] = [
  'machineGun',
  'railgun',
  'flamethrower',
  'missileLauncher',
  'twinCannon',
  'smoothboreCannon',
];

const TAB_DEFS: readonly { id: HangarTabId; keyHint: string; labelKey: string }[] = [
  { id: 'frame', keyHint: '1', labelKey: 'hangar_tab_frame' },
  { id: 'leftArm', keyHint: '2', labelKey: 'hangar_tab_left' },
  { id: 'rightArm', keyHint: '3', labelKey: 'hangar_tab_right' },
  { id: 'camo', keyHint: '4', labelKey: 'hangar_tab_camo' },
];

type HoverCandidate =
  | { kind: 'frame'; frameType: MainFrameType }
  | { kind: 'weapon'; side: 'left' | 'right'; weaponType: WeaponType }
  | { kind: 'camo'; camoId: CamoId };

export function HangarLoadoutOverlay({
  mode,
  isOpen,
  lang,
  telemetry,
  activeFaction,
  isMercenaryTheme,
  currentMapShortName,
  activeTab,
  onChangeTab,
  inspector,
  onSelectFrame,
  onSelectLeftWeapon,
  onSelectRightWeapon,
  onSelectCamo,
  onReturnToFactionSelect,
  onReturnToModeSelect,
  onDeploy,
  onTriggerTdmRespawn,
  onSurvivalQuickAction,
  onCloseArmory,
}: HangarLoadoutOverlayProps) {
  const inspectorHostRef = useRef<HTMLDivElement | null>(null);
  const [hoveredCandidate, setHoveredCandidate] = useState<HoverCandidate | null>(
    null
  );

  const equippedFrame = telemetry.mainFrameType;
  const equippedLeftWeapon = telemetry.leftWeapon.id;
  const equippedRightWeapon = telemetry.rightWeapon.id;
  const equippedCamo = telemetry.camoId;

  // Clear stale hover state whenever tab or open state changes
  useEffect(() => {
    setHoveredCandidate(null);
  }, [activeTab, isOpen]);

  // 1 / 2 / 3 / 4 keyboard shortcuts strictly active while Hangar or Field Armory is open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (ev.key === '1') {
        ev.preventDefault();
        onChangeTab('frame');
      } else if (ev.key === '2') {
        ev.preventDefault();
        onChangeTab('leftArm');
      } else if (ev.key === '3') {
        ev.preventDefault();
        onChangeTab('rightArm');
      } else if (ev.key === '4') {
        ev.preventDefault();
        onChangeTab('camo');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onChangeTab]);

  // Mount / unmount the single shared mini WebGLRenderer into the fixed right inspector slot
  useEffect(() => {
    const hostEl = inspectorHostRef.current;
    if (!inspector || !hostEl) return;
    if (isOpen) {
      inspector.mount(hostEl);
      return () => {
        inspector.unmount(hostEl);
      };
    }
    inspector.pause();
    return undefined;
  }, [inspector, isOpen]);

  // Resolve active target for the always-on right fixed inspector (hovered candidate or equipped baseline)
  const resolvedInspectorTarget: LoadoutInspectorTarget = useMemo(() => {
    if (activeTab === 'frame') {
      const frameType =
        hoveredCandidate?.kind === 'frame'
          ? hoveredCandidate.frameType
          : equippedFrame;
      return {
        kind: 'frame',
        frameType,
        equippedFrameType: equippedFrame,
        faction: activeFaction,
        camoId: equippedCamo,
      };
    }
    if (activeTab === 'leftArm') {
      const weaponType =
        hoveredCandidate?.kind === 'weapon' && hoveredCandidate.side === 'left'
          ? hoveredCandidate.weaponType
          : equippedLeftWeapon;
      return {
        kind: 'weapon',
        side: 'left',
        weaponType,
        equippedWeaponType: equippedLeftWeapon,
        faction: activeFaction,
      };
    }
    if (activeTab === 'rightArm') {
      const weaponType =
        hoveredCandidate?.kind === 'weapon' && hoveredCandidate.side === 'right'
          ? hoveredCandidate.weaponType
          : equippedRightWeapon;
      return {
        kind: 'weapon',
        side: 'right',
        weaponType,
        equippedWeaponType: equippedRightWeapon,
        faction: activeFaction,
      };
    }
    const camoId =
      hoveredCandidate?.kind === 'camo'
        ? hoveredCandidate.camoId
        : equippedCamo;
    return {
      kind: 'camo',
      camoId,
      equippedCamoId: equippedCamo,
      frameType: equippedFrame,
      leftWeaponType: equippedLeftWeapon,
      rightWeaponType: equippedRightWeapon,
      faction: activeFaction,
    };
  }, [
    activeTab,
    hoveredCandidate,
    equippedFrame,
    equippedLeftWeapon,
    equippedRightWeapon,
    equippedCamo,
    activeFaction,
  ]);

  // Push target updates to the docked right 3D inspector
  useEffect(() => {
    if (!inspector || !isOpen) return;
    inspector.setTarget(resolvedInspectorTarget);
  }, [inspector, isOpen, resolvedInspectorTarget, lang]);

  if (!isOpen) return null;

  const isPreMatch = mode === 'PRE_MATCH';
  const isArmTab = activeTab === 'leftArm' || activeTab === 'rightArm';
  const activeArmSide: 'left' | 'right' =
    activeTab === 'rightArm' ? 'right' : 'left';
  const activeArmEquipped =
    activeArmSide === 'left' ? equippedLeftWeapon : equippedRightWeapon;
  const oppositeArmEquipped =
    activeArmSide === 'left' ? equippedRightWeapon : equippedLeftWeapon;
  const isDualMatched = activeArmEquipped === oppositeArmEquipped;

  const handleMirrorToOppositeArm = () => {
    if (activeArmSide === 'left') {
      onSelectRightWeapon(equippedLeftWeapon);
    } else {
      onSelectLeftWeapon(equippedRightWeapon);
    }
  };

  // Top Header Operation Title (zero meta terms)
  const operationSummaryText = (() => {
    if (telemetry.gameMode === 'tdm') {
      const modeLabel =
        telemetry.pvpSubMode === 'assault'
          ? t('mode_assault')
          : telemetry.pvpSubMode === 'domination'
          ? t('mode_domination')
          : t('mode_tdm');
      const teamSize = Math.max(
        1,
        telemetry.humanPlayersCount + telemetry.requiredBlueBots
      );
      return `${modeLabel} · ${teamSize}v${teamSize} · ${currentMapShortName}`;
    }
    if (telemetry.pveSubMode === 'boss') {
      return `${t('mode_boss_play')} · ${currentMapShortName}`;
    }
    return `${t('mode_survival')} · ${currentMapShortName}`;
  })();

  const factionLabel = isMercenaryTheme
    ? t('faction_mercenary_short')
    : t('faction_corporate_short');

  const showSwapTdmReadyBtn =
    !isPreMatch &&
    telemetry.gameMode === 'tdm' &&
    telemetry.isRespawnWaiting &&
    telemetry.isTdmRespawnReady;

  const showSwapSurvivalActionBtn =
    !isPreMatch &&
    telemetry.gameMode === 'survival' &&
    (telemetry.survivalPhase === 'WAVE_CLEAR_WAIT' ||
      telemetry.survivalPhase === 'RESPAWN_WAIT' ||
      telemetry.survivalPhase === 'BOSS_STAGING_PREP');

  const survivalQuickBtnLabel =
    telemetry.survivalPhase === 'BOSS_STAGING_PREP'
      ? telemetry.isPlayerBossPrepReady
        ? `${t('boss_staging_ready_done')} (${telemetry.bossPrepReadyCount}/${telemetry.bossPrepTotalPlayers})`
        : t('boss_staging_ready_btn')
      : telemetry.survivalPhase === 'RESPAWN_WAIT'
      ? t('death_strip_f5_respawn')
      : t('wave_intermission_f5_btn');

  return (
    <div
      id={isPreMatch ? 'hangar-loadout-overlay' : 'field-armory-overlay'}
      className="fixed inset-0 z-30 pointer-events-none select-none sv-tabular"
    >
      {/* =====================================================================
          ZONE A: TOP SLIM HEADER (top: 12px)
         ===================================================================== */}
      <header className="fixed top-[12px] left-1/2 -translate-x-1/2 w-[min(980px,calc(100vw-40px))] z-40 pointer-events-auto">
        <div className="sv-panel sv-panel-sm px-3.5 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-[3px] h-5 shrink-0"
              style={{ backgroundColor: 'var(--sv-accent)' }}
            />
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="font-display text-[13px] font-extrabold tracking-[0.12em] uppercase whitespace-nowrap"
                style={{ color: 'var(--sv-accent-text)' }}
              >
                {isPreMatch
                  ? t('hangar_header_title')
                  : t('hangar_armory_header_title')}
              </span>
              <span className="text-slate-600 text-xs">|</span>
              <span className="font-mono-tabular text-[11px] font-bold text-slate-200 truncate">
                {operationSummaryText}
              </span>
              <span
                className="font-mono-tabular text-[10px] font-extrabold px-1.5 py-0.5 whitespace-nowrap shrink-0"
                style={{
                  color: 'var(--sv-accent-text)',
                  backgroundColor: 'var(--sv-accent-soft)',
                  border: '1px solid var(--sv-accent-border)',
                }}
              >
                {factionLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isPreMatch ? (
              <>
                {telemetry.majorCategory === 'pvp' && (
                  <button
                    type="button"
                    onClick={onReturnToFactionSelect}
                    className="sv-btn px-2.5 py-1 text-[11px] font-mono-tabular font-bold tracking-wider text-slate-200 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    {t('ui_return_to_faction_select')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onReturnToModeSelect}
                  className="sv-btn px-2.5 py-1 text-[11px] font-mono-tabular font-bold tracking-wider text-slate-200 hover:text-white cursor-pointer whitespace-nowrap"
                >
                  {t('ui_return_to_mode_map')}
                </button>
              </>
            ) : (
              <>
                {showSwapTdmReadyBtn && (
                  <button
                    type="button"
                    onClick={onTriggerTdmRespawn}
                    className="sv-btn-primary px-3 py-1 text-[11px] font-display font-extrabold tracking-wider cursor-pointer whitespace-nowrap"
                  >
                    {t('death_strip_ready_btn')}
                  </button>
                )}
                {showSwapSurvivalActionBtn && (
                  <button
                    type="button"
                    onClick={onSurvivalQuickAction}
                    className="sv-btn px-2.5 py-1 text-[11px] font-mono-tabular font-extrabold tracking-wider text-amber-200 hover:text-white cursor-pointer whitespace-nowrap"
                    style={{ borderLeftColor: 'var(--sv-warn)' }}
                  >
                    {survivalQuickBtnLabel}
                  </button>
                )}
                <span className="hidden sm:inline-block font-mono-tabular text-[10px] font-semibold text-slate-400 tracking-wider whitespace-nowrap">
                  {t('hangar_armory_header_hint')}
                </span>
              </>
            )}
          </div>
        </div>
      </header>

      {/* =====================================================================
          ZONE B: LEFT FIXED PANEL (left: 20px, width: 276px, top: 66px, bottom: 20px)
         ===================================================================== */}
      <aside className="fixed left-[20px] top-[66px] bottom-[20px] w-[276px] z-30 pointer-events-auto flex flex-col">
        <div className="sv-panel sv-panel-deep w-full h-full flex flex-col p-2.5 min-h-0">
          {/* 4-Tab Bar + 1/2/3/4 Shortcuts */}
          <div className="grid grid-cols-4 gap-1 pb-2 mb-2 shrink-0 border-b border-[var(--sv-hairline)]">
            {TAB_DEFS.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-hangar-tab={tab.id}
                  onClick={() => onChangeTab(tab.id)}
                  className={`relative flex flex-col items-center justify-center py-1.5 px-1 transition-colors cursor-pointer ${
                    isSelected
                      ? 'text-white'
                      : 'text-slate-400 hover:text-slate-200 bg-slate-950/55 hover:bg-slate-900/75'
                  }`}
                  style={
                    isSelected
                      ? {
                          background:
                            'linear-gradient(180deg, rgba(var(--sv-accent-rgb), 0.24) 0%, rgba(var(--sv-accent-rgb), 0.08) 100%)',
                          borderTop: '2px solid var(--sv-accent)',
                          borderLeft: '1px solid var(--sv-accent-border)',
                          borderRight: '1px solid var(--sv-accent-border)',
                          borderBottom: '1px solid rgba(var(--sv-accent-rgb), 0.22)',
                        }
                      : {
                          border: '1px solid var(--sv-hairline)',
                        }
                  }
                >
                  <span className="font-mono-tabular text-[9px] font-bold opacity-75 leading-none mb-0.5">
                    {tab.keyHint}
                  </span>
                  <span className="font-display text-[10px] font-extrabold tracking-tight leading-none whitespace-nowrap">
                    {t(tab.labelKey)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Single-Column Scrollable Category List */}
          <div
            className="flex-1 min-h-0 overflow-y-auto pr-0.5 flex flex-col gap-1.5"
            onMouseLeave={() => setHoveredCandidate(null)}
          >
            {/* TAB 1: FRAME */}
            {activeTab === 'frame' &&
              MAIN_FRAME_KEYS.map((frameId) => {
                const spec = MAIN_FRAMES_CONFIG[frameId];
                const isSelected = equippedFrame === frameId;
                return (
                  <button
                    key={frameId}
                    type="button"
                    data-frame-id={frameId}
                    onClick={() => onSelectFrame(frameId)}
                    onMouseEnter={() =>
                      setHoveredCandidate({ kind: 'frame', frameType: frameId })
                    }
                    className={`w-full text-left px-2.5 py-2 transition-colors cursor-pointer ${
                      isSelected ? 'sv-card sv-card-active' : 'sv-card'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[12px] font-extrabold text-slate-100 truncate">
                        {t(`frame_${frameId}`)}
                      </span>
                      <span className="font-mono-tabular text-[9.5px] font-bold text-slate-300 bg-slate-900/90 border border-slate-700/70 px-1.5 py-0.5 shrink-0">
                        {spec.codeName}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-1 font-mono-tabular text-[10px]">
                      <span className="text-slate-300">
                        HP <strong className="text-white">{spec.maxHp}</strong> ·{' '}
                        SPD{' '}
                        <strong className="text-white">
                          {spec.maxSpeed.toFixed(1)}
                        </strong>
                      </span>
                      {isSelected ? (
                        <span
                          className="text-[9.5px] font-extrabold px-1.5 py-[1px]"
                          style={{
                            color: 'var(--sv-accent-text)',
                            backgroundColor: 'var(--sv-accent-soft)',
                            border: '1px solid var(--sv-accent-border)',
                          }}
                        >
                          {t('hangar_equipped_tag')}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[9.5px]">
                          THR {spec.maxThruster}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}

            {/* TAB 2 & 3: LEFT ARM (LMB) / RIGHT ARM (RMB) — 2-Line Compact Weapon Cards + DPS Delta */}
            {isArmTab && (
              <>
                {WEAPON_ORDER.map((wId) => {
                  const isSelected = activeArmEquipped === wId;
                  const summary = computeWeaponCardSummary(wId);
                  const dpsDelta = computeWeaponDpsDelta(wId, activeArmEquipped);
                  const spec = WEAPONS_CONFIG[wId];

                  return (
                    <button
                      key={wId}
                      type="button"
                      data-weapon-side={activeArmSide}
                      data-weapon-id={wId}
                      onClick={() =>
                        activeArmSide === 'left'
                          ? onSelectLeftWeapon(wId)
                          : onSelectRightWeapon(wId)
                      }
                      onMouseEnter={() =>
                        setHoveredCandidate({
                          kind: 'weapon',
                          side: activeArmSide,
                          weaponType: wId,
                        })
                      }
                      className={`w-full text-left px-2.5 py-1.5 transition-colors cursor-pointer ${
                        isSelected ? 'sv-card sv-card-active' : 'sv-card'
                      }`}
                    >
                      {/* Line 1: Weapon Name + Ammo Classification Badge */}
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-display text-[12px] font-extrabold text-slate-100 truncate">
                          {t(`weapon_short_${wId}`)}
                        </span>
                        <span className="font-mono-tabular text-[9px] font-bold text-slate-300 bg-slate-900/90 border border-slate-700/70 px-1.5 py-[1px] shrink-0 whitespace-nowrap">
                          {t(`weapon_fire_type_${wId}`)}
                        </span>
                      </div>

                      {/* Line 2: Sustained DPS + Equipped Indicator or Emerald/Red DPS Delta */}
                      <div className="mt-1 flex items-center justify-between gap-1.5 font-mono-tabular text-[10px]">
                        <span className="text-slate-300 whitespace-nowrap">
                          DPS{' '}
                          <strong className="text-white">
                            {Math.round(summary.dps)}
                          </strong>
                          <span className="text-slate-500 mx-1">·</span>
                          <span className="text-slate-400">
                            {spec.magazineSize}
                            {t('mech_ammo_unit')}
                          </span>
                        </span>

                        {isSelected ? (
                          <span
                            className="text-[9px] font-extrabold px-1.5 py-[1px] whitespace-nowrap shrink-0"
                            style={{
                              color: 'var(--sv-accent-text)',
                              backgroundColor: 'var(--sv-accent-soft)',
                              border: '1px solid var(--sv-accent-border)',
                            }}
                          >
                            {t('hangar_equipped_tag')}
                          </span>
                        ) : dpsDelta.state !== 'same' ? (
                          <span
                            className={`text-[10px] font-extrabold whitespace-nowrap shrink-0 ${
                              dpsDelta.state === 'gain'
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {dpsDelta.state === 'gain' ? '▲' : '▼'}{' '}
                            {dpsDelta.formattedDelta}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-500 whitespace-nowrap shrink-0">
                            ±0
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}

                {/* 1-Click Opposite Arm Sync Button */}
                <button
                  type="button"
                  onClick={handleMirrorToOppositeArm}
                  disabled={isDualMatched}
                  className={`mt-1 w-full px-2.5 py-1.5 font-mono-tabular text-[10.5px] font-extrabold tracking-wide transition-colors ${
                    isDualMatched
                      ? 'bg-slate-900/60 text-slate-500 border border-slate-800 cursor-default'
                      : 'sv-btn text-slate-100 hover:text-white cursor-pointer'
                  }`}
                >
                  {isDualMatched
                    ? t('hangar_sync_opposite_done')
                    : t('hangar_sync_opposite_arm')}
                </button>
              </>
            )}

            {/* TAB 4: CAMO PALETTES */}
            {activeTab === 'camo' &&
              CAMO_KEYS.map((camoId) => {
                const palette = CAMO_PALETTES[camoId];
                const isSelected = equippedCamo === camoId;
                const secondaryCss = `#${palette.secondaryHex
                  .toString(16)
                  .padStart(6, '0')}`;
                return (
                  <button
                    key={camoId}
                    type="button"
                    data-camo-id={camoId}
                    onClick={() => onSelectCamo(camoId)}
                    onMouseEnter={() =>
                      setHoveredCandidate({ kind: 'camo', camoId })
                    }
                    className={`w-full text-left px-2.5 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected ? 'sv-card sv-card-active' : 'sv-card'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex items-center gap-0.5 p-0.5 bg-slate-950 border border-slate-700/80 shrink-0">
                        <span
                          className="w-3.5 h-3.5 block"
                          style={{ backgroundColor: palette.swatchCss }}
                        />
                        <span
                          className="w-2.5 h-3.5 block"
                          style={{ backgroundColor: secondaryCss }}
                        />
                      </span>
                      <span className="font-display text-[12px] font-bold text-slate-100 truncate">
                        {t(`camo_${camoId}`)}
                      </span>
                    </div>
                    {isSelected && (
                      <span
                        className="font-mono-tabular text-[9px] font-extrabold px-1.5 py-[1px] shrink-0"
                        style={{
                          color: 'var(--sv-accent-text)',
                          backgroundColor: 'var(--sv-accent-soft)',
                          border: '1px solid var(--sv-accent-border)',
                        }}
                      >
                        {t('hangar_equipped_tag')}
                      </span>
                    )}
                  </button>
                );
              })}
          </div>

          {/* Bottom 2x2 Active Loadout Summary Strip (Quick-Jump Buttons) */}
          <div className="pt-2 mt-2 shrink-0 border-t border-[var(--sv-hairline)]">
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-display text-[10px] font-extrabold tracking-[0.12em] text-slate-400 uppercase">
                {t('hangar_summary_title')}
              </span>
              <span className="font-mono-tabular text-[9.5px] font-bold text-slate-500">
                1·2·3·4
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => onChangeTab('frame')}
                className="px-2 py-1 text-left bg-slate-950/75 hover:bg-slate-900/90 border border-[var(--sv-hairline)] transition-colors cursor-pointer"
                style={
                  activeTab === 'frame'
                    ? { borderLeft: '2px solid var(--sv-accent)' }
                    : undefined
                }
              >
                <div className="font-mono-tabular text-[8.5px] text-slate-400 leading-none">
                  {t('hangar_summary_frame')}
                </div>
                <div className="font-display text-[10.5px] font-extrabold text-slate-100 truncate mt-0.5">
                  {t(`frame_${equippedFrame}`)}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onChangeTab('camo')}
                className="px-2 py-1 text-left bg-slate-950/75 hover:bg-slate-900/90 border border-[var(--sv-hairline)] transition-colors cursor-pointer"
                style={
                  activeTab === 'camo'
                    ? { borderLeft: '2px solid var(--sv-accent)' }
                    : undefined
                }
              >
                <div className="font-mono-tabular text-[8.5px] text-slate-400 leading-none">
                  {t('hangar_summary_camo')}
                </div>
                <div className="flex items-center gap-1 mt-0.5 min-w-0">
                  <span
                    className="w-2 h-2 shrink-0 border border-slate-600"
                    style={{
                      backgroundColor: CAMO_PALETTES[equippedCamo].swatchCss,
                    }}
                  />
                  <span className="font-display text-[10.5px] font-extrabold text-slate-100 truncate">
                    {t(`camo_${equippedCamo}`)}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onChangeTab('leftArm')}
                className="px-2 py-1 text-left bg-slate-950/75 hover:bg-slate-900/90 border border-[var(--sv-hairline)] transition-colors cursor-pointer"
                style={
                  activeTab === 'leftArm'
                    ? { borderLeft: '2px solid var(--sv-accent)' }
                    : undefined
                }
              >
                <div className="font-mono-tabular text-[8.5px] text-slate-400 leading-none">
                  {t('hangar_summary_left')}
                </div>
                <div className="font-display text-[10.5px] font-extrabold text-slate-100 truncate mt-0.5">
                  {t(`weapon_short_${equippedLeftWeapon}`)}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onChangeTab('rightArm')}
                className="px-2 py-1 text-left bg-slate-950/75 hover:bg-slate-900/90 border border-[var(--sv-hairline)] transition-colors cursor-pointer"
                style={
                  activeTab === 'rightArm'
                    ? { borderLeft: '2px solid var(--sv-accent)' }
                    : undefined
                }
              >
                <div className="font-mono-tabular text-[8.5px] text-slate-400 leading-none">
                  {t('hangar_summary_right')}
                </div>
                <div className="font-display text-[10.5px] font-extrabold text-slate-100 truncate mt-0.5">
                  {t(`weapon_short_${equippedRightWeapon}`)}
                </div>
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* =====================================================================
          ZONE C: CENTRAL 3D MECH SHOWCASE — 0% UI OVERLAY (100% OPEN VIEW)
         ===================================================================== */}

      {/* =====================================================================
          ZONE D: RIGHT FIXED 3D INSPECTOR PANEL (right: 20px, width: 290px, top: 66px, bottom: 20px)
         ===================================================================== */}
      <aside className="fixed right-[20px] top-[66px] bottom-[20px] w-[290px] z-30 pointer-events-auto flex flex-col">
        <div className="sv-panel sv-panel-deep w-full h-full p-3 flex flex-col min-h-0">
          <div
            ref={inspectorHostRef}
            className="w-full h-full flex flex-col min-h-0"
          />
        </div>
      </aside>

      {/* =====================================================================
          ZONE E: BOTTOM CENTER SINGLE PRIMARY CTA (bottom: 18px)
         ===================================================================== */}
      <div className="fixed bottom-[18px] left-1/2 -translate-x-1/2 z-40 pointer-events-auto">
        {isPreMatch ? (
          <button
            id="btn-deploy-ready"
            type="button"
            onClick={onDeploy}
            className="sv-btn-primary px-7 py-2.5 font-display text-[14px] font-black tracking-[0.14em] uppercase cursor-pointer whitespace-nowrap shadow-[0_6px_20px_rgba(0,0,0,0.6)]"
          >
            {t('hangar_cta_deploy')}
          </button>
        ) : (
          <button
            id="btn-close-armory"
            type="button"
            onClick={onCloseArmory}
            className="sv-btn-primary px-7 py-2.5 font-display text-[14px] font-black tracking-[0.12em] uppercase cursor-pointer whitespace-nowrap shadow-[0_6px_20px_rgba(0,0,0,0.6)]"
          >
            {t('hangar_cta_return')}
          </button>
        )}
      </div>
    </div>
  );
}
