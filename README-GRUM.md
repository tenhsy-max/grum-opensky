# Grum Opensky — 구름 자비스 실행 엔진 (Phase 1 로컬 포크)

[Opensky](https://github.com/saadkamal/opensky) (MIT, Copyright (c) 2026 Saad Kamal and Opensky contributors)의
**Grum Jarvis(구름 자비스) 전용 포크**입니다. 원본 소스는 `/workspace/tools/opensky-src` (커밋 `20b21ac`, v0.9.12)에서
복사해 분기했고, 이 문서는 포크에서 바뀐 것과 Windows 노트북에서 빌드·실행하는 방법을 적습니다.

- 원본 `LICENSE`는 **한 글자도 바꾸지 않고** 그대로 두었습니다. 변경 고지는 `NOTICE`에 적었습니다.
- 이 포크는 **스스로를 업스트림 릴리스로 덮어쓰지 않습니다**(자동 업데이트 완전 차단).
- 무료 원칙: 하드코딩된 API 키·주소·비밀값은 없습니다. 모든 주소·토큰은 환경변수 또는 앱 설정 화면에서만 들어옵니다.

---

## 1. Phase 1에서 바꾼 것

| 파일 | 변경 |
|---|---|
| `app/updates.js` | 업스트림 `saadkamal/opensky` 저장소·GitHub API 주소·`electron-updater` 로딩 제거. `schedule()`/`check()`/`latest()`/`restart()`/`download()`가 아무 것도 하지 않거나 거부하도록 고정(`updatesDisabled = true`). 순수 함수 `findUpdate`·`verifyManifest`·`installsItself`는 테스트용으로 남겨 둠(호출 경로 없음). |
| `package.json` | `name: "grum-opensky"`, `productName: "Grum Opensky"`, `appId: "app.grum.opensky"`, `build.publish` 삭제, `dist` 스크립트에 `--publish never`, 산출물 이름 `GrumOpensky-…`, `extraResources`에 `NOTICE` 추가, `repository`/`homepage`/`bugs`를 `tenhsy-max/grum-opensky`로 변경. |
| `package-lock.json` | 루트 이름만 `grum-opensky`로 맞춤(의존성 동일). |
| `app/bridge.js` (신규) | `127.0.0.1` 전용 제어 브리지. `GET /health`, `POST /ask`, `POST /stop`. 모든 요청에 Bearer 토큰 필수, Host 헤더 검증, CORS 없음, 동시 1건(초과 시 409). |
| `app/main.js` | 브리지를 앱 준비 후 시작하고 종료 시 닫음. `ask`는 바 명령과 같은 `run()` 파이프라인으로 들어가고, 결과는 `end()`/`stop()`에서 회수. 승인 카드·`guard`는 전혀 건드리지 않음. 시작 시 `grumConfig()`로 포크 기본값 적용. |
| `app/grum-defaults.js` (신규) | 안전 기본값(`language: "ko"`, `reviewMode: "all"`, `autoListen: false`, `automaticUpdates: false`)과 clover `/v1/opensky` 무료 게이트웨이 도우미. 사용자가 저장한 값은 덮지 않음. |
| `test/bridge.test.js`, `test/grum-defaults.test.js`, `test/grum-fork.test.js`, `test/updates.test.js` | 브리지 인증·루프백·동시성·중지·안전 유지, 기본값, 자동 업데이트 차단 검증. |
| `NOTICE` (신규) | MIT 저작권 고지 유지 + 포크 출처·변경 사항. |
| `README-GRUM.md` (신규) | 이 문서. |
| `README.md` | 맨 위에 포크 고지 4줄 추가(원문은 그대로). |

### 안전 원칙 (건드리지 않은 것)

- 모든 클릭·입력은 **Opensky 앱 화면의 승인 카드**를 그대로 거칩니다. 브리지는 승인·자동 허용·우회 코드가 없습니다.
- 결제·삭제·터미널·이름 모르는 클릭의 `needsHand`(마우스/키로만 승인) 규칙, `cost.js`·`guard.js`·`question.js`는 원본 그대로입니다.
- 브리지는 `text`를 그대로 앱의 `run()`에 넘길 뿐, 텍스트를 필터링하거나 대신 실행하지 않습니다.

---

## 2. 환경변수

| 변수 | 기본값 | 설명 |
|---|---|---|
| `GRUM_OPENSKY_PORT` | `17890` | 브리지 포트(정수 0–65535). |
| `GRUM_OPENSKY_HOST` | `127.0.0.1` | **루프백만 허용**. `0.0.0.0`·사설/공인 IP를 넣으면 브리지가 시작을 거부함. `localhost`는 `127.0.0.1`로 고정. |
| `GRUM_OPENSKY_TOKEN` | (없음) | 브리지 Bearer 토큰. **16자 이상**이어야 하며 짧으면 시작 거부. 없으면 `%APPDATA%\Grum Opensky\bridge-token`에 무작위 32바이트(64 hex)를 만들어 `0600`으로 저장. |
| `GRUM_OPENSKY_GATEWAY_URL` | (없음) | clover 무료 창구의 **전체 base URL**(예: `https://<clover-origin>/v1/opensky`). |
| `GRUM_CLOVER_ORIGIN` | (없음) | clover origin만 줄 때. `/v1/opensky`가 자동으로 붙음. |
| `GRUM_OPENSKY_GATEWAY_TOKEN` | (없음) | clover 창구 키. `OPENSKY_CUSTOM_API_KEY`가 비어 있으면 그 이름으로 미러링(디스크에 저장하지 않음). |
| `GRUM_OPENSKY_MODEL` | `grum-opensky` | 커스텀 게이트웨이 모델 이름. |

부가 동작: 위 게이트웨이 변수가 있고 앱에 저장된 연결이 아직 없으면, 첫 실행 때
`provider: "custom"`, `customBaseUrl`, `models.custom`을 자동으로 채웁니다(설정 파일에 비밀값은 쓰지 않음).
HTTPS가 아닌 주소는 루프백/사설망일 때만 허용됩니다(`app/gateway-url.js` 규칙 그대로).

---

## 3. 루프백 브리지 API (`http://127.0.0.1:17890`)

모든 요청에 `Authorization: Bearer <토큰>`이 필요합니다. 토큰이 없거나 틀리면 **401**, `Host` 헤더가
`127.0.0.1:<포트>`/`localhost:<포트>`가 아니면 **403**(DNS 재바인딩 방지). CORS 헤더는 보내지 않습니다.

| 메서드·경로 | 요청 본문 | 응답 |
|---|---|---|
| `GET /health` | — | `200 {"ok":true,"fork":"grum-opensky","version":"0.9.12","busy":false}` |
| `POST /ask` | `{"text":"…","timeoutMs":120000}` | 작업 완료 시 `200 {"ok":true,"status":"done\|reply\|note","message":"…"}`. 이미 실행 중이면 `409 {"ok":false,"error":"busy"}`. 승인 대기·중지·안내는 `200 {"ok":false,"status":"paused\|stopped\|missed\|notice\|setup\|not_configured","message":"…"}`. 시간 초과 시 앱의 Stop을 부르고 `504 {"ok":false,"error":"timeout","timeoutMs":…}`. |
| `POST /stop` | — | 실행 중인 작업에 앱의 Stop을 부름. `200 {"ok":true,"stopping":true\|false}` |

- `text`: 비어 있지 않은 문자열, 최대 4000자. 본문 최대 64KB. `timeoutMs`는 50–120000(기본 120000).
- 동시 작업은 **1건**만. 처리 중 다른 `POST /ask`는 409로 거절합니다.
- 로그에 요청 본문(`text`)과 토큰은 남기지 않습니다.

예시(PowerShell):

```powershell
$token = $env:GRUM_OPENSKY_TOKEN   # 또는 (Get-Content "$env:APPDATA\Grum Opensky\bridge-token").Trim()
curl.exe -s -H "Authorization: Bearer $token" http://127.0.0.1:17890/health
curl.exe -s -X POST -H "Authorization: Bearer $token" -H "Content-Type: application/json" `
  -d '{\"text\":\"메모장 열어줘\"}' http://127.0.0.1:17890/ask
curl.exe -s -X POST -H "Authorization: Bearer $token" http://127.0.0.1:17890/stop
```

clover PC 브리지(`grum-worker`)가 이 `/ask`를 부르는 연결(`gui_task` 동작)은 **별도 clover PR(Phase 2)** 입니다.
이 저장소에서는 clover를 수정하지 않았습니다.

---

## 4. Windows 노트북 세팅·빌드

전제: Node.js **22.13 이상**(권장 22.18), Git, CMake, Visual Studio Build Tools(C++ 워크로드),
인터넷(첫 `npm ci`, whisper.cpp·llama.cpp 소스 빌드 및 모델 다운로드용). Windows 10/11 x64 기준입니다.

```powershell
# 1) 저장소 폴더로 이동
cd grum-opensky

# 2) 의존성 설치 (설치 스크립트는 돌리지 않음)
npm ci --ignore-scripts

# 3) 테스트 (오프라인 단위 테스트)
node --test test/bridge.test.js test/grum-defaults.test.js test/grum-fork.test.js test/updates.test.js
npm test          # 전체 스위트

# 4) Windows 헬퍼·내장 서버 준비
#    - opensky-controls.exe: Windows에 포함된 csc.exe로 컴파일
#    - whisper-server / llama-server: git·cmake·MSVC로 고정 커밋 소스 빌드 + whisper 모델 내려받기
npm run servers

# 5) 소스에서 바로 실행 (개발)
npm start

# 6) 설치본 만들기 → dist\GrumOpensky-0.9.12-win-x64-Setup.exe
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"   # 코드 서명 인증서가 없을 때
npm run dist
```

- `npm run dist`는 `electron-builder --publish never`라 **어디에도 업로드하지 않습니다.**
- 코드 서명이 없으므로 첫 실행 때 SmartScreen 경고가 한 번 뜹니다(사용자가 "추가 정보 → 실행"으로 한 번 허용).
- `%APPDATA%\Grum Opensky\preferences.json`이 설정 파일, `%APPDATA%\Grum Opensky\bridge-token`이 브리지 토큰 파일입니다
  (productName 변경으로 폴더 이름이 원본의 `Opensky`와 다릅니다 — 원본 설정을 가져오려면 복사해서 쓰면 됩니다).
- 앱 설정에서 무료 연결:
  - **Connect your own server**: 주소 `https://<clover-origin>/v1/opensky`, 키 = 글래스 키(또는 `OPENSKY_KEY`), 모델 `grum-opensky`
  - 또는 **Ollama**의 `qwen3-vl:2b-instruct`(비전 필요; `gemma3:1b`는 텍스트 전용이라 거부됨)
- 브리지를 켜려면 `GRUM_OPENSKY_TOKEN`(16자 이상)을 환경변수로 주거나 그냥 두면 토큰 파일이 자동 생성됩니다.
  앱을 시작하면 로그에 `Grum bridge listening on http://127.0.0.1:17890 (token: env|file|generated)`가 찍힙니다.

---

## 5. `@tenhsy-max/grum-opensky`로 푸시하는 절차 (아직 안 함)

이번 Phase 1에서는 토큰이 없어 **저장소 생성·푸시를 하지 않았습니다.** 노트북에서 아래를 실행하면 됩니다.

```powershell
# GitHub CLI 로그인 (@tenhsy-max 계정)
gh auth login

cd grum-opensky
git remote add grum https://github.com/tenhsy-max/grum-opensky.git
gh repo create tenhsy-max/grum-opensky --private --source . --remote grum --push
# 또는 이미 저장소가 있으면:
git push -u grum feat/grum-phase1
```

현재 로컬 원격 구성: `upstream` = 원본 `saadkamal/opensky`(읽기 전용 개념, 푸시 금지), `grum` = 위 포크 주소(추가 예정).

---

## 6. 라이선스

MIT. 원본 `LICENSE` 전문 유지, 변경 고지는 `NOTICE`. 패키지 빌드에 `LICENSE`와 `NOTICE`가 함께 들어갑니다.
서드파티(Electron·koffi·ws·tesseract·electron-updater·whisper.cpp·llama.cpp·Qwen3-VL-2B-Instruct 등)의 라이선스는
원본 저장소의 `vendor/*/LICENSE`와 모델 카드를 그대로 따릅니다.
