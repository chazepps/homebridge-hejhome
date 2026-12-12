**한국어** | [English](README.en.md)

> [!IMPORTANT]
> **헤이홈 for Web(Square) 종료에 따른 v4 전환 안내**
>
> 고퀄은 **2026년 12월 22일 오후 2시(KST)**에 헤이홈 for Web(Square)을 종료한다고 공지했습니다. 이 플러그인의 **3.x는 Square에 의존**하므로, 종료 이후에도 Homebridge에서 헤이홈 연동을 계속 사용하려면 **헤이홈 파트너스 Open API 기반 v4**로 전환해 주세요. [고퀄 공식 공지](https://hej.life/board/free/read.html?no=131487&board_no=1)
>
> 현재 공개된 v4는 **`4.0.0-beta.3`**입니다. Homebridge 플러그인 카드의 **⋮ → 이전 버전 설치**에서 이 버전을 선택하세요. 설치 후 **계정 → 계정 추가**에서 본인의 파트너스 API 키로 연결해 주세요. [v4 베타 릴리스](https://github.com/chazepps/homebridge-hejhome/releases/tag/v4.0.0-beta.3) · [API 키 발급 가이드](https://partners-help.goqual.com/guide.html#key)
>
> **전환 전에 사용 중인 기기의 모델 번호와 자동화를 확인해 주세요.** Partners Open API의 지원 범위가 달라 전동커튼, 일부 스마트 버튼, 카메라 스트리밍, Square 레시피 등 기존에 쓰던 기기나 기능을 v4에서 사용할 수 없을 수 있습니다. 중요한 자동화가 있다면 종료 전에 v4에서 기기 조회와 제어를 테스트해 주세요. [지원 기기와 이전 절차](https://github.com/chazepps/homebridge-hejhome/blob/v4.0.0-beta.3/README.md)
>
> 기기가 목록에 없거나 제어·상태 표시가 기대와 다르면 모델 번호와 재현 방법을 알려주세요. 검토 후 플러그인에서 개선할 수 있는 부분을 반영하겠습니다. [v4 전환 논의 및 피드백](https://github.com/chazepps/homebridge-hejhome/issues/84)

<p align="center">
  <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/main/branding/logo.png" alt="헤이홈 로고" height="110">
</p>

<h1 align="center">Homebridge 헤이홈</h1>

<p align="center">
  헤이홈 기기를 Apple Home에 연결하는 플러그인
</p>

<p align="center">
  <img alt="Homebridge 2.4 이상" src="https://img.shields.io/badge/homebridge-2.4%2B-491F59?style=for-the-badge">
  <img alt="Node.js 22·24·26" src="https://img.shields.io/badge/node.js-22.13%2B%20%7C%2024.x%20%7C%2026.x-339933?style=for-the-badge&logo=node.js&logoColor=white">
  <img alt="ISC 라이선스" src="https://img.shields.io/badge/license-ISC-0f766e?style=for-the-badge">
</p>

헤이홈 앱에 등록한 조명·스위치·플러그·센서를 Apple Home에서 사용하고, Siri와 홈 앱 자동화에 연결할 수 있습니다. 지원 기기는 Matter를 통해 Google Home·SmartThings에도 연결할 수 있습니다.

헤이홈 계정과 인터넷 연결이 필요하며, 기기 제어에는 헤이홈 클라우드를 사용합니다.

> **새 기능 · 3.1** — 헤이홈 앱에서 레시피를 추가하고 플러그인 설정에서 켜면, Apple Home에서 버튼 한 번으로 실행할 수 있습니다.

> **3.2 정식 버전**
> 정식 **3.2.1**은 `latest` 채널입니다. 스마트 플러그 Mini 검색 개선과 전동커튼 상태 보정이 포함됐습니다. **Homebridge 2.4 이상**이 필요합니다. Homebridge 1.x를 사용하거나 v2를 유지하려면 버전 선택 화면에서 **2.1.3**을 선택하세요.

기존 Matter 장치의 재시작 복원과 배터리 첫 보고 보완도 포함합니다. 실행 중 멀티탭 하위 포트 추가에는 별도의 Homebridge 2.4.0 호환성 보완이 필요합니다. [재시작 및 관리자용 호환성 안내](docs/product-specs/3.0-beta-guide.md#재시작-뒤-장치-유지)를 확인하세요. 일반 플러그인 업데이트가 Homebridge 코어를 자동으로 수정하지는 않습니다.

[시작하기](#user-content-시작하기) · [설정 화면](#user-content-설정-화면) · [지원 기기](#user-content-지원-기기와-기능) · [업데이트 안내](#user-content-2x에서-업데이트하기) · [문제 해결](#user-content-연결이-안-될-때)

## 화면 미리보기

3.0.2 정식 버전의 어두운 테마입니다. 화면에는 예시 장치를 사용했습니다. 이미지를 누르면 원본 크기로 볼 수 있습니다.

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>장치</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-devices.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-devices.png" alt="장치 목록과 Apple Home·Matter 연결 준비 상태" width="100%">
      </a>
    </td>
    <td width="50%" valign="top">
      <strong>연결</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-connections.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-connections.png" alt="계정, 집과 방, Matter 연결 설정" width="100%">
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>전력</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-power.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-power.png" alt="장치별 소비전력과 대기전력 입력" width="100%">
      </a>
    </td>
    <td width="50%" valign="top">
      <strong>도움말</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-help.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-help.png" alt="연결 상태와 진단, 3.0 사용 안내" width="100%">
      </a>
    </td>
  </tr>
</table>

## 주요 기능

- **필요한 장치만 연결** — 사용할 집·방과 장치별 연결 방식을 선택합니다.
- **한곳에서 설정** — 장치·연결·전력·도움말 메뉴를 제공합니다. 한영, 밝은 테마·어두운 테마, 모바일 화면을 지원합니다.
- **새 장치 자동 검색** — 새 상태 알림과 주기적인 목록 조회로 추가된 장치를 찾습니다.
- **입력 내용 보존** — 메뉴 이동과 상태 갱신 중에도 작성 중인 설정을 유지합니다.
- **상태와 결과 구분** — 장치의 보고값, 연결 준비 상태와 명령 전송 결과를 구분해 표시합니다.

## 시작하기

### 1. 실행 환경 확인

| 항목 | 3.1 요구사항 |
| --- | --- |
| Homebridge | 2.4 이상인 2.x 계열 |
| Homebridge 관리 화면 | 5.29 이상 |
| Node.js | 22.x는 22.13.0 이상, 또는 24.x·26.x |
| 헤이홈 계정 | 이메일 로그인과 앱에 등록된 장치 |
| 네트워크 | 헤이홈 클라우드 접속. Matter 사용 시 같은 네트워크에서 IPv6·mDNS 동작 필요 |

Homebridge 자체를 베타로 바꾸거나 관리 화면의 알파 버전을 설치할 필요는 없습니다.

설정 화면의 리모컨·에어컨·공기청정기 조작은 **Homebridge 서버가 macOS/Linux에서 실행될 때** 사용할 수 있습니다. Windows 서버에서는 이 조작을 제공하지 않습니다. 브라우저를 여는 기기의 운영체제, 설정 편집과 Apple Home/Matter의 조작 경로는 이 제한과 별개입니다.

### 2. 플러그인 설치

Homebridge 관리 화면의 **플러그인** 메뉴에서 `@chazepps/homebridge-hejhome`을 찾아 설치하거나 **업데이트**를 누릅니다. 정식 `latest` 채널의 **3.2.1**이 설치됩니다.

| 선택 | 버전 | 설치 방법 |
| --- | --- | --- |
| 정식 v3 | `3.2.1` (`latest`) | 일반 설치·업데이트 |
| 이전 v2 | `2.1.3` | 플러그인 메뉴 → 이전 버전 설치에서 선택 |

설치된 플러그인의 메뉴에서 **이전 버전 설치**(관리 화면에 따라 다른 버전 설치)를 열면 버전을 선택할 수 있습니다. 3.2 베타를 사용 중이라면 **3.2.1**을 선택해 정식으로 전환하세요. 한 설치에는 선택한 버전 하나가 적용됩니다.

<details>
<summary>소스에서 패키지를 만들어 시험하려면</summary>

테스트용 Homebridge 설정을 백업한 뒤, 3.1 소스가 있는 저장소에서 실행합니다.

```sh
nvm use
npm ci
npx playwright install chromium
npm run verify
npm pack --ignore-scripts
```

생성된 패키지를 Homebridge 설치 환경으로 옮겨 설치합니다.

```sh
npm install -g ./chazepps-homebridge-hejhome-3.2.1.tgz
```

Homebridge 또는 해당 하위 브리지를 다시 시작하고 설정 화면을 다시 여세요. 이 방법은 npm에 공개 게시하지 않고 패키지를 설치하는 방법입니다.

</details>

### 3. 로그인하고 장치 선택

1. Hejhome 플러그인의 설정 화면을 엽니다.
2. 헤이홈 계정의 이메일로 인증번호를 받고 인증합니다.
3. 비밀번호로 로그인합니다. 비밀번호와 인증번호는 저장하지 않습니다.
4. **연결 → 집과 방**에서 사용할 공간을 선택합니다. 기본값은 첫 번째 집의 모든 방입니다.
5. **집/방 설정 저장**을 누르고 재시작 안내를 따릅니다.

하나의 Homebridge 저장 공간에서는 **헤이홈 계정 하나**를 사용합니다. 같은 계정의 여러 집·방은 선택할 수 있지만 여러 계정을 동시에 연결하는 기능은 아직 없습니다. 다른 계정으로 로그인하면 기존 로그인 세션이 교체됩니다.

직접 `config.json`을 편집한다면 최소 설정은 다음과 같습니다. 로그인은 설정 화면에서 별도로 진행합니다.

```json
{
  "platform": "Hejhome",
  "name": "Hejhome"
}
```

## 설정 화면

| 메뉴 | 주요 기능 |
| --- | --- |
| **장치** | 이름·종류·모델 검색, 표시 이름·연결 방식 설정, 지원하는 장치 조작 |
| **연결** | 계정 상태·재로그인, 집·방 선택, Matter·적응형 조명 설정 |
| **전력** | 소비전력·대기전력 입력, 실제 전력 측정 모델의 고급 설정 |
| **도움말** | 연결 상태, 개인 정보 없는 진단, 사용 안내, 모델별 지원 범위 |

변경한 내용은 각 영역의 저장 버튼으로 저장합니다. 재시작이 필요한 설정은 화면에 안내합니다. **‘준비됨’은 Homebridge가 연결을 준비했다는 뜻이며, Apple Home 페어링 완료를 확인한 표시는 아닙니다.**

### 3.1의 장치별 추가 설정

아래 항목은 **3.1.0**에 포함된 기능입니다. **장치 → 장치 선택 → 설정**에서 편집하고 저장한 뒤 Homebridge를 다시 시작합니다. [3.1 설치와 이전 버전 복귀 방법](docs/product-specs/3.1-beta-guide.md)을 확인하세요.

- **즐겨찾기 채널:** TV·셋톱박스에 최대 8개를 등록합니다. 각 항목의 이름과 0–999 채널 번호를 지정하면 Apple Home에 순간 버튼이 추가됩니다. 기존 항목 수정 시 버튼 식별자를 유지하고, 삭제 후 다시 추가하면 새 버튼으로 취급합니다.
- **공기청정기 모드 버튼:** 지원 타입 `Airpurifier`에서 자동·수동·취침 요청 버튼을 선택해 추가합니다. 각 버튼은 명령을 한 번 보내고 꺼지며 실제 운전 상태를 표시하지 않습니다.
- **포트별 이름:** 다구 스위치·멀티탭의 각 제어 포트에 이름을 지정합니다. 비우면 기본 이름으로 돌아가며 HAP subtype과 Matter part ID를 유지합니다. Matter의 이름 길이 제한에 맞춰 긴 이름은 잘릴 수 있고, 컨트롤러에서 직접 지정한 이름은 별도로 유지될 수 있습니다.

추가 버튼은 Apple Home 연결에서만 제공됩니다. Matter 전용·숨김으로 바꿔도 설정은 보관하고 버튼 노출은 중지합니다. 새 기능은 기본적으로 비활성 또는 미설정입니다.

### 다른 스마트홈 앱에 연결하기

Matter는 기본적으로 꺼져 있습니다. **연결 → Matter 연결**을 켜고, Homebridge의 해당 브리지에서도 Matter를 켭니다. 이후 연결할 앱에서 브리지의 Matter QR을 사용하세요. 같은 앱에 같은 장치를 Apple Home 연결과 Matter 연결로 모두 추가하면 중복 표시될 수 있습니다.

Matter를 사용해도 헤이홈 클라우드는 계속 필요합니다. 기기에 로컬 통신이나 Thread 기능이 추가되지는 않습니다. Homebridge의 Matter는 커뮤니티 구현이며 인증된 상용 Matter 제품은 아닙니다.

### 새 장치 자동 찾기

새 장치의 상태 알림을 받으면 서버 목록을 다시 확인합니다. **현재 계정과 선택한 집·방에 속하는 지원 장치**만 기존 표시 설정에 따라 추가합니다.

후속 알림 검색은 최소 30초 간격으로 실행하며, 조회해도 찾지 못한 ID의 같은 알림은 5분간 반복 검색하지 않습니다. 알림이 없어도 기본 5분 주기로 목록을 확인합니다. 조회 실패 시 기존 장치를 유지하고 다시 시도하므로 실제 반영 시간은 더 길어질 수 있습니다. 아직 지원하지 않는 모델의 기능이 자동으로 추가되는 것은 아닙니다.

### 조명 색 자동 조절

지원하는 색온도 조명에서 **연결 → 적응형 조명**을 켜고, Apple Home에서도 적응형 조명을 선택합니다. 시간대에 따라 색온도를 바꾸며 클라우드에 주기적으로 명령을 보냅니다. 기본값은 꺼짐입니다.

### 소비전력과 전력량

**전력** 메뉴에 장치별 사용 중 소비전력과 대기전력을 **W(와트)** 단위로 입력합니다. 빈칸은 미설정이며 `0`은 0 W로 저장됩니다.

지원하는 단일 부하 장치에서는 입력한 사양과 확인된 전원 상태로 전력·누적 사용량을 추정해 Matter에 제공합니다. 실제 측정값이 아니며, 상태 미확인·연결 끊김·재시작 공백은 계산에서 제외합니다. 전력 또는 전력량 실측 설정이 있으면 실측을 우선합니다. 적용하려면 플러그인과 해당 브리지에서 Matter를 켜고 저장 후 재시작하세요.

Homebridge의 Matter 콘센트 타일은 W를 표시할 수 있습니다. 조명은 원래 종류를 유지하므로 타일에 W가 보이지 않을 수 있고, Apple Home의 에너지 표시는 운영체제와 컨트롤러 지원에 따라 다릅니다. [소비전력 입력 안내](docs/product-specs/3.0-beta-guide.md#소비전력-사양)와 [실측 설정 안내](docs/product-specs/3.0-beta-guide.md#전력-측정)를 참고하세요.

## 지원 기기와 기능

모델과 기기가 제공하는 값에 따라 지원 범위가 달라집니다. 아래 표는 코드 기준이며, 모든 모델의 실물 검증을 마쳤다는 뜻은 아닙니다.

| 제품군 | 제공 기능과 제한 |
| --- | --- |
| RGB/RGBW 조명·LED 스트립 | 전원·밝기·색상. 지원 장치의 Matter 밝기 조절 |
| 색온도 조명 | 전원·밝기·색온도. Apple Home 적응형 조명 |
| 벽 스위치·릴레이 | 전원, 여러 스위치의 개별 제어 |
| 플러그·멀티탭 | 전원, 개별 콘센트 제어. 보정 설정이 있는 모델의 전력 측정 |
| 커튼·블라인드 | 위치 확인·목표 위치 제어. 정지·각도 조절은 미지원 |
| 모션·문 열림·누수·연기 센서 | 기기가 제공하는 감지·경보 상태 |
| 온습도 센서 | 온도·습도 |
| 공기청정기 | 지원 타입 `Airpurifier`의 전원 제어, 설정 화면에서 모드 변경. 배율을 확인해 설정한 경우 PM2.5 읽기 |
| 지원 도어락 | `ZigbeeDoorlock`의 문 열림만 읽기. 잠금 상태·잠금·해제 조작은 미지원 |

배터리 정보를 제공하는 기기는 배터리 상태도 표시합니다. 실제 장치 타입과 세부 기능은 [장치별 지원 목록](src/devices/capabilities.ts) 및 [3.0 사용 안내](docs/product-specs/3.0-beta-guide.md)에서 확인할 수 있습니다.

### 적외선 리모컨 장비

| 제품군 | 제공 기능 |
| --- | --- |
| TV·셋톱박스 | 전원 제어 또는 순간 전원 버튼. 설정 화면의 음량·채널·음소거 조작. 선택 시 Apple Home 리모컨 버튼 6개 |
| 선풍기 | 보고된 전원 상태가 있으면 선풍기 전원 제어, 없으면 순간 전원 버튼. 선택 시 바람 세기·회전 버튼 2개. Matter 연결은 미지원 |
| 에어컨 | 전원 제어. 설정 화면에서 보고된 설정 온도·운전 방식·바람 세기 확인과 변경 |
| 기타 지원 장비 | 확인된 전원 명령 범위 |

에어컨을 제외한 지원 적외선 장비에서 전원 상태값이 없으면 Apple Home에 **한 번 누르는 전원 버튼**으로 표시합니다. 전원 상태값이 있더라도 실물 상태를 별도로 검증한 것은 아닙니다. Matter의 켜기·끄기는 전원 상태값을 제공하는 지원 장치로 제한합니다.

추가 리모컨 버튼은 기본적으로 꺼져 있습니다. 장치별 **리모컨 버튼을 Apple Home에 표시**를 켜고 저장·재시작하면 기존 장치에 추가됩니다. 각 버튼은 명령을 한 번 보내고 다시 꺼집니다. 실제 음소거·풍량·회전 상태를 표시하는 기능은 아니며, 채널 번호 입력은 설정 화면에서 사용합니다.

에어컨의 실제 운전 상태를 확인할 수 없어 Apple Home·Matter의 온도조절기 화면은 제공하지 않습니다. 별도 헤이홈 온도계를 연결하면 설정 화면에서 실제 현재 온도를 함께 확인할 수 있습니다.

### 헤이홈 레시피(씬)

헤이홈 앱에서 만든 레시피를 Apple Home의 일회 실행 스위치로 실행할 수 있습니다. 기본은 꺼져 있습니다. 플러그인 설정의 **연결 → 헤이홈 레시피**를 켜고 **레시피 설정 저장**을 누른 뒤 Homebridge 또는 Hejhome 자식 브리지를 다시 시작하세요. 선택한 집의 레시피마다 스위치 타일이 하나씩 생기며, 켜면 레시피를 한 번 실행하고 자동으로 꺼집니다. Matter 연결에서는 실행 완료 후 약 1초 뒤 꺼집니다. 레시피 안의 기기 상태를 읽어 오지는 않으며, 레시피 목록은 탐색할 때마다 갱신됩니다. 설정을 끄고 저장·재시작하면 스위치가 제거되며 헤이홈 앱의 레시피는 유지됩니다. 레시피를 만들거나 수정하는 기능은 제공하지 않습니다.

### 아직 제공하지 않는 기능

스마트 버튼의 클릭 자동화, 레이더의 지속 재실 감지, 커튼 정지·각도 조절, 미보정 공기질·필터 기능, RGBW 색온도 확장·장면 설정, 카메라 영상·녹화(HKSV), 도어락 잠금·해제는 제공하지 않습니다. 확인되지 않은 기능이나 측정값을 임의로 만들지 않습니다.

Homebridge 관리 화면 6 알파의 자동화 연계는 별도 시험 항목입니다. 사용 전 [자동화 안내](docs/product-specs/smart-automation-guide.md)를 확인하세요.

## 2.x에서 업데이트하기

설정을 백업하고 다음 변경을 확인하세요.

| 변경 사항 | 확인할 내용 |
| --- | --- |
| 실행 환경 | 3.0은 Homebridge 2.4 이상이 필요합니다. Homebridge 1에서는 호환되는 플러그인 2.0·2.1 계열을 사용하세요. |
| 에어컨·스마트 버튼 | 확인되지 않은 운전 상태나 클릭 이벤트를 제공하던 항목이 제거됩니다. 기존 자동화를 점검하세요. |
| 연결 방식·표시 형태 | 기존 장치 식별자는 유지하지만 제공되는 서비스가 달라져 앱 설정이나 자동화 수정이 필요할 수 있습니다. |

문제 해결을 위해 기존 페어링이나 액세서리 정보를 먼저 초기화하지 마세요. [3.0 변경 안내](docs/product-specs/3.0-beta-guide.md#이전-버전과-달라지는-표시)를 확인한 뒤 주요 장치와 자동화를 점검하세요.

### v2로 돌아가기

새 연결 옵션을 끄고 [복귀 절차](docs/product-specs/3.0-beta-guide.md#v2로-돌아가기)를 따릅니다. 2.0·2.1 계열로 돌아갈 때는 백업을 남긴 뒤 Hejhome 설정의 `features` 항목을 제거해야 합니다. Homebridge 관리 화면의 버전 선택에서 **2.1.3**을 지정하세요. `latest`는 v3이므로 v2 복귀에 사용하지 않습니다.

## 연결이 안 될 때

먼저 **도움말 → 연결 상태**를 확인하세요.

| 증상 | 확인할 내용 |
| --- | --- |
| 장치 상태는 바뀌는데 조작이 안 됨 | 로그인 만료 여부를 확인하고 다시 로그인합니다. 상태 수신과 제어 인증은 서로 다를 수 있습니다. |
| 새 장치가 보이지 않음 | 자동 검색을 기다린 뒤 집·방 선택, 숨김 설정과 지원 모델을 확인합니다. |
| 같은 장치가 두 개로 보임 | 같은 앱에 Apple Home 연결과 Matter 연결을 모두 추가했는지 확인합니다. |
| 센서값이 표시되지 않음 | 새 측정 보고와 유효 시간을 확인합니다. PM2.5는 확인된 단위에 맞는 배율도 필요합니다. |
| 명령 응답이 늦음 | 실물 동작을 확인한 뒤 다시 조작합니다. 응답이 없다고 명령이 실행되지 않았다고 단정할 수는 없습니다. |
| 집·방 설정 충돌 안내가 나옴 | **최신 설정 불러오기**로 저장된 내용을 확인한 뒤 필요한 변경을 다시 선택합니다. |
| 측정 기능을 끈 뒤 설정 저장이 막힘 | 남아 있는 유효 시간이 표시되면 **유효 시간 지우기**를 누른 뒤 저장합니다. |

**‘명령 전송 완료’는 서버가 요청에 응답했다는 뜻입니다.** 실제 동작은 뒤이어 받은 상태나 실물로 확인해야 합니다.

해결되지 않으면 개인 정보 없는 진단 내용, 설치 버전, 모델, 재현 순서와 발생 시각을 정리해 [문제를 등록해 주세요](https://github.com/chazepps/homebridge-hejhome/issues). 비밀번호·인증번호·토큰·쿠키는 공유하지 마세요.

## 개인정보와 검증

로그인 세션은 `config.json`과 분리해 Homebridge에 보관합니다. 비밀번호와 인증번호는 저장하지 않으며, 개발자에게 진단 내용을 자동 전송하지 않습니다.

장치 연결·재연결, 설정 저장, 명령 순서, 누락된 상태값, 계정 변경과 화면 동작을 자동 테스트로 검증합니다. 자동 테스트 통과와 실물 검증은 구분하며, 남은 확인 사항은 [기능 체크리스트](docs/exec-plans/2026-09-30-homebridge-feature-action-checklist.md)에 기록합니다.

## 개발과 기여

저장소의 `.nvmrc`에 지정된 Node.js 버전을 사용합니다.

```sh
nvm use
npm ci
npm run build
npm run homebridge:dev
```

| 작업 | 명령 |
| --- | --- |
| 개발용 Homebridge 관리 화면 실행 | `npm run homebridge:ui` |
| 설정 화면만 빌드 | `npm run build:ui` |
| 가상 장치로 화면 미리보기 | `npm run preview:ui` — 빌드 후 `http://127.0.0.1:4173`에서 확인 |
| 최초 브라우저 테스트 준비 | `npx playwright install chromium` |
| 코드·화면·문서 전체 검증 | `npm run verify` |
| 배포 패키지 구성 확인 | `npm pack --dry-run` |

개발 설정은 `test/hbConfig/config.json`에 있습니다. 화면 미리보기는 가상 응답을 사용하며 실제 장치를 조작하지 않습니다.

설정 화면은 `homebridge-ui/src/`의 React·Radix UI 코드에서 수정합니다. `homebridge-ui/public/index.html`은 빌드 결과물이므로 직접 편집하지 마세요. `npm run build`에는 화면 빌드도 포함됩니다.

새 장치를 지원할 때는 실제 보고값과 명령의 의미를 확인하고 관련 테스트를 함께 추가해 주세요. 자세한 내용은 [전체 구조](ARCHITECTURE.md), [문서 목록](docs/README.md), [보안 안내](docs/SECURITY.md)를 참고하세요.

## 라이선스

[ISC 라이선스](LICENSE)를 따릅니다.
