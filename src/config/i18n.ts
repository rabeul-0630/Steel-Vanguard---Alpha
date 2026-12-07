/**
 * @file i18n.ts
 * @description [Phase 56] Global Internationalization (i18n) Dictionary (`TRANSLATIONS`),
 * Translation Resolver (`t(key)`), Language State (`currentLang`), and Dynamic UI Refresher (`updateAllUITexts()`).
 *
 * Categories included in `TRANSLATIONS`:
 * 1. UI / Menu (게임 시작, 모드 선택, 출격, 대기 중, 승리, 패배, 메인 화면으로 복귀 등)
 * 2. Modes / Maps (PVP, PVE, 팀 데스매치, 점령전, 서바이벌, 솔로 플레이, 멀티 플레이, 도심지, 사막)
 * 3. Factions / Status (기업 Corporate, 용병 Mercenary, 웨이브, 잔여 적수, 킬 수)
 * 4. Mecha / Parts (경량형, 밸런스형, 중장형, 개틀링, 레일건, 화염방사기, 미사일 런처, 활강포, 2연장 캐논, 위장 도색)
 * 5. In-Game HUD & Canvas (체력 최적 OPTIMAL, 스러스터 준비됨, 재장전 RELOAD, 미니맵, 플로팅 전투 텍스트, 카운트다운)
 */

export type LanguageCode = 'ko' | 'en';

