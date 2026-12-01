# Hejhome v4 파트너스 OpenAPI 전환 계획

2026-12-01 설계안. 플러그인 4.x가 사용하는 외부 계약은 헤이홈 Open API v3(명세 버전 3.0.0)다. 현재 체크아웃은 main 204625b / 3.1.1이며, 구현 비교 기준은 커튼 수정 #90까지 포함한 develop c1abeac / 3.2.0-beta.3이다. 첫 구현은 이 develop에서 분기한다. 이 문서의 지원 판정은 공개 계약 기준이며 실계정·실기기 검증은 구현 단계에 속한다.

## 베타 구현 현황

v4 베타의 진입점은 `src/partner/platform.ts`이며 운영 설정 화면은 `homebridge-ui/src/partner`에서 빌드한다. 아래 표는 설계 당시의 목표와 검증 기준을 보존한다. 실제 구현은 파트너 클라이언트 17개 작업과 기기별 descriptor를 사용하며, 계정과 기기 설정은 로컬 설정 서버에서 저장한다. 브리지 자체의 옵션은 Homebridge 설정 블록을 갱신한다.

기존 v3 장치와 파트너 장치의 불투명 ID가 정확히 일치하고, 전체 목록 확인 결과 소유 연결이 하나이며, 이미 확정된 등록 결정이나 선점된 액세서리가 없을 때 자동 승계한다. 이름·모델·공간은 자동 연결 기준에 사용하지 않는다. 모호한 후보는 확인 대상으로 남기고, 이전에 기록한 명시적 선택을 보존한다.

실제 파트너 계정에서 읽기 전용 발견, 단건·배치 상태 조회와 HAP·Matter 매핑을 확인했다. 제어 요청과 결과 재조회는 격리한 호스트에서 API 응답을 재현해 검증했다. 실제 기기에서의 제어와 v3 사용자의 Apple Home 자동화 보존은 별도 인수 대상이다. 베타 패키지에는 Square·MQTT 런타임을 포함하지 않는다.

## 0. 계약과 지원 범위

