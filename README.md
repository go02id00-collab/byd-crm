# BYD CRM 1.2.1 · 맥 이전용 소스 패키지

- 번들 ID: `local.byd.crm.desktop`, 앱 버전 `1.3.5` (빌드 `10`)
- 2026-12-17 확인한 설치본의 리소스를 기준으로 만들었습니다. 설치 앱과 프런트엔드·백엔드·이미지 33개를 바이트 단위로 대조했습니다.
- 네이티브 Swift 소스는 CRM 개발 폴더 원본이며, 설치된 앱의 정보·아이콘 설정을 함께 포함했습니다. 새 빌드는 서명·런타임이 달라 기존 앱 바이너리와 동일하지 않습니다.
- ZIP에는 앱 소스만 있습니다. 고객·계약·첨부파일·백업·비밀번호·Google OAuth 키와 토큰은 들어 있지 않습니다.

## 1. 다시 빌드하고 설치하기

Apple Silicon 맥, macOS 14 이상, Apple Command Line Tools가 필요합니다.
터미널에서 `xcode-select -p`로 도구를 확인하고, 없다면 `xcode-select --install`을 실행하세요.
Python 3.12.16 실행용 런타임을 동봉해 별도의 패키지 설치나 원래 맥의 빌드 폴더가 필요하지 않습니다.

1. Finder에서 ZIP을 푼 뒤, 터미널로 `BYD-CRM-Source-1.2.1` 폴더에 들어갑니다.
2. `/usr/bin/python3 scripts/build.py`를 실행합니다. 새 앱은 `dist/BYD CRM.app`에 생성되며 현행 앱을 자동으로 교체하지 않습니다.
3. **같은 맥:** CRM의 **데이터 → 지금 백업**을 실행하고 CRM을 완전히 종료하세요. Finder에서 기존 앱만 교체합니다. 고객 데이터 폴더는 지우거나 교체하지 마세요.
4. **새 맥:** 앱을 처음 열기 전에 아래 복원 절차로 데이터를 놓고, 새 앱을 `~/Applications/`로 복사한 뒤 실행합니다. 앱 암호는 기존 맥 키체인에서 따라오지 않을 수 있으니 필요하면 새로 설정합니다.
5. 새 앱은 로컬 테스트·개인 설치를 위한 임시 서명(ad-hoc)입니다. 외부 배포용 개발자 서명·공증 패키지는 아닙니다.
   기존 원격 실행용 `app-source/start.command`는 원본 보존용이며 새 맥에서 실행하지 마세요. `.app`에서만 사용합니다.

## 2. 고객·계약 데이터와 새 맥 복원