export const TRANSLATIONS: Record<LanguageCode, Record<string, string>> = {
  ko: {
    // =========================================================================
    // 1. UI / 메뉴 (UI & Menus)
    // =========================================================================
    lang_toggle_btn: '🌐 한국어 / EN',
    lang_current_badge: '한국어 (KO)',
    pwa_install_btn: '앱 설치',
    title_top_badge_1: '중장갑 메카닉 전술 액션',
    title_top_badge_2: '멀티플레이어 대응 시스템',
    title_main_logo: 'STEEL VANGUARD',
    title_subtitle: '기업(Corporate) vs 용병(Mercenary) · 기갑 전술 교전 프로토콜',
    ui_start_game: '게임 시작 (PRESS START)',
    title_bottom_hint: '모드 선택: PVP (기업 vs 용병 전면전) 또는 PVE (서바이벌 웨이브 디펜스)',

    ui_select_mode: '모드 선택',
    ui_deploy: '출격 (DEPLOY)',
    ui_waiting: '대기 중',
    ui_victory: '승리 (VICTORY)',
    ui_defeat: '패배 (DEFEAT)',
    ui_draw: '무승부 (DRAW)',
    ui_return_to_title: '메인 화면으로 복귀',
    ui_return_to_title_short: '← 메인 화면',
    ui_return_to_category: '← 대분류 (PVP/PVE)',
    ui_return_to_mode_map: '← 모드/맵 재선택',
    ui_return_to_mode_select: '모드/맵 선택으로 복귀',
    ui_ready_combat: '출격 준비 완료 · 전투 돌입',
    ui_resume_combat: '전투 복귀 (RESUME · B)',
    ui_resume_game: '계속하기 (RESUME)',
    ui_pause_system_badge: '작전 일시 중단 · 대기 중',
    ui_pause_title: '전투 일시 중단',
    ui_swap_parts_btn_open: '프레임 / 무장 교체 (B)',
    ui_swap_parts_btn_locked: '파츠 교체 불가 (웨이브 정비 구간 · 출격 대기 중 가능)',
    ui_swap_parts_btn_locked_pvp: '파츠 교체 불가 (출격 대기 · 재출격 직후 교체 가능)',
    ui_f5_start_now: '[F5] 즉시 시작',
    ui_f5_respawn_now: '[F5] 즉시 부활',
    ui_space_click_respawn: 'SPACE 또는 마우스 클릭으로 안전 구역 부활',
    ui_space_click_base_respawn: 'SPACE / 클릭으로 본진 부활',

    // State 2: Category Select (PVP / PVE)
    cat_state_badge: '작전 대분류 선택',
    cat_header_title: '모드 선택 (PVP 진영 전면전 / PVE 서바이벌 디펜스)',
    cat_pvp_div_badge: 'DIVISION 01 · 진영 전면전',
    cat_pvp_title: 'PVP (진영 간 전면전)',
    cat_pvp_desc:
      '기업(Corporate) 진영과 용병(Mercenary) 진영이 격돌하는 전면전 작전입니다.',
    cat_pvp_allied_label: '기업 진영 (CORPORATE)',
    cat_pvp_hostile_label: '용병 진영 (MERCENARY)',
    cat_pvp_supported_modes: '지원 세부 작전: 팀 데스매치 (TDM) · 거점 점령전 · 도미네이션 어썰트',
    cat_pvp_select_cta: 'PVP 선택 →',

    cat_pve_div_badge: 'DIVISION 02 · 웨이브 디펜스',
    cat_pve_title: 'PVE (서바이벌 / 몹 디펜스)',
    cat_pve_desc:
      '사방에서 웨이브 단위로 몰려오는 근접 톱날 드론, 장거리 레이저 저격기, 대구경 박격포 보스 기체를 상대로 최후까지 생존하는 웨이브 디펜스 모드입니다.',
    cat_pve_hostile_label: '적성 세력 (HOSTILE)',
    cat_pve_hostile_value: '무인 강습 기계 군단',
    cat_pve_session_label: '플레이 세션 (SESSION)',
    cat_pve_session_value: '솔로 플레이 / 멀티 플레이',
    cat_pve_supported_modes: '지원 세부 모드: 솔로 플레이 · 멀티 플레이',
    cat_pve_select_cta: 'PVE 선택 →',
    cat_footer_hint:
      '대분류(PVP / PVE)를 선택하면 세부 작전 모드 및 전장 지형(도심지/사막) 설정 화면으로 이동합니다.',

    // State 3: Sub-Mode & Map Selection
    mode_state_badge_pvp: 'PVP 작전 설정',
    mode_state_badge_pve: 'PVE 작전 설정',
    mode_header_title_pvp: 'PVP 세부 모드 (팀 데스매치 / 거점 점령전 / 어썰트) 및 전장 지형 선택',
    mode_header_title_pve: 'PVE 플레이 방식 (솔로 플레이 / 멀티 플레이) 및 전장 지형 선택',
    mode_step1_pvp_title: '1. PVP 세부 모드 선택 (SUB-MODE)',
    mode_step1_pve_title: '1. PVE 세션 방식 선택 (SOLO / MULTI)',
    mode_max_players_label: '진영별 편대 규모 (TEAM SIZE):',
    mode_survival_diff_label: '서바이벌 난이도 (초기 예비 목숨 설정):',
    mode_lives_prefix: '목숨',
    mode_lives_suffix: '개',
    mode_step2_map_title: '2. 전장 지형 선택 (BATTLEFIELD MAP)',
    mode_map_prefab_note:
      '* 출격 시 선택한 작전 지형에 맞춰 엄폐 구조물(산업용 컨테이너/폐허 장벽/군사 벙커/통신 기지)이 전술 배치됩니다.',
    mode_bottom_deploy_hint:
      '작전 구역 전개 후 강하 지점에서 소속 진영 확인 및 무장·메인 프레임을 최종 편성합니다.',

    // State 4: Loading Screen
    loading_title: '전장 강하 시퀀스 개시...',
    loading_sector_suffix: '섹터',
    loading_pvp_backfill_label: '기업 vs 용병 전면 교전',
    loading_pve_defense_label: 'PVE 서바이벌 웨이브 디펜스',
    loading_hitbox_sync: '전술 지형 탐색 및 강하 고도 확보 완료',
    loading_spawn_ready: '궤도 강하 대기 완료',
    hangar_return_title: '전장 이탈 중 — 격납고 복귀 시퀀스 가동...',
    hangar_return_subtitle: 'STEEL VANGUARD · 궤도 수송선 도킹 진입',

    // State 5: PVP Faction Selection (Corporate vs Mercenary)
    faction_select_state_badge: 'PVP 소속 진영 선택',
    faction_select_header_title: '소속 진영 선택 (기업 CORPORATE vs 용병 MERCENARY)',
    faction_corp_card_title: '기업 (Corporate)',
    faction_corp_card_sub: '군수전문기업 [메가 인더스트리]소속 기동특무부대',
    faction_corp_select_cta: '[ 기업 진영 선택 ]',
    faction_merc_card_title: '용병 (Mercenary)',
    faction_merc_card_sub: '민간군사기업 [에이펙 PMC]휘하 특수목적 용병부대',
    faction_merc_select_cta: '[ 용병 진영 선택 ]',
    ui_return_to_faction_select: '← 진영 재선택',
    prematch_selected_faction_badge: '선택 진영 (SELECTED)',
    prematch_opposing_faction_badge: '상대 진영 (OPPOSING)',

    // State 6: Pre-Match & Swap Menu
    loadout_tab_frame: '[ 메인 프레임 설정 (MAIN FRAME) ]',
    loadout_tab_weapons: '[ 무장 설정 (WEAPONS) ]',
    prematch_state_badge: '강하 지점 무장 편성',
    prematch_header_title: '출격 대기 중 · 양팔 무장 및 메인 프레임 최종 편성',
    prematch_pve_division_prefix: '작전 구분: PVE 서바이벌 디펜스',
    prematch_pve_difficulty_prefix: '난이도:',
    prematch_pve_lives_prefix: '예비 목숨',
    swap_tdm_respawn_ready_banner: 'TDM 재출격 준비 완료 · SPACE 또는 부활 버튼 클릭 시 본진 즉시 출격',
    swap_tdm_respawn_wait_banner: 'TDM 본진 재출격 대기 중 카운트다운:',
    swap_surv_respawn_wait_banner: '재출격 대기 정비 중 · 남은 시간:',
    swap_surv_wave_clear_banner: '웨이브 클리어 재정비 중 · 남은 시간:',
    swap_boss_staging_banner: '최종 결전 정비 대기 중 · 남은 시간:',
    swap_field_rearm_banner: '야전 정비소 · 기체 및 무장 점검',
    swap_header_title: '전술 기체 및 무장 재설정 프로토콜',

    // =========================================================================
    // 2. 모드 / 맵 (Modes & Maps)
    // =========================================================================
    mode_pvp: 'PVP',
    mode_pve: 'PVE',
    mode_tdm: '팀 데스매치',
    mode_tdm_full: '팀 데스매치 (TEAM DEATHMATCH)',
    mode_tdm_badge: 'TDM · 전면 교전',
    mode_tdm_desc: '기업(Corporate) vs 용병(Mercenary) 진영 간 목표 킬 수 달성 전면전',
    mode_domination: '거점 점령전',
    mode_domination_wip: '거점 점령전',
    mode_domination_full: '거점 점령전 (DOMINATION)',
    mode_domination_badge: 'DOMINATION · 6v6 / 7v7',
    mode_domination_desc: '중앙선 전략 거점 A·B·C를 확보 및 유지하여 10분 내 목표 점수 60점을 선취하는 점령전',
    mode_assault: '도미네이션 어썰트',
    mode_assault_full: '도미네이션 - 어썰트 (DOMINATION ASSAULT)',
    mode_assault_badge: 'ASSAULT · 발전소 점령 / 기지 공성',
    mode_assault_desc: '발전소 A·B·C를 점령해 4단계 공성 화력과 방어 터렛을 가동하고 적 지휘기지를 파괴하는 대규모 공성전',
    hud_assault_base_corp: '기업 지휘기지',
    hud_assault_base_merc: '용병 지휘기지',
    hud_assault_tier_0: 'OFFLINE',
    hud_assault_tier_1: 'SIEGE MK-I',
    hud_assault_tier_2: 'SIEGE MK-II',
    hud_assault_tier_3: 'OVERCHARGE',
    hud_assault_overcharge_alert: '과충전 궤도 공성포 충전 중',
    hud_assault_overcharge_cooldown: '궤도포 타격 완료 · 발전소 전력 초기화 대기',
    hud_assault_overcharge_boost: '공격 진영 추진기 회복 +25%',
    hud_assault_base_half_corp: '경보 · 기업 지휘기지 외벽 50% 이하 손상',
    hud_assault_base_crit_corp: '위험 · 기업 지휘기지 붕괴 임박 (25% 이하)',
    hud_assault_base_half_merc: '경보 · 용병 지휘기지 외벽 50% 이하 손상',
    hud_assault_base_crit_merc: '위험 · 용병 지휘기지 붕괴 임박 (25% 이하)',
    hud_assault_artillery_alert: '2단계 전선 수직 포격 지원 발사',
    hud_assault_contested_tag: '경합 중',
    result_assault_report_badge: 'PVP 도미네이션 - 어썰트 작전 보고서',
    result_assault_base_destroyed_desc: '적 지휘기지 완파로 공성 작전이 종료되었습니다',
    result_assault_time_expired_desc: '작전 시간 종료 · 잔여 지휘기지 내구도 판정',
    result_assault_base_hp_label: '잔여 지휘기지 내구도',
    tab_assault_plants_header: '발전소 전력망 현황',
    hud_minimap_assault_tag: 'ASSAULT',
    mode_survival: '서바이벌',
    mode_survival_full: '웨이브 서바이벌',
    mode_solo_play: '솔로 플레이',
    mode_solo_play_full: '솔로 플레이 (SOLO DEFENSE)',
    mode_solo_badge: '1P 솔로 플레이',
    mode_solo_desc: '단독 출격하여 웨이브마다 강화되는 무인 기계 군단을 방어합니다',
    mode_multi_play: '멀티 플레이',
    mode_multi_play_full: '멀티 플레이 (CO-OP MULTIPLAY)',
    mode_multi_badge: '멀티 코옵 대응',
    mode_multi_desc: '멀티 플레이 인원수에 비례해 동적으로 스케일링되는 웨이브 디펜스 작전을 수행합니다',

    diff_easy_name: '이지 (EASY)',
    diff_easy_desc: '목숨 5개 · 여유로운 부활 및 무장 재편성',
    diff_normal_name: '노멀 (NORMAL)',
    diff_normal_desc: '목숨 3개 · 표준 서바이벌 전술 난이도',
    diff_hard_name: '하드 (HARD)',
    diff_hard_desc: '목숨 1개 · 극한의 하드코어 생존 작전',

    map_urban: '도심지',
    map_urban_full: '도심지 (URBAN RUINS)',
    map_urban_desc: '산업용 컨테이너 더미와 폐허 콘크리트 장벽이 공존하는 시가지 전장',
    map_desert: '사막',
    map_desert_full: '사막 (DESERT EXPANSE)',
    map_desert_desc: '탁 트인 모래 평원과 군사 벙커·통신 안테나 기지가 펼쳐진 사막 전장',

    // =========================================================================
    // 3. 진영 / 상태 (Factions & Combat Status)
    // =========================================================================
    faction_corporate: '기업 (Corporate)',
    faction_corporate_short: '기업',
    faction_corporate_badge: '기업 (Corporate)',
    faction_mercenary: '용병 (Mercenary)',
    faction_mercenary_short: '용병',
    faction_mercenary_badge: '용병 (Mercenary)',
    faction_corp_vs_merc: '기업 vs 용병',

    status_wave: '웨이브',
    status_remaining_enemies: '잔여 적수',
    status_kills: '킬 수',
    status_lives: '목숨',
    status_alive: '생존',
    status_target_kills: '목표 킬 수',
    status_target_score: '목표 점수',

    // =========================================================================
    // 4. 메카닉 / 파츠 (Mecha Frames, Weapons & Camo)
    // =========================================================================
    mech_left_arm_lmb: '왼팔 무기 (LMB)',
    mech_right_arm_rmb: '오른팔 무기 (RMB)',
    mech_main_frame_and_camo: '통합 메인 프레임 (MAIN FRAME) & 위장 도색 (CAMO)',
    mech_ammo_unit: '발',
    mech_reload_prefix: '장전',
    mech_hp_label: '내구도',
    mech_thruster_label: '부스터',

    frame_lightweight: '경량형',
    frame_lightweight_full: '경량형 (STRIDER-X9)',
    frame_lightweight_desc: '이동속도 3단계(쾌속) · 내구도 1000 · 부스터 130 · 고기동 역관절 프레임',
    frame_balanced: '밸런스형',
    frame_balanced_full: '밸런스형 (VANGUARD-M2)',
    frame_balanced_desc: '이동속도 2단계(표준) · 내구도 1500 · 부스터 200 · 범용 주력 전투 프레임',
    frame_heavyweight: '중장형',
    frame_heavyweight_full: '중장형 (COLOSSUS-G0)',
    frame_heavyweight_desc: '이동속도 1단계(중장갑) · 내구도 2000 · 부스터 300 · 초중량 요새 프레임',

    weapon_name_machineGun: '개틀링 (EAGLE-C)',
    weapon_short_machineGun: '개틀링',
    weapon_fire_type_machineGun: '히트스캔',
    weapon_desc_machineGun: '80발 | DMG: 28 | 히트스캔',
    weapon_name_railgun: '레일건 (DCDD-5)',
    weapon_short_railgun: '레일건',
    weapon_fire_type_railgun: '히트스캔',
    weapon_desc_railgun: '1발 | DMG: 315 | 히트스캔',
    weapon_name_flamethrower: '화염방사기 (IGNIS)',
    weapon_short_flamethrower: '화염방사기',
    weapon_fire_type_flamethrower: '스프레이',
    weapon_desc_flamethrower: '60발 | DMG: 27.5 | 스프레이',
    weapon_name_missileLauncher: '미사일 런처 (IMR-9)',
    weapon_short_missileLauncher: '미사일 런처',
    weapon_fire_type_missileLauncher: '투사체',
    weapon_desc_missileLauncher: '9발 | DMG: 108 | 투사체',
    weapon_name_twinCannon: '2연장 캐논 (VULCAN-2)',
    weapon_short_twinCannon: '2연장 캐논',
    weapon_fire_type_twinCannon: '투사체',
    weapon_desc_twinCannon: '20발 | DMG: 78 | 투사체',
    weapon_name_smoothboreCannon: '활강포 (TITAN-120)',
    weapon_short_smoothboreCannon: '활강포',
    weapon_fire_type_smoothboreCannon: '투사체',
    weapon_desc_smoothboreCannon: '3발 | DMG: 490 | 투사체',

    stat_dmg_label: 'DMG',
    stat_hp_label: 'HP',
    stat_thruster_label: '스러스터',
    stat_spd_label: 'SPD',

    inspector_equipped_badge: '현재 장착 중',
    inspector_compare_prefix: '비교 기준:',
    inspector_preview_unavailable: '3D 미리보기 대기 중',
    inspector_stat_damage: '단발 화력',
    inspector_stat_dps: '지속 화력',
    inspector_stat_magazine: '장탄 수',
    inspector_stat_range: '유효 사거리',
    inspector_stat_reload: '재장전 속도',
    inspector_stat_armor: '내구도',
    inspector_stat_mobility: '기동 속도',
    inspector_stat_thruster: '부스터 출력',
    inspector_stat_agility: '선회/반응성',
    inspector_stat_weight: '장갑 체급',
    inspector_weight_tier_1: '경량 I',
    inspector_weight_tier_2: '표준 II',
    inspector_weight_tier_3: '중장 III',
    inspector_ammo_hitscan: '고속 히트스캔',
    inspector_ammo_beam: '관통 빔 · 히트스캔',
    inspector_ammo_flame: '범위 화염 · 화상',
    inspector_ammo_missile: '유도/폭발 · 광역',
    inspector_ammo_explosive: '고폭 탄두 · 폭발',
    inspector_ammo_projectile: '대구경 투사체',
    inspector_trait_splash: '폭발 반경',
    inspector_trait_burn: '화상',
    inspector_trait_pierce: '관통 사격',
    inspector_trait_rps: '발/초',
    card_mini_firepower: '화력',
    card_mini_reload: '장전',

    inspector_preview_badge: '교체 미리보기',
    inspector_camo_tag: '위장 도색',
    inspector_camo_summary_note: '종합 기체 스펙 요약 · 양팔 무장 합산',
    inspector_stat_total_hp: '총 내구도',
    inspector_stat_combined_dps: '좌·우 합산 DPS',

    hangar_tab_frame: '프레임',
    hangar_tab_left: '왼팔 LMB',
    hangar_tab_right: '오른팔 RMB',
    hangar_tab_camo: '도색',
    hangar_sync_opposite_arm: '반대쪽 팔에도 동일 무장 적용',
    hangar_sync_opposite_done: '양팔 동일 무장 장착 중',
    hangar_summary_title: '현재 편성 요약',
    hangar_summary_frame: '프레임',
    hangar_summary_camo: '도색',
    hangar_summary_left: '왼팔 LMB',
    hangar_summary_right: '오른팔 RMB',
    hangar_equipped_tag: '장착 중',
    hangar_cta_deploy: '▶ 출격 준비 완료 · 전투 돌입',
    hangar_cta_return: '정비 완료 · 전장 복귀 (B)',
    hangar_header_title: '출격 편성창',
    hangar_armory_header_title: '필드 정비소 · 무장 교체',
    hangar_armory_header_hint: '[B] 닫기 · [1~4] 탭 전환',

    camo_desertTan: '데저트 탄',
    camo_urbanGrey: '어반 그레이',
    camo_oliveDrab: '올리브 드랩',
    camo_crimsonOps: '크림슨 가드',
    camo_arcticWhite: '아크틱 화이트',
    camo_obsidianOps: '옵시디언 블랙',

    // =========================================================================
    // 5. 인게임 HUD & 캔버스 / 카운트다운 / 결과창 (In-Game HUD, Canvas & Result)
    // =========================================================================
    countdown_standby_banner: '궤도 강하 착지 시퀀스 · 교전 개시 대기',
    countdown_3: '3',
    countdown_2: '2',
    countdown_1: '1',
    countdown_start: '작전 개시 / ENGAGE',

    hud_parts_key_label: '[B] 파츠',
    hud_parts_available: '가능',
    hud_parts_wait_only: '불가',
    hud_xray_on: 'X-RAY 가동',
    hud_killfeed_destroyed: '격파',
    hud_tdm_respawn_wait_msg: '기체 파손 · 안전 구역 재출격 대기 중:',
    hud_tdm_swap_hint: '[B] 필드 정비소 접근 (파츠 교체)',
    hud_respawn_shield_active: '재출격 무적 방어장 가동 중',
    hud_respawn_shield_cancel_hint: '무기 사격 시 즉시 해제',
    hud_wave_clear_wait_msg: '클리어 · 60초 재정비 대기 중:',
    hud_wave_clear_swap_hint: '[B] 필드 정비소 접근 (파츠 교체)',
    hud_surv_respawn_wait_msg: '기체 파손 · 부활 대기 중:',
    hud_surv_remaining_lives: '남은 목숨:',
    hud_surv_respawn_swap_hint: '[B] 필드 정비소 접근 (파츠 교체)',
    hud_swap_locked_toast:
      '교전 중에는 파츠 교체가 불가합니다 · 리스폰 대기·무적 또는 웨이브 정비 중에만 [B] 가능',
    hud_swap_locked_toast_pvp:
      '교전 중에는 파츠 교체가 불가합니다 · 출격 대기 · 재출격 직후에만 [B] 가능',

    // Bottom HUD & Crosshair & Minimap (Phase 58 Compact HUD Labels)
    hud_lmb_slot: '[LMB]',
    hud_rmb_slot: '[RMB]',
    hud_weapon_ready: 'READY',
    hud_weapon_firing: 'FIRE',
    hud_weapon_chamber: '차탄 장전',
    hud_chambering_progress: '[차탄 장전 중]',
    hud_reload: 'RELOAD',
    hud_reload_key_hint: '[R] 재장전',
    hud_reloading_progress: '[재장전 중]',
    hud_thruster_title: '스러스터',
    hud_thruster_ready: 'READY',
    hud_thruster_boost: 'BOOST',
    hud_thruster_overheat: 'OVERHEAT',
    hud_armor_title: '내구도',
    hud_hp_optimal: 'OPTIMAL',
    hud_hp_caution: 'CAUTION',
    hud_hp_critical: 'CRITICAL',
    hud_hp_shield: 'SHIELD',
    hud_crosshair_lock: '조준',
    hud_crosshair_fire: '사격',
    hud_crosshair_reload: '재장전',

    hud_minimap_title_urban: '전술 레이더 · 도심지',
    hud_minimap_title_desert: '전술 레이더 · 사막',
    hud_minimap_you: '본기',
    hud_minimap_ally: '아군',
    hud_minimap_hostile: '적군',
    hud_minimap_cover: '엄폐물',
    hud_minimap_canvas_tdm: 'PVP 전구 · 기업 vs 용병',
    hud_minimap_canvas_domination: 'PVP 점령전 · 거점 A / B / C',
    hud_minimap_canvas_survival: 'PVE 방어선 · 서바이벌',
    hud_domination_lockdown_banner: '외곽 거점 [A / C] 봉쇄 완료 — 중앙 거점 [B] 총력전 돌입',

    // Floating 3D-to-Screen Combat Text
    floating_iff_ally: '[아군 · 기업]',
    floating_iff_hostile_tdm: '[적군 · 용병]',
    floating_iff_hostile_mob: '[적성 기체]',
    floating_role_melee: '근접 강습기 · 돌격',
    floating_role_ranged: '장거리 저격기 · 조준',
    floating_role_artillery: '중장갑 포격기 · 폭격',
    floating_ai_attack: '교전 사격',
    floating_ai_chase: '추격 기동',
    floating_ai_patrol: '전술 순찰',
    floating_ai_evade: '회피 기동',
    floating_ai_retreat: '전술 후퇴',
    floating_status_burn: '화상 (BURN)',

    // Result Screen (State 8)
    result_tdm_report_badge: '팀 데스매치 · 작전 결과 보고서',
    result_domination_report_badge: '거점 점령전 · 작전 결과 보고서',
    result_tdm_target_reached_desc: '목표 킬 수 달성으로 교전이 종료되었습니다.',
    result_domination_target_reached_desc: '목표 점수 달성으로 거점 점령전이 종료되었습니다.',
    result_tdm_time_expired_desc: '제한 시간(10:00) 종료로 최종 스코어에 따라 승패가 결정되었습니다.',
    result_blue_score_label: '기업(BLUE) 스코어',
    result_player_kills_label: '플레이어 킬 수',
    result_red_score_label: '용병(RED) 스코어',
    result_surv_report_badge: '웨이브 서바이벌 · 방어 작전 보고서',
    result_surv_defeat_desc: '모든 예비 기체(목숨)가 소진되어 방어 작전이 종료되었습니다.',
    result_max_wave_label: '최대 도달 웨이브',
    result_total_kills_label: '총 킬 수 (TOTAL KILLS)',
    result_loadout_frame_label: '기체 프레임:',
    result_loadout_weapons_label: '양팔 무장:',

    // Phase 84: Boss Battle & Annihilator Boss & Mech Production Zone
    mode_boss_play: '보스 배틀',
    mode_boss_play_full: '보스 배틀 (BOSS BATTLE)',
    mode_boss_badge: '보스 토벌전',
    mode_boss_desc: '메카 생산지대에 직행하여 최종 보스 기체 [ANNIHILATOR] 및 외곽 컨테이너 증원 부대를 토벌합니다.',
    boss_hud_title: '섬멸형 중장갑기 [ANNIHILATOR]',
    boss_entry_alert_banner: '고위험 중장갑 기체 [ANNIHILATOR] 전장 진입',
    boss_reinforce_alert_banner: '외곽 격납 컨테이너 개방 — 증원 기체 출격',
    boss_takeoff_alert_banner: '고위험 기체 [ANNIHILATOR] 상공 이탈 — 공중 포격 경계',
    boss_landing_alert_banner: '[ANNIHILATOR] 강하 감지 — 충격파 반경 이탈 요망',
    boss_zone_transition_title: '보스 구역 이동 중 — 메카 생산지대 진입...',
    boss_zone_transition_subtitle: 'STEEL VANGUARD · 메카 생산지대 (MECH PRODUCTION ZONE)',
    boss_intro_banner_kicker: '고위험 거대병기 감지',
    boss_intro_banner_title: '고위험 거대병기 — [ANNIHILATOR]',
    boss_intro_skip_hint: '[SPACE] 건너뛰기',
    boss_wave10_warning_badge: '긴급 전술 경보 · 10웨이브',
    boss_wave10_warning_title: '[경고] 섬멸형 거대병기 접근 중 — 메카 생산지대로 이동합니다',
    boss_wave10_warning_confirm: '즉시 이동',
    boss_staging_title: '최종 결전 정비 대기 · 메카 생산지대',
    boss_staging_swap_hint: '[B] 기체·무장 교체 가능',
    boss_staging_ready_btn: '작전 준비 완료 (READY)',
    boss_staging_ready_done: '준비 완료',
    boss_staging_ready_count: '준비 인원',
    hud_minimap_canvas_boss: 'PVE 생산지대 · ANNIHILATOR',
    floating_role_boss: '섬멸형 중장갑기 · ANNIHILATOR',
    result_boss_report_badge: '보스 배틀 · 토벌 작전 결과 보고서',
    result_boss_victory_title: '작전 완료 (OPERATION COMPLETE)',
    result_boss_victory_desc: '메카 생산지대 최종 표적 [ANNIHILATOR] 및 증원 병력을 모두 섬멸했습니다.',
    result_boss_defeat_desc: '모든 예비 기체(목숨)가 소진되어 토벌 작전이 실패했습니다.',
    result_clear_time_label: '클리어 타임 (CLEAR TIME)',

    // Phase 87: In-Game TAB Tactical Status Overlay & Victory/Defeat Result Overhaul
    tab_overlay_title_pvp: '전장 작전 현황판',
    tab_overlay_title_pve: '전술 레이더 및 방어 현황',
    tab_close_hint: 'TAB / ESC 닫기',
    tab_col_callsign: '콜사인',
    tab_col_frame: '기체 프레임',
    tab_col_kda: 'K / D / A',
    tab_col_captures: '점령',
    tab_col_score: '전투 점수',
    tab_you_badge: '본인',
    tab_dom_zones_header: '거점 점령 현황',
    tab_dom_zone_locked: '고정됨',
    tab_dom_zone_contested: '교전 중',
    tab_dom_zone_neutral: '중립',
    tab_surv_expanded_radar: '광역 전술 레이더',
    tab_surv_current_wave: '현재 웨이브',
    tab_surv_remaining_hostiles: '남은 적 기체',
    tab_surv_total_kills: '누적 격파 수',
    tab_surv_reserve_units: '예비 기체',
    tab_radar_legend_player: '아군 기체',
    tab_radar_legend_melee: '근접형',
    tab_radar_legend_sniper: '저격형',
    tab_radar_legend_artillery: '포격형',
    tab_radar_legend_boss: '섬멸형',
    result_victory_banner: '작전 승리',
    result_defeat_banner: '작전 패배',
    result_draw_banner: '교전 무승부',
    result_redeploy_btn: '재출격',
    result_return_main_btn: '메인 화면 복귀',
    result_mvp_title: '작전 최우수 기체',
    result_smvp_title: '패배 진영 최우수 기체',
    result_total_op_score: '작전 종합 점수',
    result_op_rank_label: '작전 평가 랭크',
    result_wave_score_label: '최대 도달 웨이브 점수',
    result_kill_score_label: '누적 격파 점수',
    result_boss_bonus_label: 'ANNIHILATOR 격파 보너스',
    result_boss_not_cleared: '미격파',
    result_final_scoreboard: '최종 전투 통계',
    hud_tab_hint: '[TAB] 현황판',

    // Phase 100-B2: Domination Assault Tactical Intro Briefing (Zero Meta Text)
    assault_intro_top_tag: '작전 브리핑 · 도미네이션 어썰트',
    assault_intro_recon_link: '전술 정찰 링크',
    assault_intro_phase1_bar: '주 목표 확인 · 적 지휘기지 파괴',
    assault_intro_phase2_bar: '동력망 확인 · 발전소 점령 시 공성 화력 가동',
    assault_intro_phase3_bar: '방어 포대 가동 · 전 편대 발진',
    assault_intro_lock_label: '목표 포착 · 적 지휘기지',
    assault_intro_cockpit_hint: '[SPACE] 조종석 시점 전환',
    assault_intro_swap_hint: '[B] 출격 전 기체·무장 교체',
    assault_intro_standby_cockpit: '출격 대기 · 전 편대 발진 준비',
    assault_intro_engage: '교전 개시',

    // Quarter-View Death/Respawn Ultra-Slim Overlay & Borderless Wing Wave Banners
    death_impact_title: '기체 전투 불능',
    death_impact_killer_prefix: '격파 확인',
    death_impact_unknown_cause: '기체 손실 확인 · 긴급 복구 프로토콜 가동',
    death_strip_status: '전투 불능',
    death_strip_redeploy_label: '재출격',
    death_strip_ready_btn: '즉시 재출격 [SPACE]',
    death_strip_swap_badge: '[B] 필드 정비소 교체',
    death_strip_lives_label: '예비 기체',
    death_strip_f5_respawn: '[F5] 즉시 부활',
    wave_clear_banner_title: '격퇴 완료',
    wave_clear_banner_sub: '적성 기체 소탕 완료 · 기체 정비 및 무장 재편성 가능',
    wave_intermission_next: '다음 공세까지',
    wave_intermission_swap_tag: '[B] 무장 교체 가능',
    wave_intermission_f5_btn: '[F5] 즉시 시작',
    wave_start_banner_title: '공세 개시',
    wave_start_banner_sub: '적성 병력 접근 확인 · 전 방위 경계 태세',
    boss_approach_banner_title: '경고 · 초대형 적성 기체 접근',
    boss_approach_banner_sub: '고위력 에너지 반응 포착 · 집중 화력 대비',
    boss_prep_wing_title: '최종 공세 임박 · 출격 정비',
    boss_prep_wing_swap: '[B] 무장 교체',
    boss_prep_wing_ready_btn: 'READY',
    boss_prep_wing_ready_done: 'READY 완료',
  },

  en: {
    // =========================================================================
    // 1. UI / 메뉴 (UI & Menus)
    // =========================================================================
    lang_toggle_btn: '🌐 한국어 / EN',
    lang_current_badge: 'ENGLISH (EN)',
    pwa_install_btn: 'INSTALL APP',
    title_top_badge_1: 'HEAVY ARMORED MECHA WARFARE',
    title_top_badge_2: 'MULTIPLAYER READY SYSTEM',
    title_main_logo: 'STEEL VANGUARD',
    title_subtitle: 'CORPORATE vs MERCENARY · TACTICAL ARMORED WARFARE PROTOCOL',
    ui_start_game: 'PRESS START',
    title_bottom_hint: 'SELECT MODE: PVP (CORPORATE vs MERCENARY) OR PVE (WAVE SURVIVAL DEFENSE)',

    ui_select_mode: 'SELECT MODE',
    ui_deploy: 'DEPLOY',
    ui_waiting: 'STANDBY / WAITING',
    ui_victory: 'VICTORY',
    ui_defeat: 'DEFEAT',
    ui_draw: 'DRAW',
    ui_return_to_title: 'RETURN TO TITLE SCREEN',
    ui_return_to_title_short: '← TITLE SCREEN',
    ui_return_to_category: '← DIVISION (PVP/PVE)',
    ui_return_to_mode_map: '← CHANGE MODE / MAP',
    ui_return_to_mode_select: 'RETURN TO MODE / MAP SELECT',
    ui_ready_combat: 'READY · ENGAGE COMBAT',
    ui_resume_combat: 'RESUME COMBAT (B)',
    ui_resume_game: 'RESUME GAME',
    ui_pause_system_badge: 'OPERATION PAUSED · STANDBY',
    ui_pause_title: 'COMBAT PAUSED',
    ui_swap_parts_btn_open: 'SWAP FRAME / WEAPONS (B)',
    ui_swap_parts_btn_locked: 'PART SWAP LOCKED (WAVE INTERMISSION · PRE-LAUNCH ONLY)',
    ui_swap_parts_btn_locked_pvp: 'PART SWAP LOCKED (PRE-LAUNCH · POST-RESPAWN ONLY)',
    ui_f5_start_now: '[F5] START NOW',
    ui_f5_respawn_now: '[F5] RESPAWN NOW',
    ui_space_click_respawn: 'PRESS SPACE OR CLICK TO RESPAWN IN SAFE ZONE',
    ui_space_click_base_respawn: 'SPACE / CLICK TO RESPAWN',

    // State 2: Category Select (PVP / PVE)
    cat_state_badge: 'OPERATION DIVISION SELECT',
    cat_header_title: 'SELECT MODE (PVP FACTION WARFARE / PVE SURVIVAL DEFENSE)',
    cat_pvp_div_badge: 'DIVISION 01 · FACTION WARFARE',
    cat_pvp_title: 'PVP (FACTION WARFARE)',
    cat_pvp_desc:
      'Corporate forces clash against Mercenary syndicates in all-out warfare.',
    cat_pvp_allied_label: 'CORPORATE FACTION',
    cat_pvp_hostile_label: 'MERCENARY FACTION',
    cat_pvp_supported_modes: 'SUPPORTED OPERATIONS: TEAM DEATHMATCH (TDM) · DOMINATION · ASSAULT',
    cat_pvp_select_cta: 'SELECT PVP →',

    cat_pve_div_badge: 'DIVISION 02 · WAVE DEFENSE',
    cat_pve_title: 'PVE (SURVIVAL / MOB DEFENSE)',
    cat_pve_desc:
      'Survive relentless waves of melee saw-drones, long-range laser snipers, and heavy mortar elite mechs charging from all directions.',
    cat_pve_hostile_label: 'HOSTILE FORCE',
    cat_pve_hostile_value: 'AUTONOMOUS ASSAULT SWARM',
    cat_pve_session_label: 'SESSION MODE',
    cat_pve_session_value: 'SOLO PLAY / MULTIPLAY',
    cat_pve_supported_modes: 'SUPPORTED MODES: SOLO PLAY · MULTIPLAY',
    cat_pve_select_cta: 'SELECT PVE →',
    cat_footer_hint:
      'Select a combat division (PVP / PVE) to configure sub-modes and battlefield terrain (Urban / Desert).',

    // State 3: Sub-Mode & Map Selection
    mode_state_badge_pvp: 'PVP OPERATION SETUP',
    mode_state_badge_pve: 'PVE OPERATION SETUP',
    mode_header_title_pvp: 'SELECT PVP SUB-MODE (TDM / DOMINATION / ASSAULT) & BATTLEFIELD MAP',
    mode_header_title_pve: 'SELECT PVE SESSION (SOLO / MULTIPLAY) & BATTLEFIELD MAP',
    mode_step1_pvp_title: '1. SELECT PVP SUB-MODE',
    mode_step1_pve_title: '1. SELECT PVE SESSION MODE',
    mode_max_players_label: 'TEAM SIZE:',
    mode_survival_diff_label: 'SURVIVAL DIFFICULTY (INITIAL LIVES):',
    mode_lives_prefix: '',
    mode_lives_suffix: ' LIVES',
    mode_step2_map_title: '2. SELECT BATTLEFIELD MAP',
    mode_map_prefab_note:
      '* Sector fortifications (Container Stacks, Concrete Barriers, Military Bunkers, Comms Arrays) are deployed across the combat zone.',
    mode_bottom_deploy_hint:
      'Verify your faction assignment and configure weapons & main frame at the drop zone before combat.',

    // State 4: Loading Screen
    loading_title: 'INITIATING BATTLEFIELD DROP SEQUENCE...',
    loading_sector_suffix: 'SECTOR',
    loading_pvp_backfill_label: 'CORPORATE vs MERCENARY WARFARE',
    loading_pve_defense_label: 'PVE WAVE SURVIVAL DEFENSE',
    loading_hitbox_sync: 'SECTOR TERRAIN LOCK & DROP ALTITUDE VERIFIED',
    loading_spawn_ready: 'ORBITAL DROP PODS STANDBY',
    hangar_return_title: 'DISENGAGING — RETURNING TO HANGAR...',
    hangar_return_subtitle: 'STEEL VANGUARD · ORBITAL DROP-SHIP DOCKING',

    // State 5: PVP Faction Selection (Corporate vs Mercenary)
    faction_select_state_badge: 'PVP FACTION SELECTION',
    faction_select_header_title: 'SELECT FACTION (CORPORATE vs MERCENARY)',
    faction_corp_card_title: 'Corporate',
    faction_corp_card_sub: 'Mega Industry Mobile Task Force',
    faction_corp_select_cta: '[ JOIN CORPORATE ]',
    faction_merc_card_title: 'Mercenary',
    faction_merc_card_sub: 'Apex PMC Special Purpose Mercenaries',
    faction_merc_select_cta: '[ JOIN MERCENARY ]',
    ui_return_to_faction_select: '← CHANGE FACTION',
    prematch_selected_faction_badge: 'SELECTED FACTION',
    prematch_opposing_faction_badge: 'OPPOSING FACTION',

    // State 6: Pre-Match & Swap Menu
    loadout_tab_frame: '[ MAIN FRAME SETUP ]',
    loadout_tab_weapons: '[ WEAPONS SETUP ]',
    prematch_state_badge: 'DROP ZONE LOADOUT SETUP',
    prematch_header_title: 'STANDBY AT DROP ZONE · CONFIGURE WEAPONS & MAIN FRAME',
    prematch_pve_division_prefix: 'OPERATION: PVE WAVE SURVIVAL',
    prematch_pve_difficulty_prefix: 'DIFFICULTY:',
    prematch_pve_lives_prefix: 'RESERVE LIVES:',
    swap_tdm_respawn_ready_banner: 'TDM REDEPLOYMENT READY · PRESS SPACE OR CLICK TO DEPLOY AT BASE',
    swap_tdm_respawn_wait_banner: 'TDM REDEPLOYMENT COUNTDOWN · STANDBY:',
    swap_surv_respawn_wait_banner: 'REDEPLOYMENT RE-ARMAMENT · TIME REMAINING:',
    swap_surv_wave_clear_banner: 'WAVE CLEAR RE-ARMAMENT · TIME REMAINING:',
    swap_boss_staging_banner: 'FINAL ASSAULT STAGING · TIME REMAINING:',
    swap_field_rearm_banner: 'FIELD ARMORY · CHASSIS & WEAPONRY DIAGNOSTICS',
    swap_header_title: 'TACTICAL LOADOUT RECONFIGURATION PROTOCOL',

    // =========================================================================
    // 2. 모드 / 맵 (Modes & Maps)
    // =========================================================================
    mode_pvp: 'PVP',
    mode_pve: 'PVE',
    mode_tdm: 'Team Deathmatch',
    mode_tdm_full: 'TEAM DEATHMATCH (TDM)',
    mode_tdm_badge: 'TDM · ALL-OUT WARFARE',
    mode_tdm_desc: 'All-out faction warfare between Corporate and Mercenary teams to reach the target kill score.',
    mode_domination: 'Domination',
    mode_domination_wip: 'Domination',
    mode_domination_full: 'DOMINATION (CONTROL POINTS)',
    mode_domination_badge: 'DOMINATION · 6v6 / 7v7',
    mode_domination_desc: 'Capture and hold strategic sectors A, B, and C along the centerline to reach 60 points within 10 minutes.',
    mode_assault: 'Domination Assault',
    mode_assault_full: 'DOMINATION - ASSAULT',
    mode_assault_badge: 'ASSAULT · POWER PLANTS / BASE SIEGE',
    mode_assault_desc: 'Capture Power Plants A, B, and C to escalate 4-tier siege weaponry and destroy the opposing Command Base.',
    hud_assault_base_corp: 'CORP COMMAND BASE',
    hud_assault_base_merc: 'MERC COMMAND BASE',
    hud_assault_tier_0: 'OFFLINE',
    hud_assault_tier_1: 'SIEGE MK-I',
    hud_assault_tier_2: 'SIEGE MK-II',
    hud_assault_tier_3: 'OVERCHARGE',
    hud_assault_overcharge_alert: 'OVERCHARGE ORBITAL SIEGE CHARGING',
    hud_assault_overcharge_cooldown: 'ORBITAL STRIKE COMPLETE · GRID RESETTING',
    hud_assault_overcharge_boost: 'ATTACKER THRUSTER RECOVERY +25%',
    hud_assault_base_half_corp: 'ALERT · CORPORATE COMMAND BASE BELOW 50%',
    hud_assault_base_crit_corp: 'CRITICAL · CORPORATE COMMAND BASE BELOW 25%',
    hud_assault_base_half_merc: 'ALERT · MERCENARY COMMAND BASE BELOW 50%',
    hud_assault_base_crit_merc: 'CRITICAL · MERCENARY COMMAND BASE BELOW 25%',
    hud_assault_artillery_alert: 'MK-II VERTICAL ARTILLERY BARRAGE INBOUND',
    hud_assault_contested_tag: 'CONTESTED',
    result_assault_report_badge: 'PVP DOMINATION: ASSAULT OPERATION REPORT',
    result_assault_base_destroyed_desc: 'Operation concluded upon enemy Command Base destruction',
    result_assault_time_expired_desc: 'Operation timer expired · Decided by remaining Command Base HP',
    result_assault_base_hp_label: 'REMAINING BASE HP',
    tab_assault_plants_header: 'POWER PLANT GRID',
    hud_minimap_assault_tag: 'ASSAULT',
    mode_survival: 'Survival',
    mode_survival_full: 'WAVE SURVIVAL',
    mode_solo_play: 'Solo Play',
    mode_solo_play_full: 'SOLO PLAY (SOLO DEFENSE)',
    mode_solo_badge: '1P SOLO',
    mode_solo_desc: 'Deploy solo and defend against escalating waves of autonomous assault mechs.',
    mode_multi_play: 'Multiplayer',
    mode_multi_play_full: 'MULTIPLAYER (CO-OP DEFENSE)',
    mode_multi_badge: 'CO-OP READY',
    mode_multi_desc: 'Deploy in co-op survival mode with wave enemy quotas dynamically scaled to connected players.',

    diff_easy_name: 'EASY',
    diff_easy_desc: '5 Reserve Lives · Forgiving respawn & re-armament',
    diff_normal_name: 'NORMAL',
    diff_normal_desc: '3 Reserve Lives · Standard tactical survival balance',
    diff_hard_name: 'HARD',
    diff_hard_desc: '1 Reserve Life · Extreme hardcore survival operation',

    map_urban: 'Urban Ruins',
    map_urban_full: 'URBAN RUINS (SECTOR-07)',
    map_urban_desc: 'Industrial shipping container stacks and shattered concrete barrier ruins across a city plaza.',
    map_desert: 'Desert Expanse',
    map_desert_full: 'DESERT EXPANSE (BASIN-04)',
    map_desert_desc: 'Wide desert sand plains fortified with dark-brown military bunkers and radar comms towers.',

    // =========================================================================
    // 3. 진영 / 상태 (Factions & Combat Status)
    // =========================================================================
    faction_corporate: 'Corporate',
    faction_corporate_short: 'Corporate',
    faction_corporate_badge: 'Corporate',
    faction_mercenary: 'Mercenary',
    faction_mercenary_short: 'Mercenary',
    faction_mercenary_badge: 'Mercenary',
    faction_corp_vs_merc: 'CORPORATE vs MERCENARY',

    status_wave: 'WAVE',
    status_remaining_enemies: 'REMAINING',
    status_kills: 'KILLS',
    status_lives: 'LIVES',
    status_alive: 'ALIVE',
    status_target_kills: 'TARGET KILLS',
    status_target_score: 'TARGET SCORE',

    // =========================================================================
    // 4. 메카닉 / 파츠 (Mecha Frames, Weapons & Camo)
    // =========================================================================
    mech_left_arm_lmb: 'LEFT ARM (LMB)',
    mech_right_arm_rmb: 'RIGHT ARM (RMB)',
    mech_main_frame_and_camo: 'MAIN FRAME & CAMO PALETTE',
    mech_ammo_unit: ' RDS',
    mech_reload_prefix: 'RLD',
    mech_hp_label: 'HP',
    mech_thruster_label: 'BOOST',

    frame_lightweight: 'Lightweight',
    frame_lightweight_full: 'Lightweight (STRIDER-X9)',
    frame_lightweight_desc: 'Speed Tier 3 (Fast) · 1000 HP · 130 Boost · High-mobility reverse-joint recon frame',
    frame_balanced: 'Balanced',
    frame_balanced_full: 'Balanced (VANGUARD-M2)',
    frame_balanced_desc: 'Speed Tier 2 (Standard) · 1500 HP · 200 Boost · Versatile front-line combat frame',
    frame_heavyweight: 'Heavyweight',
    frame_heavyweight_full: 'Heavyweight (COLOSSUS-G0)',
    frame_heavyweight_desc: 'Speed Tier 1 (Heavy) · 2000 HP · 300 Boost · Ultra-heavy armored siege fortress frame',

    weapon_name_machineGun: 'Gatling Gun (EAGLE-C)',
    weapon_short_machineGun: 'Gatling',
    weapon_fire_type_machineGun: 'HITSCAN',
    weapon_desc_machineGun: '80 RDS | DMG: 28 | HITSCAN',
    weapon_name_railgun: 'Railgun (DCDD-5)',
    weapon_short_railgun: 'Railgun',
    weapon_fire_type_railgun: 'HITSCAN',
    weapon_desc_railgun: '1 RD | DMG: 315 | HITSCAN',
    weapon_name_flamethrower: 'Flamethrower (IGNIS)',
    weapon_short_flamethrower: 'Flamethrower',
    weapon_fire_type_flamethrower: 'SPRAY',
    weapon_desc_flamethrower: '60 RDS | DMG: 27.5 | SPRAY',
    weapon_name_missileLauncher: 'Missile Launcher (IMR-9)',
    weapon_short_missileLauncher: 'Missile Pod',
    weapon_fire_type_missileLauncher: 'PROJECTILE',
    weapon_desc_missileLauncher: '9 RDS | DMG: 108 | PROJECTILE',
    weapon_name_twinCannon: 'Twin Cannon (VULCAN-2)',
    weapon_short_twinCannon: 'Twin Cannon',
    weapon_fire_type_twinCannon: 'PROJECTILE',
    weapon_desc_twinCannon: '20 RDS | DMG: 78 | PROJECTILE',
    weapon_name_smoothboreCannon: 'Smoothbore Cannon (TITAN-120)',
    weapon_short_smoothboreCannon: 'Smoothbore',
    weapon_fire_type_smoothboreCannon: 'PROJECTILE',
    weapon_desc_smoothboreCannon: '3 RDS | DMG: 490 | PROJECTILE',

    stat_dmg_label: 'DMG',
    stat_hp_label: 'HP',
    stat_thruster_label: 'THRUSTER',
    stat_spd_label: 'SPD',

    inspector_equipped_badge: 'EQUIPPED',
    inspector_compare_prefix: 'VS EQUIPPED:',
    inspector_preview_unavailable: '3D PREVIEW STANDBY',
    inspector_stat_damage: 'DAMAGE',
    inspector_stat_dps: 'SUSTAINED DPS',
    inspector_stat_magazine: 'MAGAZINE',
    inspector_stat_range: 'EFF. RANGE',
    inspector_stat_reload: 'RELOAD SPEED',
    inspector_stat_armor: 'ARMOR',
    inspector_stat_mobility: 'MOBILITY',
    inspector_stat_thruster: 'THRUSTER',
    inspector_stat_agility: 'AGILITY',
    inspector_stat_weight: 'WEIGHT CLASS',
    inspector_weight_tier_1: 'LIGHT I',
    inspector_weight_tier_2: 'STD II',
    inspector_weight_tier_3: 'HEAVY III',
    inspector_ammo_hitscan: 'HIGH-VEL HITSCAN',
    inspector_ammo_beam: 'PIERCING BEAM',
    inspector_ammo_flame: 'AREA FLAME · DOT',
    inspector_ammo_missile: 'ROCKET · SPLASH',
    inspector_ammo_explosive: 'HE EXPLOSIVE',
    inspector_ammo_projectile: 'HEAVY SHELL',
    inspector_trait_splash: 'SPLASH',
    inspector_trait_burn: 'BURN',
    inspector_trait_pierce: 'PIERCING',
    inspector_trait_rps: 'RPS',
    card_mini_firepower: 'PWR',
    card_mini_reload: 'RLD',

    inspector_preview_badge: 'PREVIEW',
    inspector_camo_tag: 'CAMO FINISH',
    inspector_camo_summary_note: 'COMPOSITE MECH SPEC · COMBINED ARMS',
    inspector_stat_total_hp: 'TOTAL ARMOR',
    inspector_stat_combined_dps: 'COMBINED DPS',

    hangar_tab_frame: 'FRAME',
    hangar_tab_left: 'LEFT LMB',
    hangar_tab_right: 'RIGHT RMB',
    hangar_tab_camo: 'CAMO',
    hangar_sync_opposite_arm: 'MIRROR TO OPPOSITE ARM',
    hangar_sync_opposite_done: 'DUAL-WIELD MATCHED',
    hangar_summary_title: 'ACTIVE LOADOUT',
    hangar_summary_frame: 'FRAME',
    hangar_summary_camo: 'CAMO',
    hangar_summary_left: 'LEFT LMB',
    hangar_summary_right: 'RIGHT RMB',
    hangar_equipped_tag: 'EQUIPPED',
    hangar_cta_deploy: '▶ DEPLOY READY · ENGAGE',
    hangar_cta_return: 'LOADOUT CONFIRMED · RETURN (B)',
    hangar_header_title: 'HANGAR LOADOUT',
    hangar_armory_header_title: 'FIELD ARMORY · REFIT',
    hangar_armory_header_hint: '[B] CLOSE · [1-4] TABS',

    camo_desertTan: 'Desert Tan',
    camo_urbanGrey: 'Urban Grey',
    camo_oliveDrab: 'Olive Drab',
    camo_crimsonOps: 'Crimson Ops',
    camo_arcticWhite: 'Arctic White',
    camo_obsidianOps: 'Obsidian Ops',

    // =========================================================================
    // 5. 인게임 HUD & 캔버스 / 카운트다운 / 결과창 (In-Game HUD, Canvas & Result)
    // =========================================================================
    countdown_standby_banner: 'ORBITAL DROP TOUCHDOWN · STANDBY FOR ENGAGEMENT',
    countdown_3: '3',
    countdown_2: '2',
    countdown_1: '1',
    countdown_start: '작전 개시 / ENGAGE',

    hud_parts_key_label: '[B] PARTS',
    hud_parts_available: 'READY',
    hud_parts_wait_only: 'LOCKED',
    hud_xray_on: 'X-RAY ON',
    hud_killfeed_destroyed: 'destroyed',
    hud_tdm_respawn_wait_msg: 'MECH DISABLED · SAFE ZONE REDEPLOYMENT IN:',
    hud_tdm_swap_hint: '[B] ACCESS FIELD ARMORY (CHANGE PARTS)',
    hud_respawn_shield_active: 'REDEPLOYMENT INVINCIBILITY SHIELD ACTIVE',
    hud_respawn_shield_cancel_hint: 'Firing any weapon cancels shield immediately',
    hud_wave_clear_wait_msg: 'CLEARED · 60s RE-ARMAMENT INTERMISSION:',
    hud_wave_clear_swap_hint: '[B] ACCESS FIELD ARMORY (CHANGE PARTS)',
    hud_surv_respawn_wait_msg: 'MECH DISABLED · REDEPLOYMENT STANDBY:',
    hud_surv_remaining_lives: 'LIVES LEFT:',
    hud_surv_respawn_swap_hint: '[B] ACCESS FIELD ARMORY (CHANGE PARTS)',
    hud_swap_locked_toast:
      'Part swap is locked during active combat · Available only during Respawn Wait, Shield, or Wave Intermission [B]',
    hud_swap_locked_toast_pvp:
      'Part swap is locked during combat · Available only during pre-launch or post-respawn [B]',

    // Bottom HUD & Crosshair & Minimap (Phase 58 Compact HUD Labels)
    hud_lmb_slot: '[LMB]',
    hud_rmb_slot: '[RMB]',
    hud_weapon_ready: 'READY',
    hud_weapon_firing: 'FIRE',
    hud_weapon_chamber: 'CHAMBER',
    hud_chambering_progress: '[CHAMBERING]',
    hud_reload: 'RELOAD',
    hud_reload_key_hint: '[R] RELOAD',
    hud_reloading_progress: '[RELOADING]',
    hud_thruster_title: 'THRUSTER',
    hud_thruster_ready: 'READY',
    hud_thruster_boost: 'BOOST',
    hud_thruster_overheat: 'OVERHEAT',
    hud_armor_title: 'ARMOR',
    hud_hp_optimal: 'OPTIMAL',
    hud_hp_caution: 'CAUTION',
    hud_hp_critical: 'CRITICAL',
    hud_hp_shield: 'SHIELD',
    hud_crosshair_lock: 'LOCK',
    hud_crosshair_fire: 'FIRE',
    hud_crosshair_reload: 'RELOAD',

    hud_minimap_title_urban: 'ISO RADAR · URBAN',
    hud_minimap_title_desert: 'ISO RADAR · DESERT',
    hud_minimap_you: 'YOU',
    hud_minimap_ally: 'ALLY',
    hud_minimap_hostile: 'HOSTILE',
    hud_minimap_cover: 'COVER',
    hud_minimap_canvas_tdm: 'PVP SECTOR · CORP vs MERC',
    hud_minimap_canvas_domination: 'PVP DOMINATION · SECTORS A / B / C',
    hud_minimap_canvas_survival: 'PVE SECTOR · SURVIVAL',
    hud_domination_lockdown_banner: 'OUTER SECTORS [A / C] LOCKED DOWN — ALL-OUT ASSAULT ON SECTOR [B]',

    // Floating 3D-to-Screen Combat Text
    floating_iff_ally: '[ALLY · CORP]',
    floating_iff_hostile_tdm: '[HOSTILE · MERC]',
    floating_iff_hostile_mob: '[HOSTILE]',
    floating_role_melee: 'MELEE · STRIKE',
    floating_role_ranged: 'RANGED · SNIPER',
    floating_role_artillery: 'ELITE · ARTILLERY',
    floating_ai_attack: 'ATTACK',
    floating_ai_chase: 'CHASE',
    floating_ai_patrol: 'PATROL',
    floating_ai_evade: 'EVADE',
    floating_ai_retreat: 'RETREAT',
    floating_status_burn: 'BURN',

    // Result Screen (State 8)
    result_tdm_report_badge: 'TEAM DEATHMATCH · COMBAT OPERATION REPORT',
    result_domination_report_badge: 'DOMINATION · SECTOR CONTROL REPORT',
    result_tdm_target_reached_desc: 'Target kill score reached. Engagement concluded.',
    result_domination_target_reached_desc: 'Target score reached. Sector control operation concluded.',
    result_tdm_time_expired_desc: 'Match time limit (10:00) expired. Winner decided by final score.',
    result_blue_score_label: 'CORPORATE (BLUE)',
    result_player_kills_label: 'PLAYER KILLS',
    result_red_score_label: 'MERCENARY (RED)',
    result_surv_report_badge: 'WAVE SURVIVAL · COMBAT OPERATION REPORT',
    result_surv_defeat_desc: 'All reserve mecha lives exhausted. Defense operation terminated.',
    result_max_wave_label: 'MAX WAVE REACHED',
    result_total_kills_label: 'TOTAL KILLS',
    result_loadout_frame_label: 'FRAME:',
    result_loadout_weapons_label: 'WEAPONS:',

    // Phase 84: Boss Battle & Annihilator Boss & Mech Production Zone
    mode_boss_play: 'Boss Battle',
    mode_boss_play_full: 'BOSS BATTLE (ANNIHILATOR)',
    mode_boss_badge: 'BOSS ASSAULT',
    mode_boss_desc: 'Deploy directly into the Mech Production Zone to eliminate the heavy boss [ANNIHILATOR] and perimeter reinforcements.',
    boss_hud_title: 'HEAVY ASSAULT UNIT [ANNIHILATOR]',
    boss_entry_alert_banner: 'HIGH-THREAT HEAVY ARMORED UNIT [ANNIHILATOR] ENTERING SECTOR',
    boss_reinforce_alert_banner: 'PERIMETER DEPLOYMENT CONTAINERS OPEN — REINFORCEMENTS DEPLOYING',
    boss_takeoff_alert_banner: 'HIGH-THREAT UNIT [ANNIHILATOR] ASCENDING — AERIAL BARRAGE ALERT',
    boss_landing_alert_banner: '[ANNIHILATOR] DESCENT DETECTED — EVACUATE SHOCKWAVE RADIUS',
    boss_zone_transition_title: 'TRANSITIONING TO BOSS SECTOR — ENTERING MECH PRODUCTION ZONE...',
    boss_zone_transition_subtitle: 'STEEL VANGUARD · MECH PRODUCTION ZONE',
    boss_intro_banner_kicker: 'HIGH-THREAT COLOSSUS DETECTED',
    boss_intro_banner_title: 'HIGH-THREAT COLOSSUS — [ANNIHILATOR]',
    boss_intro_skip_hint: '[SPACE] SKIP',
    boss_wave10_warning_badge: 'EMERGENCY TACTICAL ALERT · WAVE 10',
    boss_wave10_warning_title: '[WARNING] COLOSSAL ANNIHILATOR APPROACHING — RELOCATING TO MECH PRODUCTION ZONE',
    boss_wave10_warning_confirm: 'PROCEED NOW',
    boss_staging_title: 'FINAL ASSAULT STAGING · MECH PRODUCTION ZONE',
    boss_staging_swap_hint: '[B] SWAP FRAME & WEAPONS',
    boss_staging_ready_btn: 'COMBAT READY',
    boss_staging_ready_done: 'READY',
    boss_staging_ready_count: 'READY',
    hud_minimap_canvas_boss: 'PVE PRODUCTION ZONE · ANNIHILATOR',
    floating_role_boss: 'HEAVY SIEGE BOSS · ANNIHILATOR',
    result_boss_report_badge: 'BOSS BATTLE · ASSAULT OPERATION REPORT',
    result_boss_victory_title: 'OPERATION COMPLETE',
    result_boss_victory_desc: 'Target [ANNIHILATOR] and all perimeter reinforcements in the Mech Production Zone have been eliminated.',
    result_boss_defeat_desc: 'All reserve mecha lives exhausted. Boss assault operation failed.',
    result_clear_time_label: 'CLEAR TIME',

    // Phase 87: In-Game TAB Tactical Status Overlay & Victory/Defeat Result Overhaul
    tab_overlay_title_pvp: 'TACTICAL COMBAT STATUS',
    tab_overlay_title_pve: 'TACTICAL RADAR & DEFENSE STATUS',
    tab_close_hint: 'TAB / ESC CLOSE',
    tab_col_callsign: 'CALLSIGN',
    tab_col_frame: 'FRAME',
    tab_col_kda: 'K / D / A',
    tab_col_captures: 'CAP',
    tab_col_score: 'SCORE',
    tab_you_badge: 'YOU',
    tab_dom_zones_header: 'SECTOR CONTROL STATUS',
    tab_dom_zone_locked: 'LOCKED',
    tab_dom_zone_contested: 'CONTESTED',
    tab_dom_zone_neutral: 'NEUTRAL',
    tab_surv_expanded_radar: 'WIDE-AREA TACTICAL RADAR',
    tab_surv_current_wave: 'CURRENT WAVE',
    tab_surv_remaining_hostiles: 'REMAINING HOSTILES',
    tab_surv_total_kills: 'TOTAL ELIMINATIONS',
    tab_surv_reserve_units: 'RESERVE UNITS',
    tab_radar_legend_player: 'UNIT',
    tab_radar_legend_melee: 'STRIKER',
    tab_radar_legend_sniper: 'SNIPER',
    tab_radar_legend_artillery: 'ARTILLERY',
    tab_radar_legend_boss: 'ANNIHILATOR',
    result_victory_banner: 'VICTORY',
    result_defeat_banner: 'DEFEAT',
    result_draw_banner: 'DRAW',
    result_redeploy_btn: 'REDEPLOY',
    result_return_main_btn: 'RETURN TO MAIN',
    result_mvp_title: 'WINNING FACTION MVP',
    result_smvp_title: 'OPPOSING FACTION SMVP',
    result_total_op_score: 'TOTAL OPERATION SCORE',
    result_op_rank_label: 'OPERATION RANK',
    result_wave_score_label: 'MAX WAVE SCORE',
    result_kill_score_label: 'ELIMINATION SCORE',
    result_boss_bonus_label: 'ANNIHILATOR BONUS',
    result_boss_not_cleared: 'NOT CLEARED',
    result_final_scoreboard: 'FINAL COMBAT RECORD',
    hud_tab_hint: '[TAB] STATUS',

    // Phase 100-B2: Domination Assault Tactical Intro Briefing (Zero Meta Text)
    assault_intro_top_tag: 'TACTICAL BRIEFING · DOMINATION ASSAULT',
    assault_intro_recon_link: 'TACTICAL RECON LINK',
    assault_intro_phase1_bar: 'PRIMARY OBJECTIVE · DESTROY ENEMY COMMAND BASE',
    assault_intro_phase2_bar: 'POWER GRID SCAN · CAPTURE PLANTS FOR SIEGE FIREPOWER',
    assault_intro_phase3_bar: 'DEFENSE TURRETS ONLINE · FULL SQUADRON LAUNCH',
    assault_intro_lock_label: 'TARGET LOCKED · HOSTILE COMMAND BASE',
    assault_intro_cockpit_hint: '[SPACE] SWITCH TO COCKPIT VIEW',
    assault_intro_swap_hint: '[B] PRE-LAUNCH LOADOUT SWAP',
    assault_intro_standby_cockpit: 'LAUNCH STANDBY · SQUADRON ALIGNMENT COMPLETE',
    assault_intro_engage: 'ENGAGE',

    // Quarter-View Death/Respawn Ultra-Slim Overlay & Borderless Wing Wave Banners
    death_impact_title: 'UNIT DISABLED',
    death_impact_killer_prefix: 'CONFIRMED BY',
    death_impact_unknown_cause: 'HULL LOSS CONFIRMED · RECOVERY PROTOCOL ACTIVE',
    death_strip_status: 'DISABLED',
    death_strip_redeploy_label: 'REDEPLOY',
    death_strip_ready_btn: 'REDEPLOY NOW [SPACE]',
    death_strip_swap_badge: '[B] FIELD ARMORY',
    death_strip_lives_label: 'RESERVES',
    death_strip_f5_respawn: '[F5] RESPAWN',
    wave_clear_banner_title: 'CLEARED',
    wave_clear_banner_sub: 'HOSTILE FORCES NEUTRALIZED · ARMORY RECONFIGURATION READY',
    wave_intermission_next: 'NEXT WAVE IN',
    wave_intermission_swap_tag: '[B] ARMORY UNLOCKED',
    wave_intermission_f5_btn: '[F5] DEPLOY NOW',
    wave_start_banner_title: 'INBOUND',
    wave_start_banner_sub: 'HOSTILE CONTACT DETECTED · ALL SECTORS ENGAGE',
    boss_approach_banner_title: 'WARNING · COLOSSAL HOSTILE APPROACHING',
    boss_approach_banner_sub: 'EXTREME ENERGY SIGNATURE DETECTED · PREPARE TO ENGAGE',
    boss_prep_wing_title: 'FINAL ASSAULT IMMINENT · DEPLOYMENT PREP',
    boss_prep_wing_swap: '[B] ARMORY',
    boss_prep_wing_ready_btn: 'READY',
    boss_prep_wing_ready_done: 'READY LOCKED',
  },
};