[공식 API 명세](https://developers.goqual.com/)의 시작하기, 공통 규칙, 지원 기기, Device operation 및 capability 예제를 원본으로 사용한다. [포털 가이드](https://partners-help.goqual.com/guide.html)와 [FAQ](https://partners-help.goqual.com/index.html)는 설정 절차와 서비스 제약의 출처다. [이슈 #84](https://github.com/chazepps/homebridge-hejhome/issues/84)의 테스트 요청을 아래 인수 조건에 반영한다.

| 요구 | 문서에서 확인한 범위 | v4 처리 |
|---|---|---|
| Mini EP2-H의 스위치와 전력 | 지원 모델. energyMeter에는 W, A, V 선택 필드가 있고 누적 소비량 필드는 없다 | 첫 실기기. 기기가 실제 보고한 계측만 게시한다. 기존 kWh 추정 이력은 출처와 소유자 매핑이 확인될 때만 별도로 승계한다 |
| 전동커튼의 위치·열기·닫기 | 지원 제품 목록 및 능력 정의에 커튼 위치가 없다 | v4 지원 보류. 이전 캐시에서 발견한 커튼은 전환 보고서에 표시하고 기존 자동화에 미치는 영향을 먼저 알린다 |
| 스타라이트 GKW-SL241 | 지원 모델 목록에 없다 | 다른 조명의 capability를 대입하지 않는다 |
| 외부 조작의 실시간 반영 | 이벤트 구독이 없다. API는 마지막 보고 상태를 제공한다 | 배치 폴링 지연을 측정해서 공개한다. 두 조회 사이에 생겼다 사라지는 모션이나 버튼 입력의 전달을 보장할 수 없다 |
| 조명·다구 스위치·센서·IR | 기기별 descriptors, 일부 센서/IR 모델이 문서화돼 있다 | 다구 instance와 단위 변환부터 확장한다. 쓰기 전용 IR 키는 순간 동작으로 취급한다 |
| Square 장면·레시피·카메라 | 현재 명세에 장면 실행 및 카메라 시그널링 경로가 없다 | 실행 경로와 설정 메뉴를 걷어낸다. v3 개인화 버튼은 대응하는 공식 명령을 입증한 경우에 한해 복원한다 |

모델 목록은 지원 범위 설명용이다. 실제 목록 응답에 모델 번호가 없으므로 모델명 기반 자동 분류를 구현할 수 없다. 같은 onOff만 보고 플러그와 릴레이를 구분할 수 없으면 기본 Switch로 노출하고 기존에 검증된 사용자 표시 유형 또는 명시적 선택으로 Outlet을 허용한다. 계측 capability만으로 외형이나 용도를 단정하지 않는다.

## 1. Square 코드의 교체 경계

| 기존 경로·메서드 | 유지 시 비용 | v4 결정 |
|---|---|---|
| src/hej/auth.ts, storage/sessionStore.ts, UI Login 및 server.js 인증 핸들러 | 쿠키·OTP·세션 감시, 별도 UI 클라이언트가 상태 확인 때마다 인증 점검 | 사용자별 포털에서 키 발급 → 플러그인에 입력 → 런타임이 linked-accounts로 검사. 키는 권한 제한 로컬 저장소에 저장하고 UI 응답·로그·상태 파일에는 제외. 키 교체와 계정 교체를 별개로 처리 |
| src/hej/rest.ts, discovery/scope.ts, platform.ts의 getScopedDevices/supplementRoomOutlets/getRoomOutlets | 가족 목록 누락을 방별로 재탐색하고 제품별 예외로 보완 | Partner 목록 전체를 페이지 순회. 장소 필터는 자손 포함. 방별 소속이 필요한 설정 화면에서만 범위를 나눠 조회 |
| src/hej/realtime.ts, discovery/realtimeHints.ts, MQTT 의존성, platform.ts의 재발견·REST/WS 병합 | 공식 이벤트가 없는 환경에서 토픽, 재연결, 상태 우선순위와 커튼 보정 타이머가 잔존 | 단일 폴링 스케줄러로 교체. 제어 후 단건 상태 확인과 배치 조회의 경합만 해결 |
| src/types.ts의 HejDevice, devices/capabilities.ts, utils/deviceSupport.ts, platformAccessory.ts와 matter/accessory.ts의 제품 분기 | Square 상태 키·제품별 별칭을 다시 만들고 두 브리지에서 해석을 중복 | 공식 descriptor에서 기능을 한 번 결정하고 HAP/Matter가 각 규격에 맞춰 표현. 미지의 능력은 해당 능력만 건너뛰고 진단에 남김 |
| src/platform.ts의 controlDevice, 적용·관측·저장, runtime/commands.ts | 접수 시 추정한 상태가 관측값과 섞임. UI, Matter, HAP 사이에서 동작 차이가 생김 | 기기별 쓰기 직렬화·세대 변경 시 오래된 응답 폐기는 살린다. 세 진입점이 하나의 실행 경로를 사용하고 목표값과 관측값을 분리 |
| src/scenes.ts, matter/scenes.ts, media/cameraSignalling.ts, media/irRemoteCommands.ts | 새 API에 없는 기능이나 리버스한 명령 ID가 런타임을 지배 | 장면·카메라 호출 제거. IR은 공식 values/commands에서 생성. 기존 노출 설정과 이력은 이전 검토 자료로만 읽음 |
| storage/deviceSnapshotStore.ts, runtime/powerEstimates.ts, Matter adapter, HomeKit 서비스 구성 | 캐시 데이터 모델은 Square에 묶여 있으나 안정된 ID와 호스트 복구는 사용자 자산 | 새 버전의 스냅샷을 별도 저장. 단위 변환, 개인정보 마스킹, Homebridge 라이프사이클, 재시작·등록 실패 복구는 동작 테스트로 선별. 호스트별 Matter 보정 제거는 별도 호환성 검증 후 결정 |

비교용 소스는 [develop 플랫폼](https://github.com/chazepps/homebridge-hejhome/blob/c1abeacf5ed707822f4a79e533d1937e2cd1b972/src/platform.ts), [Matter 어댑터](https://github.com/chazepps/homebridge-hejhome/blob/c1abeacf5ed707822f4a79e533d1937e2cd1b972/src/matter/adapter.ts), [UI 서버](https://github.com/chazepps/homebridge-hejhome/blob/c1abeacf5ed707822f4a79e533d1937e2cd1b972/homebridge-ui/server.js)다.

## 2. 런타임 설계

- **파트너 클라이언트**는 고정 origin https://openapi.goqual.com 에만 X-API-Key를 보낸다. 페이징, 취소, 오류(RFC 9457), 응답 디코딩을 담당한다. 목록은 동일 필터로 page.nextPageToken이 없어질 때까지 순회한다. 짧거나 빈 페이지도 토큰이 있으면 계속한다. 목록·상태 토큰은 분리한다. 권한 오류, 일시 장애, 429를 구분한다.
- **인벤토리**는 연결 계정, 장소 트리, 기기 ID 및 기기별 descriptors를 소유한다. discovery와 상태 조회의 주기를 분리하고 descriptors는 새 기기·만료·지원 변경 시 갱신한다. 전체 장치 발견을 위해 모든 방을 순회할 필요는 없다. 필터는 반복된 spaceId(최대 20개)로 보내며 겹치는 조회는 ID로 병합한다. 모든 페이지를 성공적으로 수집한 범위만 저장한다.
- **상태 저장소**의 키는 기기 ID, capability.type, instance 및 필드다. instance는 불투명 문자열이다. 값, 출처 시각, 수신 시각, 읽기 가능 여부를 분리한다. 과거 응답이 최신 값을 덮지 않게 하고 reported가 비거나 readStatus가 UNAVAILABLE이면 마지막 값과 현재 신선도를 구분한다. onlineStatus 생략은 연결 미상이다. HAP/Matter/UI 읽기는 같은 로컬 상태를 사용한다.
- **동기화**는 GET /v3/devices/states를 활성 범위별로 묶어 읽는다. 한 페이지 최대 100개로, 한 범위에 120개면 한 순회에 최소 두 요청이다. 상태 폴링 설정은 아래 제안을 기준으로 구현하고, 인벤토리 갱신 간격과 제어 확인 대기는 별도로 실측한다. 여러 소비자의 조회를 합치고 한 순회의 중첩 실행을 막는다. 429는 애플리케이션 전체에 backoff와 jitter를 적용한다. 호출 수와 보고 지연을 진단에서 확인할 수 있게 한다.
- **쓰기**는 공식 access, writableFields, range/fieldRanges, values, commands를 확인해 desired[] 또는 command 요청을 만든다. 같은 기기의 충돌하는 요청을 직렬화한다. 202는 접수로 기록하고 확인 가능한 제어는 GET /state로 제한된 시간 동안 수렴을 확인한다. 타임아웃·503은 전달 여부 미상으로 기록하고 자동 재전송하지 않는다. IR SEND는 결과 확인 불가다. IR 에어컨은 공식 규칙대로 전원·모드·설정온도·풍량을 함께 구성할 수 있을 때만 보낸다.
- **브리지 어댑터**는 capability와 instance에 대응하는 서비스·characteristic·endpoint만 만든다. 공개 API DTO는 클라이언트와 capability 처리 경계 안에 둔다. UI에서 진단·테스트 제어를 해도 별도 인증·폴링 루프가 생기지 않게 한다.

### 다중 계정과 폴링 설정 (재검토 반영)

한 플랫폼에서 여러 파트너 앱을 연결한다. 사용자에게는 계정 목록으로 보이고, 각 행에는 표시명, 연결 상태, 선택한 장소, 폴링 주기, 마지막 성공 시각, 다음 시도 시각을 표시한다. 추가·키 교체·비활성화·삭제를 구분한다. 한 앱에는 한 헤이홈 계정을 연결할 수 있고, 동일 앱에서 여러 키를 발급해도 호출 한도는 합산된다. [공식 포털 가이드](https://partners-help.goqual.com/guide.html#link) · [호출 한도 FAQ](https://partners-help.goqual.com/index.html#limit)

- 최초 등록 시 영구적인 로컬 connectionId를 발급한다. 서버에서 키를 검증한 다음 확인된 linkedAccountId와 함께 저장한다. 동일 연결 계정으로 확인되는 추가 등록은 기존 연결의 키 교체로 안내한다. UNAVAILABLE이나 검증 실패 시 후보 키를 활성화하지 않는다. 교체는 검증 성공 후 원자적으로 적용한다.
- 클라이언트·명령 큐·스냅샷·조회 범위·세대·실패 대기를 연결별로 분리한다. 내부 키는 (connectionId, deviceId)이며 UI/HAP/Matter 제어도 이 쌍으로 라우팅한다. 서로 다른 계정에서 같은 deviceId가 와도 섞이지 않는다. 신규 브리지 ID는 이 쌍으로 만들고, 기존 장치의 검증된 v3 seed는 연결별 마이그레이션 매핑으로 보전한다. 하나의 기존 seed를 둘 이상의 연결에 승계하지 않는다.
- 키 교체로 linkedAccountId가 달라지면 기존 계정을 덮어쓰지 않는다. 키 변경·비활성화·삭제 시 이전 세대의 비동기 결과를 폐기한다. 연결 하나의 인증 실패가 다른 연결의 폴링·제어·캐시 정리를 일으키면 안 된다. 삭제 전 영향받는 액세서리와 자동화 재연결 가능성을 표시한다.
- 상태 폴링은 전역 pollIntervalSeconds와 연결별 선택적 재정의로 구성한다. 베타 제안은 기본 60초, 허용 15~3600초 정수다. 공식 쿼터 수치와 독립적인 제품 설정이며 베타 실측으로 조정한다. 빈 계정별 설정은 전역값을 상속한다. UI와 서버에서 같은 범위를 검증하고 설정 저장 시 기존 타이머를 교체한다. 정상 시 주기는 순회 시작 간 목표 간격이며 이전 순회가 길어지면 누락된 회차를 건너뛴다.
- 시작 시 계정별 시차를 두고, 429에서는 해당 연결의 다음 호출을 늦춘다. Retry-After가 유효하면 존중하고 없으면 지수 backoff와 jitter를 쓴다. 보류 중인 제어 확인 조회도 같은 예산을 쓴다. 앱별 전체 한도는 다른 Homebridge 인스턴스와 공유되므로 정상 응답 시간이나 허용 호출 수를 고정 가정하지 않는다. 연결별 설정 주기와 실제 재시도 시각을 구분해 표시한다.
- 인수 테스트는 두 연결에서 같은 deviceId, A의 401/429 중 B의 제어 성공, 중복 계정 검출, 실패한 키 교체 후 기존 키 유지, 한 연결 삭제 중 늦은 응답 폐기, 폴링 주기 상속·변경·범위 오류·긴 순회에서 중복 타이머 없음이다. 첫 종단 시험은 Mini 한 대와 두 번째 연결의 계약 fixture로 진행하고 베타에서 두 실계정을 확인한다.

## 3. 구현 순서와 완료 조건

| 순서 | 작업과 산출물 | 통과 조건 |
|---|---|---|
| 1 | 공식 명세 버전과 사용 operation을 고정. linked-accounts, spaces, devices, capabilities, states/state, control, commands의 문서 예제를 계약 fixture로 추출. 포털 설정·키 검증 UI와 클라이언트 구현 | 빈 중간 페이지, 401, 허용 IP 제한 403, 연결 계정 UNAVAILABLE, 키 교체, 미지 enum, 202 빈 응답 테스트. 사용자 비밀번호나 OTP가 플러그인에 들어오는 경로 없음 |
| 2 | 하나의 계정과 Mini EP2-H로 발견→능력→상태→HAP/Matter 노출→제어→재조회까지 완주 | 이름 변경·재시작 시 중복 생성 없음. 물리 버튼, HAP, Matter 각각에서 켜고 끈 뒤 세 화면의 상태와 지연을 기록. 부하를 바꿔 실제 보고되는 계측·단위와 누락을 확인 |
| 3 | 계정/범위별 완전한 목록과 배치 스케줄러. 기기별 동시 명령, 취소, 재확인, 오류 복구 | 100개 초과, 시간 역전, 부분 실패, 429, 키 교체 중 응답, POST 응답 유실에서 중복 제어·오삭제 없음. 한 주기 요청 수와 외부 조작 반영 지연을 기록 |
| 4 | 다구 스위치→조명→센서→IR 순으로 문서화된 조합을 확장. 각 지원표에 문서·fixture·실기기 확인 여부를 따로 기록 | 서로 다른 instance 독립, 읽기 전용 쓰기 차단, 단위·범위 경계, 알 수 없는 값, IR 키 중복 실행 방지. 알림·이벤트 전달 한계를 기기별로 명시 |
| 4b | 도어락 기록 조회와 임시 비밀번호 수명주기를 장치 상세에 연결하고 모든 능력군의 매핑을 점검 | 아래 17개 operation과 40개 능력 매핑 대조, 읽기 전용 잠금과 모델별 명령 제한, 비밀번호 변경의 비동기 반영 및 오류 검증 |
| 5 | v3 캐시 읽기 전용 가져오기와 전환 미리보기. 자동 연결·확인 필요·API에서 보이지 않음으로 분류. 전환 전 캐시/설정 백업과 격리된 호스트 리허설 | 같은 물리 기기의 양쪽 ID를 확인한 경우 기존 HAP seed(device.id)와 Matter seed(hejhome:matter: + device.id), 서비스 subtype과 endpoint part 일치. 이름만 같은 기기 자동 연결 금지. 403·부분 목록·키 미설정에서 기존 액세서리 제거 없음 |
| 6 | v4 런타임의 Square 인증·MQTT·경로 및 UI 제거. 업그레이드 가이드·지원표·계정 소유 범위와 폴링 한계 공개 | 런타임 및 패키지에서 Square 호출·의존 경로 검색, npm run verify, npm pack --dry-run, 호스트 매트릭스, v3→v4→백업 복원 테스트. 실기기 결과·미지원 장치가 표시된 뒤에 베타와 정식 승격을 별도로 판단 |

### 전환 실패 시 동작

같은 앱의 키를 재발급해도 연결 계정이 같으면 액세서리 ID를 유지한다. 계정 연결을 해제했다 다시 연결하면 linkedAccountId가 새로 발급되므로 소유 관계를 다시 확인한다. 한 계정에서 다른 계정으로 기존 명령·스냅샷·추정 전력 이력이 넘어가면 안 된다. 검증 전의 캐시 항목은 제어 불가로 두고 삭제는 사용자가 전환 영향을 확인한 뒤 적용한다. 식별자 연속성을 확인하지 못한 항목은 새 액세서리로 추가할 때 자동화를 다시 연결해야 할 수 있다. Square 종료 후에는 v3 파일을 복원해도 서버 기능 복구를 보장할 수 없으므로 되돌리기 리허설은 로컬 데이터·페어링 복구와 클라우드 동작을 구분해서 판정한다.

## 구현 시 참조할 예제와 회귀 테스트

- 계약 fixture는 공식 listDeviceCapabilities의 plug·irAircon, listDeviceStates의 states, getDeviceState의 multiSwitch 예제에서 시작한다. IR 키 전송은 포털 FAQ와 기술 문서의 안내가 서로 다르다. [sendDeviceCommand](https://developers.goqual.com/#operation/sendDeviceCommand)의 SEND 예제를 기준으로 작성하고 실물 확인 전까지 지원표에 표시한다.
- v3의 tests/runtime-lifecycle.test.ts, tests/matter-cache-restore.test.ts, tests/runtime-observations.test.ts, tests/runtime-session-ownership.test.ts에서 권한 전환·재등록·재시작 시나리오를 가져온다. Square 패킷을 새 fixture의 기준으로 사용하지 않는다.
- 온보딩은 조직 승인, 앱 생성, 소유한 헤이홈 계정 연결, API 키 발급, 선택적 공인 IP 허용 순으로 안내한다. 다른 집에 초대된 멤버의 장치가 빠지는 이유와 한 계정을 동시에 두 앱에 연결할 수 없다는 점을 전환 화면에 표시한다.

## 첫 구현 단위

새 파트너 클라이언트, 계약 fixture, 다중 계정 연결 화면과 폴링 설정, Mini 한 대의 종단 경로까지를 첫 기능 단위로 삼는다. 위 순서는 설계 제안이며 제품별 지원은 실기기 결과에 따라 갱신한다. 도어락 관리 기능도 v4 목표에 포함하며 아래 명세 커버리지 표를 기준으로 구현한다.

## 전체 기능 구현 범위 (2026-12-01)

이 계획에서 전체 기능은 공식 OpenAPI 3.0.0의 17개 operation을 클라이언트에서 다루고, 40개 capability 유형 각각에 대해 읽기·쓰기·명령·사용자 노출 위치를 결정하는 것을 뜻한다. 다음 표는 설계 범위다. 각 모델의 지원은 실제 descriptor와 보고값으로 판정한다. 원본은 [공식 개발자 문서](https://developers.goqual.com/)에 포함된 OpenAPI 명세다.

| 기능 | 공식 operationId | 호출 시점 |
|---|---|---|
| 계정·공간 | listLinkedAccounts, listSpaces, getSpace | 키 검증·공간 발견. 단건 공간 확인은 필요할 때 호출 |
| 기기·능력 | listDevices, listDeviceCapabilities | 인벤토리 갱신, 신규 기기 또는 캐시 만료 |
| 상태 | listDeviceStates, getDeviceState | 평상시 배치 폴링, 제어 결과의 단건 확인 |
| 제어·명령 | controlDevice, sendDeviceCommand | 장치별 쓰기 또는 일회성 동작 |
| 도어락 기록 | listAccessLogs, listAlarmLogs | 해당 기록 화면을 열고 기간을 선택할 때 페이지 조회 |
| 임시 비밀번호 | listPasscodes, createPasscode, updatePasscode, freezePasscode, unfreezePasscode, deletePasscode | 도어락 상세에서 사용자가 요청할 때 실행하고 목록 상태로 반영 확인 |

### 기기 능력별 구현 배치

| 기능군 | capability.type | 우선 제공할 기능 |
|---|---|---|
| 전원·조명 | onOff, brightness, colorSetting, colorTemperature | 전원과 다구 채널, 밝기, HSV, 색온도. 색온도 범위는 기기별 변환 |
| 냉난방·모드·IR | mode, toggle, targetTemperature, fanSpeed, thermostatRunningState, irKey | 지원되는 모드·풍량·온도, 쓰기 전용 리모컨 키. 개별 instance와 제품의 조합 제약을 반영 |
| 환경·접점·안전 센서 | temperatureSensor, humiditySensor, illuminanceSensor, contactSensor, motionSensor, presenceSensor, leakSensor, smokeSensor, airQualitySensor, carbonMonoxideSensor | 관측값과 경보 상태. 현재 airQualitySensor의 coPpm과 CO 경보를 구분 |
| 전력·기기 진단 | energyMeter, battery, onlineStatus, deviceTemperature, filterState, actuationCount | W/A/V, 배터리, 접속 상태, 본체 온도, 필터 수명, 누적 동작 횟수. filterState RESET은 commands 확인 후 제공 |
| 잠금·경보 | lock, siren, passcodeManagement, accessLog, alarmLog | 잠금 상태 읽기, 사이렌 및 기기가 허용한 동작. 원격 잠금·해제 미지원. 기록과 임시 비밀번호는 전용 화면에서 처리 |
| 장치별 부가 설정 | startUpOnOff, presenceHoldTime, sensitivity, autoOffTimer, soundVolume, onOffTransition, startUpLight, pressMotion, thresholdAlarmLimit | 장치 상세에 지원 필드만 표시. 단위·허용 범위·중첩 필드 조합 검사 |

### 구현을 검증하는 방법

- 명세에서 TypeScript 요청·응답 타입과 operation 목록을 만들고, 파싱·전송은 파트너 클라이언트 한 곳에서 처리한다. 명세 버전과 해시를 함께 기록한다. 기기별 필드 추출, 단위 변환, 복합 제어 조립은 별도 TypeScript 코드로 작성한다.
- 능력 표 각 행을 구현할 때 정규화된 읽기 값, 허용된 쓰기·명령, HomeKit/Matter 매핑, 설정 패널 표시, fixture 위치, 실물 검증 여부를 기록한다. 양쪽 브리지에서 표준 의미를 제공할 수 있는 기능만 게시한다. 그 밖의 공식 기능은 장치 상세에서 읽거나 실행하게 한다.
- 계정·장치·설정 탭 책임을 웹 목업대로 유지한다. 장치 탭 안에서 집·방 선택과 검색을 소유하며, 측정 필드는 누락·0·마지막 보고값을 구분한다. API 키와 도어락 비밀번호는 UI의 일반 설정 초안, 로컬 스토리지, 진단 출력에서 제외한다.
- access와 commands를 독립적으로 판정한다. filterState는 읽기 전용이어도 RESET을 제공할 수 있고, irKey의 SEND는 실제 동작 확인이 불가능하다. CO 센서 SELF_TEST는 점검 중 여부까지만 보고한다. 도어락 lock은 읽기 전용이므로 원격 잠금·해제 제어를 게시하지 않는다. [도어락 FAQ](https://partners-help.goqual.com/index.html)
- 임시 비밀번호 재설정은 전체 교체이며 비밀번호를 다시 입력해야 한다. 동결된 번호를 재설정하면 동결도 풀린다. 발급 201 및 동결·삭제 204 이후 목록의 status로 실제 반영을 확인한다. 응답 유실·503 시 POST를 자동 반복하지 않는다. DELETE 미지원 기기는 해당 액션을 숨긴다.
- 출입 기록은 시간대가 있는 시작·끝, 최대 14일 구간, 최근 30일 보관 계약을 적용한다. 알람은 기간 미지정 조회도 지원한다. PIN/기록 본문을 공통 HTTP 로그에 싣지 않는다.
- 첫 PR은 계약과 읽기 전용 발견까지, 두 번째 PR은 Mini의 양방향 제어와 계측까지로 자른다. 이후 조명·다구·센서, IR·특수 명령, 도어락, 마이그레이션 순으로 붙인다. CI는 기준 명세 대비 누락된 operation과 미분류 capability를 표시한다. 최종 인수 결과에는 문서 예제 통과·호스트 검증·실물 확인을 별도로 기록한다.
