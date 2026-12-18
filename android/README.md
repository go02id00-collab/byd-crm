# CRM 링크 (Android)

BYD CRM과 짝을 이루는 개인용 안드로이드 앱입니다. Play 스토어에 올리지 않고 직접 설치합니다.

- 통화기록·문자 중 CRM 고객 번호와의 기록을 맥 CRM에 올립니다(다른 번호는 번호·시간만, 문자 내용 제외).
- 고객 전화가 오면 이름·차종·진행상태를 알림으로 보여줍니다(통화 선별 서비스, 통화를 막지 않음).
- 고객과 통화가 끝나면 '메모 남기기' 알림 → CRM 타임라인에 저장.
- 맥과 같은 와이파이일 때만 동기화합니다. 맥 주소가 바뀌면 같은 와이파이 안에서 다시 찾습니다.
- 맥의 자체 서명 인증서를 연결할 때 고정(pin)하고, 다른 인증서는 거부합니다.

빌드: GitHub Actions(`.github/workflows/android.yml`)가 `main`에 푸시될 때 APK를 만듭니다.
서명 키는 저장소 Secrets(`SIGNING_KEYSTORE_B64`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`)에 있습니다.