/**
 * [Phase 56 Requirement 2] Current language state (`'ko'` by default).
 */
export let currentLang: LanguageCode = 'ko';

/**
 * [Phase 56 Requirement 2] Returns the localized string for `key` in `currentLang`.
 * Falls back gracefully to the key itself if the key is not found.
 */
export function t(key: string): string {
  const dict = TRANSLATIONS[currentLang];
  if (dict && Object.prototype.hasOwnProperty.call(dict, key)) {
    return dict[key];
  }
  const fallback = TRANSLATIONS.ko;
  if (fallback && Object.prototype.hasOwnProperty.call(fallback, key)) {
    return fallback[key];
  }
  return key;
}

type UIRefreshListener = (lang: LanguageCode) => void;
const uiRefreshListeners = new Set<UIRefreshListener>();

export function subscribeUITextRefresh(listener: UIRefreshListener): () => void {
  uiRefreshListeners.add(listener);
  return () => {
    uiRefreshListeners.delete(listener);
  };
}

/**
 * [Phase 56 Requirement 4] Immediately refreshes all active HTML UI & Canvas HUD texts
 * whenever `currentLang` changes.
 */
export function updateAllUITexts(): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLang;
    const nodes = document.querySelectorAll<HTMLElement>('[data-i18n]');
    nodes.forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) {
        el.textContent = t(key);
      }
    });
  }

  uiRefreshListeners.forEach((listener) => {
    listener(currentLang);
  });
}

export function setLanguage(lang: LanguageCode): LanguageCode {
  currentLang = lang;
  updateAllUITexts();
  return currentLang;
}

/**
 * [Phase 56 Requirement 3] Toggles `currentLang` between `'ko'` and `'en'`
 * and immediately invokes `updateAllUITexts()`.
 */
export function toggleLanguage(): LanguageCode {
  currentLang = currentLang === 'ko' ? 'en' : 'ko';
  updateAllUITexts();
  return currentLang;
}

// Expose on globalThis for debugging or imperative scripts
if (typeof window !== 'undefined') {
  const win = window as unknown as Record<string, unknown>;
  win.TRANSLATIONS = TRANSLATIONS;
  win.t = t;
  win.updateAllUITexts = updateAllUITexts;
  win.toggleLanguage = toggleLanguage;
}
