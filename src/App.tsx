/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { GameEngine, EngineTelemetry, GameState } from './core/GameEngine';
import {
  DEFAULT_MAX_TEAM_PLAYERS,
  FACTION_CONFIG,
  FactionId,
  MAP_PRESETS,
  MapType,
  PveSubMode,
  PvpSubMode,
  SCENE_CONFIG,
  SURVIVAL_DIFFICULTY_CONFIG,
  SurvivalDifficulty,
} from './config/SceneConfig';
import {
  MAIN_FRAMES_CONFIG,
  MainFrameType,
  CAMO_PALETTES,
  CAMO_KEYS,
} from './config/MechConfig';
import {
  WEAPONS_CONFIG,
  WeaponType,
  BULLET_POOL_INITIAL_SIZE,
} from './config/WeaponConfig';
import {
  currentLang,
  LanguageCode,
  subscribeUITextRefresh,
  t,
  toggleLanguage,
  TRANSLATIONS,
  updateAllUITexts,
} from './config/i18n';
import { WeaponTelemetryState } from './entities/weapons/BaseWeapon';
import { TabStatusOverlay } from './ui/TabStatusOverlay';
import { MatchResultOverlay } from './ui/MatchResultOverlay';
import {
  LoadoutHoverInspector,
  computeWeaponCardSummary,
} from './ui/LoadoutHoverInspector';
import { DeathRespawnOverlay } from './ui/DeathRespawnOverlay';
import { WaveBannerOverlay } from './ui/WaveBannerOverlay';
import { PVP_RESPAWN_WAIT_SEC, SURVIVAL_RESPAWN_WAIT_SEC } from './modes';
import { usePwaInstall } from './ui/usePwaInstall';
import {
  Crosshair,
  Download,
  Globe,
  Shield,
  Sliders,
  Play,
  Pause,
  RotateCcw,
  Wrench,
  Palette,
  Map as MapIcon,
  Swords,
  Users,
  Lock,
  AlertTriangle,
} from 'lucide-react';

// Keep TRANSLATIONS referenced at top-level module scope
export { TRANSLATIONS, t, updateAllUITexts };

const INITIAL_LEFT_TELEMETRY: WeaponTelemetryState = {
  id: 'machineGun',
  name: WEAPONS_CONFIG.machineGun.name,
  mechanism: 'reload_magazine',
  status: 'READY',
  heatRatio: 100,
  currentAmmo: WEAPONS_CONFIG.machineGun.magazineSize,
  maxAmmo: WEAPONS_CONFIG.machineGun.magazineSize,
  reloadProgress: 100,
  chamberProgress: 100,
};

const INITIAL_RIGHT_TELEMETRY: WeaponTelemetryState = {
  id: 'railgun',
  name: WEAPONS_CONFIG.railgun.name,
  mechanism: 'reload_single',
  status: 'READY',
  heatRatio: 100,
  currentAmmo: WEAPONS_CONFIG.railgun.magazineSize,
  maxAmmo: WEAPONS_CONFIG.railgun.magazineSize,
  reloadProgress: 100,
  chamberProgress: 100,
};

const WEAPON_KEYS: WeaponType[] = [
  'machineGun',
  'railgun',
  'flamethrower',
  'missileLauncher',
  'twinCannon',
  'smoothboreCannon',
];

const MAIN_FRAME_KEYS: MainFrameType[] = [
  'lightweight',
  'balanced',
  'heavyweight',
];

const MAP_KEYS: MapType[] = ['urban', 'desert'];
const DIFFICULTY_KEYS: SurvivalDifficulty[] = ['easy', 'normal', 'hard'];

const PVP_SUBMODE_KEYS: Record<
  PvpSubMode,
  { nameKey: string; badgeKey: string; descKey: string }
> = {
  tdm: {
    nameKey: 'mode_tdm_full',
    badgeKey: 'mode_tdm_badge',
    descKey: 'mode_tdm_desc',
  },
  domination: {
    nameKey: 'mode_domination_full',
    badgeKey: 'mode_domination_badge',
    descKey: 'mode_domination_desc',
  },
  assault: {
    nameKey: 'mode_assault_full',
    badgeKey: 'mode_assault_badge',
    descKey: 'mode_assault_desc',
  },
};

const PVE_SUBMODE_KEYS: Record<
  PveSubMode,
  { nameKey: string; badgeKey: string; descKey: string }
> = {
  solo: {
    nameKey: 'mode_solo_play_full',
    badgeKey: 'mode_solo_badge',
    descKey: 'mode_solo_desc',
  },
  multiplayer: {
    nameKey: 'mode_multi_play_full',
    badgeKey: 'mode_multi_badge',
    descKey: 'mode_multi_desc',
  },
  boss: {
    nameKey: 'mode_boss_play_full',
    badgeKey: 'mode_boss_badge',
    descKey: 'mode_boss_desc',
  },
};

function renderTierPips(tier: 1 | 2 | 3, activeColorClass: string) {
  return (
    <span className="inline-flex items-center gap-[0.25vw]">
      {[1, 2, 3].map((step) => (
        <i
          key={step}
          className={`inline-block w-[clamp(8px,0.65vw,13px)] h-[clamp(6px,0.5vh,10px)] rounded-[1px] ${
            step <= tier ? activeColorClass : 'bg-slate-800'
          }`}
        />
      ))}
    </span>
  );
}

function formatTdmTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}]`;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  // [Phase 59 Requirement 2] Explicit DOM Container Refs for the 9-State Multiplayer-Ready Game Loop:
  // State 1: TITLE -> State 2: CATEGORY_SELECT (PVP/PVE) -> State 3: MODE_SELECT (SubMode & Map)
  // -> State 4: LOADING -> State 5: FACTION_SELECT (PVP Only) -> State 6: PRE_MATCH (Loadout)
  // -> State 7: COUNTDOWN -> State 8: PLAYING -> State 9: RESULT
  const titleLayerRef = useRef<HTMLDivElement | null>(null);
  const categorySelectLayerRef = useRef<HTMLDivElement | null>(null);
  const modeSelectLayerRef = useRef<HTMLDivElement | null>(null);
  const loadingLayerRef = useRef<HTMLDivElement | null>(null);
  const factionSelectLayerRef = useRef<HTMLDivElement | null>(null);
  const preMatchLayerRef = useRef<HTMLDivElement | null>(null);
  const countdownLayerRef = useRef<HTMLDivElement | null>(null);
  const playingHeaderRef = useRef<HTMLDivElement | null>(null);
  const swapMenuLayerRef = useRef<HTMLDivElement | null>(null);
  const pausedLayerRef = useRef<HTMLDivElement | null>(null);
  const resultLayerRef = useRef<HTMLDivElement | null>(null);

  const gameStateRef = useRef<GameState>('TITLE');
  const countdownTimersRef = useRef<number[]>([]);
  const hangarReturnTimersRef = useRef<number[]>([]);
  const hangarReturnRafsRef = useRef<number[]>([]);
  const isReturningToTitleRef = useRef(false);
  const swapLockToastTimerRef = useRef<number | null>(null);
  const tabOverlayOpenRef = useRef(false);
  const hoverInspectorRef = useRef<LoadoutHoverInspector | null>(null);
  const deathOverlayRef = useRef<DeathRespawnOverlay | null>(null);
  const waveBannerOverlayRef = useRef<WaveBannerOverlay | null>(null);

  // [Phase 56 Requirement 2, 3 & 4] Reactive Language State synchronized with `currentLang` and `updateAllUITexts()`
  const [lang, setLang] = useState<LanguageCode>(currentLang);
  const { isInstallable: isPwaInstallable, promptInstall: handleInstallPwa } =
    usePwaInstall();
  const [uiGameState, setUiGameState] = useState<GameState>('TITLE');
  // [Phase 87 Requirement 2] In-Game TAB Tactical Status Overlay toggle state
  const [isTabOverlayOpen, setIsTabOverlayOpen] = useState(false);
  // [Phase 61 Requirement 1 & 2] Loadout Tab State ('frame' vs 'weapons')
  const [loadoutTab, setLoadoutTab] = useState<'frame' | 'weapons'>('frame');
  const [swapLockNotice, setSwapLockNotice] = useState(false);
  const [isLoadingFadingOut, setIsLoadingFadingOut] = useState(false);
  // [Phase 79 Requirement 1] Dedicated Hangar Return Transition Overlay phase & run key
  const [hangarReturnPhase, setHangarReturnPhase] = useState<
    'hidden' | 'fading_in' | 'active' | 'fading_out'
  >('hidden');
  const [hangarReturnRunId, setHangarReturnRunId] = useState(0);
  const [countdownStepKey, setCountdownStepKey] = useState<
    'countdown_3' | 'countdown_2' | 'countdown_1' | 'countdown_start'
  >('countdown_3');
  const [countdownAnimKey, setCountdownAnimKey] = useState(0);
  const [showStartBanner, setShowStartBanner] = useState(false);

  const [telemetry, setTelemetry] = useState<EngineTelemetry>({
    gameState: 'TITLE',
    majorCategory: 'pvp',
    pvpSubMode: 'tdm',
    pveSubMode: 'solo',
    playerFaction: 'corporate',
    enemyFaction: 'mercenary',
    humanPlayersCount: 1,
    redHumanPlayersCount: 0,
    requiredBlueBots: DEFAULT_MAX_TEAM_PLAYERS - 1,
    requiredRedBots: DEFAULT_MAX_TEAM_PLAYERS,
    mapType: 'urban',
    gameMode: 'tdm',
    cursorWorldX: 0.0,
    cursorWorldZ: 7.0,
    mechX: 0.0,
    mechZ: 0.0,
    mechHp: 1500,
    mechMaxHp: 1500,
    thrusterGauge: 200,
    maxThruster: 200,
    thrusterOverheated: false,
    isThrusting: false,
    speed: 0.0,
    mainFrameType: 'balanced',
    camoId: 'desertTan',
    leftWeapon: INITIAL_LEFT_TELEMETRY,
    rightWeapon: INITIAL_RIGHT_TELEMETRY,
    leftTriggerActive: false,
    rightTriggerActive: false,
    activeBullets: 0,
    pooledBulletsAvailable: BULLET_POOL_INITIAL_SIZE,
    activeParticles: 0,
    activeEnemies: 0,
    alliedBotCount: 0,
    enemyBotCount: 0,
    burningEnemies: 0,
    enemiesDestroyed: 0,
    currentWave: 1,
    maxWaveSurvived: 1,
    waveState: 'WAVE_PLAYING',
    survivalPhase: 'WAVE_PLAYING',
    survivalDifficulty: 'normal',
    survivalLives: 3,
    survivalMaxLives: 3,
    waveIntermissionTimer: 0,
    respawnWaitTimer: 0,
    isRespawnWaiting: false,
    isTdmRespawnReady: false,
    isPlayerInvincible: false,
    playerInvincibilityTimer: 0,
    tdmTeamSize: DEFAULT_MAX_TEAM_PLAYERS,
    tdmTimeRemaining: 600,
    tdmTargetScore: 40,
    tdmWinner: null,
    canSwapParts: false,
    waveRemainingEnemies: 6,
    waveTotalQuota: 6,
    blueTeamScore: 0,
    redTeamScore: 0,
    blueAliveCount: DEFAULT_MAX_TEAM_PLAYERS,
    redAliveCount: DEFAULT_MAX_TEAM_PLAYERS,
    dominationZones: [],
    isDominationLockdown: false,
    dominationLockdownBannerTimer: 0,
    assault: null,
    isBossArena: false,
    isBossZoneTransitioning: false,
    bossActive: false,
    bossCallsign: 'ANNIHILATOR',
    bossHp: 0,
    bossMaxHp: 0,
    bossAlertBannerType: null,
    bossClearTimeSec: 0,
    bossStagingPhase: 'NONE',
    bossWarningTimer: 0,
    bossPrepTimer: 0,
    bossPrepReadyCount: 0,
    bossPrepTotalPlayers: 1,
    isPlayerBossPrepReady: false,
    bossIntroElapsed: 0,
    bossIntroBannerVisible: false,
    obstacleCount: 30,
    frustumSize: SCENE_CONFIG.camera.frustumSize,
    fps: 60,
    killFeed: [],
    combatStats: [],
    bossDefeated: false,
    playerCallsign: 'Ally YOU',
    lastKillerCallsign: '',
    lastKillerWeaponId: null,
  });

  // [Phase 56 Requirement 4] Subscribe React UI tree to `updateAllUITexts()`
  useEffect(() => {
    const unsubscribe = subscribeUITextRefresh((nextLang) => {
      setLang(nextLang);
    });
    return unsubscribe;
  }, []);

  /**
   * [Phase 56 Requirement 3 & 4] Language Toggle Handler (`ko` <-> `en`)
   */
  const handleToggleLanguage = useCallback(() => {
    toggleLanguage();
  }, []);

  const clearCountdownTimers = useCallback(() => {
    countdownTimersRef.current.forEach((id) => window.clearTimeout(id));
    countdownTimersRef.current = [];
  }, []);

  const clearHangarReturnTimers = useCallback(() => {
    hangarReturnTimersRef.current.forEach((id) => window.clearTimeout(id));
    hangarReturnTimersRef.current = [];
    hangarReturnRafsRef.current.forEach((id) => window.cancelAnimationFrame(id));
    hangarReturnRafsRef.current = [];
  }, []);

  const triggerSwapLockFeedback = useCallback(() => {
    setSwapLockNotice(true);
    if (swapLockToastTimerRef.current !== null) {
      window.clearTimeout(swapLockToastTimerRef.current);
    }
    swapLockToastTimerRef.current = window.setTimeout(() => {
      setSwapLockNotice(false);
    }, 2200);
  }, []);

  const setTabOverlay = useCallback((open: boolean) => {
    tabOverlayOpenRef.current = open;
    setIsTabOverlayOpen(open);
    engineRef.current?.setTabOverlayOpen(open);
  }, []);

  /**
   * [Phase 54 Requirement 1] Centralized 8-State UI & Cursor Manager (`setUIState(nextState)`)
   */
  const setUIState = useCallback(
    (nextState: GameState) => {
      if (nextState !== 'PLAYING' && tabOverlayOpenRef.current) {
        setTabOverlay(false);
      }

      if (
        nextState !== 'COUNTDOWN' &&
        nextState !== 'LOADING' &&
        nextState !== 'PLAYING'
      ) {
        clearCountdownTimers();
        setShowStartBanner(false);
      }

      if (nextState !== 'PRE_MATCH' && nextState !== 'SWAP_MENU') {
        hoverInspectorRef.current?.hideImmediate();
      }

      if (nextState !== 'PLAYING' && nextState !== 'SWAP_MENU') {
        deathOverlayRef.current?.resetImmediate();
        waveBannerOverlayRef.current?.resetImmediate();
      }

      gameStateRef.current = nextState;
      setUiGameState(nextState);

      const isPlaying = nextState === 'PLAYING';
      document.body.style.cursor = isPlaying ? 'none' : 'default';
      if (canvasMountRef.current) {
        canvasMountRef.current.style.cursor = isPlaying ? 'none' : 'default';
      }

      if (titleLayerRef.current) {
        titleLayerRef.current.style.display =
          nextState === 'TITLE' ? 'flex' : 'none';
      }
      if (categorySelectLayerRef.current) {
        categorySelectLayerRef.current.style.display =
          nextState === 'CATEGORY_SELECT' ? 'flex' : 'none';
      }
      if (modeSelectLayerRef.current) {
        modeSelectLayerRef.current.style.display =
          nextState === 'MODE_SELECT' ? 'flex' : 'none';
      }
      if (loadingLayerRef.current) {
        loadingLayerRef.current.style.display =
          nextState === 'LOADING' ? 'flex' : 'none';
      }
      if (factionSelectLayerRef.current) {
        factionSelectLayerRef.current.style.display =
          nextState === 'FACTION_SELECT' ? 'flex' : 'none';
      }
      if (preMatchLayerRef.current) {
        preMatchLayerRef.current.style.display =
          nextState === 'PRE_MATCH' ? 'flex' : 'none';
      }
      if (countdownLayerRef.current) {
        countdownLayerRef.current.style.display =
          nextState === 'COUNTDOWN' ? 'flex' : 'none';
      }
      if (playingHeaderRef.current) {
        playingHeaderRef.current.style.display =
          nextState === 'PLAYING' ? 'flex' : 'none';
      }
      if (swapMenuLayerRef.current) {
        swapMenuLayerRef.current.style.display =
          nextState === 'SWAP_MENU' ? 'flex' : 'none';
      }
      if (pausedLayerRef.current) {
        pausedLayerRef.current.style.display =
          nextState === 'PAUSED' ? 'flex' : 'none';
      }
      if (resultLayerRef.current) {
        resultLayerRef.current.style.display =
          nextState === 'RESULT' ? 'flex' : 'none';
      }

      engineRef.current?.setGameState(nextState);
    },
    [clearCountdownTimers, setTabOverlay]
  );

  /**
   * [Phase 79 Requirements 1, 2 & 3] Return to Main Title (`TITLE`) through a dedicated
   * Hangar Return Loading Overlay: fades in (0.25s) -> executes full `cleanupBattleScene()`
   * while obscured -> holds cleanly (~0.55s) -> fades out (0.3s) onto the obstacle-free Title Showcase.
   */
  const handleReturnToTitle = useCallback(() => {
    if (isReturningToTitleRef.current) return;
    isReturningToTitleRef.current = true;

    clearCountdownTimers();
    clearHangarReturnTimers();
    setShowStartBanner(false);
    setSwapLockNotice(false);
    setIsLoadingFadingOut(false);

    // 1. Mount full-screen dark transition overlay at opacity-0 and fade in smoothly (~0.25s)
    setHangarReturnRunId((prev) => prev + 1);
    setHangarReturnPhase('fading_in');

    const rafId = window.requestAnimationFrame(() => {
      const rafId2 = window.requestAnimationFrame(() => {
        setHangarReturnPhase('active');
      });
      hangarReturnRafsRef.current.push(rafId2);
    });
    hangarReturnRafsRef.current.push(rafId);

    // 2. Once screen is fully covered (~260ms), execute full battle scene cleanup & switch to TITLE
    const tCleanup = window.setTimeout(() => {
      engineRef.current?.cleanupBattleScene();
      setUIState('TITLE');
    }, 260);

    // 3. Hold cleanly (~560ms post-cleanup) before fading out the loading overlay
    const tFadeOut = window.setTimeout(() => {
      setHangarReturnPhase('fading_out');
    }, 820);

    // 4. Unmount overlay cleanly after 0.3s fade-out finishes
    const tHide = window.setTimeout(() => {
      setHangarReturnPhase('hidden');
      isReturningToTitleRef.current = false;
    }, 1140);

    hangarReturnTimersRef.current.push(tCleanup, tFadeOut, tHide);
  }, [clearCountdownTimers, clearHangarReturnTimers, setUIState]);

  /**
   * Return to State 3 (`MODE_SELECT`) with full battlefield scene cleanup.
   */
  const handleReturnToModeSelect = useCallback(() => {
    clearCountdownTimers();
    setShowStartBanner(false);
    setSwapLockNotice(false);
    setIsLoadingFadingOut(false);
    engineRef.current?.cleanupBattleScene();
    setUIState('MODE_SELECT');
  }, [clearCountdownTimers, setUIState]);

  /**
   * [Phase 54 Requirement 1] Select Major Category in State 2 (`CATEGORY_SELECT`) and advance to State 3 (`MODE_SELECT`).
   */
  const handleSelectMajorCategory = useCallback(
    (category: 'pvp' | 'pve') => {
      engineRef.current?.setMajorCategory(category);
      setUIState('MODE_SELECT');
    },
    [setUIState]
  );

  /**
   * [Phase 59 Requirement 2 & 3] Select Faction in State 5 (`FACTION_SELECT`) and advance to State 6 (`PRE_MATCH`).
   */
  const handleSelectFaction = useCallback(
    (faction: FactionId) => {
      engineRef.current?.setPlayerFaction(faction);
      setUIState('PRE_MATCH');
    },
    [setUIState]
  );

  /**
   * [Phase 59 Requirement 2] Transition from State 3 (`MODE_SELECT`) -> State 4 (`LOADING`)
   * -> State 5 (`FACTION_SELECT` if PVP) OR skip directly to State 6 (`PRE_MATCH` if PVE)
   */
  const handleDeployToLoading = useCallback(() => {
    clearCountdownTimers();
    setShowStartBanner(false);
    setIsLoadingFadingOut(false);
    setUIState('LOADING');

    const runAsyncBattlefieldSetup = async () => {
      // 1. Mount Loading Screen UI and start radar spinner
      await new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, 180);
        countdownTimersRef.current.push(id);
      });

      // 2. Procedurally generate dynamic obstacles & place player mech at spawn point (no enemies/bots yet)
      engineRef.current?.preparePreMatchField();

      // 3. Hold Loading Screen (~1.4s) so total visible duration is ~1.6s before 0.4s fade-out
      await new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, 1400);
        countdownTimersRef.current.push(id);
      });

      // 4. Smoothly fade out Loading Screen (`opacity-0`) and enter FACTION_SELECT (PVP) or PRE_MATCH (PVE)
      setIsLoadingFadingOut(true);
      await new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, 420);
        countdownTimersRef.current.push(id);
      });

      setIsLoadingFadingOut(false);
      const isPvp = engineRef.current?.getMajorCategory() === 'pvp';
      setUIState(isPvp ? 'FACTION_SELECT' : 'PRE_MATCH');
    };

    void runAsyncBattlefieldSetup();
  }, [clearCountdownTimers, setUIState]);

  /**
   * [Phase 90 Requirement 4 & 5] Shared `3 -> 2 -> 1 -> 작전 개시 / ENGAGE` countdown runner.
   */
  const runMatchStartCountdownTimers = useCallback(() => {
    clearCountdownTimers();
    setShowStartBanner(false);
    setCountdownStepKey('countdown_3');
    setCountdownAnimKey((k) => k + 1);
    setUIState('COUNTDOWN');

    const t1 = window.setTimeout(() => {
      setCountdownStepKey('countdown_2');
      setCountdownAnimKey((k) => k + 1);
    }, 1000);

    const t2 = window.setTimeout(() => {
      setCountdownStepKey('countdown_1');
      setCountdownAnimKey((k) => k + 1);
    }, 2000);

    const t3 = window.setTimeout(() => {
      setCountdownStepKey('countdown_start');
      setCountdownAnimKey((k) => k + 1);
      setShowStartBanner(true);

      // Unlock player controls, AI combat, and match timers simultaneously at '작전 개시 / ENGAGE'!
      engineRef.current?.engageMatchCombat();
      setUIState('PLAYING');

      const tHideStart = window.setTimeout(() => {
        setShowStartBanner(false);
      }, 750);
      countdownTimersRef.current.push(tHideStart);
    }, 3000);

    countdownTimersRef.current.push(t1, t2, t3);
  }, [clearCountdownTimers, setUIState]);

  /**
   * [Phase 90 Requirement 4 & 5] Runs immediately after the Boss Intro completes (or is skipped):
   * - Boss Battle Mode: Moves camera to South safe zone & deploys Player Mech via Phase 85 drop-in during 3-2-1 countdown.
   * - Survival Wave 10: Locks player facing North toward ANNIHILATOR for 3-2-1 countdown into final battle.
   */
  const handlePostBossIntroCountdown = useCallback(
    (origin: 'survival_wave10' | 'boss_battle') => {
      engineRef.current?.beginPostBossIntroCountdown(origin);
      runMatchStartCountdownTimers();
    },
    [runMatchStartCountdownTimers]
  );

  /**
   * [Phase 85 & Phase 90 Requirement 5] Transition from State 6 (`PRE_MATCH`) -> Boss Intro (Boss Battle) or `COUNTDOWN` -> `PLAYING`.
   */
  const handleReadyStartCountdown = useCallback(() => {
    clearCountdownTimers();
    setShowStartBanner(false);
    if (engineRef.current?.shouldPlayBossIntroBeforeCountdown()) {
      engineRef.current.beginBossIntroSequence('boss_battle');
      return;
    }
    if (engineRef.current?.shouldUseAssaultIntroSequence()) {
      engineRef.current.beginAssaultIntroSequence();
      setUIState('COUNTDOWN');
      return;
    }
    engineRef.current?.beginMatchCountdown();
    runMatchStartCountdownTimers();
  }, [clearCountdownTimers, runMatchStartCountdownTimers, setUIState]);

  /**
   * [Phase 87 Requirement 3] Immediate Redeploy from Result Screen with identical mode/map/faction
   * through the Phase 85 full battlefield rebuild + 3-2-1 orbital drop-in countdown (or Boss Intro in Boss Battle).
   */
  const handleRedeploy = useCallback(() => {
    clearCountdownTimers();
    setTabOverlay(false);
    setShowStartBanner(false);
    setSwapLockNotice(false);
    setIsLoadingFadingOut(false);
    engineRef.current?.preparePreMatchField();
    handleReadyStartCountdown();
  }, [clearCountdownTimers, handleReadyStartCountdown, setTabOverlay]);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new GameEngine(
      mount,
      (data) => {
        setTelemetry(data);
      },
      (engineNextState) => {
        const prevState = gameStateRef.current;
        setUIState(engineNextState);
        if (
          engineNextState === 'PLAYING' &&
          (prevState === 'COUNTDOWN' || prevState === 'SWAP_MENU') &&
          engine.shouldUseAssaultIntroSequence()
        ) {
          clearCountdownTimers();
          setCountdownAnimKey((k) => k + 1);
          setShowStartBanner(true);
          const tHideStart = window.setTimeout(() => {
            setShowStartBanner(false);
          }, 750);
          countdownTimersRef.current.push(tHideStart);
        }
      },
      (origin) => {
        handlePostBossIntroCountdown(origin);
      }
    );
    engineRef.current = engine;
    const unregisterOverlayCleanup = engine.registerBattleCleanupHook(() => {
      deathOverlayRef.current?.resetImmediate();
      waveBannerOverlayRef.current?.resetImmediate();
    });
    setUIState('TITLE');

    const handleKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      const current = gameStateRef.current;
      if (isReturningToTitleRef.current) {
        return;
      }

      // [Phase 90 Requirement 3] SPACE skips Boss Intro sequence immediately
      if (current === 'BOSS_INTRO') {
        if (code === 'Space') {
          e.preventDefault();
          engine.skipBossIntroCutscene();
        }
        return;
      }

      // [Phase 100-B2] During Assault 4.5s Tactical Intro:
      // - SPACE immediately transitions to cockpit view while countdown continues fairly.
      // - B opens pre-launch loadout swap menu (SWAP_MENU) without breaking match fairness.
      if (current === 'COUNTDOWN' && engine.isCustomIntroActive()) {
        if (code === 'Space') {
          e.preventDefault();
          engine.skipCustomIntroCamera();
          return;
        }
        if (code === 'KeyB') {
          e.preventDefault();
          if (engine.canOpenSwapMenu()) {
            setUIState('SWAP_MENU');
          } else {
            triggerSwapLockFeedback();
          }
          return;
        }
        return;
      }

      // Block browser page reload on F5 and skip 60s WAVE_CLEAR_WAIT / RESPAWN_WAIT / BOSS_STAGING_PREP timer
      if (e.key === 'F5' || code === 'F5') {
        e.preventDefault();
        e.stopPropagation();
        if (current === 'PLAYING' || current === 'SWAP_MENU') {
          const skipped = engine.skipWaitTimer();
          if (skipped && current === 'SWAP_MENU' && gameStateRef.current === 'SWAP_MENU') {
            setUIState('PLAYING');
          }
        }
        return;
      }

      // SPACE Key triggers TDM Respawn once the 5-second countdown completes
      if (code === 'Space' && (current === 'PLAYING' || current === 'SWAP_MENU')) {
        const respawned = engine.triggerTdmRespawnIfReady();
        if (respawned) {
          e.preventDefault();
          if (current === 'SWAP_MENU') {
            setUIState('PLAYING');
          }
          return;
        }
      }

      // 'R' Key Manual Reload during PLAYING
      if (code === 'KeyR' && current === 'PLAYING') {
        e.preventDefault();
        engine.triggerManualReload();
        return;
      }

      // 'B' Key toggles Runtime Weapon/MainFrame Swap Overlay (SWAP_MENU)
      if (code === 'KeyB') {
        if (current === 'PLAYING') {
          e.preventDefault();
          if (!engine.canOpenSwapMenu()) {
            triggerSwapLockFeedback();
            return;
          }
          setUIState('SWAP_MENU');
          return;
        }
        if (current === 'SWAP_MENU') {
          e.preventDefault();
          setUIState(engine.isCustomIntroActive() ? 'COUNTDOWN' : 'PLAYING');
          return;
        }
      }

      // [Phase 87 Requirement 2] 'TAB' Key toggles In-Game Tactical Status Overlay (non-blocking)
      if (code === 'Tab' || e.key === 'Tab') {
        if (current === 'PLAYING') {
          e.preventDefault();
          setTabOverlay(!tabOverlayOpenRef.current);
          return;
        }
      }

      // 'ESC' Key closes TAB Overlay first, or toggles PAUSED Menu / closes SWAP_MENU back to PLAYING
      if (code === 'Escape') {
        if (current === 'PLAYING') {
          e.preventDefault();
          if (tabOverlayOpenRef.current) {
            setTabOverlay(false);
            return;
          }
          setUIState('PAUSED');
          return;
        }
        if (current === 'SWAP_MENU') {
          e.preventDefault();
          setUIState(engine.isCustomIntroActive() ? 'COUNTDOWN' : 'PLAYING');
          return;
        }
        if (current === 'PAUSED') {
          e.preventDefault();
          setUIState('PLAYING');
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });

    return () => {
      clearCountdownTimers();
      clearHangarReturnTimers();
      if (swapLockToastTimerRef.current !== null) {
        window.clearTimeout(swapLockToastTimerRef.current);
      }
      document.body.style.cursor = 'default';
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      unregisterOverlayCleanup();
      engine.dispose();
      engineRef.current = null;
    };
  }, [
    clearCountdownTimers,
    clearHangarReturnTimers,
    handlePostBossIntroCountdown,
    setTabOverlay,
    setUIState,
    triggerSwapLockFeedback,
  ]);

  const currentFrameSpec = MAIN_FRAMES_CONFIG[telemetry.mainFrameType];
  const currentMapPreset = MAP_PRESETS[telemetry.mapType];
  const currentMapShortName = t(`map_${telemetry.mapType}`);
  const currentFrameLocalizedName = t(`frame_${telemetry.mainFrameType}_full`);
  const currentCamoLocalizedName = t(`camo_${telemetry.camoId}`);
  const isMercenaryTheme =
    telemetry.majorCategory === 'pvp' && telemetry.playerFaction === 'mercenary';
  const activePlayerFaction: FactionId = isMercenaryTheme
    ? 'mercenary'
    : 'corporate';
  const activeThemeClass = isMercenaryTheme
    ? 'theme-mercenary'
    : 'theme-corporate';

  // Single shared mini WebGL hover inspector lifecycle (1 renderer instance max, full dispose on unmount)
  useEffect(() => {
    const inspector = new LoadoutHoverInspector();
    hoverInspectorRef.current = inspector;
    const handleResize = () => inspector.hideImmediate();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      inspector.dispose();
      hoverInspectorRef.current = null;
    };
  }, []);

  // Quarter-View Death/Respawn Ultra-Slim Overlay & Borderless Wing Wave Banner lifecycle
  useEffect(() => {
    const deathOverlay = new DeathRespawnOverlay({
      onOpenSwapMenu: () => {
        if (engineRef.current?.canOpenSwapMenu()) {
          setUIState('SWAP_MENU');
        } else {
          triggerSwapLockFeedback();
        }
      },
      onTriggerTdmRespawn: () => {
        engineRef.current?.triggerTdmRespawnIfReady();
      },
      onSkipSurvivalRespawn: () => {
        engineRef.current?.skipWaitTimer();
      },
    });
    const waveBanner = new WaveBannerOverlay({
      onSkipIntermission: () => {
        engineRef.current?.skipWaitTimer();
      },
      onOpenSwapMenu: () => {
        if (engineRef.current?.canOpenSwapMenu()) {
          setUIState('SWAP_MENU');
        } else {
          triggerSwapLockFeedback();
        }
      },
      onToggleBossPrepReady: () => {
        engineRef.current?.togglePlayerBossPrepReady();
      },
    });
    deathOverlayRef.current = deathOverlay;
    waveBannerOverlayRef.current = waveBanner;

    return () => {
      deathOverlay.dispose();
      waveBanner.dispose();
      deathOverlayRef.current = null;
      waveBannerOverlayRef.current = null;
    };
  }, [setUIState, triggerSwapLockFeedback]);

  // Refresh Death & Wave Banner overlay texts immediately when language switches
  useEffect(() => {
    deathOverlayRef.current?.refreshTexts();
    waveBannerOverlayRef.current?.refreshTexts();
  }, [lang]);

  // Sync Quarter-View Death/Respawn Overlay & PVE Borderless Wing Banner with live telemetry
  useEffect(() => {
    const inCombatUi = uiGameState === 'PLAYING' || uiGameState === 'SWAP_MENU';
    const isSwapMenuOpen = uiGameState === 'SWAP_MENU';
    const isSurvival = telemetry.gameMode === 'survival';
    const isDeathActive =
      inCombatUi &&
      (telemetry.isRespawnWaiting ||
        (isSurvival && telemetry.survivalPhase === 'RESPAWN_WAIT'));

    deathOverlayRef.current?.sync({
      active: isDeathActive,
      isSwapMenuOpen,
      mode: isSurvival ? 'survival' : 'pvp',
      respawnTimerSec: telemetry.respawnWaitTimer,
      respawnTotalSec: isSurvival
        ? SURVIVAL_RESPAWN_WAIT_SEC
        : PVP_RESPAWN_WAIT_SEC,
      isTdmRespawnReady: telemetry.isTdmRespawnReady,
      survivalLives: telemetry.survivalLives,
      survivalMaxLives: telemetry.survivalMaxLives,
      killerCallsign: telemetry.lastKillerCallsign,
      killerWeaponId: telemetry.lastKillerWeaponId,
      canSwapParts: telemetry.canSwapParts,
    });

    waveBannerOverlayRef.current?.sync({
      inBattle: inCombatUi,
      isSwapMenuOpen,
      isSurvivalMode: isSurvival,
      currentWave: telemetry.currentWave,
      survivalPhase: telemetry.survivalPhase,
      waveIntermissionTimer: telemetry.waveIntermissionTimer,
      bossStagingPhase: telemetry.bossStagingPhase,
      bossPrepTimer: telemetry.bossPrepTimer,
      bossPrepReadyCount: telemetry.bossPrepReadyCount,
      bossPrepTotalPlayers: telemetry.bossPrepTotalPlayers,
      isPlayerBossPrepReady: telemetry.isPlayerBossPrepReady,
      bossAlertBannerType: telemetry.bossAlertBannerType,
      canSwapParts: telemetry.canSwapParts,
    });
  }, [telemetry, uiGameState]);

  // Immediately hide inspector & pause 3D turntable loop on tab switch or when leaving Hangar / Field Armory
  useEffect(() => {
    hoverInspectorRef.current?.hideImmediate();
  }, [uiGameState, loadoutTab]);

  // Live-sync diff baseline & camo/faction if player clicks a slot while hovering
  useEffect(() => {
    hoverInspectorRef.current?.syncLiveLoadoutState({
      leftWeapon: telemetry.leftWeapon.id,
      rightWeapon: telemetry.rightWeapon.id,
      mainFrame: telemetry.mainFrameType,
      camoId: telemetry.camoId,
      faction: activePlayerFaction,
    });
  }, [
    telemetry.leftWeapon.id,
    telemetry.rightWeapon.id,
    telemetry.mainFrameType,
    telemetry.camoId,
    activePlayerFaction,
  ]);

  // Refresh localized inspector copy when language toggles
  useEffect(() => {
    hoverInspectorRef.current?.refreshLocalization();
  }, [lang]);

  const handleWeaponCardEnter = useCallback(
    (side: 'left' | 'right', weaponType: WeaponType, el: HTMLElement) => {
      hoverInspectorRef.current?.show({
        kind: 'weapon',
        side,
        weaponType,
        equippedWeaponType:
          side === 'left'
            ? telemetry.leftWeapon.id
            : telemetry.rightWeapon.id,
        faction: activePlayerFaction,
        anchorRect: el.getBoundingClientRect(),
        placement: side === 'left' ? 'right' : 'left',
      });
    },
    [telemetry.leftWeapon.id, telemetry.rightWeapon.id, activePlayerFaction]
  );

  const handleFrameCardEnter = useCallback(
    (frameType: MainFrameType, el: HTMLElement) => {
      hoverInspectorRef.current?.show({
        kind: 'frame',
        frameType,
        equippedFrameType: telemetry.mainFrameType,
        faction: activePlayerFaction,
        camoId: telemetry.camoId,
        anchorRect: el.getBoundingClientRect(),
        placement: 'top',
      });
    },
    [telemetry.mainFrameType, telemetry.camoId, activePlayerFaction]
  );

  const handleLoadoutCardLeave = useCallback(() => {
    hoverInspectorRef.current?.hide();
  }, []);

  return (
    <div
      data-lang={lang}
      data-faction={telemetry.playerFaction}
      className={`${activeThemeClass} relative w-screen h-screen overflow-hidden bg-[#0b0f17] select-none`}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 1. Continuous 60fps WebGL Canvas + Imperative CombatHudOverlay */}
      <div
        ref={canvasMountRef}
        className={`relative w-full h-full ${
          uiGameState === 'PLAYING' ? 'cursor-none' : 'cursor-default'
        }`}
      />

      {/* =====================================================================
          [STATE 01] MAIN TITLE SCREEN ('TITLE' — ONLY [Logo], [START Button], & [Language Toggle])
         ===================================================================== */}
      <div
        ref={titleLayerRef}
        style={{ display: 'flex' }}
        className="fixed inset-0 z-20 flex flex-col items-center justify-between py-[8vh] px-4 bg-gradient-to-b from-[#05080f]/88 via-[#05080f]/20 to-[#05080f]/92 pointer-events-auto"
      >
        {/* 1. Top-Right Utility Controls ([ 앱 설치 (HTTPS PWA 가능 시) ] & [ 🌐 한국어 / EN ]) */}
        <div className="fixed top-4 right-5 z-30 flex items-center gap-2">
          {isPwaInstallable && (
            <button
              type="button"
              onClick={() => {
                void handleInstallPwa();
              }}
              className="hud-clip-cyber-card flex items-center gap-2 px-4 py-2 bg-black/90 hover:bg-slate-900 border-2 border-sky-400/90 hover:border-cyan-300 text-sky-200 hover:text-white font-mono-tabular text-[clamp(0.72rem,0.86vw,0.92rem)] font-extrabold tracking-wider shadow-[0_0_20px_rgba(14,165,233,0.42)] transition-all active:scale-95 cursor-pointer"
            >
              <Download className="w-4 h-4 text-sky-400" />
              <span>[ {t('pwa_install_btn')} ]</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleLanguage}
            className="hud-clip-cyber-card flex items-center gap-2 px-4 py-2 bg-black/90 hover:bg-slate-900 border-2 border-cyan-400/85 hover:border-amber-400 text-white font-mono-tabular text-[clamp(0.72rem,0.86vw,0.92rem)] font-extrabold tracking-wider shadow-[0_0_20px_rgba(34,211,238,0.4)] transition-all active:scale-95 cursor-pointer"
          >
            <Globe className="w-4 h-4 text-cyan-400" />
            <span>[ {t('lang_toggle_btn')} ]</span>
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/60 text-cyan-300 text-[clamp(0.62rem,0.72vw,0.78rem)]">
              {t('lang_current_badge')}
            </span>
          </button>
        </div>

        {/* 2. Grand Game Title Logo ONLY (No sub-badges or subtitles) */}
        <h1 className="font-display text-[clamp(3.0rem,5.6vw,5.8rem)] font-extrabold tracking-[0.18em] text-slate-100 hud-glow-cyan leading-none mt-[2vh]">
          {t('title_main_logo')}
        </h1>

        {/* 3. Bottom [START] Button ONLY (No bottom hint text) */}
        <button
          type="button"
          onClick={() => setUIState('CATEGORY_SELECT')}
          className="hud-clip-cyber-card group relative flex items-center gap-3 px-14 py-4 mb-[2vh] bg-amber-500 hover:bg-amber-400 text-slate-950 font-display text-[clamp(1.05rem,1.35vw,1.4rem)] font-extrabold tracking-[0.22em] shadow-[0_0_32px_rgba(245,158,11,0.6)] transition-transform active:scale-95 cursor-pointer"
        >
          <Play className="w-5 h-5 fill-current" />
          <span>{t('ui_start_game')}</span>
        </button>
      </div>

      {/* =====================================================================
          [STATE 2] MAJOR CATEGORY SELECTION ('CATEGORY_SELECT' — 50:50 Split Screen: PVP vs PVE)
         ===================================================================== */}
      <div
        ref={categorySelectLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-20 flex flex-col items-center justify-between py-[4vh] px-4 bg-gradient-to-b from-[#060a12]/92 via-[#060a12]/55 to-[#060a12]/94 pointer-events-auto"
      >
        {/* Top Header */}
        <div className="w-full max-w-[980px] flex items-center justify-between bg-black/90 border border-cyan-500/55 px-4 py-2 rounded shadow-[0_6px_22px_rgba(0,0,0,0.85)]">
          <div className="flex items-center gap-2.5">
            <span className="text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-extrabold text-cyan-400 tracking-[0.18em]">
              {t('cat_state_badge')}
            </span>
            <span className="text-slate-600">|</span>
            <h2 className="font-display text-[clamp(0.88rem,1.08vw,1.18rem)] font-extrabold tracking-wider text-white">
              {t('cat_header_title')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleLanguage}
              className="px-2.5 py-1 text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold text-cyan-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-cyan-500/50 rounded cursor-pointer"
            >
              [ {t('lang_toggle_btn')} ]
            </button>
            <button
              type="button"
              onClick={handleReturnToTitle}
              className="px-3 py-1 text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-bold text-slate-200 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-600 rounded cursor-pointer"
            >
              {t('ui_return_to_title_short')}
            </button>
          </div>
        </div>

        {/* 50:50 Split Division Cards: PVP (Left) vs PVE (Right) */}
        <div className="w-full max-w-[960px] grid grid-cols-1 md:grid-cols-2 gap-6 my-auto">
          {/* LEFT HALF: PVP */}
          <button
            type="button"
            onClick={() => handleSelectMajorCategory('pvp')}
            className="hud-clip-cyber-card group text-left bg-gradient-to-b from-[#081526]/95 to-[#050b14]/95 hover:from-[#0c213b]/95 hover:to-[#081322]/95 border-2 border-sky-400/80 hover:border-sky-300 p-6 shadow-[0_10px_34px_rgba(0,0,0,0.92)] transition-all cursor-pointer flex flex-col justify-between min-h-[290px]"
          >
            <div className="flex items-center justify-between pb-3 border-b border-sky-500/30 w-full">
              <div className="flex items-center gap-2">
                <Swords className="w-5 h-5 text-sky-400" />
                <span className="font-mono-tabular text-[clamp(0.68rem,0.8vw,0.86rem)] font-extrabold text-sky-400 tracking-[0.2em]">
                  {t('cat_pvp_div_badge')}
                </span>
              </div>
              <span className="text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-extrabold text-amber-400">
                {t('faction_corp_vs_merc')}
              </span>
            </div>

            <div className="my-auto py-4 flex flex-col items-center justify-center text-center gap-4 w-full">
              <h3 className="font-display text-[clamp(1.65rem,2.4vw,2.4rem)] font-extrabold tracking-wider text-white group-hover:text-sky-300 transition-colors">
                {t('cat_pvp_title')}
              </h3>

              <div className="w-full grid grid-cols-2 gap-2.5 font-mono-tabular text-center">
                <div className="bg-black/70 border border-sky-500/40 rounded px-3 py-2.5">
                  <div className="text-[clamp(0.58rem,0.68vw,0.74rem)] text-sky-400 font-extrabold">
                    {t('cat_pvp_allied_label')}
                  </div>
                  <div className="text-[clamp(0.72rem,0.84vw,0.9rem)] text-white font-bold mt-0.5">
                    {t('faction_corporate')}
                  </div>
                </div>
                <div className="bg-black/70 border border-rose-500/40 rounded px-3 py-2.5">
                  <div className="text-[clamp(0.58rem,0.68vw,0.74rem)] text-rose-400 font-extrabold">
                    {t('cat_pvp_hostile_label')}
                  </div>
                  <div className="text-[clamp(0.72rem,0.84vw,0.9rem)] text-white font-bold mt-0.5">
                    {t('faction_mercenary')}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-between w-full">
              <span className="text-[clamp(0.64rem,0.74vw,0.82rem)] font-mono-tabular text-slate-300">
                {t('cat_pvp_supported_modes')}
              </span>
              <span className="font-display text-[clamp(0.78rem,0.92vw,1.0rem)] font-extrabold text-sky-300 group-hover:translate-x-1 transition-transform">
                {t('cat_pvp_select_cta')}
              </span>
            </div>
          </button>

          {/* RIGHT HALF: PVE */}
          <button
            type="button"
            onClick={() => handleSelectMajorCategory('pve')}
            className="hud-clip-cyber-card group text-left bg-gradient-to-b from-[#1f1209]/95 to-[#0e0805]/95 hover:from-[#2c190c]/95 hover:to-[#160c07]/95 border-2 border-amber-500/80 hover:border-amber-300 p-6 shadow-[0_10px_34px_rgba(0,0,0,0.92)] transition-all cursor-pointer flex flex-col justify-between min-h-[290px]"
          >
            <div className="flex items-center justify-between pb-3 border-b border-amber-500/30 w-full">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-amber-400" />
                <span className="font-mono-tabular text-[clamp(0.68rem,0.8vw,0.86rem)] font-extrabold text-amber-400 tracking-[0.2em]">
                  {t('cat_pve_div_badge')}
                </span>
              </div>
              <span className="text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-extrabold text-emerald-400">
                {t('cat_pve_session_value')}
              </span>
            </div>

            <div className="my-auto py-4 flex flex-col items-center justify-center text-center gap-4 w-full">
              <h3 className="font-display text-[clamp(1.65rem,2.4vw,2.4rem)] font-extrabold tracking-wider text-white group-hover:text-amber-300 transition-colors">
                {t('cat_pve_title')}
              </h3>

              <div className="w-full grid grid-cols-2 gap-2.5 font-mono-tabular text-center">
                <div className="bg-black/70 border border-amber-500/40 rounded px-3 py-2.5">
                  <div className="text-[clamp(0.58rem,0.68vw,0.74rem)] text-amber-400 font-extrabold">
                    {t('cat_pve_hostile_label')}
                  </div>
                  <div className="text-[clamp(0.72rem,0.84vw,0.9rem)] text-white font-bold mt-0.5">
                    {t('cat_pve_hostile_value')}
                  </div>
                </div>
                <div className="bg-black/70 border border-emerald-500/40 rounded px-3 py-2.5">
                  <div className="text-[clamp(0.58rem,0.68vw,0.74rem)] text-emerald-400 font-extrabold">
                    {t('cat_pve_session_label')}
                  </div>
                  <div className="text-[clamp(0.72rem,0.84vw,0.9rem)] text-white font-bold mt-0.5">
                    {t('cat_pve_session_value')}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-between w-full">
              <span className="text-[clamp(0.64rem,0.74vw,0.82rem)] font-mono-tabular text-slate-300">
                {t('cat_pve_supported_modes')}
              </span>
              <span className="font-display text-[clamp(0.78rem,0.92vw,1.0rem)] font-extrabold text-amber-300 group-hover:translate-x-1 transition-transform">
                {t('cat_pve_select_cta')}
              </span>
            </div>
          </button>
        </div>

        <div />
      </div>

      {/* =====================================================================
          [STATE 3] SUB-MODE & MAP SELECTION ('MODE_SELECT' — Branching for PVP vs PVE)
         ===================================================================== */}
      <div
        ref={modeSelectLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-20 flex flex-col items-center justify-between py-[4vh] px-4 bg-gradient-to-b from-[#060a12]/90 via-[#060a12]/45 to-[#060a12]/92 pointer-events-auto"
      >
        {/* Top Navigation Header */}
        <div className="w-full max-w-[920px] flex items-center justify-between bg-black/90 border border-cyan-500/55 px-4 py-2 rounded shadow-[0_6px_22px_rgba(0,0,0,0.85)]">
          <div className="flex items-center gap-2.5">
            <span className="text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-extrabold text-cyan-400 tracking-[0.18em]">
              {telemetry.majorCategory === 'pvp'
                ? t('mode_state_badge_pvp')
                : t('mode_state_badge_pve')}
            </span>
            <span className="text-slate-600">|</span>
            <h2 className="font-display text-[clamp(0.88rem,1.08vw,1.18rem)] font-extrabold tracking-wider text-white">
              {telemetry.majorCategory === 'pvp'
                ? t('mode_header_title_pvp')
                : t('mode_header_title_pve')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setUIState('CATEGORY_SELECT')}
              className="px-3 py-1 text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-bold text-cyan-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-cyan-500/50 rounded cursor-pointer"
            >
              {t('ui_return_to_category')}
            </button>
            <button
              type="button"
              onClick={handleReturnToTitle}
              className="px-3 py-1 text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-bold text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded cursor-pointer"
            >
              {t('ui_return_to_title_short')}
            </button>
          </div>
        </div>

        {/* Center Matchmaking Cards: Step 1 (Sub-Mode Branch) + Step 2 (Battlefield Map Selection) */}
        <div className="w-full max-w-[920px] grid grid-cols-1 md:grid-cols-2 gap-4 my-auto">
          {/* Card 1: Branching Sub-Mode Selection (PVP vs PVE) */}
          <div className="hud-clip-cyber-card bg-black/90 border-2 border-rose-500/65 p-5 shadow-[0_8px_28px_rgba(0,0,0,0.9)] flex flex-col justify-between gap-4">
            {telemetry.majorCategory === 'pvp' ? (
              <>
                <div>
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-800">
                    <div className="flex items-center gap-2">
                      <Swords className="w-4 h-4 text-sky-400" />
                      <span className="font-display text-[clamp(0.82rem,0.98vw,1.06rem)] font-extrabold tracking-wider text-sky-300">
                        {t('mode_step1_pvp_title')}
                      </span>
                    </div>
                    <span className="text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold text-amber-400">
                      {t('faction_corp_vs_merc')}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    {(['tdm', 'domination', 'assault'] as PvpSubMode[]).map((subKey) => {
                      const info = PVP_SUBMODE_KEYS[subKey];
                      const active = telemetry.pvpSubMode === subKey;
                      return (
                        <button
                          key={subKey}
                          type="button"
                          onClick={() => engineRef.current?.setPvpSubMode(subKey)}
                          className={`w-full px-4 py-3.5 rounded border-2 flex items-center justify-between gap-2 transition-all cursor-pointer ${
                            active
                              ? 'bg-sky-950/85 border-sky-400 text-white shadow-[0_0_16px_rgba(56,189,248,0.32)]'
                              : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <span className="font-display text-[clamp(0.84rem,0.98vw,1.06rem)] font-extrabold tracking-wide text-left">
                            {t(info.nameKey)}
                          </span>
                          <span className="text-[clamp(0.6rem,0.7vw,0.76rem)] font-mono-tabular text-sky-300 font-bold shrink-0">
                            {t(info.badgeKey)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* [Phase 63 Requirement 1] Team Size Selector (Zero Meta Text) */}
                <div className="pt-2 border-t border-slate-800 flex flex-col gap-2">
                  <div className="flex items-center justify-between text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular text-sky-300 font-bold">
                    <span className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-sky-400" />
                      <span>{t('mode_max_players_label')}</span>
                    </span>
                    <span className="text-amber-300">
                      {telemetry.tdmTeamSize} vs {telemetry.tdmTeamSize}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {([5, 6, 7, 8] as const).map((sz) => {
                      const isRestrictedInDomination =
                        telemetry.pvpSubMode === 'domination' &&
                        (sz === 5 || sz === 8);
                      const active =
                        !isRestrictedInDomination &&
                        telemetry.tdmTeamSize === sz;
                      return (
                        <button
                          key={sz}
                          type="button"
                          disabled={isRestrictedInDomination}
                          onClick={() => {
                            if (isRestrictedInDomination) return;
                            engineRef.current?.setTdmTeamSize(sz);
                          }}
                          className={`px-2 py-2.5 rounded border text-center transition-all ${
                            isRestrictedInDomination
                              ? 'bg-[#04070c]/85 border-slate-900 text-slate-600 opacity-40 cursor-not-allowed'
                              : active
                              ? 'bg-sky-950/90 border-sky-400 text-white cursor-pointer'
                              : 'bg-[#070b12]/90 border-slate-800 text-slate-400 hover:border-slate-600 cursor-pointer'
                          }`}
                        >
                          <div className="font-display text-[clamp(0.74rem,0.86vw,0.94rem)] font-extrabold">
                            {sz} vs {sz}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-800">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-amber-400" />
                      <span className="font-display text-[clamp(0.82rem,0.98vw,1.06rem)] font-extrabold tracking-wider text-amber-300">
                        {t('mode_step1_pve_title')}
                      </span>
                    </div>
                    <span className="text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold text-emerald-400">
                      {t(PVE_SUBMODE_KEYS[telemetry.pveSubMode].badgeKey)}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2">
                    {(['solo', 'multiplayer', 'boss'] as PveSubMode[]).map(
                      (pveKey) => {
                        const info = PVE_SUBMODE_KEYS[pveKey];
                        const active = telemetry.pveSubMode === pveKey;
                        const isBossOption = pveKey === 'boss';
                        return (
                          <button
                            key={pveKey}
                            type="button"
                            onClick={() =>
                              engineRef.current?.setPveSubMode(pveKey)
                            }
                            className={`w-full px-4 py-3 rounded border-2 flex items-center justify-between transition-all cursor-pointer ${
                              active
                                ? isBossOption
                                  ? 'bg-rose-950/88 border-rose-400 text-white shadow-[0_0_18px_rgba(244,63,94,0.38)]'
                                  : 'bg-amber-950/85 border-amber-400 text-white shadow-[0_0_16px_rgba(245,158,11,0.32)]'
                                : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-600'
                            }`}
                          >
                            <span className="font-display text-[clamp(0.86rem,1.0vw,1.08rem)] font-extrabold tracking-wide">
                              {t(info.nameKey)}
                            </span>
                            <span
                              className={`text-[clamp(0.6rem,0.7vw,0.76rem)] font-mono-tabular font-bold ${
                                isBossOption ? 'text-rose-300' : 'text-amber-300'
                              }`}
                            >
                              {t(info.badgeKey)}
                            </span>
                          </button>
                        );
                      }
                    )}
                  </div>
                </div>

                {/* Survival Difficulty Selector */}
                <div className="pt-2 border-t border-slate-800 flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular text-amber-300 font-bold">
                    <Shield className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t('mode_survival_diff_label')}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {DIFFICULTY_KEYS.map((diffKey) => {
                      const dSpec = SURVIVAL_DIFFICULTY_CONFIG[diffKey];
                      const active = telemetry.survivalDifficulty === diffKey;
                      return (
                        <button
                          key={diffKey}
                          type="button"
                          onClick={() =>
                            engineRef.current?.setSurvivalDifficulty(diffKey)
                          }
                          className={`px-2 py-2 rounded border text-center transition-all cursor-pointer ${
                            active
                              ? 'bg-amber-950/90 border-amber-400 text-white'
                              : 'bg-[#070b12]/90 border-slate-800 text-slate-400 hover:border-slate-600'
                          }`}
                        >
                          <div className="font-display text-[clamp(0.68rem,0.78vw,0.86rem)] font-extrabold">
                            {t(`diff_${diffKey}_name`)}
                          </div>
                          <div className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular text-amber-300 font-bold">
                            {t('mode_lives_prefix')} {dSpec.initialLives}
                            {t('mode_lives_suffix')}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Card 2: Battlefield Map Selection (Urban vs Desert) */}
          <div className="hud-clip-cyber-card bg-black/90 border-2 border-cyan-500/65 p-5 shadow-[0_8px_28px_rgba(0,0,0,0.9)] flex flex-col justify-between gap-4">
            <div className="flex flex-col h-full justify-between">
              <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <MapIcon className="w-4 h-4 text-cyan-400" />
                  <span className="font-display text-[clamp(0.82rem,0.98vw,1.06rem)] font-extrabold tracking-wider text-cyan-300">
                    {t('mode_step2_map_title')}
                  </span>
                </div>
                <span className="text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold text-cyan-400">
                  {currentMapPreset.codeName}
                </span>
              </div>

              <div className="flex flex-col gap-3 my-auto">
                {MAP_KEYS.map((mType) => {
                  const preset = MAP_PRESETS[mType];
                  const active = telemetry.mapType === mType;
                  return (
                    <button
                      key={mType}
                      type="button"
                      onClick={() => engineRef.current?.setMapType(mType)}
                      className={`w-full px-4 py-5 rounded border-2 flex items-center justify-between transition-all cursor-pointer ${
                        active
                          ? 'bg-cyan-950/85 border-cyan-400 text-white shadow-[0_0_16px_rgba(34,211,238,0.32)]'
                          : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <span className="font-display text-[clamp(0.9rem,1.06vw,1.15rem)] font-extrabold tracking-wide">
                        {t(`map_${mType}_full`)}
                      </span>
                      <span className="text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold text-cyan-300">
                        {preset.codeName}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div />
            </div>
          </div>
        </div>

        {/* Bottom Action Bar: [출격 (DEPLOY)] */}
        <div className="flex flex-col items-center">
          <button
            type="button"
            onClick={handleDeployToLoading}
            className="hud-clip-cyber-card flex items-center gap-3 px-10 py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-display text-[clamp(0.88rem,1.12vw,1.22rem)] font-extrabold tracking-[0.18em] shadow-[0_0_28px_rgba(16,185,129,0.55)] transition-transform active:scale-95 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>
              {t('ui_deploy')} ·{' '}
              {telemetry.majorCategory === 'pvp'
                ? `${t('mode_pvp')} ${
                    telemetry.pvpSubMode === 'assault'
                      ? t('mode_assault')
                      : telemetry.pvpSubMode === 'domination'
                      ? t('mode_domination')
                      : t('mode_tdm')
                  }`
                : `${t('mode_pve')} ${
                    telemetry.pveSubMode === 'boss'
                      ? t('mode_boss_play')
                      : telemetry.pveSubMode === 'multiplayer'
                      ? t('mode_multi_play')
                      : t('mode_solo_play')
                  }`}{' '}
              / {currentMapShortName}
            </span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          [STATE 4] LOADING & GENERATION ('LOADING')
         ===================================================================== */}
      <div
        ref={loadingLayerRef}
        style={{ display: 'none' }}
        className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#05080f]/96 backdrop-blur-md transition-opacity duration-500 ${
          isLoadingFadingOut
            ? 'opacity-0 pointer-events-none'
            : 'opacity-100 pointer-events-auto'
        }`}
      >
        <div className="hud-clip-cyber-card hud-panel-shadow flex flex-col items-center gap-5 bg-[#070c16]/95 border-2 border-cyan-400/80 px-10 py-8 max-w-[540px] w-[90vw]">
          {/* Rotating Dual-Ring Tactical Radar Spinner */}
          <div className="relative w-20 h-20 flex items-center justify-center">
            <div className="loading-spinner-outer absolute inset-0 rounded-full border-4 border-cyan-400/20 border-t-cyan-400 border-r-emerald-400 shadow-[0_0_18px_rgba(34,211,238,0.45)]" />
            <div className="loading-spinner-inner absolute inset-2.5 rounded-full border-2 border-dashed border-amber-400/75" />
            <div className="w-3 h-3 rounded-full bg-cyan-300 shadow-[0_0_12px_#22d3ee]" />
          </div>

          {/* Primary Title */}
          <div className="flex flex-col items-center text-center gap-1.5">
            <h2 className="font-display text-[clamp(1.25rem,2vw,1.65rem)] font-extrabold tracking-[0.22em] text-cyan-300 hud-glow-cyan">
              {t('loading_title')}
            </h2>
            <p className="font-mono-tabular text-[clamp(0.68rem,0.82vw,0.84rem)] text-slate-300 tracking-wider">
              {currentMapShortName} {t('loading_sector_suffix')} ·{' '}
              {telemetry.majorCategory === 'pvp'
                ? `${t('loading_pvp_backfill_label')} (${telemetry.tdmTeamSize}v${telemetry.tdmTeamSize})`
                : `${t('loading_pve_defense_label')} (${
                    telemetry.pveSubMode === 'boss'
                      ? t('mode_boss_play')
                      : telemetry.pveSubMode === 'multiplayer'
                      ? t('mode_multi_play')
                      : t('mode_solo_play')
                  })`}
            </p>
          </div>

          {/* Animated Tactical Progress Bar */}
          <div className="w-full h-2 bg-slate-900 border border-cyan-500/40 rounded overflow-hidden">
            <div className="loading-progress-bar h-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-400 shadow-[0_0_12px_rgba(34,211,238,0.65)]" />
          </div>

          <div className="w-full flex items-center justify-between text-[clamp(0.6rem,0.7vw,0.74rem)] font-mono-tabular text-slate-400">
            <span>{t('loading_hitbox_sync')}</span>
            <span className="text-emerald-400 font-bold">{t('loading_spawn_ready')}</span>
          </div>
        </div>
      </div>

      {/* =====================================================================
          [STATE 05] PVP FACTION SELECTION ('FACTION_SELECT' — 50:50 Split Corporate vs Mercenary)
         ===================================================================== */}
      <div
        ref={factionSelectLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-30 flex flex-col items-center justify-between py-[4vh] px-4 bg-gradient-to-b from-[#050912]/94 via-[#050912]/65 to-[#050912]/95 pointer-events-auto"
      >
        {/* Top Header */}
        <div className="w-full max-w-[980px] flex items-center justify-between bg-black/92 border border-cyan-500/60 px-4 py-2 rounded shadow-[0_6px_22px_rgba(0,0,0,0.9)]">
          <div className="flex items-center gap-2.5">
            <span className="text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-extrabold text-cyan-400 tracking-[0.18em]">
              {t('faction_select_state_badge')}
            </span>
            <span className="text-slate-600">|</span>
            <h2 className="font-display text-[clamp(0.88rem,1.08vw,1.18rem)] font-extrabold tracking-wider text-white">
              {t('faction_select_header_title')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleLanguage}
              className="px-2.5 py-1 text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold text-cyan-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-cyan-500/50 rounded cursor-pointer"
            >
              [ {t('lang_toggle_btn')} ]
            </button>
            <button
              type="button"
              onClick={handleReturnToModeSelect}
              className="px-3 py-1 text-[clamp(0.64rem,0.74vw,0.8rem)] font-mono-tabular font-bold text-slate-200 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-600 rounded cursor-pointer"
            >
              {t('ui_return_to_mode_map')}
            </button>
          </div>
        </div>

        {/* 50:50 Split Faction Cards: [기업(Corporate)] vs [용병(Mercenary)] */}
        <div className="w-full max-w-[980px] grid grid-cols-1 md:grid-cols-2 gap-6 my-auto">
          {/* LEFT CARD: 기업 (Corporate) — Cold Cyan/Blue & Crisp Right-Angled High-Tech Shield Emblem */}
          <button
            type="button"
            onClick={() => handleSelectFaction('corporate')}
            className="group relative bg-gradient-to-b from-[#06182c]/95 via-[#051222]/95 to-[#030912]/96 hover:from-[#092442]/96 hover:to-[#051224]/96 border border-cyan-400/90 hover:border-white px-6 py-8 shadow-[0_0_28px_rgba(34,211,238,0.28)] hover:shadow-[0_0_40px_rgba(34,211,238,0.55)] transition-all cursor-pointer flex flex-col items-center justify-center text-center gap-6 min-h-[360px]"
          >
            {/* 1. 진영 마크 아이콘 (Corporate Shield & Hexagon Core SVG Symbol) */}
            <div className="relative w-28 h-28 flex items-center justify-center rounded-none bg-cyan-950/40 border border-cyan-400/75 shadow-[0_0_26px_rgba(34,211,238,0.38)] group-hover:scale-105 transition-transform">
              <svg
                viewBox="0 0 120 120"
                className="w-20 h-20 text-cyan-300 drop-shadow-[0_0_12px_rgba(34,211,238,0.85)]"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Outer Aegis Shield */}
                <path
                  d="M60 10L102 26V58C102 84 83 103 60 112C37 103 18 84 18 58V26L60 10Z"
                  stroke="currentColor"
                  strokeWidth="3.5"
                  fill="rgba(14,165,233,0.14)"
                />
                {/* Inner Precision Shield Frame */}
                <path
                  d="M60 20L92 32.5V57C92 77.5 77.5 92.5 60 100C42.5 92.5 28 77.5 28 57V32.5L60 20Z"
                  stroke="#e0f2fe"
                  strokeWidth="1.8"
                  strokeDasharray="6 3"
                />
                {/* Central Hexagon Core */}
                <polygon
                  points="60,36 78,46 78,66 60,76 42,66 42,46"
                  stroke="#38bdf8"
                  strokeWidth="2.8"
                  fill="rgba(56,189,248,0.28)"
                />
                {/* High-Tech Wing Chevrons */}
                <path
                  d="M48 56L60 47L72 56M48 64L60 55L72 64"
                  stroke="#ffffff"
                  strokeWidth="2.6"
                  strokeLinecap="square"
                />
              </svg>
            </div>

            {/* 2. 진영 타이틀 & 3. 공식 세계관(Lore) 설명 */}
            <div className="flex flex-col items-center gap-2">
              <h3 className="font-display text-[clamp(1.75rem,2.4vw,2.45rem)] font-extrabold tracking-wider text-white group-hover:text-cyan-200 transition-colors">
                {t('faction_corp_card_title')}
              </h3>
              <p className="text-[clamp(0.76rem,0.9vw,0.98rem)] font-mono-tabular font-bold text-cyan-300 tracking-wide">
                {t('faction_corp_card_sub')}
              </p>
            </div>

            {/* 4. 선택 버튼 */}
            <div className="mt-1 px-6 py-2.5 bg-cyan-500/15 group-hover:bg-cyan-400 group-hover:text-slate-950 border border-cyan-400 font-display text-[clamp(0.88rem,1.05vw,1.14rem)] font-extrabold tracking-widest text-cyan-200 shadow-[0_0_18px_rgba(34,211,238,0.3)] transition-all">
              {t('faction_corp_select_cta')}
            </div>
          </button>

          {/* RIGHT CARD: 용병 (Mercenary) — Rugged Orange/Red, Dark Grey, Hazard Stripes & Tactical Skull/Blades Emblem */}
          <button
            type="button"
            onClick={() => handleSelectFaction('mercenary')}
            className="group relative bg-gradient-to-b from-[#261209]/96 via-[#1a0d07]/96 to-[#110805]/98 hover:from-[#36190c]/96 hover:to-[#1d0d07]/98 border-[3px] border-orange-500/95 hover:border-amber-400 px-6 py-8 shadow-[0_10px_34px_rgba(0,0,0,0.95),0_0_26px_rgba(249,115,22,0.3)] transition-all cursor-pointer flex flex-col items-center justify-center text-center gap-6 min-h-[360px] overflow-hidden"
          >
            {/* Top Industrial Hazard Stripes Visual Detail (Pure CSS, no text) */}
            <div className="hazard-stripes-bar absolute top-0 left-0 right-0" />

            {/* 1. 진영 마크 아이콘 (Mercenary Skull & Crossed Blades SVG Symbol) */}
            <div className="relative w-28 h-28 flex items-center justify-center bg-[#1c120d]/90 border-[3px] border-orange-500 shadow-[0_0_26px_rgba(249,115,22,0.42)] group-hover:scale-105 transition-transform">
              <svg
                viewBox="0 0 120 120"
                className="w-20 h-20 text-orange-400 drop-shadow-[0_0_12px_rgba(249,115,22,0.85)]"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Crossed Tactical Combat Blades behind Skull */}
                <path
                  d="M20 98L98 20M92 18L102 28M22 90L30 98"
                  stroke="#f59e0b"
                  strokeWidth="4"
                  strokeLinecap="square"
                />
                <path
                  d="M100 98L22 20M28 18L18 28M98 90L90 98"
                  stroke="#f59e0b"
                  strokeWidth="4"
                  strokeLinecap="square"
                />
                {/* Rugged Armored Mecha Skull Silhouette */}
                <path
                  d="M34 52C34 34 45 24 60 24C75 24 86 34 86 52C86 61 82 67 77 72L74 88H46L43 72C38 67 34 61 34 52Z"
                  fill="rgba(234,88,12,0.24)"
                  stroke="#f97316"
                  strokeWidth="3.5"
                />
                {/* Angular Visor Eye Sockets */}
                <polygon points="43,50 55,53 53,61 42,58" fill="#fbbf24" />
                <polygon points="77,50 65,53 67,61 78,58" fill="#fbbf24" />
                {/* Nose Vent & Jaw Grill Teeth */}
                <polygon points="60,59 56,67 64,67" fill="#f97316" />
                <path
                  d="M51 76V87M60 76V87M69 76V87"
                  stroke="#fbbf24"
                  strokeWidth="3"
                />
              </svg>
            </div>

            {/* 2. 진영 타이틀 & 3. 공식 세계관(Lore) 설명 */}
            <div className="flex flex-col items-center gap-2">
              <h3 className="font-display text-[clamp(1.75rem,2.4vw,2.45rem)] font-extrabold tracking-wider text-white group-hover:text-amber-300 transition-colors">
                {t('faction_merc_card_title')}
              </h3>
              <p className="text-[clamp(0.76rem,0.9vw,0.98rem)] font-mono-tabular font-bold text-orange-400 tracking-wide">
                {t('faction_merc_card_sub')}
              </p>
            </div>

            {/* 4. 선택 버튼 */}
            <div className="mt-1 px-6 py-2.5 bg-orange-500/20 group-hover:bg-orange-500 group-hover:text-slate-950 border-2 border-orange-500 font-display text-[clamp(0.88rem,1.05vw,1.14rem)] font-extrabold tracking-widest text-amber-300 shadow-[0_0_18px_rgba(249,115,22,0.32)] transition-all">
              {t('faction_merc_select_cta')}
            </div>
          </button>
        </div>

        <div />
      </div>

      {/* =====================================================================
          [STATE 06] PRE-MATCH PART SELECTION ('PRE_MATCH' — Faction-Themed Spawn Point Loadout Setup)
         ===================================================================== */}
      <div
        ref={preMatchLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-30 flex flex-col justify-between py-2.5 px-3.5 bg-gradient-to-b from-black/78 via-transparent to-black/86 pointer-events-none"
      >
        {/* Top Pre-Match Header + Faction Assignment Banner (`max-w-[820px]`) */}
        <div className="flex flex-col gap-1.5 w-full max-w-[820px] mx-auto pointer-events-auto">
          <div className="faction-themed-panel flex items-center justify-between w-full px-3.5 py-1.5">
            <div className="flex items-center gap-2.5">
              <Wrench
                className={`w-4 h-4 ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                }`}
              />
              <div>
                <div
                  className={`text-[clamp(0.58rem,0.68vw,0.74rem)] font-mono-tabular font-bold tracking-widest ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                  }`}
                >
                  {t('prematch_state_badge')} ({currentMapShortName} ·{' '}
                  {telemetry.majorCategory === 'pvp'
                    ? `${telemetry.tdmTeamSize}v${telemetry.tdmTeamSize} ${
                        telemetry.pvpSubMode === 'assault'
                          ? t('mode_assault')
                          : telemetry.pvpSubMode === 'domination'
                          ? t('mode_domination')
                          : t('mode_tdm')
                      }`
                    : `${t('mode_pve')} ${
                        telemetry.pveSubMode === 'boss'
                          ? t('mode_boss_play')
                          : telemetry.pveSubMode === 'multiplayer'
                          ? t('mode_multi_play')
                          : t('mode_solo_play')
                      }`}
                  )
                </div>
                <h2 className="font-display text-[clamp(0.78rem,0.94vw,1.04rem)] font-extrabold text-white tracking-wider">
                  {t('prematch_header_title')}
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {telemetry.majorCategory === 'pvp' && (
                <button
                  type="button"
                  onClick={() => setUIState('FACTION_SELECT')}
                  className={`px-2.5 py-1 font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)] font-bold rounded border cursor-pointer ${
                    isMercenaryTheme
                      ? 'bg-orange-950/70 hover:bg-orange-900/80 text-amber-300 border-orange-500/70'
                      : 'bg-cyan-950/70 hover:bg-cyan-900/80 text-cyan-200 border-cyan-400/70'
                  }`}
                >
                  {t('ui_return_to_faction_select')}
                </button>
              )}
              <button
                type="button"
                onClick={handleReturnToModeSelect}
                className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700 font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)] font-bold rounded cursor-pointer"
              >
                {t('ui_return_to_mode_map')}
              </button>
            </div>
          </div>

          {/* [Phase 63 Requirement 1] Simplified Matchup Banner: [선택 진영] [총 인원수] vs [총 인원수] [상대 진영] */}
          {telemetry.majorCategory === 'pvp' ? (
            <div className="faction-themed-panel flex items-center justify-center gap-3 w-full px-4 py-2 font-display">
              <span
                className={`text-[clamp(0.86rem,1.06vw,1.18rem)] font-extrabold tracking-wide ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                }`}
              >
                {isMercenaryTheme
                  ? t('faction_mercenary')
                  : t('faction_corporate')}{' '}
                {telemetry.tdmTeamSize}
              </span>
              <span className="px-2 py-0.5 rounded bg-black/90 border border-amber-400/75 font-mono-tabular text-[clamp(0.68rem,0.8vw,0.9rem)] text-amber-400 font-extrabold tracking-widest">
                vs
              </span>
              <span className="text-[clamp(0.86rem,1.06vw,1.18rem)] font-extrabold tracking-wide text-rose-400">
                {telemetry.tdmTeamSize}{' '}
                {isMercenaryTheme
                  ? t('faction_corporate')
                  : t('faction_mercenary')}
              </span>
            </div>
          ) : (
            <div className="faction-themed-panel flex items-center justify-between w-full px-3 py-1.5 font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)]">
              <span className="text-amber-300 font-extrabold">
                {t('prematch_pve_division_prefix')} (
                {t(PVE_SUBMODE_KEYS[telemetry.pveSubMode].nameKey)})
              </span>
              <span className="text-emerald-300 font-bold">
                {t('prematch_pve_difficulty_prefix')}{' '}
                {t(`diff_${telemetry.survivalDifficulty}_name`)} (
                {t('prematch_pve_lives_prefix')} {telemetry.survivalMaxLives}
                {t('mode_lives_suffix')})
              </span>
            </div>
          )}
        </div>

        {/* [Phase 61 Requirement 2 & 3] TAB 2 ('weapons'): Expanded Left & Right Weapon Panels with ZERO text truncation */}
        <div
          style={{ display: loadoutTab === 'weapons' ? 'flex' : 'none' }}
          className="w-full items-center justify-between my-auto px-2 pointer-events-none"
        >
          {/* Far-Left Edge: Expanded Left Arm Weapon Selector (LMB) */}
          <div className="faction-themed-panel w-[clamp(310px,31vw,430px)] max-w-[430px] p-3.5 pointer-events-auto">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-slate-800">
              <div className="flex items-center gap-1.5">
                <Crosshair
                  className={`w-4 h-4 ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                  }`}
                />
                <span
                  className={`font-display text-[clamp(0.78rem,0.92vw,1.02rem)] font-extrabold tracking-wider ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                  }`}
                >
                  {t('mech_left_arm_lmb')}
                </span>
              </div>
              <span
                className={`text-[clamp(0.62rem,0.72vw,0.8rem)] font-mono-tabular font-bold ${
                  isMercenaryTheme ? 'text-amber-300' : 'text-cyan-300'
                }`}
              >
                LEFT
              </span>
            </div>

            <div
              className="flex flex-col gap-1.5"
              onMouseLeave={handleLoadoutCardLeave}
            >
              {WEAPON_KEYS.map((wType) => {
                const summary = computeWeaponCardSummary(wType);
                const active = telemetry.leftWeapon.id === wType;
                return (
                  <button
                    key={wType}
                    type="button"
                    onClick={() => engineRef.current?.setLeftWeaponType(wType)}
                    onMouseEnter={(e) =>
                      handleWeaponCardEnter('left', wType, e.currentTarget)
                    }
                    onMouseLeave={handleLoadoutCardLeave}
                    className={`px-3 py-2 rounded border text-left transition-all cursor-pointer ${
                      active
                        ? 'faction-slot-active'
                        : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[clamp(0.76rem,0.88vw,0.96rem)] font-extrabold truncate">
                        {t(`weapon_name_${wType}`)}
                      </span>
                      <span
                        className={`text-[clamp(0.56rem,0.66vw,0.72rem)] font-mono-tabular font-bold shrink-0 px-1.5 py-0.5 border ${
                          isMercenaryTheme
                            ? 'text-amber-200 bg-orange-950/60 border-orange-500/40'
                            : 'text-cyan-200 bg-cyan-950/60 border-cyan-500/40'
                        }`}
                      >
                        {t(summary.ammoTagKey)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_firepower')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              isMercenaryTheme ? 'bg-amber-400' : 'bg-cyan-400'
                            }`}
                            style={{ width: `${summary.firepowerPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.damage}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_reload')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-400"
                            style={{ width: `${summary.reloadSpeedPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.reloadDuration.toFixed(1)}s
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center Safe Zone: Zoomed-in Live 3D Player Mech at Spawn Point */}

          {/* Far-Right Edge: Expanded Right Arm Weapon Selector (RMB) */}
          <div className="faction-themed-panel w-[clamp(310px,31vw,430px)] max-w-[430px] p-3.5 pointer-events-auto">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-slate-800">
              <div className="flex items-center gap-1.5">
                <Crosshair
                  className={`w-4 h-4 ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-sky-400'
                  }`}
                />
                <span
                  className={`font-display text-[clamp(0.78rem,0.92vw,1.02rem)] font-extrabold tracking-wider ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-sky-400'
                  }`}
                >
                  {t('mech_right_arm_rmb')}
                </span>
              </div>
              <span
                className={`text-[clamp(0.62rem,0.72vw,0.8rem)] font-mono-tabular font-bold ${
                  isMercenaryTheme ? 'text-amber-300' : 'text-sky-300'
                }`}
              >
                RIGHT
              </span>
            </div>

            <div
              className="flex flex-col gap-1.5"
              onMouseLeave={handleLoadoutCardLeave}
            >
              {WEAPON_KEYS.map((wType) => {
                const summary = computeWeaponCardSummary(wType);
                const active = telemetry.rightWeapon.id === wType;
                return (
                  <button
                    key={wType}
                    type="button"
                    onClick={() => engineRef.current?.setRightWeaponType(wType)}
                    onMouseEnter={(e) =>
                      handleWeaponCardEnter('right', wType, e.currentTarget)
                    }
                    onMouseLeave={handleLoadoutCardLeave}
                    className={`px-3 py-2 rounded border text-left transition-all cursor-pointer ${
                      active
                        ? 'faction-slot-active'
                        : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[clamp(0.76rem,0.88vw,0.96rem)] font-extrabold truncate">
                        {t(`weapon_name_${wType}`)}
                      </span>
                      <span
                        className={`text-[clamp(0.56rem,0.66vw,0.72rem)] font-mono-tabular font-bold shrink-0 px-1.5 py-0.5 border ${
                          isMercenaryTheme
                            ? 'text-amber-200 bg-orange-950/60 border-orange-500/40'
                            : 'text-sky-200 bg-sky-950/60 border-sky-500/40'
                        }`}
                      >
                        {t(summary.ammoTagKey)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_firepower')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              isMercenaryTheme ? 'bg-amber-400' : 'bg-sky-400'
                            }`}
                            style={{ width: `${summary.firepowerPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.damage}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_reload')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-400"
                            style={{ width: `${summary.reloadSpeedPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.reloadDuration.toFixed(1)}s
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Area: [TAB 1 Main Frame Panel] + [Tab Switcher Buttons] + [Fixed READY Button] */}
        <div className="flex flex-col items-center gap-2.5 w-full max-w-[1040px] mx-auto pointer-events-auto">
          {/* [Phase 61 Requirement 2 & 3] TAB 1 ('frame'): Wide Main Frame + Camo Panel with ZERO text truncation */}
          <div
            style={{ display: loadoutTab === 'frame' ? 'block' : 'none' }}
            className="faction-themed-panel w-full px-4 py-3"
          >
            <div className="flex flex-col gap-2 mb-2.5 pb-2 border-b border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Shield
                    className={`w-4 h-4 ${
                      isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                    }`}
                  />
                  <span
                    className={`font-display text-[clamp(0.76rem,0.9vw,1.0rem)] font-extrabold tracking-wider ${
                      isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                    }`}
                  >
                    {t('mech_main_frame_and_camo')}
                  </span>
                </div>
                <Palette className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 w-full">
                {CAMO_KEYS.map((cId) => {
                  const camo = CAMO_PALETTES[cId];
                  const active = telemetry.camoId === cId;
                  const primaryColor = `#${camo.primaryHex
                    .toString(16)
                    .padStart(6, '0')}`;
                  const visorColor = `#${camo.visorHex
                    .toString(16)
                    .padStart(6, '0')}`;
                  return (
                    <button
                      key={cId}
                      type="button"
                      onClick={() => engineRef.current?.setCamoPalette(cId)}
                      className={`flex items-center justify-center gap-1.5 px-2 py-1 rounded text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold border cursor-pointer whitespace-nowrap overflow-hidden ${
                        active
                          ? 'faction-slot-active'
                          : 'bg-[#070b12] border-slate-800 text-slate-400 hover:border-slate-600'
                      }`}
                    >
                      <span
                        className="inline-flex items-center justify-center w-3 h-3 rounded-full border border-white/35 shrink-0"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <span
                          className="inline-block w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: visorColor }}
                        />
                      </span>
                      <span className="truncate">{t(`camo_${cId}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="grid grid-cols-1 md:grid-cols-3 gap-3"
              onMouseLeave={handleLoadoutCardLeave}
            >
              {MAIN_FRAME_KEYS.map((fType) => {
                const spec = MAIN_FRAMES_CONFIG[fType];
                const active = telemetry.mainFrameType === fType;
                return (
                  <button
                    key={fType}
                    type="button"
                    onClick={() => engineRef.current?.setMainFrameType(fType)}
                    onMouseEnter={(e) =>
                      handleFrameCardEnter(fType, e.currentTarget)
                    }
                    onMouseLeave={handleLoadoutCardLeave}
                    className={`px-3.5 py-2.5 rounded border text-left transition-all cursor-pointer ${
                      active
                        ? 'faction-slot-active'
                        : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-display text-[clamp(0.8rem,0.94vw,1.04rem)] font-extrabold break-words">
                        {t(`frame_${fType}_full`)}
                      </span>
                      <span
                        className={`text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold shrink-0 ${
                          isMercenaryTheme ? 'text-amber-300' : 'text-cyan-300'
                        }`}
                      >
                        {spec.codeName}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular text-slate-200 mt-1.5">
                      <span className="flex items-center gap-1.5">
                        SPD {renderTierPips(spec.speedTier, 'bg-cyan-400')}
                      </span>
                      <span className="flex items-center gap-1.5">
                        AP {renderTierPips(spec.durabilityTier, 'bg-emerald-400')}
                      </span>
                    </div>

                    <div className="text-[clamp(0.64rem,0.74vw,0.82rem)] font-mono-tabular text-slate-100 break-words leading-relaxed mt-1.5">
                      {t(`frame_${fType}`)} | {t('stat_hp_label')}: {spec.maxHp} |{' '}
                      {t('stat_thruster_label')}: {spec.maxThruster} |{' '}
                      {t('stat_spd_label')}: {spec.maxSpeed}m/s
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* [Phase 61 Requirement 1 & 5] Two Large Loadout Tab Switcher Buttons ([ 메인 프레임 설정 ] / [ 무장 설정 ]) */}
          <div className="grid grid-cols-2 gap-3 w-full max-w-[680px]">
            <button
              type="button"
              onClick={() => setLoadoutTab('frame')}
              className={`faction-themed-panel flex items-center justify-center gap-2 px-5 py-2.5 font-display text-[clamp(0.78rem,0.94vw,1.04rem)] font-extrabold tracking-wider transition-all cursor-pointer ${
                loadoutTab === 'frame'
                  ? 'faction-slot-active scale-[1.02]'
                  : 'opacity-75 hover:opacity-100 text-slate-300'
              }`}
            >
              <Shield
                className={`w-4 h-4 ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                }`}
              />
              <span>{t('loadout_tab_frame')}</span>
            </button>

            <button
              type="button"
              onClick={() => setLoadoutTab('weapons')}
              className={`faction-themed-panel flex items-center justify-center gap-2 px-5 py-2.5 font-display text-[clamp(0.78rem,0.94vw,1.04rem)] font-extrabold tracking-wider transition-all cursor-pointer ${
                loadoutTab === 'weapons'
                  ? 'faction-slot-active scale-[1.02]'
                  : 'opacity-75 hover:opacity-100 text-slate-300'
              }`}
            >
              <Crosshair
                className={`w-4 h-4 ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                }`}
              />
              <span>{t('loadout_tab_weapons')}</span>
            </button>
          </div>

          {/* [Phase 61 Requirement 4] Permanently Fixed Bottom [READY / 전투 돌입] Button */}
          <button
            type="button"
            onClick={handleReadyStartCountdown}
            className="faction-cta-button flex items-center gap-2.5 px-12 py-2.5 font-display text-[clamp(0.86rem,1.08vw,1.18rem)] font-extrabold tracking-[0.18em] transition-transform active:scale-95 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{t('ui_ready_combat')}</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          [STATE 6] COUNTDOWN SEQUENCE ('COUNTDOWN': [ 3 ] -> [ 2 ] -> [ 1 ] -> [ 작전 개시 / ENGAGE ])
         ===================================================================== */}
      <div
        ref={countdownLayerRef}
        style={{ display: 'none' }}
        className="fixed top-[6.5vh] left-1/2 -translate-x-1/2 z-30 flex flex-col items-center pointer-events-none"
      >
        {!(telemetry.pvpSubMode === 'assault' && telemetry.assault?.intro?.active) && (
          <>
            <div className="text-[clamp(0.7rem,0.85vw,0.95rem)] font-mono-tabular font-extrabold text-cyan-300 tracking-[0.26em] mb-2 bg-black/85 px-4 py-1 border border-cyan-500/60 shadow-[0_0_18px_rgba(34,211,238,0.3)]">
              {t('countdown_standby_banner')}
            </div>
            <div
              key={countdownAnimKey}
              className="animate-countdown-step font-display text-[clamp(3.2rem,5.8vw,5.8rem)] leading-none font-extrabold tracking-[0.14em] text-cyan-300 hud-glow-cyan drop-shadow-[0_0_28px_rgba(34,211,238,0.85)]"
            >
              {t(countdownStepKey)}
            </div>
          </>
        )}
      </div>

      {/* =====================================================================
          [Phase 100-B2] DOMINATION: ASSAULT 4.5s TACTICAL INTRO OVERLAY
         ===================================================================== */}
      {uiGameState === 'COUNTDOWN' &&
        telemetry.pvpSubMode === 'assault' &&
        telemetry.assault?.intro?.active && (() => {
          const intro = telemetry.assault.intro;
          const phaseBarText =
            intro.phase === 1
              ? t('assault_intro_phase1_bar')
              : intro.phase === 2
              ? t('assault_intro_phase2_bar')
              : t('assault_intro_phase3_bar');
          const phaseAccentClass =
            intro.phase === 1
              ? 'border-red-500/80 text-red-300'
              : intro.phase === 2
              ? 'border-cyan-400/80 text-cyan-200'
              : 'border-amber-400/85 text-amber-200';
          const phaseDotClass =
            intro.phase === 1
              ? 'bg-red-500'
              : intro.phase === 2
              ? 'bg-cyan-400'
              : 'bg-amber-400';

          if (intro.cameraSkipped) {
            return (
              <div className="fixed inset-x-0 top-[4.2vh] z-30 flex flex-col items-center pointer-events-none select-none">
                <div className="flex items-center gap-3 bg-[#050912]/90 border border-slate-600/70 px-4 py-1.5 shadow-[0_0_20px_rgba(0,0,0,0.65)]">
                  <span
                    className={`w-2 h-2 ${
                      isMercenaryTheme ? 'bg-amber-400' : 'bg-cyan-400'
                    }`}
                  />
                  <span className="font-display text-[clamp(0.72rem,0.9vw,0.98rem)] font-extrabold tracking-[0.18em] text-slate-100">
                    {t('assault_intro_standby_cockpit')}
                  </span>
                  <span className="text-slate-600">|</span>
                  <span className="font-mono-tabular text-[clamp(0.72rem,0.86vw,0.94rem)] font-bold text-cyan-300">
                    T-{intro.remainingSec.toFixed(1)}s
                  </span>
                </div>
                <div className="mt-1.5 text-[clamp(0.62rem,0.74vw,0.8rem)] font-mono-tabular tracking-[0.12em] text-slate-300/90 bg-[#050912]/80 border border-slate-700/60 px-3 py-0.5">
                  {t('assault_intro_swap_hint')}
                </div>
                {intro.countdownStep !== null && (
                  <div
                    key={intro.countdownStep}
                    className="mt-4 animate-countdown-step font-display text-[clamp(3.6rem,6.5vw,6.4rem)] leading-none font-extrabold tracking-[0.14em] text-amber-300 hud-glow-amber drop-shadow-[0_0_30px_rgba(245,158,11,0.88)]"
                  >
                    {intro.countdownStep === 'ENGAGE'
                      ? t('assault_intro_engage')
                      : intro.countdownStep}
                  </div>
                )}
              </div>
            );
          }

          const lockScale = (1.72 - intro.targetLockProgress * 0.72).toFixed(3);
          const lockOpacity = Math.min(1, intro.targetLockProgress * 2.4).toFixed(3);

          return (
            <div className="fixed inset-0 z-30 pointer-events-none select-none overflow-hidden">
              {/* Subtle Tactical Recon Scanlines (zero backdrop-filter for WebGL 60fps) */}
              <div
                className="absolute inset-0 opacity-65"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(0deg, rgba(148,163,184,0.035) 0px, rgba(148,163,184,0.035) 1px, transparent 1px, transparent 4px)',
                }}
              />

              {/* Top Thin Dark Letterbox (~6vh) */}
              <div className="absolute top-0 inset-x-0 h-[6vh] min-h-[38px] max-h-[56px] bg-[#04070d]/95 border-b border-slate-700/75 px-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-1.5 h-4 ${
                      isMercenaryTheme ? 'bg-amber-400' : 'bg-cyan-400'
                    }`}
                  />
                  <span className="font-display text-[clamp(0.7rem,0.88vw,0.98rem)] font-extrabold tracking-[0.16em] text-slate-100">
                    {t('assault_intro_top_tag')}
                  </span>
                  <span className="text-slate-600 hidden sm:inline">·</span>
                  <span className="hidden sm:inline font-mono-tabular text-[clamp(0.62rem,0.74vw,0.82rem)] font-bold tracking-[0.16em] text-cyan-300/90">
                    {t('assault_intro_recon_link')}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <div className="hidden md:flex items-center gap-1">
                    {([1, 2, 3] as const).map((step) => (
                      <span
                        key={step}
                        className={`h-1.5 w-6 transition-colors duration-200 ${
                          intro.phase >= step
                            ? step === 1
                              ? 'bg-red-500'
                              : step === 2
                              ? 'bg-cyan-400'
                              : 'bg-amber-400'
                            : 'bg-slate-700/80'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="hidden sm:inline font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)] tracking-[0.1em] text-slate-300/90 border border-slate-700/75 bg-slate-900/75 px-2 py-0.5">
                    {t('assault_intro_swap_hint')}
                  </span>
                  <span className="font-mono-tabular text-[clamp(0.7rem,0.84vw,0.92rem)] font-extrabold text-amber-300 tracking-[0.1em] min-w-[56px] text-right">
                    T-{intro.remainingSec.toFixed(1)}s
                  </span>
                </div>
              </div>

              {/* Phase 1 Projected Enemy Command Base Target Lock-On Brackets */}
              {intro.targetLockVisible && (
                <div
                  className="absolute will-change-transform"
                  style={{
                    left: `${(intro.targetScreenX * 100).toFixed(2)}%`,
                    top: `${(intro.targetScreenY * 100).toFixed(2)}%`,
                    transform: 'translate(-50%, -50%)',
                    opacity: Number(lockOpacity),
                  }}
                >
                  <div
                    className="relative w-[clamp(124px,13vw,186px)] h-[clamp(96px,10.5vw,148px)] will-change-transform"
                    style={{ transform: `scale(${lockScale})` }}
                  >
                    {/* Four Red Military Corner Brackets */}
                    <span className="absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 border-red-500 shadow-[0_0_12px_rgba(239,68,68,0.75)]" />
                    <span className="absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 border-red-500 shadow-[0_0_12px_rgba(239,68,68,0.75)]" />
                    <span className="absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 border-red-500 shadow-[0_0_12px_rgba(239,68,68,0.75)]" />
                    <span className="absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 border-red-500 shadow-[0_0_12px_rgba(239,68,68,0.75)]" />
                    {/* Subtle Center Reticle Crosshair */}
                    <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-[1px] bg-red-400/75" />
                    <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-5 w-[1px] bg-red-400/75" />
                  </div>
                  <div className="mt-2 flex justify-center">
                    <div className="bg-[#140507]/90 border border-red-500/80 px-2.5 py-0.5 font-mono-tabular text-[clamp(0.62rem,0.74vw,0.8rem)] font-extrabold tracking-[0.14em] text-red-300 whitespace-nowrap shadow-[0_0_14px_rgba(239,68,68,0.45)]">
                      {t('assault_intro_lock_label')}
                    </div>
                  </div>
                </div>
              )}

              {/* Phase 3 Large Center Tactical Countdown (3 - 2 - 1) */}
              {intro.countdownStep !== null && (
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center">
                  <div
                    key={intro.countdownStep}
                    className="animate-countdown-step font-display text-[clamp(4.2rem,8.4vw,7.8rem)] leading-none font-extrabold tracking-[0.14em] text-amber-300 hud-glow-amber drop-shadow-[0_0_34px_rgba(245,158,11,0.92)]"
                  >
                    {intro.countdownStep === 'ENGAGE'
                      ? t('assault_intro_engage')
                      : intro.countdownStep}
                  </div>
                </div>
              )}

              {/* Bottom Thin Dark Letterbox (~6vh) */}
              <div className="absolute bottom-0 inset-x-0 h-[6vh] min-h-[42px] max-h-[60px] bg-[#04070d]/95 border-t border-slate-700/75 px-4 flex items-center justify-between gap-3">
                <div className="hidden sm:flex items-center gap-2 font-mono-tabular text-[clamp(0.64rem,0.76vw,0.84rem)] font-bold tracking-[0.16em] text-slate-400 min-w-[78px]">
                  <span>0{intro.phase}</span>
                  <span className="text-slate-600">/</span>
                  <span>03</span>
                </div>

                <div
                  className={`flex items-center gap-2.5 px-3.5 py-1 bg-[#080e1a]/95 border-l-2 ${phaseAccentClass}`}
                >
                  <span className={`w-2 h-2 shrink-0 ${phaseDotClass}`} />
                  <span className="font-display text-[clamp(0.72rem,0.92vw,1.02rem)] font-extrabold tracking-[0.12em] whitespace-nowrap">
                    {phaseBarText}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => engineRef.current?.skipCustomIntroCamera()}
                  className="pointer-events-auto cursor-pointer border border-slate-500/80 bg-slate-900/90 hover:bg-slate-800 hover:border-cyan-400/80 px-3 py-1 font-mono-tabular text-[clamp(0.64rem,0.76vw,0.84rem)] font-bold tracking-[0.12em] text-slate-200 hover:text-cyan-200 transition-colors whitespace-nowrap"
                >
                  {t('assault_intro_cockpit_hint')}
                </button>
              </div>
            </div>
          );
        })()}

      {/* [ 작전 개시 / ENGAGE ] Impact Banner right as `PLAYING` begins */}
      {showStartBanner && uiGameState === 'PLAYING' && (
        <div className="fixed top-[10vh] left-1/2 -translate-x-1/2 z-30 flex flex-col items-center pointer-events-none">
          <div
            key={countdownAnimKey}
            className="animate-countdown-step font-display text-[clamp(2.2rem,4.2vw,4.6rem)] font-extrabold tracking-[0.16em] text-amber-400 bg-black/80 px-6 py-1.5 border-y-2 border-amber-400/80 hud-glow-amber drop-shadow-[0_0_32px_rgba(245,158,11,0.9)]"
          >
            {telemetry.pvpSubMode === 'assault'
              ? t('assault_intro_engage')
              : t('countdown_start')}
          </div>
        </div>
      )}

      {/* =====================================================================
          [STATE 08] IN-GAME TOP TACTICAL BAR ('PLAYING')
         ===================================================================== */}
      <header
        ref={playingHeaderRef}
        style={{ display: 'none' }}
        className="pointer-events-none fixed top-3 left-2.5 right-2.5 z-10 flex items-start justify-between"
      >
        {/* Top-Left Compact Title (sits cleanly above the Top-Left Minimap at top-[46px]) */}
        <div className="faction-themed-panel flex items-center gap-2 px-2.5 py-1">
          <span className="font-display text-[clamp(0.66rem,0.78vw,0.86rem)] font-extrabold tracking-wider text-white">
            {t('title_main_logo')}
          </span>
          <span className="text-slate-600">·</span>
          <span
            className={`text-[clamp(0.6rem,0.7vw,0.76rem)] font-mono-tabular font-bold ${
              isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
            }`}
          >
            {currentFrameSpec.codeName}
          </span>
          <span className="text-slate-600">|</span>
          <span
            className={`text-[clamp(0.56rem,0.66vw,0.72rem)] font-mono-tabular ${
              telemetry.canSwapParts
                ? 'text-amber-300 font-bold'
                : 'text-slate-500 opacity-75'
            }`}
          >
            {t('hud_parts_key_label')}(
            {telemetry.canSwapParts
              ? t('hud_parts_available')
              : t('hud_parts_wait_only')}
            )
          </span>
        </div>

        {/* Top-Center Segmented Scoreboard (PVP: [선택 진영] [실시간 생존 인원수] vs [실시간 생존 인원수] [상대 진영]) / Segmented Survival Status Boxes */}
        {telemetry.gameMode === 'tdm' ? (
          <div className="flex flex-col items-center gap-1.5">
            {telemetry.pvpSubMode === 'assault' && telemetry.assault ? (
              <>
                {/* [Phase 100-B] Domination: Assault Top-Center Symmetrical Command HUD */}
                <div className="flex items-stretch gap-2.5 font-mono-tabular">
                  {/* LEFT: Corporate Command Base HP + Siege Tier + 3 Turrets */}
                  {(() => {
                    const corp = telemetry.assault.corporateBase;
                    const corpPct = Math.max(
                      0,
                      Math.min(100, (corp.hp / Math.max(1, corp.maxHp)) * 100)
                    );
                    const corpBarClass =
                      corpPct <= 25
                        ? 'bg-gradient-to-r from-rose-600 to-red-400 animate-pulse'
                        : corpPct <= 50
                        ? 'bg-gradient-to-r from-amber-600 to-amber-400'
                        : 'bg-gradient-to-r from-sky-600 to-cyan-300';
                    return (
                      <div className="hud-clip-cyber-card w-[clamp(205px,18vw,270px)] bg-black/88 border-2 border-sky-400/85 px-2.5 py-1.5 shadow-[0_6px_22px_rgba(0,0,0,0.92)] flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[clamp(0.56rem,0.66vw,0.72rem)] font-extrabold text-sky-300 tracking-wider truncate">
                            {t('hud_assault_base_corp')}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 text-[clamp(0.52rem,0.6vw,0.66rem)] font-extrabold tracking-wider shrink-0 ${
                              corp.powerTier === 3
                                ? 'bg-rose-600 text-white animate-pulse'
                                : corp.powerTier === 2
                                ? 'bg-cyan-400 text-slate-950'
                                : corp.powerTier === 1
                                ? 'bg-sky-900 text-sky-200 border border-sky-400/70'
                                : 'bg-slate-900 text-slate-500 border border-slate-700'
                            }`}
                          >
                            {t(`hud_assault_tier_${corp.powerTier}`)}
                          </span>
                        </div>

                        <div className="w-full h-2.5 bg-[#04070e] border border-sky-500/60 p-[1px] overflow-hidden">
                          <div
                            className={`h-full transition-all duration-150 ${corpBarClass}`}
                            style={{ width: `${corpPct}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-1 text-[clamp(0.54rem,0.64vw,0.7rem)]">
                          <span className="font-extrabold text-white">
                            {corp.hp.toLocaleString()}{' '}
                            <span className="text-slate-500">
                              / {corp.maxHp.toLocaleString()}
                            </span>
                          </span>
                          <div className="flex items-center gap-1">
                            {corp.turrets.map((tr) => (
                              <span
                                key={tr.slotIndex}
                                className={`inline-flex items-center justify-center h-3.5 min-w-[14px] px-0.5 text-[9px] font-extrabold border ${
                                  tr.state === 'ACTIVE'
                                    ? 'bg-sky-400/90 border-white text-slate-950 shadow-[0_0_6px_rgba(56,189,248,0.85)]'
                                    : tr.state === 'DESTROYED_REPAIRING'
                                    ? 'bg-amber-950/95 border-amber-400 text-amber-300 animate-pulse'
                                    : 'bg-slate-900 border-slate-700 text-slate-600'
                                }`}
                              >
                                {tr.state === 'DESTROYED_REPAIRING'
                                  ? `${Math.ceil(tr.repairRemainingSec)}`
                                  : `T${tr.slotIndex + 1}`}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* CENTER: Power Plants [A] [B] [C] + Match Timer */}
                  <div className="flex flex-col items-center justify-between gap-1 bg-black/88 border border-slate-600/80 px-2.5 py-1 shadow-[0_6px_22px_rgba(0,0,0,0.9)]">
                    <div className="flex items-center gap-1.5">
                      {telemetry.assault.powerPlants.map((plant) => {
                        const absProg = Math.min(
                          100,
                          Math.abs(plant.captureProgress)
                        );
                        let badgeStyle =
                          'bg-slate-900/95 border-slate-500/80 text-slate-200';
                        let barColor = 'bg-slate-300';

                        if (plant.isLocked) {
                          badgeStyle =
                            'bg-rose-950/95 border-rose-500 text-rose-200 shadow-[0_0_10px_rgba(244,63,94,0.6)]';
                          barColor = 'bg-rose-500';
                        } else if (plant.isContested) {
                          badgeStyle =
                            'bg-amber-950/95 border-yellow-400 text-yellow-300 animate-pulse';
                          barColor = 'bg-yellow-400';
                        } else if (plant.owner === 'corporate') {
                          badgeStyle =
                            'bg-sky-950/95 border-sky-400 text-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.45)]';
                          barColor = 'bg-sky-400';
                        } else if (plant.owner === 'mercenary') {
                          badgeStyle =
                            'bg-orange-950/95 border-orange-500 text-orange-200 shadow-[0_0_10px_rgba(249,115,22,0.45)]';
                          barColor = 'bg-orange-500';
                        } else if (plant.captureProgress > 1) {
                          barColor = 'bg-sky-400';
                        } else if (plant.captureProgress < -1) {
                          barColor = 'bg-orange-500';
                        }

                        return (
                          <div
                            key={plant.id}
                            className={`relative overflow-hidden min-w-[38px] px-2 py-0.5 rounded border-2 flex items-center justify-center gap-0.5 ${badgeStyle}`}
                          >
                            <span className="font-display text-[clamp(0.72rem,0.88vw,0.96rem)] font-extrabold leading-none">
                              {plant.id}
                            </span>
                            {plant.isLocked && (
                              <Lock className="w-2.5 h-2.5 text-rose-300 shrink-0" />
                            )}
                            <div className="absolute left-0 right-0 bottom-0 h-[3px] bg-black/75">
                              <div
                                className={`h-full transition-all duration-100 ${barColor}`}
                                style={{ width: `${absProg}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <span
                      className={`font-display text-[clamp(0.78rem,1.02vw,1.12rem)] font-extrabold tracking-widest leading-none ${
                        telemetry.tdmTimeRemaining <= 60
                          ? 'text-rose-400 animate-pulse'
                          : isMercenaryTheme
                          ? 'text-amber-300 hud-glow-amber'
                          : 'text-cyan-300 hud-glow-cyan'
                      }`}
                    >
                      {formatTdmTimer(telemetry.tdmTimeRemaining)}
                    </span>
                  </div>

                  {/* RIGHT: Mercenary Command Base HP + Siege Tier + 3 Turrets */}
                  {(() => {
                    const merc = telemetry.assault.mercenaryBase;
                    const mercPct = Math.max(
                      0,
                      Math.min(100, (merc.hp / Math.max(1, merc.maxHp)) * 100)
                    );
                    const mercBarClass =
                      mercPct <= 25
                        ? 'bg-gradient-to-r from-red-700 to-rose-400 animate-pulse'
                        : mercPct <= 50
                        ? 'bg-gradient-to-r from-amber-600 to-yellow-400'
                        : 'bg-gradient-to-r from-orange-600 to-amber-400';
                    return (
                      <div className="hud-clip-cyber-card w-[clamp(205px,18vw,270px)] bg-black/88 border-2 border-orange-500/85 px-2.5 py-1.5 shadow-[0_6px_22px_rgba(0,0,0,0.92)] flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 text-[clamp(0.52rem,0.6vw,0.66rem)] font-extrabold tracking-wider shrink-0 ${
                              merc.powerTier === 3
                                ? 'bg-rose-600 text-white animate-pulse'
                                : merc.powerTier === 2
                                ? 'bg-amber-400 text-slate-950'
                                : merc.powerTier === 1
                                ? 'bg-orange-950 text-orange-200 border border-orange-400/70'
                                : 'bg-slate-900 text-slate-500 border border-slate-700'
                            }`}
                          >
                            {t(`hud_assault_tier_${merc.powerTier}`)}
                          </span>
                          <span className="text-[clamp(0.56rem,0.66vw,0.72rem)] font-extrabold text-orange-300 tracking-wider truncate">
                            {t('hud_assault_base_merc')}
                          </span>
                        </div>

                        <div className="w-full h-2.5 bg-[#04070e] border border-orange-500/60 p-[1px] overflow-hidden">
                          <div
                            className={`h-full ml-auto transition-all duration-150 ${mercBarClass}`}
                            style={{ width: `${mercPct}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-1 text-[clamp(0.54rem,0.64vw,0.7rem)]">
                          <div className="flex items-center gap-1">
                            {merc.turrets.map((tr) => (
                              <span
                                key={tr.slotIndex}
                                className={`inline-flex items-center justify-center h-3.5 min-w-[14px] px-0.5 text-[9px] font-extrabold border ${
                                  tr.state === 'ACTIVE'
                                    ? 'bg-orange-400/90 border-white text-slate-950 shadow-[0_0_6px_rgba(249,115,22,0.85)]'
                                    : tr.state === 'DESTROYED_REPAIRING'
                                    ? 'bg-amber-950/95 border-amber-400 text-amber-300 animate-pulse'
                                    : 'bg-slate-900 border-slate-700 text-slate-600'
                                }`}
                              >
                                {tr.state === 'DESTROYED_REPAIRING'
                                  ? `${Math.ceil(tr.repairRemainingSec)}`
                                  : `T${tr.slotIndex + 1}`}
                              </span>
                            ))}
                          </div>
                          <span className="font-extrabold text-white">
                            {merc.hp.toLocaleString()}{' '}
                            <span className="text-slate-500">
                              / {merc.maxHp.toLocaleString()}
                            </span>
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </>
            ) : (
              <>
                {/* Segmented [Chosen Faction Box] - [VS Box] - [Opposing Faction Box] */}
                <div className="flex items-center gap-2 font-mono-tabular">
                  {/* [Allied / Chosen Faction Score Box] */}
                  <div className="faction-themed-panel flex items-center gap-2.5 px-3 py-1">
                    <span
                      className={`inline-block w-2 h-2 rounded-full ${
                        isMercenaryTheme
                          ? 'bg-orange-500 shadow-[0_0_8px_#f97316]'
                          : 'bg-sky-400 shadow-[0_0_8px_#38bdf8]'
                      }`}
                    />
                    <div className="flex flex-col text-left">
                      <span
                        className={`text-[clamp(0.64rem,0.74vw,0.82rem)] font-extrabold tracking-wider leading-tight ${
                          isMercenaryTheme ? 'text-orange-400' : 'text-sky-400'
                        }`}
                      >
                        {isMercenaryTheme
                          ? t('faction_mercenary')
                          : t('faction_corporate')}{' '}
                        {isMercenaryTheme
                          ? telemetry.redAliveCount
                          : telemetry.blueAliveCount}
                      </span>
                    </div>
                    <span className="font-display text-[clamp(1.15rem,1.6vw,1.75rem)] font-extrabold text-white ml-1 leading-none drop-shadow-[0_2px_6px_rgba(56,189,248,0.6)]">
                      {isMercenaryTheme
                        ? telemetry.redTeamScore
                        : telemetry.blueTeamScore}
                    </span>
                  </div>

                  {/* [VS 박스] */}
                  <div className="px-2 py-1 rounded bg-black/90 border border-amber-400/75 text-[clamp(0.62rem,0.74vw,0.82rem)] text-amber-400 font-extrabold tracking-widest shadow-[0_4px_14px_rgba(0,0,0,0.85)]">
                    vs
                  </div>

                  {/* [Opposing Faction Score Box] */}
                  <div className="hud-clip-cyber-card flex items-center gap-2.5 bg-black/88 border-2 border-rose-500/85 px-3 py-1 shadow-[0_6px_22px_rgba(0,0,0,0.9)]">
                    <span className="font-display text-[clamp(1.15rem,1.6vw,1.75rem)] font-extrabold text-white mr-1 leading-none drop-shadow-[0_2px_6px_rgba(244,63,94,0.6)]">
                      {isMercenaryTheme
                        ? telemetry.blueTeamScore
                        : telemetry.redTeamScore}
                    </span>
                    <div className="flex flex-col text-right">
                      <span className="text-[clamp(0.64rem,0.74vw,0.82rem)] font-extrabold text-rose-400 tracking-wider leading-tight">
                        {isMercenaryTheme
                          ? telemetry.blueAliveCount
                          : telemetry.redAliveCount}{' '}
                        {isMercenaryTheme
                          ? t('faction_corporate')
                          : t('faction_mercenary')}
                      </span>
                    </div>
                    <span className="inline-block w-2 h-2 rounded-full bg-rose-500 shadow-[0_0_8px_#f43f5e]" />
                  </div>
                </div>

                {/* TDM 10-Minute Match Timer (`[09:59]`) & 40-Kill Target Score directly below Team Scoreboard */}
                <div className="faction-themed-panel flex items-center gap-2 px-3.5 py-0.5 font-mono-tabular">
                  <span
                    className={`font-display text-[clamp(0.86rem,1.12vw,1.25rem)] font-extrabold tracking-widest ${
                      telemetry.tdmTimeRemaining <= 60
                        ? 'text-rose-400 animate-pulse'
                        : isMercenaryTheme
                        ? 'text-amber-300 hud-glow-amber'
                        : 'text-cyan-300 hud-glow-cyan'
                    }`}
                  >
                    {formatTdmTimer(telemetry.tdmTimeRemaining)}
                  </span>
                  <span className="text-slate-600">|</span>
                  <span className="text-[clamp(0.58rem,0.68vw,0.76rem)] font-extrabold text-amber-400 tracking-wider">
                    {telemetry.pvpSubMode === 'domination'
                      ? t('status_target_score')
                      : t('status_target_kills')}
                    : {telemetry.tdmTargetScore}
                  </span>
                </div>

                {/* [Phase 77 Requirement 6] Domination Control Point [A] [B] [C] Status Badges */}
                {telemetry.pvpSubMode === 'domination' &&
                  telemetry.dominationZones.length > 0 && (
                    <div className="flex items-center gap-2 font-mono-tabular">
                      {telemetry.dominationZones.map((zone) => {
                        const absProg = Math.min(100, Math.abs(zone.progress));
                        let badgeStyle =
                          'bg-slate-900/90 border-slate-400/70 text-slate-100';
                        let barColor = 'bg-slate-300';

                        if (zone.isLocked) {
                          if (zone.owner === 'blue') {
                            badgeStyle =
                              'bg-blue-950/92 border-blue-700/90 text-blue-300';
                            barColor = 'bg-blue-700';
                          } else {
                            badgeStyle =
                              'bg-red-950/92 border-red-800/90 text-red-300';
                            barColor = 'bg-red-800';
                          }
                        } else if (zone.isContested) {
                          badgeStyle =
                            'bg-amber-950/92 border-yellow-400 text-yellow-300 animate-pulse shadow-[0_0_12px_rgba(250,204,21,0.55)]';
                          barColor = 'bg-yellow-400';
                        } else if (zone.owner === 'blue') {
                          badgeStyle =
                            'bg-sky-950/92 border-sky-400 text-sky-200 shadow-[0_0_10px_rgba(56,189,248,0.4)]';
                          barColor = 'bg-sky-400';
                        } else if (zone.owner === 'red') {
                          badgeStyle =
                            'bg-rose-950/92 border-rose-500 text-rose-200 shadow-[0_0_10px_rgba(239,68,68,0.4)]';
                          barColor = 'bg-rose-500';
                        } else if (zone.progress > 1) {
                          barColor = 'bg-sky-400';
                        } else if (zone.progress < -1) {
                          barColor = 'bg-rose-500';
                        }

                        return (
                          <div
                            key={zone.id}
                            className={`relative overflow-hidden min-w-[44px] px-2.5 py-1 rounded border-2 flex items-center justify-center gap-1 shadow-[0_4px_12px_rgba(0,0,0,0.85)] ${badgeStyle}`}
                          >
                            <span className="font-display text-[clamp(0.76rem,0.92vw,1.02rem)] font-extrabold leading-none">
                              {zone.id}
                            </span>
                            {zone.isLocked && (
                              <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                            )}
                            <div className="absolute left-0 right-0 bottom-0 h-[3px] bg-black/70">
                              <div
                                className={`h-full transition-all duration-100 ${barColor}`}
                                style={{ width: `${absProg}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            {/* Segmented Survival Status Boxes ([WAVE] - [REMAINING] - [KILLS] - [LIVES]) */}
            <div className="flex items-center gap-2 font-mono-tabular">
              {/* [WAVE 박스] */}
              <div className="hud-clip-cyber-card flex items-center gap-1.5 bg-black/88 border-2 border-cyan-400/85 px-3 py-1 shadow-[0_6px_20px_rgba(0,0,0,0.88)]">
                <span className="text-[clamp(0.6rem,0.7vw,0.78rem)] text-cyan-400 font-extrabold">
                  {t('status_wave')}
                </span>
                <span className="font-display text-[clamp(1.05rem,1.4vw,1.55rem)] font-extrabold tracking-wider text-white leading-none hud-glow-cyan">
                  {telemetry.currentWave}
                </span>
              </div>

              {/* [잔여 적수 박스] */}
              <div className="hud-clip-cyber-card flex items-center gap-1.5 bg-black/88 border-2 border-rose-400/85 px-3 py-1 shadow-[0_6px_20px_rgba(0,0,0,0.88)]">
                <span className="text-[clamp(0.6rem,0.7vw,0.78rem)] text-rose-400 font-extrabold">
                  {t('status_remaining_enemies')}
                </span>
                <span className="font-display text-[clamp(1.05rem,1.4vw,1.55rem)] font-extrabold text-rose-300 leading-none">
                  {telemetry.waveRemainingEnemies}
                  <span className="text-[clamp(0.68rem,0.82vw,0.92rem)] text-slate-400">
                    /{telemetry.waveTotalQuota}
                  </span>
                </span>
              </div>

              {/* [킬 수 박스] */}
              <div className="hud-clip-cyber-card flex items-center gap-1.5 bg-black/88 border-2 border-amber-400/85 px-3 py-1 shadow-[0_6px_20px_rgba(0,0,0,0.88)]">
                <span className="text-[clamp(0.6rem,0.7vw,0.78rem)] text-amber-400 font-extrabold">
                  {t('status_kills')}
                </span>
                <span className="font-display text-[clamp(1.05rem,1.4vw,1.55rem)] font-extrabold text-amber-300 leading-none">
                  {telemetry.enemiesDestroyed}
                </span>
              </div>

              {/* [목숨 박스] */}
              <div className="hud-clip-cyber-card flex items-center gap-1.5 bg-black/88 border-2 border-emerald-400/85 px-3 py-1 shadow-[0_6px_20px_rgba(0,0,0,0.88)]">
                <span className="text-[clamp(0.6rem,0.7vw,0.78rem)] text-emerald-400 font-extrabold">
                  {t('status_lives')}
                </span>
                <span className="font-display text-[clamp(1.0rem,1.35vw,1.48rem)] font-extrabold text-emerald-300 leading-none">
                  {telemetry.survivalLives}/{telemetry.survivalMaxLives}
                </span>
              </div>
            </div>

            {/* [Phase 84 & Phase 90] Dedicated Top-Center ANNIHILATOR Boss Durability Gauge Bar */}
            {telemetry.bossActive && telemetry.bossMaxHp > 0 && (
              <div className="hud-clip-cyber-card w-[clamp(340px,38vw,540px)] bg-[#080508]/95 border-2 border-rose-500/95 px-4 py-2 shadow-[0_0_26px_rgba(244,63,94,0.55)] flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 font-mono-tabular">
                  <div className="flex items-center gap-2">
                    <span className="inline-block w-1.5 h-3.5 bg-rose-500 shadow-[0_0_8px_#f43f5e]" />
                    <span className="font-display text-[clamp(0.76rem,0.92vw,1.02rem)] font-extrabold tracking-[0.12em] text-amber-300">
                      {t('boss_hud_title')}
                    </span>
                  </div>
                  <span className="font-display text-[clamp(0.76rem,0.92vw,1.02rem)] font-extrabold text-rose-300 tracking-wider">
                    {telemetry.bossHp} / {telemetry.bossMaxHp}
                  </span>
                </div>

                {/* Boss HP Gauge Track with 25% / 50% / 75% Container Reinforcement Threshold Ticks */}
                <div className="relative w-full h-3.5 bg-[#03050a] border border-rose-500/80 overflow-hidden p-[1.5px]">
                  <div
                    className="h-full bg-gradient-to-r from-rose-700 via-red-500 to-amber-400 transition-all duration-100 shadow-[0_0_14px_rgba(244,63,94,0.85)]"
                    style={{
                      width: `${Math.max(
                        0,
                        Math.min(
                          100,
                          (telemetry.bossHp / telemetry.bossMaxHp) * 100
                        )
                      )}%`,
                    }}
                  />
                  <div className="absolute top-0 bottom-0 left-1/4 w-[1.5px] bg-amber-300/60 pointer-events-none" />
                  <div className="absolute top-0 bottom-0 left-1/2 w-[1.5px] bg-amber-300/60 pointer-events-none" />
                  <div className="absolute top-0 bottom-0 left-3/4 w-[1.5px] bg-amber-300/60 pointer-events-none" />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Top-Right Telemetry Pill & Real-Time TDM Kill Feed */}
        <div className="flex flex-col items-end gap-1.5">
          <div className="faction-themed-panel hidden sm:flex items-center gap-2 text-[clamp(0.6rem,0.7vw,0.78rem)] font-mono-tabular font-bold text-slate-200 px-2.5 py-1">
            <span
              className={`font-extrabold ${
                isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
              }`}
            >
              {currentMapShortName}
            </span>
            <span>·</span>
            <span>
              SPD: {telemetry.speed.toFixed(1)}/
              {currentFrameSpec.maxSpeed.toFixed(1)} m/s
            </span>
            <span>·</span>
            <span className="text-emerald-400 font-extrabold">
              {t('hud_xray_on')}
            </span>
          </div>

          {/* Real-Time TDM Kill Feed Notification Stack (Top-Right) */}
          {telemetry.gameMode === 'tdm' && telemetry.killFeed.length > 0 && (
            <div
              className="flex flex-col items-end gap-1"
              aria-live="polite"
            >
              {telemetry.killFeed.map((entry) => {
                const isFading = entry.age > 4.8;
                const playerTeam = isMercenaryTheme ? 'red' : 'blue';
                const killerIsAlly = entry.killerTeam === playerTeam;
                const victimIsAlly = entry.victimTeam === playerTeam;
                return (
                  <div
                    key={entry.id}
                    className={`hud-clip-cyber-card flex items-center gap-1.5 bg-black/90 border px-2.5 py-0.5 font-mono-tabular text-[clamp(0.62rem,0.74vw,0.82rem)] tracking-wide shadow-[0_4px_14px_rgba(0,0,0,0.8)] transition-opacity duration-300 ${
                      killerIsAlly
                        ? isMercenaryTheme
                          ? 'border-orange-500/80'
                          : 'border-sky-500/75'
                        : 'border-rose-500/75'
                    } ${isFading ? 'opacity-45' : 'opacity-95'}`}
                  >
                    <span
                      className={
                        killerIsAlly
                          ? isMercenaryTheme
                            ? 'text-orange-400 font-extrabold'
                            : 'text-sky-400 font-extrabold'
                          : 'text-rose-400 font-extrabold'
                      }
                    >
                      {entry.killerName}
                    </span>
                    <span className="text-slate-300 text-[clamp(0.56rem,0.66vw,0.72rem)] lowercase">
                      {t('hud_killfeed_destroyed')}
                    </span>
                    <span
                      className={
                        victimIsAlly
                          ? isMercenaryTheme
                            ? 'text-orange-400 font-extrabold'
                            : 'text-sky-400 font-extrabold'
                          : 'text-rose-400 font-extrabold'
                      }
                    >
                      {entry.victimName}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </header>

      {/* =====================================================================
          TIER 2 SAFE ZONE (top: 94px, z-15): 1-Line Tactical Feed Dedicated Layer
          (Assault Overcharge / Base Damage / Artillery, Domination Lockdown,
           Boss Tactical Maneuvers, Respawn Shield, & [B] Lock Notice)
         ===================================================================== */}
      {uiGameState === 'PLAYING' && (
        <div
          className={`pointer-events-none fixed left-1/2 -translate-x-1/2 z-[15] flex flex-col items-center gap-1.5 ${
            telemetry.gameMode === 'survival' && telemetry.bossActive
              ? 'top-[122px]'
              : 'top-[94px]'
          }`}
        >
          {/* Assault Tier 3 Overcharge Compact Warning Strip */}
          {telemetry.gameMode === 'tdm' &&
            telemetry.pvpSubMode === 'assault' &&
            telemetry.assault &&
            telemetry.assault.overchargePhase !== 'IDLE' && (
              <div className="qv-intermission-bar flex flex-col gap-0.5 px-5 py-1 border-y border-rose-500/80 text-rose-100 font-mono-tabular min-w-[320px]">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 animate-pulse shrink-0" />
                    <span className="text-[clamp(0.62rem,0.74vw,0.8rem)] font-extrabold tracking-wider whitespace-nowrap">
                      {telemetry.assault.overchargeFaction === 'corporate'
                        ? t('faction_corporate')
                        : t('faction_mercenary')}{' '}
                      ·{' '}
                      {telemetry.assault.overchargePhase === 'CHARGING'
                        ? t('hud_assault_overcharge_alert')
                        : t('hud_assault_overcharge_cooldown')}
                    </span>
                  </div>
                  <span className="font-display text-[clamp(0.76rem,0.92vw,1.02rem)] font-extrabold text-amber-300 tracking-wider shrink-0">
                    {telemetry.assault.overchargeTimeRemaining.toFixed(1)}s
                  </span>
                </div>
                {telemetry.assault.overchargePhase === 'CHARGING' && (
                  <div className="w-full h-[2px] bg-black/75 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500 transition-all duration-100"
                      style={{
                        width: `${Math.round(
                          telemetry.assault.overchargeProgress * 100
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            )}

          {/* Assault Base Hull Damage & Artillery 1-Line Feed */}
          {telemetry.gameMode === 'tdm' &&
            telemetry.pvpSubMode === 'assault' &&
            telemetry.assault &&
            telemetry.assault.activeAlertKey && (
              <div
                className={`qv-intermission-bar flex items-center gap-2 px-5 py-1 border-y font-mono-tabular ${
                  telemetry.assault.activeAlertTone === 'critical'
                    ? 'border-rose-500/85 text-rose-200 animate-pulse'
                    : telemetry.assault.activeAlertTone === 'warning'
                    ? 'border-amber-400/85 text-amber-200'
                    : 'border-cyan-400/85 text-cyan-200'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[clamp(0.62rem,0.74vw,0.8rem)] font-extrabold tracking-wider whitespace-nowrap">
                  {t(telemetry.assault.activeAlertKey)}
                </span>
              </div>
            )}

          {/* Domination Second-Half Outer Sector Lockdown 1-Line Feed */}
          {telemetry.gameMode === 'tdm' &&
            telemetry.pvpSubMode === 'domination' &&
            telemetry.dominationLockdownBannerTimer > 0 && (
              <div className="qv-intermission-bar flex items-center gap-2 px-5 py-1 border-y border-amber-400/85 text-amber-200 font-mono-tabular animate-pulse">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-[clamp(0.64rem,0.78vw,0.86rem)] font-extrabold tracking-wider whitespace-nowrap">
                  {t('hud_domination_lockdown_banner')}
                </span>
              </div>
            )}

          {/* Boss Tactical Maneuver 1-Line Feed (Takeoff / Landing / Reinforcement; Entry uses Tier 3 Crimson Wing Banner) */}
          {telemetry.gameMode === 'survival' &&
            telemetry.bossAlertBannerType !== null &&
            telemetry.bossAlertBannerType !== 'entry' && (
              <div className="qv-intermission-bar flex items-center gap-2 px-5 py-1 border-y border-rose-500/85 text-amber-200 font-mono-tabular animate-pulse">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-[clamp(0.64rem,0.78vw,0.86rem)] font-extrabold tracking-widest whitespace-nowrap">
                  {telemetry.bossAlertBannerType === 'takeoff'
                    ? t('boss_takeoff_alert_banner')
                    : telemetry.bossAlertBannerType === 'landing'
                    ? t('boss_landing_alert_banner')
                    : t('boss_reinforce_alert_banner')}
                </span>
              </div>
            )}

          {/* Respawn Invincibility Shield 1-Line Indicator */}
          {!telemetry.isRespawnWaiting && telemetry.isPlayerInvincible && (
            <div className="qv-intermission-bar flex items-center gap-1.5 px-4 py-1 border-y border-sky-400/70 font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)] font-extrabold text-sky-300 whitespace-nowrap">
              <Shield className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>
                {t('hud_respawn_shield_active')} (
                {telemetry.playerInvincibilityTimer.toFixed(1)}s) ·{' '}
                {t('hud_respawn_shield_cancel_hint')}
              </span>
            </div>
          )}

          {/* [B] Armory Swap Locked 1-Line Notice */}
          {swapLockNotice && !telemetry.canSwapParts && (
            <div className="qv-intermission-bar px-4 py-1 border-y border-rose-500/85 font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)] font-extrabold text-rose-300 tracking-wide whitespace-nowrap">
              {t('hud_swap_locked_toast')}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          IN-GAME RUNTIME WEAPON / MAIN FRAME SWAP OVERLAY ('SWAP_MENU' via 'B' Key)
         ===================================================================== */}
      <div
        ref={swapMenuLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-30 flex flex-col justify-between py-2.5 px-3.5 bg-gradient-to-b from-black/75 via-transparent to-black/82 pointer-events-none"
      >
        {/* Top Bar (`max-w-[780px]`) */}
        <div className="faction-themed-panel flex items-center justify-between w-full max-w-[780px] mx-auto px-3.5 py-1.5 pointer-events-auto">
          <div className="flex items-center gap-2">
            <Wrench
              className={`w-4 h-4 ${
                isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
              }`}
            />
            <div>
              <div
                className={`text-[clamp(0.58rem,0.68vw,0.74rem)] font-mono-tabular font-bold tracking-widest ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                }`}
              >
                {telemetry.gameMode === 'tdm' && telemetry.isRespawnWaiting
                  ? telemetry.isTdmRespawnReady
                    ? t('swap_tdm_respawn_ready_banner')
                    : `${t('swap_tdm_respawn_wait_banner')} ${telemetry.respawnWaitTimer.toFixed(
                        1
                      )}s`
                  : telemetry.survivalPhase === 'RESPAWN_WAIT'
                  ? `${t('swap_surv_respawn_wait_banner')} ${telemetry.respawnWaitTimer.toFixed(
                      1
                    )}s`
                  : telemetry.survivalPhase === 'BOSS_STAGING_PREP'
                  ? `${t('swap_boss_staging_banner')} ${formatTdmTimer(
                      telemetry.bossPrepTimer
                    )}`
                  : telemetry.survivalPhase === 'WAVE_CLEAR_WAIT'
                  ? `${t('swap_surv_wave_clear_banner')} ${telemetry.waveIntermissionTimer.toFixed(
                      1
                    )}s`
                  : t('swap_field_rearm_banner')}
              </div>
              <h2 className="font-display text-[clamp(0.76rem,0.92vw,1.02rem)] font-extrabold text-white tracking-wider">
                {t('swap_header_title')}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {telemetry.gameMode === 'tdm' &&
              telemetry.isRespawnWaiting &&
              telemetry.isTdmRespawnReady && (
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.triggerTdmRespawnIfReady();
                    setUIState('PLAYING');
                  }}
                  className="faction-cta-button animate-pulse px-2.5 py-1 font-display text-[clamp(0.66rem,0.78vw,0.86rem)] font-extrabold tracking-wider cursor-pointer"
                >
                  {t('ui_space_click_base_respawn')}
                </button>
              )}
            {telemetry.gameMode === 'survival' && (
              <button
                type="button"
                onClick={() => {
                  if (telemetry.survivalPhase === 'BOSS_STAGING_PREP') {
                    engineRef.current?.togglePlayerBossPrepReady();
                  } else {
                    engineRef.current?.skipWaitTimer();
                    setUIState('PLAYING');
                  }
                }}
                className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-display text-[clamp(0.66rem,0.78vw,0.86rem)] font-extrabold tracking-wider rounded cursor-pointer"
              >
                {telemetry.survivalPhase === 'BOSS_STAGING_PREP'
                  ? t('boss_staging_ready_btn')
                  : t('ui_f5_start_now')}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setUIState(engineRef.current?.isCustomIntroActive() ? 'COUNTDOWN' : 'PLAYING')
              }
              className="faction-cta-button px-3 py-1 font-display text-[clamp(0.66rem,0.78vw,0.86rem)] font-extrabold tracking-wider cursor-pointer"
            >
              {t('ui_resume_combat')}
            </button>
          </div>
        </div>

        {/* [Phase 61] SWAP_MENU Tab 2 ('weapons'): Expanded Left & Right Weapon Panels with ZERO text truncation */}
        <div
          style={{ display: loadoutTab === 'weapons' ? 'flex' : 'none' }}
          className="w-full items-center justify-between my-auto px-2 pointer-events-none"
        >
          {/* Far-Left Edge: Expanded Left Arm Weapon Selector */}
          <div className="faction-themed-panel w-[clamp(310px,31vw,430px)] max-w-[430px] p-3.5 pointer-events-auto">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-slate-800">
              <div className="flex items-center gap-1.5">
                <Crosshair
                  className={`w-4 h-4 ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                  }`}
                />
                <span
                  className={`font-display text-[clamp(0.78rem,0.92vw,1.02rem)] font-extrabold tracking-wider ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                  }`}
                >
                  {t('mech_left_arm_lmb')}
                </span>
              </div>
              <span
                className={`text-[clamp(0.62rem,0.72vw,0.8rem)] font-mono-tabular font-bold ${
                  isMercenaryTheme ? 'text-amber-300' : 'text-cyan-300'
                }`}
              >
                LEFT
              </span>
            </div>

            <div
              className="flex flex-col gap-1.5"
              onMouseLeave={handleLoadoutCardLeave}
            >
              {WEAPON_KEYS.map((wType) => {
                const summary = computeWeaponCardSummary(wType);
                const active = telemetry.leftWeapon.id === wType;
                return (
                  <button
                    key={wType}
                    type="button"
                    onClick={() => engineRef.current?.setLeftWeaponType(wType)}
                    onMouseEnter={(e) =>
                      handleWeaponCardEnter('left', wType, e.currentTarget)
                    }
                    onMouseLeave={handleLoadoutCardLeave}
                    className={`px-3 py-2 rounded border text-left transition-all cursor-pointer ${
                      active
                        ? 'faction-slot-active'
                        : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[clamp(0.76rem,0.88vw,0.96rem)] font-extrabold truncate">
                        {t(`weapon_name_${wType}`)}
                      </span>
                      <span
                        className={`text-[clamp(0.56rem,0.66vw,0.72rem)] font-mono-tabular font-bold shrink-0 px-1.5 py-0.5 border ${
                          isMercenaryTheme
                            ? 'text-amber-200 bg-orange-950/60 border-orange-500/40'
                            : 'text-cyan-200 bg-cyan-950/60 border-cyan-500/40'
                        }`}
                      >
                        {t(summary.ammoTagKey)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_firepower')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              isMercenaryTheme ? 'bg-amber-400' : 'bg-cyan-400'
                            }`}
                            style={{ width: `${summary.firepowerPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.damage}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_reload')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-400"
                            style={{ width: `${summary.reloadSpeedPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.reloadDuration.toFixed(1)}s
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center Safe Zone: Zoomed-in Live 3D Player Mech Preview */}

          {/* Far-Right Edge: Expanded Right Arm Weapon Selector */}
          <div className="faction-themed-panel w-[clamp(310px,31vw,430px)] max-w-[430px] p-3.5 pointer-events-auto">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-slate-800">
              <div className="flex items-center gap-1.5">
                <Crosshair
                  className={`w-4 h-4 ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-sky-400'
                  }`}
                />
                <span
                  className={`font-display text-[clamp(0.78rem,0.92vw,1.02rem)] font-extrabold tracking-wider ${
                    isMercenaryTheme ? 'text-orange-400' : 'text-sky-400'
                  }`}
                >
                  {t('mech_right_arm_rmb')}
                </span>
              </div>
              <span
                className={`text-[clamp(0.62rem,0.72vw,0.8rem)] font-mono-tabular font-bold ${
                  isMercenaryTheme ? 'text-amber-300' : 'text-sky-300'
                }`}
              >
                RIGHT
              </span>
            </div>

            <div
              className="flex flex-col gap-1.5"
              onMouseLeave={handleLoadoutCardLeave}
            >
              {WEAPON_KEYS.map((wType) => {
                const summary = computeWeaponCardSummary(wType);
                const active = telemetry.rightWeapon.id === wType;
                return (
                  <button
                    key={wType}
                    type="button"
                    onClick={() => engineRef.current?.setRightWeaponType(wType)}
                    onMouseEnter={(e) =>
                      handleWeaponCardEnter('right', wType, e.currentTarget)
                    }
                    onMouseLeave={handleLoadoutCardLeave}
                    className={`px-3 py-2 rounded border text-left transition-all cursor-pointer ${
                      active
                        ? 'faction-slot-active'
                        : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[clamp(0.76rem,0.88vw,0.96rem)] font-extrabold truncate">
                        {t(`weapon_name_${wType}`)}
                      </span>
                      <span
                        className={`text-[clamp(0.56rem,0.66vw,0.72rem)] font-mono-tabular font-bold shrink-0 px-1.5 py-0.5 border ${
                          isMercenaryTheme
                            ? 'text-amber-200 bg-orange-950/60 border-orange-500/40'
                            : 'text-sky-200 bg-sky-950/60 border-sky-500/40'
                        }`}
                      >
                        {t(summary.ammoTagKey)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 mt-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_firepower')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              isMercenaryTheme ? 'bg-amber-400' : 'bg-sky-400'
                            }`}
                            style={{ width: `${summary.firepowerPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.damage}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[clamp(0.56rem,0.64vw,0.7rem)] font-mono-tabular text-slate-400 shrink-0">
                          {t('card_mini_reload')}
                        </span>
                        <div className="flex-1 h-1.5 bg-slate-900 border border-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-400"
                            style={{ width: `${summary.reloadSpeedPct}%` }}
                          />
                        </div>
                        <span className="text-[clamp(0.58rem,0.66vw,0.72rem)] font-mono-tabular font-bold text-slate-200 shrink-0">
                          {summary.reloadDuration.toFixed(1)}s
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Area: [TAB 1 Main Frame Panel] + [Tab Switcher Buttons] */}
        <div className="flex flex-col items-center gap-2.5 w-full max-w-[1040px] mx-auto pointer-events-auto">
          <div
            style={{ display: loadoutTab === 'frame' ? 'block' : 'none' }}
            className="faction-themed-panel w-full px-4 py-3"
          >
            <div className="flex flex-col gap-2 mb-2.5 pb-2 border-b border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Shield
                    className={`w-4 h-4 ${
                      isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                    }`}
                  />
                  <span
                    className={`font-display text-[clamp(0.76rem,0.9vw,1.0rem)] font-extrabold tracking-wider ${
                      isMercenaryTheme ? 'text-orange-400' : 'text-cyan-300'
                    }`}
                  >
                    {t('mech_main_frame_and_camo')}
                  </span>
                </div>
                <Palette className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 w-full">
                {CAMO_KEYS.map((cId) => {
                  const camo = CAMO_PALETTES[cId];
                  const active = telemetry.camoId === cId;
                  const primaryColor = `#${camo.primaryHex
                    .toString(16)
                    .padStart(6, '0')}`;
                  const visorColor = `#${camo.visorHex
                    .toString(16)
                    .padStart(6, '0')}`;
                  return (
                    <button
                      key={cId}
                      type="button"
                      onClick={() => engineRef.current?.setCamoPalette(cId)}
                      className={`flex items-center justify-center gap-1.5 px-2 py-1 rounded text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold border cursor-pointer whitespace-nowrap overflow-hidden ${
                        active
                          ? 'faction-slot-active'
                          : 'bg-[#070b12] border-slate-800 text-slate-400 hover:border-slate-600'
                      }`}
                    >
                      <span
                        className="inline-flex items-center justify-center w-3 h-3 rounded-full border border-white/35 shrink-0"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <span
                          className="inline-block w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: visorColor }}
                        />
                      </span>
                      <span className="truncate">{t(`camo_${cId}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="grid grid-cols-1 md:grid-cols-3 gap-3"
              onMouseLeave={handleLoadoutCardLeave}
            >
              {MAIN_FRAME_KEYS.map((fType) => {
                const spec = MAIN_FRAMES_CONFIG[fType];
                const active = telemetry.mainFrameType === fType;
                return (
                  <button
                    key={fType}
                    type="button"
                    onClick={() => engineRef.current?.setMainFrameType(fType)}
                    onMouseEnter={(e) =>
                      handleFrameCardEnter(fType, e.currentTarget)
                    }
                    onMouseLeave={handleLoadoutCardLeave}
                    className={`px-3.5 py-2.5 rounded border text-left transition-all cursor-pointer ${
                      active
                        ? 'faction-slot-active'
                        : 'bg-[#070b12]/90 border-slate-800 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-display text-[clamp(0.8rem,0.94vw,1.04rem)] font-extrabold break-words">
                        {t(`frame_${fType}_full`)}
                      </span>
                      <span
                        className={`text-[clamp(0.62rem,0.72vw,0.78rem)] font-mono-tabular font-bold shrink-0 ${
                          isMercenaryTheme ? 'text-amber-300' : 'text-cyan-300'
                        }`}
                      >
                        {spec.codeName}
                      </span>
                    </div>
                    <div className="text-[clamp(0.64rem,0.74vw,0.82rem)] font-mono-tabular text-slate-100 break-words leading-relaxed mt-1.5">
                      {t(`frame_${fType}`)} | {t('stat_hp_label')}: {spec.maxHp} |{' '}
                      {t('stat_thruster_label')}: {spec.maxThruster} |{' '}
                      {t('stat_spd_label')}: {spec.maxSpeed}m/s
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Two Large Loadout Tab Switcher Buttons ([ 메인 프레임 설정 ] / [ 무장 설정 ]) */}
          <div className="grid grid-cols-2 gap-3 w-full max-w-[680px]">
            <button
              type="button"
              onClick={() => setLoadoutTab('frame')}
              className={`faction-themed-panel flex items-center justify-center gap-2 px-5 py-2.5 font-display text-[clamp(0.78rem,0.94vw,1.04rem)] font-extrabold tracking-wider transition-all cursor-pointer ${
                loadoutTab === 'frame'
                  ? 'faction-slot-active scale-[1.02]'
                  : 'opacity-75 hover:opacity-100 text-slate-300'
              }`}
            >
              <Shield
                className={`w-4 h-4 ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                }`}
              />
              <span>{t('loadout_tab_frame')}</span>
            </button>

            <button
              type="button"
              onClick={() => setLoadoutTab('weapons')}
              className={`faction-themed-panel flex items-center justify-center gap-2 px-5 py-2.5 font-display text-[clamp(0.78rem,0.94vw,1.04rem)] font-extrabold tracking-wider transition-all cursor-pointer ${
                loadoutTab === 'weapons'
                  ? 'faction-slot-active scale-[1.02]'
                  : 'opacity-75 hover:opacity-100 text-slate-300'
              }`}
            >
              <Crosshair
                className={`w-4 h-4 ${
                  isMercenaryTheme ? 'text-orange-400' : 'text-cyan-400'
                }`}
              />
              <span>{t('loadout_tab_weapons')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          PAUSE MODAL ('PAUSED' via 'ESC' Key)
         ===================================================================== */}
      <div
        ref={pausedLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-30 flex items-center justify-center bg-[#060911]/82 backdrop-blur-md p-4 pointer-events-auto"
      >
        <div className="hud-clip-cyber-card hud-panel-shadow w-full max-w-[360px] bg-black/95 border border-slate-700 p-5 flex flex-col items-center text-center gap-3">
          <div className="w-10 h-10 rounded-full bg-amber-500/10 border border-amber-500/50 flex items-center justify-center text-amber-400">
            <Pause className="w-4 h-4" />
          </div>

          <div>
            <div className="text-[clamp(0.6rem,0.7vw,0.76rem)] font-mono-tabular font-bold text-amber-400 tracking-[0.2em] mb-0.5">
              {t('ui_pause_system_badge')}
            </div>
            <h2 className="font-display text-[clamp(1.1rem,1.4vw,1.5rem)] font-extrabold text-white tracking-wider">
              {t('ui_pause_title')}
            </h2>
          </div>

          <div className="flex flex-col w-full gap-2">
            <button
              type="button"
              onClick={() => setUIState('PLAYING')}
              className="w-full py-2 px-4 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-display text-[clamp(0.72rem,0.84vw,0.92rem)] font-extrabold tracking-wider rounded flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{t('ui_resume_game')}</span>
            </button>

            <button
              type="button"
              disabled={!telemetry.canSwapParts}
              onClick={() => {
                if (telemetry.canSwapParts) {
                  setUIState('SWAP_MENU');
                }
              }}
              className={`w-full py-2 px-4 border font-display text-[clamp(0.7rem,0.82vw,0.9rem)] font-extrabold tracking-wider rounded flex items-center justify-center gap-1.5 ${
                telemetry.canSwapParts
                  ? 'bg-[#111827] hover:bg-slate-800 text-slate-100 border-slate-600 cursor-pointer'
                  : 'bg-[#090d16] text-slate-600 border-slate-800/80 cursor-not-allowed'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              <span>
                {telemetry.canSwapParts
                  ? t('ui_swap_parts_btn_open')
                  : t('ui_swap_parts_btn_locked')}
              </span>
            </button>

            <button
              type="button"
              onClick={handleReturnToModeSelect}
              className="w-full py-2 px-4 bg-[#111827] hover:bg-slate-800 text-slate-200 hover:text-white border border-slate-700 font-display text-[clamp(0.7rem,0.82vw,0.9rem)] font-extrabold tracking-wider rounded flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MapIcon className="w-3.5 h-3.5 text-cyan-400" />
              <span>{t('ui_return_to_mode_select')}</span>
            </button>

            <button
              type="button"
              onClick={handleReturnToTitle}
              className="w-full py-2 px-4 bg-[#111827] hover:bg-rose-950/60 text-slate-200 hover:text-rose-300 border border-slate-700 hover:border-rose-500/60 font-display text-[clamp(0.7rem,0.82vw,0.9rem)] font-extrabold tracking-wider rounded flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('ui_return_to_title')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          [PHASE 87] IN-GAME TAB KEY TOGGLE TACTICAL STATUS OVERLAY
          Mounted ONLY while open during PLAYING (0% DOM / Canvas cost when closed)
         ===================================================================== */}
      {uiGameState === 'PLAYING' && isTabOverlayOpen && (
        <TabStatusOverlay engineRef={engineRef} telemetry={telemetry} />
      )}

      {/* =====================================================================
          STATE 8: RESULT SCREEN ('RESULT' — Phase 87 Victory/Defeat Report, MVP/SMVP & Rank)
         ===================================================================== */}
      <div
        ref={resultLayerRef}
        style={{ display: 'none' }}
        className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 pointer-events-auto"
      >
        {uiGameState === 'RESULT' && (
          <MatchResultOverlay
            telemetry={telemetry}
            isMercenaryTheme={isMercenaryTheme}
            currentFrameLocalizedName={currentFrameLocalizedName}
            currentCamoLocalizedName={currentCamoLocalizedName}
            onRedeploy={handleRedeploy}
            onReturnToTitle={handleReturnToTitle}
          />
        )}
      </div>

      {/* =====================================================================
          [PHASE 90 REQUIREMENT 3] ANNIHILATOR BOSS INTRO CINEMATIC OVERLAY
          Letterbox bars + Dramatic Lower-Center Title Banner + [SPACE] Skip
         ===================================================================== */}
      {uiGameState === 'BOSS_INTRO' && (
        <div className="fixed inset-0 z-[52] pointer-events-none flex flex-col justify-between overflow-hidden">
          {/* Top Letterbox Bar (smoothly slides in on entry and retracts during camera return) */}
          <div
            className={`w-full h-[10.5vh] bg-black border-b border-rose-500/45 transition-transform duration-500 ${
              telemetry.bossIntroElapsed >= 3.72
                ? '-translate-y-full'
                : 'translate-y-0'
            }`}
          />

          {/* Lower-Center High-Contrast Tactical Boss Title Banner */}
          <div className="flex-1 relative flex flex-col items-center justify-end pb-7 px-6">
            <div
              className={`flex flex-col items-center gap-1.5 transition-all duration-300 ${
                telemetry.bossIntroBannerVisible
                  ? 'opacity-100 translate-y-0'
                  : 'opacity-0 translate-y-4'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className="w-10 h-[2px] bg-gradient-to-r from-transparent to-rose-500" />
                <span className="font-mono-tabular text-[clamp(0.66rem,0.78vw,0.86rem)] font-extrabold tracking-[0.28em] text-amber-400">
                  {t('boss_intro_banner_kicker')}
                </span>
                <span className="w-10 h-[2px] bg-gradient-to-l from-transparent to-rose-500" />
              </div>

              <div className="hud-clip-cyber-card bg-[#090407]/92 border-y-2 border-x border-rose-500/90 px-8 py-2.5 shadow-[0_0_32px_rgba(244,63,94,0.55)]">
                <h2 className="font-display text-[clamp(1.25rem,2.2vw,2.05rem)] font-extrabold tracking-[0.14em] text-white drop-shadow-[0_0_16px_rgba(244,63,94,0.8)]">
                  {t('boss_intro_banner_title')}
                </h2>
              </div>
            </div>
          </div>

          {/* Bottom Letterbox Bar with Discreet [SPACE] Skip Button */}
          <div
            className={`w-full h-[10.5vh] bg-black border-t border-rose-500/45 flex items-center justify-end px-6 sm:px-10 transition-transform duration-500 ${
              telemetry.bossIntroElapsed >= 3.72
                ? 'translate-y-full'
                : 'translate-y-0'
            }`}
          >
            <button
              type="button"
              onClick={() => engineRef.current?.skipBossIntroCutscene()}
              className="pointer-events-auto font-mono-tabular text-[clamp(0.68rem,0.8vw,0.86rem)] font-bold tracking-[0.18em] text-slate-300 hover:text-amber-300 border border-slate-700/80 hover:border-amber-400/80 bg-slate-950/90 px-3.5 py-1.5 transition-colors cursor-pointer"
            >
              {t('boss_intro_skip_hint')}
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          [PHASE 90 REQUIREMENT 4] WAVE 10 RED TACTICAL WARNING POPUP ('메카 생산지대')
         ===================================================================== */}
      {(telemetry.bossStagingPhase === 'WARNING_POPUP' ||
        telemetry.isBossZoneTransitioning) && (
        <div className="fixed inset-0 z-[55] flex flex-col items-center justify-center bg-[#060308]/92 pointer-events-auto">
          <div className="hud-clip-cyber-card hud-panel-shadow flex flex-col items-center gap-5 bg-[#0c0408]/98 border-2 border-rose-500 px-8 sm:px-10 py-8 max-w-[640px] w-[92vw] shadow-[0_0_46px_rgba(244,63,94,0.65)]">
            <div className="flex items-center gap-2.5 text-amber-400 font-mono-tabular text-[clamp(0.7rem,0.82vw,0.9rem)] font-extrabold tracking-[0.24em]">
              <AlertTriangle className="w-5 h-5 text-rose-500 animate-pulse shrink-0" />
              <span>{t('boss_wave10_warning_badge')}</span>
              <AlertTriangle className="w-5 h-5 text-rose-500 animate-pulse shrink-0" />
            </div>

            <div className="flex flex-col items-center text-center gap-2">
              <h2 className="font-display text-[clamp(1.08rem,1.65vw,1.48rem)] font-extrabold tracking-[0.08em] text-rose-400 hud-glow-crimson leading-snug">
                {t('boss_wave10_warning_title')}
              </h2>
              <span className="font-mono-tabular text-[clamp(0.64rem,0.76vw,0.82rem)] font-bold tracking-[0.2em] text-amber-300/90">
                {t('boss_zone_transition_subtitle')}
              </span>
            </div>

            {/* Countdown Progress Bar */}
            <div className="w-full h-2.5 bg-slate-950 border border-rose-500/70 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-rose-600 via-red-500 to-amber-400 transition-all duration-100 shadow-[0_0_12px_rgba(244,63,94,0.8)]"
                style={{
                  width: `${Math.max(
                    0,
                    Math.min(100, (telemetry.bossWarningTimer / 2.8) * 100)
                  )}%`,
                }}
              />
            </div>

            <button
              type="button"
              onClick={() => engineRef.current?.confirmWave10BossWarning()}
              className="hud-clip-cyber-card px-7 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-display text-[clamp(0.76rem,0.9vw,0.98rem)] font-extrabold tracking-[0.16em] border border-amber-300/80 shadow-[0_0_20px_rgba(244,63,94,0.5)] transition-colors cursor-pointer"
            >
              {t('boss_wave10_warning_confirm')} ({telemetry.bossWarningTimer.toFixed(1)}s)
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          [PHASE 79] HANGAR RETURN TRANSITION LOADING OVERLAY
          Fades in (0.25s) -> cleans up all battlefield 3D objects & HUDs -> fades out (0.3s) onto clean Title Showcase
         ===================================================================== */}
      {hangarReturnPhase !== 'hidden' && (
        <div
          className={`fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#04070e]/98 backdrop-blur-md transition-opacity ${
            hangarReturnPhase === 'fading_out'
              ? 'duration-300 opacity-0 pointer-events-none'
              : hangarReturnPhase === 'active'
              ? 'duration-[250ms] opacity-100 pointer-events-auto'
              : 'duration-[250ms] opacity-0 pointer-events-auto'
          }`}
        >
          <div className="hud-clip-cyber-card hud-panel-shadow flex flex-col items-center gap-5 bg-[#070c16]/96 border-2 border-cyan-400/80 px-10 py-8 max-w-[540px] w-[90vw]">
            {/* Rotating Tactical Dual-Ring Reticle */}
            <div className="relative w-18 h-18 flex items-center justify-center">
              <div className="loading-spinner-outer absolute inset-0 rounded-full border-4 border-cyan-400/20 border-t-cyan-400 border-r-sky-300 shadow-[0_0_18px_rgba(34,211,238,0.45)]" />
              <div className="loading-spinner-inner absolute inset-2.5 rounded-full border-2 border-dashed border-amber-400/75" />
              <div className="w-2.5 h-2.5 rounded-full bg-cyan-300 shadow-[0_0_12px_#22d3ee]" />
            </div>

            {/* In-Universe Disengagement / Hangar Return Text */}
            <div className="flex flex-col items-center text-center gap-1.5">
              <span className="font-mono-tabular text-[clamp(0.62rem,0.72vw,0.78rem)] font-bold tracking-[0.24em] text-slate-400">
                {t('hangar_return_subtitle')}
              </span>
              <h2 className="font-display text-[clamp(1.0rem,1.55vw,1.35rem)] font-extrabold tracking-[0.12em] text-cyan-300 hud-glow-cyan">
                {t('hangar_return_title')}
              </h2>
            </div>

            {/* Smooth Tactical Progress Bar */}
            <div className="w-full h-2 bg-slate-900 border border-cyan-500/40 rounded overflow-hidden">
              <div
                key={hangarReturnRunId}
                className="hangar-return-progress-bar h-full bg-gradient-to-r from-cyan-400 via-sky-400 to-amber-400 shadow-[0_0_12px_rgba(34,211,238,0.65)]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
