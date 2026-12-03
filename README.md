# STEEL VANGUARD

**STEEL VANGUARD**는 Three.js + WebGL 기반의 쿼터뷰(Isometric) 3D 택티컬 메카닉 컴뱃 액션 게임입니다. 기업(Corporate)과 용병(Mercenary) 진영별 고유 메카 프레임 3종, 공용 양손 무장 6종, 위장 도색 6종을 조합해 PVP 전면전과 PVE 서바이벌·보스전을 즐길 수 있습니다.

## 주요 게임 모드

- **PVP — 팀 데스매치 (TDM)**: 기업 vs 용병 다대다 전면전, 정비소 회복, 전술 점수판(TAB) 및 리스폰 안전 구역
- **PVP — 거점 점령전 (Domination)**: A / B / C 3개 거점 점령 및 올캡(Lockdown) 점수 경쟁
- **PVE — 서바이벌 웨이브 디펜스**: 근접·저격·포격 적 기체 웨이브 방어 및 10웨이브 보스전 진입
- **PVE — 보스 배틀 (`ANNIHILATOR`)**: 대형 4족 중장갑 보스 메카와 증원 컨테이너 격파 작전

## 조작키 요약

| 입력 | 동작 |
| :--- | :--- |
| `W / A / S / D` 또는 방향키 | 기체 하체 8방향 기동 |
| 마우스 이동 | 상체 회전 및 정밀 조준 |
| `좌클릭 (LMB)` / `우클릭 (RMB)` | 왼팔 / 오른팔 무기 독립·동시 사격 |
| `Shift` (유지) | 하체 부스터 고속 기동 |
| `R` | 양팔 수동 재장전 |
| `B` | 프레임 / 무장 / 위장 도색 교체 (리스폰 대기·무적 / 웨이브 정비 중) |
| `Tab` | 실시간 전술 점수판 토글 |
| `Space` | 리스폰 실행 / 보스 인트로 스킵 |
| `F5` | 서바이벌 대기 시간 즉시 스킵 |
| `Esc` | 일시 정지 메뉴 / 오버레이 닫기 |

## 로컬 실행 방법

Node.js 18+ 환경을 권장합니다.

```bash
# 1. 의존성 설치
npm install

# 2. 개발 서버 실행 (http://localhost:3000)
npm run dev

# 3. 프로덕션 빌드 생성 (dist/)
npm run build

# 4. 빌드 결과 로컬 미리보기
npm run preview
```

## Vercel 정식 웹 배포 방법

1. 본 저장소를 GitHub에 푸시합니다.
2. [Vercel](https://vercel.com) 대시보드에서 **Add New → Project**를 선택하고 GitHub 저장소를 연결합니다.
3. 기본 설정(Framework Preset: **Vite**, Build Command: `npm run build`, Output Directory: `dist`) 그대로 **Deploy**를 실행합니다.
4. `vercel.json`에 SPA 라우팅 폴백과 `/assets/*` 장기 엣지 캐시가 이미 구성되어 있으며, HTTPS 배포 주소에서는 타이틀 화면 우측 상단의 **[앱 설치]** 버튼을 통해 바탕화면 독립 창(PWA)으로 설치할 수 있습니다.
