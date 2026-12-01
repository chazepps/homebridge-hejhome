**한국어** | [English](README.en.md)

<p align="center"><img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/main/branding/logo.png" alt="헤이홈" height="110"></p>

# Homebridge 헤이홈 v4

헤이홈 파트너스 Open API를 통해 기기를 Apple Home과 Matter 브리지에 연결합니다. v4 베타는 Homebridge 2.4 이상, Node.js 22.13 이상(22.x), 24.x 또는 26.x에서 동작하도록 설계했습니다. 인터넷 연결과 기기를 소유한 헤이홈 계정이 필요합니다.

## 처음 연결하기

1. 헤이홈 파트너스 포털에 가입하고 조직을 신청합니다. 승인되면 애플리케이션을 만들고 기기를 소유한 헤이홈 계정을 연결합니다. 기기 등록과 방 배정은 헤이홈 앱에서 진행합니다. [포털 사용 가이드](https://partners-help.goqual.com/guide.html)
2. 애플리케이션에서 API 키를 발급합니다. 키 원문은 발급 시 한 번만 표시됩니다. [키 발급 절차](https://partners-help.goqual.com/guide.html#key)
3. Homebridge에서 이 플러그인의 설정을 열고 **계정 → 계정 추가**를 선택합니다. 표시 이름과 API 키를 입력하고 **키 확인**을 누릅니다. 확인된 계정이 맞으면 **이 계정 연결**을 선택합니다.
4. 가져올 집이나 방을 선택하고 **장치**에서 기기와 최근 보고값을 확인합니다. Apple Home은 Homebridge의 HomeKit 페어링 정보를 사용하고, Matter는 Matter를 활성화한 Homebridge 브리지의 페어링 정보를 사용합니다.

추가 계정도 같은 절차로 연결할 수 있습니다. 키를 바꿀 때는 기존 연결에서 새 키를 검증하고, 동작을 확인한 뒤 포털에서 이전 키를 폐기하세요. 키는 Homebridge 저장 디렉터리에 보관되므로 해당 디렉터리의 접근 권한을 관리하세요.

## 3.x에서 업데이트하기

업데이트 전에 Homebridge 관리 화면에서 설정과 액세서리 캐시를 포함한 전체 사본을 내려받고, 현재 플러그인 버전을 기록하세요. v4에서는 파트너 API 키로 계정을 다시 연결해야 합니다. 기존 Square 로그인 정보는 파트너 키로 전환할 수 없습니다.

기존 기기를 사용하는 모든 파트너 계정을 연결한 뒤 **설정 → 기존 액세서리 이전**을 여세요. 모든 연결의 기기 목록이 준비되고 사용 가능한 기기의 ID가 이전 기기와 정확히 일치하며 소유 계정이 하나로 확인되면, v4가 기존 HomeKit·Matter 식별자를 자동으로 이어 씁니다. 이미 정한 등록 방식은 유지합니다.

**확인할 장치**가 남아 있으면 집·방과 실제 기기를 대조한 뒤 기존 액세서리를 선택하세요. 이름만으로는 자동 연결하지 않습니다. **새 액세서리로 등록**하면 Apple Home이나 Matter에서 별도 기기로 다뤄지므로 방 배치와 자동화를 다시 확인하세요. 파트너 API에 없는 장치와 장면은 자동 이전 대상에서 제외됩니다.

고퀄이 안내한 Square 종료 시각은 **2026년 12월 22일 14시(한국 시간)**입니다. 이전 플러그인과 저장 사본으로 돌아가더라도 v3의 클라우드 기능은 Square 서비스 가용성에 따릅니다. [서비스 종료 공지](https://hej.life/board/free/read.html?board_no=1&no=131487) · [v3 사용 안내](https://github.com/chazepps/homebridge-hejhome/blob/v3.1.1/README.md)

2.x에서 사용하는 Homebridge 1.x에는 v4를 설치할 수 없습니다. 먼저 호스트의 Node.js와 Homebridge를 지원 버전으로 올릴 수 있는지 확인하세요. [v2.1.3 사용 안내](https://github.com/chazepps/homebridge-hejhome/blob/v2.1.3/README.md)

## 상태와 제어

- **수집 주기**는 기본 60초이며 15~3,600초 범위에서 전역 또는 계정별로 설정합니다. 외부에서 조작한 결과는 기기가 보고한 뒤 다음 조회에 반영됩니다. 호출 제한이나 네트워크 오류가 발생하면 갱신이 더 늦어질 수 있습니다. 파트너 API는 여러 기기의 상태를 한 번에 최대 100개까지 반환합니다. [상태 조회 FAQ](https://partners-help.goqual.com/index.html#control)
- **명령 접수** 후에도 실제 기기 상태가 바뀌기까지 시간이 걸릴 수 있습니다. IR 키처럼 보고값이 없는 동작은 플러그인에서 성공을 확인할 수 없습니다. 잠금 상태를 제공하는 도어락도 원격 잠금·해제는 지원하지 않습니다. [제어·명령 명세](https://developers.goqual.com/#operation/controlDevice)
- **전력**은 기기가 보고한 W·V·A를 각각 표시합니다. 실제로 보고된 0 W와 미보고는 다르게 표시합니다. 파트너 API의 전력 측정 항목에는 누적 kWh가 없습니다. 전력계가 없고 읽을 수 있는 전원 채널이 하나인 기기는 소비·대기 전력 사양을 입력해 추정할 수 있습니다. 플러그인은 확인된 전원 상태로 계산한 누적 추정량을 실측값과 구분합니다. [기기 상태 명세](https://developers.goqual.com/#operation/getDeviceState)

## 기기가 보이지 않을 때

계정이 소유한 집과 선택한 공간을 확인하세요. 다른 사람의 집에 멤버로 초대받아 보이는 기기는 파트너 기기 목록에서 제외됩니다. 같은 제품군에도 지원 능력이 다를 수 있습니다. 지원 목록에는 스마트 플러그 Mini(EP2-H)가 있으며, 현재 문서에 전동커튼과 스타라이트 GKW-SL241은 기재돼 있지 않습니다. 카메라 스트리밍과 Square 레시피도 v4에서 제공하지 않습니다. [공식 지원 기기](https://developers.goqual.com/#tag/지원-기기) · [전환 논의 #84](https://github.com/chazepps/homebridge-hejhome/issues/84)

| 응답 | 확인할 사항 |
| --- | --- |
| 401 | 키를 정확하게 입력했는지, 포털에서 폐기했는지 확인합니다. |
| 403 | 애플리케이션이 소유한 장소인지, 허용 IP를 설정했다면 Homebridge의 외부 IP가 포함되는지 확인합니다. |
| 429 | 해당 애플리케이션의 호출 제한에 도달했습니다. 다음 조회를 기다리고, 지속되면 수집 주기를 늘립니다. |

문제 보고에는 모델명, 발생 시각, 마지막 정상 보고 시각을 적어 주세요. API 키·도어락 비밀번호·계정 및 기기 식별자는 지우고 공유하세요. [이슈 등록](https://github.com/chazepps/homebridge-hejhome/issues)