| 항목 | 현재 맥의 위치·역할 |
|---|---|
| 설치된 앱 | `~/Applications/BYD CRM.app` |
| 실제 고객·계약·상담·일정 데이터 | `~/Library/Application Support/BYD CRM/Data/crm.sqlite3` |
| 첨부파일 | `~/Library/Application Support/BYD CRM/Data/files/` |
| 현재 백업 폴더 | `~/Library/Application Support/BYD CRM/Backups/` |
| SQLite 임시 파일 | 앱 실행 중 `crm.sqlite3-wal`, `crm.sqlite3-shm` 등이 있을 수 있습니다. 실행 중인 DB 파일만 복사하지 마세요. |
| 구글시트 | **CRM 고객·계약 DB와 자동 동기화되는 구글시트는 이 설치본에 없습니다.** [STOCK LIST](https://docs.google.com/spreadsheets/d/1CtqrkD4Au7DuWDwgZFAetsX1mwUrlemBmJKVSp3ZiYo/edit?gid=86251155#gid=86251155)는 배정 확인용 별도 시트입니다. 연결 설정에 이 주소를 넣지 않습니다. |

**데이터 이동:** 기존 맥의 CRM에서 ‘지금 백업’을 실행해 생성된 최신 ZIP을 개인 저장장치 등 안전한 방법으로 새 맥에 옮기세요.
새 맥 CRM이 **종료된 상태**에서 그 백업 ZIP을 풀고, 안의 `crm.sqlite3`와 `files/`를 모두
`~/Library/Application Support/BYD CRM/Data/`에 복사합니다. 첨부가 없다면 빈 `files/` 폴더를 만듭니다.
이미 새 맥에 CRM 데이터가 있다면 별도 백업 후 어떤 데이터 세트를 쓸지 결정하세요. 두 DB는 자동 병합되지 않습니다.
이 앱은 DB가 없으면 기존 맥의 과거 위치에서 가져오기를 시도하므로 새 맥에서 복원을 먼저 해야 합니다.
복원 후 **데이터 → 백업 폴더 선택**에서 새 맥의 백업 위치를 지정하세요.

이전용 소스 ZIP과 달리 **실제 백업 ZIP에는 고객 정보와 구글 연결 값이 들어갈 수 있습니다.**
개발 협업 저장소·공유 링크에 올리지 마세요. 운영을 넘길 때 기존 맥 CRM을 닫은 채로 유지하고
새 맥에서 데이터와 첨부를 먼저 확인하세요. 두 맥의 로컬 DB를 함께 편집해도 병합되지 않습니다.

## 3. Google 연동 설정과 동작

새 맥에서 CRM의 **설정 → Google 연동**을 엽니다. 필요한 입력 이름은 다음 세 가지입니다.
- `client_id` — OAuth 웹 애플리케이션 클라이언트 ID
- `client_secret` — 같은 OAuth 클라이언트의 비밀키 (ZIP 미포함)
- `redirect_uri` — Google Cloud의 승인된 리디렉션 URI와 앱에 넣는 주소를 일치시킵니다.
  현재 설치본 확인값: `http://127.0.0.1:8765/api/google/callback`

Google Cloud 프로젝트에서 **Google Calendar API**와 **Google Tasks API**를 사용 설정하고,
OAuth 동의 화면 및 웹 애플리케이션 클라이언트를 준비합니다. 기존 프로젝트를 재사용할 권한이 있다면 기존 설정을 사용해도 됩니다.
그다음 CRM에서 설정을 저장하고 **Google 연결**을 누른 뒤 기존에 연결하던 Google 계정으로 승인하세요.
[Google OAuth 공식 안내](https://developers.google.com/identity/protocols/oauth2/web-server)를 참고하세요.

- **Calendar:** CRM에서 Google 기본 캘린더로 일정 생성·수정·삭제를 반영합니다. 캘린더 일정을 CRM으로 가져오는 기능은 없습니다.
- **Tasks:** Google 기본 할 일 목록과 연결됩니다. CRM에서 전송하고, Google의 완료 여부·기한 등 일부 변경을 읽습니다.
  Google에서 만든 할 일은 코드를 기준으로 기한이 오늘 또는 그 이후인 항목만 가져오는 등 제한이 있습니다.
- **주기:** 앱 실행 중 대기 작업을 처리하고 약 1분 간격으로 확인합니다. 앱이 닫힌 동안 CRM 자체는 동기화하지 않습니다.
- **저장:** 설정 키는 SQLite `settings.google_config` 및 `google_linked_email`; 토큰 테이블은 `google_tokens`, 전송 대기는 `google_jobs`입니다.
  환경변수에 값을 넣는 방식이 아닙니다. 앱 잠금은 macOS 키체인 `local.byd.crm.desktop.password`의 별도 기능입니다.
- **동작 확인:** 새 맥에서 대시보드와 기존 기록을 먼저 대조한 다음, 설정의 연결 상태를 확인하세요. 실제 Google 재인증은 이 패키징 중 실행하지 않았습니다.

## 4. 폴더와 주요 기능

| 폴더 | 구성 |
|---|---|
| `native/` | Swift 앱 창, WKWebView, 앱 잠금·키체인, 백업 메뉴, 서버 생명주기 |
| `app-source/frontend/` | 대시보드, 고객관리·상담기록지(구매시기, 관심차종·색상, 충전환경 포함), 계약·출고, 일정, 통계 |
| `app-source/backend/` | 로컬 Python API, SQLite 스키마, 고객·계약·상담 저장, 첨부, 백업·복원, 엑셀 내보내기, Google OAuth·동기화 |
| `build-assets/` | 설치본 Info.plist와 앱 아이콘 |
| `scripts/` | 재빌드, 임시 DB와 모의 Google 응답을 쓰는 격리 검증 |
| `vendor/` | 공식 공개 Python 런타임, 출처, 무결성 파일 |

운영 앱은 `127.0.0.1:8765`의 로컬 전용 서버와 통신합니다. 호스팅이나 외부 포트 공개는 필요하지 않습니다.
별도 검증: `/usr/bin/python3 scripts/test_desktop.py` (운영 DB/실제 Google 계정 미사용).
