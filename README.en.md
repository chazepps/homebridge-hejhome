[한국어](README.md) | **English**

> [!IMPORTANT]
> **Migrate to v4 before Hejhome for Web (Square) shuts down**
>
> GOQUAL announced that Hejhome for Web (Square) will shut down on **December 22, 2026 at 2:00 p.m. KST**. Plugin **3.x relies on Square**. To keep using Hejhome devices in Homebridge after the shutdown, migrate to **v4**, which uses the **Hejhome Partners Open API**. [Official announcement in Korean](https://hej.life/board/free/read.html?no=131487&board_no=1)
>
> The current v4 test release is **`4.0.0-beta.4`**. In Homebridge, choose **⋮ → Install Previous Version** on the plugin card and select that version. Then add your account in the plugin settings using your own Partners API key. [v4 beta release](https://github.com/chazepps/homebridge-hejhome/releases/tag/v4.0.0-beta.4) · [API key guide](https://partners-help.goqual.com/guide.html#key)
>
> **Check your device model numbers and automations before upgrading.** The Partners API has different coverage. Some devices and features you use today, including motorized curtains, certain smart buttons, camera streaming, and Square recipes, may be unavailable in v4. Test discovery and control for any devices your automations depend on before the shutdown. [Supported devices and migration guide](https://github.com/chazepps/homebridge-hejhome/blob/v4.0.0-beta.4/README.en.md)
>
> If a device is missing or its controls or status do not work as expected, share its model number and steps to reproduce the issue. Feedback will help us prioritize improvements. [v4 migration discussion and feedback](https://github.com/chazepps/homebridge-hejhome/issues/84)

<p align="center">
  <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/main/branding/logo.png" alt="Hejhome logo" height="110">
</p>

<h1 align="center">Homebridge Hejhome</h1>

<p align="center">
  Connect Hejhome devices to Apple Home
</p>

<p align="center">
  <img alt="Homebridge 2.4 or later" src="https://img.shields.io/badge/homebridge-2.4%2B-491F59?style=for-the-badge">
  <img alt="Node.js 22, 24 or 26" src="https://img.shields.io/badge/node.js-22.13%2B%20%7C%2024.x%20%7C%2026.x-339933?style=for-the-badge&logo=node.js&logoColor=white">
  <img alt="ISC license" src="https://img.shields.io/badge/license-ISC-0f766e?style=for-the-badge">
</p>

Use lights, switches, plugs and sensors registered in the Hejhome app through Apple Home, Siri and Home automations. Supported devices can also connect to Google Home and SmartThings through Matter.

A Hejhome account and an internet connection are required. Device control uses the Hejhome cloud.

> **New in 3.1** — Add recipes in the Hejhome app and enable them in the plugin settings to run them with one button press in Apple Home.

> **Version 3.2 stable**
> Stable **3.2.2** uses `latest` and includes improved Mini smart plug discovery and curtain state reporting. **Homebridge 2.4 or later** is required. To keep using Homebridge 1.x or plugin v2, select **2.1.3** in the version picker.

Existing Matter-device restoration and initial battery-reporting improvements are retained. Adding power-strip child ports while running requires the separate Homebridge 2.4.0 compatibility patch. See the [restart and administrator guide](docs/product-specs/3.0-beta-guide.md#재시작-뒤-장치-유지). A normal plugin update does not modify Homebridge core automatically.

[Getting started](#user-content-getting-started) · [Settings](#user-content-settings) · [Supported devices](#user-content-supported-devices-and-features) · [Upgrading](#user-content-upgrading-from-2x) · [Troubleshooting](#user-content-troubleshooting)

## Screenshots

Version 3.0.2 stable in dark mode, shown in Korean with sample devices. Click an image to view it at full size.

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Devices</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-devices.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-devices.png" alt="Device list and Apple Home and Matter connection readiness" width="100%">
      </a>
    </td>
    <td width="50%" valign="top">
      <strong>Connections</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-connections.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-connections.png" alt="Account, home and room selection, and Matter connection settings" width="100%">
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Power</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-power.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-power.png" alt="Device power and standby power inputs" width="100%">
      </a>
    </td>
    <td width="50%" valign="top">
      <strong>Help</strong><br>
      <a href="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-help.png">
        <img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/v3.0.2/docs/images/v3-help.png" alt="Connection status, diagnostics, and user guidance" width="100%">
      </a>
    </td>
  </tr>
</table>

## Features

- **Connect only the devices you need** — Choose homes, rooms and a connection method for each device.
- **Manage settings in one place** — Devices, Connections, Power and Help pages support Korean and English, light and dark themes, and mobile screens.
- **Discover new devices automatically** — State notifications and periodic inventory checks detect added devices.
- **Keep unsaved edits** — Navigation and state updates preserve settings you are editing.
- **Understand device status** — Reported values, connection preparation and command delivery results are shown separately.

## Getting started

### 1. Check the requirements

| Component | Requirements for 3.1 |
| --- | --- |
| Homebridge | Version 2.4 or later within the 2.x series |
| Homebridge UI | Version 5.29 or later |
| Node.js | 22.x from 22.13.0 onward, or 24.x or 26.x |
| Hejhome account | Email sign-in and devices registered in the app |
| Network | Access to the Hejhome cloud; working IPv6 and mDNS on the local network for Matter |

You do not need a beta version of Homebridge or an alpha version of Homebridge UI.

Remote, air-conditioner and air-purifier controls on the plugin settings page require **the Homebridge server to run on macOS or Linux**. These controls are unavailable on Windows servers. This restriction does not depend on the device running your browser and is separate from settings editing and the Apple Home/Matter control paths.

### 2. Install the plugin

Find `@chazepps/homebridge-hejhome` in the **Plugins** section of Homebridge UI and install it, or select **Update**. The stable `latest` channel installs **3.2.2**.

| Choice | Version | How to install |
| --- | --- | --- |
| Stable v3 | `3.2.2` (`latest`) | Normal installation or update |
| Previous v2 | `2.1.3` | Choose Install Previous Version from the plugin menu |

Open **Install Previous Version** (or Install Alternate Version, depending on the UI) from the plugin menu to choose a version. If you currently use the 3.2 beta, select **3.2.2** to move to stable. Each installation runs one selected version.

<details>
<summary>Build and test a package from source</summary>

Back up your test Homebridge configuration, then run these commands from a checkout containing the 3.1 source.

```sh
nvm use
npm ci
npx playwright install chromium
npm run verify
npm pack --ignore-scripts
```

Transfer the generated package to the Homebridge installation environment and install it.

```sh
npm install -g ./chazepps-homebridge-hejhome-3.2.2.tgz
```

Restart Homebridge or the relevant child bridge, then reopen the plugin settings. This installs a local package without publishing it to npm.

</details>

### 3. Sign in and select devices

1. Open the Hejhome plugin settings.
2. Request a verification code for your Hejhome account email and verify it.
3. Sign in with your password. Passwords and verification codes are not stored.
4. Select spaces under **Connections → Homes and rooms**. The default is all rooms in the first home.
5. Select **Save homes and rooms** and follow the restart instructions.

Each Homebridge storage directory supports **one Hejhome account**. You can select multiple homes and rooms within that account, but simultaneous connections to multiple accounts are not supported yet. Signing in with a different account replaces the existing session.

If editing `config.json` directly, the minimum configuration is shown below. Complete sign-in separately in the settings UI.

```json
{
  "platform": "Hejhome",
  "name": "Hejhome"
}
```

## Settings

| Page | What you can do |
| --- | --- |
| **Devices** | Search by name, type or model; set display names and connection methods; use supported controls |
| **Connections** | Check account status, sign in again, select homes and rooms, configure Matter and Adaptive Lighting |
| **Power** | Enter active and standby wattage; configure advanced profiles for actual power measurements |
| **Help** | Check connection status, view diagnostics without personal information, read the user guide and model support details |

Save changes using the button in each section. Settings that require a restart are identified on screen. **“Prepared” means Homebridge has prepared a connection; it does not confirm that Apple Home pairing is complete.**

### Device personalization in 3.1

These features are included in **3.1.0**. Edit them under **Devices → select a device → Settings**, save, and restart Homebridge. See the [3.1 installation and rollback guide](docs/product-specs/3.1-beta-guide.md).

- **Favorite channels:** Add up to eight TV or set-top box favorites, each with a name and whole channel number from 0 to 999. Each creates a momentary Apple Home button. Editing an existing entry keeps its identity; deleting and adding it again creates a new button.
- **Air purifier mode buttons:** Opt in to auto, manual and sleep requests for the supported `Airpurifier` type. Each button sends one command and returns to off, without reporting operating state.
- **Port names:** Name individual switch gangs or power-strip ports. Clear a name to restore the default. HAP subtypes and Matter part IDs stay the same. Long names may be shortened to fit Matter limits; names set directly in a controller may remain separate.

Extra buttons require an Apple Home connection. Their settings are retained but buttons are inactive with Matter-only or hidden visibility. All new features default to disabled or unset.

### Connect to other smart-home apps

Matter is off by default. Enable **Connections → Matter connection**, then enable Matter for the relevant bridge in Homebridge. Use that bridge's Matter QR code in the app you want to connect. Adding the same device through both Apple Home and Matter to the same app may create duplicates.

Matter still requires the Hejhome cloud. It does not add local communication or Thread support to your devices. Homebridge's Matter support is a community implementation, not a certified commercial Matter product.

### Discover new devices

A state notification from a new device triggers a server inventory check. Only **supported devices belonging to the current account and selected homes and rooms** are added, subject to their display settings.

Subsequent notification-triggered scans run at least 30 seconds apart. Notifications for an ID not found during a scan do not trigger repeated scans for five minutes. Inventory is also checked every five minutes by default, even without notifications. Failed lookups retain existing devices and are retried, so discovery may take longer when the network is unavailable. Discovery does not add support for an unsupported model's features.

### Adjust lighting color automatically

For supported color-temperature lights, enable **Connections → Adaptive lighting** and select Adaptive Lighting in Apple Home as well. Color temperature changes with the time of day, using periodic cloud commands. This option is off by default.

### Power and energy

On the **Power** page, enter each device's active and standby power in **W (watts)**. A blank field means unset; `0` is saved as 0 W.

For supported single-load devices, the plugin combines these specifications with confirmed power state to estimate power and cumulative energy for Matter. These are estimates, not measurements. Unknown states, disconnected periods and restart gaps are excluded. A configured power or energy measurement profile takes priority over estimates. To apply changes, enable Matter in both the plugin and the relevant bridge, save, and restart Homebridge.

Homebridge's Matter outlet tiles can display W. Lights retain their original device type, so their tiles may not show W. Energy display in Apple Home depends on operating-system and controller support. See the [power specification guide](docs/product-specs/3.0-beta-guide.md#소비전력-사양) and [measurement configuration guide](docs/product-specs/3.0-beta-guide.md#전력-측정), currently available in Korean.

## Supported devices and features

Support depends on the model and the values it reports. This table describes the implementation; it does not mean every model has been tested on physical hardware.

| Device family | Features and limitations |
| --- | --- |
| RGB/RGBW lights and LED strips | Power, brightness and color; Matter brightness control on supported devices |
| Color-temperature lights | Power, brightness and color temperature; Apple Home Adaptive Lighting |
| Wall switches and relays | Power and individual control of multiple switches |
| Plugs and power strips | Power and individual outlet control; power measurements on models with configured conversion profiles |
| Curtains and blinds | Position reporting and target-position control; stop and tilt control are not supported |
| Motion, contact, leak and smoke sensors | Detection and alarm states reported by the device |
| Temperature and humidity sensors | Temperature and humidity |
| Air purifiers | Power control for the supported `Airpurifier` type; mode changes in the settings UI; PM2.5 readings when a verified conversion multiplier is configured |
| Supported door locks | Door-open state only for `ZigbeeDoorlock`; no lock-state reporting or lock/unlock controls |

Battery status is shown when supplied by the device. See the [device support registry](src/devices/capabilities.ts) and the [3.0 guide (Korean)](docs/product-specs/3.0-beta-guide.md) for device types and detailed capabilities.

### Infrared remote devices

| Device family | Features |
| --- | --- |
| TVs and set-top boxes | Power control or a momentary power button; volume, channel and mute controls in settings; six optional Apple Home remote buttons |
| Fans | Fan power control when a power state is reported, otherwise a momentary power button; two optional speed-cycle and oscillation buttons; no Matter connection |
| Air conditioners | Power control; view and change reported target temperature, operating mode and fan speed in settings |
| Other supported devices | Verified power commands only |

Except for air conditioners, supported infrared devices without a reported power state appear in Apple Home as a **momentary power button**. A reported power value is not independent confirmation of the physical device's state. Matter on/off control is limited to supported devices that provide a power state.

Additional remote buttons are off by default. Enable **Show remote buttons in Apple Home** for a device, save and restart to add them to the existing accessory. Each button sends one command and returns to off. These buttons do not report actual mute, fan-speed or oscillation state. Channel-number entry is available in the settings UI.

Apple Home and Matter thermostat interfaces are not provided because actual air-conditioner operating state cannot be confirmed. You can link a separate Hejhome thermometer to show the measured current temperature in the settings UI.

### Hejhome scenes (Recipes)

Scenes (called "Recipes" in the Korean Hejhome app) can be run from one-shot switches in Apple Home. This is off by default. In the plugin settings, open **Connections → Hejhome recipes**, enable the option, and select **Save recipes**. Restart Homebridge or its Hejhome child bridge to add one switch tile per recipe in the selected homes. Turning a switch on runs the recipe once, then it returns to off automatically. With Matter, it returns to off about one second after execution finishes. Device states inside a recipe are not read, and the list is refreshed on every discovery. Disable the option, save and restart to remove the switches while keeping your Hejhome recipes. Creating or editing recipes is not supported.

### Features not yet available

Smart-button click automations, continuous radar occupancy detection, curtain stop/tilt, uncalibrated air-quality and filter features, RGBW color-temperature extensions and scenes, camera video/recording (HKSV), and door locking/unlocking are not available. Unconfirmed features and readings are not fabricated.

Integration with Homebridge UI 6 alpha automations is a separate test area. Read the [automation guide (Korean)](docs/product-specs/smart-automation-guide.md) before using it.

## Upgrading from 2.x

Back up your configuration and review these changes.

| Change | What to check |
| --- | --- |
| Runtime requirements | Version 3.0 requires Homebridge 2.4 or later. On Homebridge 1, use a compatible plugin version from the 2.0 or 2.1 series. |
| Air conditioners and smart buttons | Services previously exposing unconfirmed operating states or click events are removed. Review existing automations. |
| Connection method and display type | Existing device identifiers are retained, but available services may change and require updates in your app or automations. |

Do not start troubleshooting by resetting existing pairings or accessory data. Read the [3.0 migration notes (Korean)](docs/product-specs/3.0-beta-guide.md#이전-버전과-달라지는-표시), then check your main devices and automations.

### Return to v2

Turn off the new connection options and follow the [rollback steps (Korean)](docs/product-specs/3.0-beta-guide.md#v2로-돌아가기). Before returning to the 2.0 or 2.1 series, save a copy of your configuration and remove the Hejhome `features` section. Select **2.1.3** explicitly in the Homebridge UI version picker. The `latest` channel now provides v3 and must not be used to return to v2.

## Troubleshooting

Start with **Help → Connection status**.

| Symptom | What to check |
| --- | --- |
| Device state changes, but controls fail | Check whether sign-in has expired and sign in again. Receiving state and authenticating control requests are separate. |
| A new device does not appear | Allow automatic discovery to run, then check the selected homes and rooms, hidden-device settings and supported models. |
| The same device appears twice | Check whether it was added to the same app through both Apple Home and Matter. |
| Sensor values are missing | Check for a recent measurement report and its validity period. PM2.5 also requires a multiplier based on verified units. |
| A command response is delayed | Check the physical device before trying again. No response does not necessarily mean the command was not executed. |
| Home/room settings conflict | Select **Use latest settings**, review the saved choices, and make your changes again. |
| Device settings cannot be saved after disabling measurements | If an existing validity period is shown, select **Clear validity time**, then save. |

**“Command sent” means the server acknowledged the request.** Confirm physical operation through a subsequent device report or by checking the device itself.

If the problem persists, [report an issue](https://github.com/chazepps/homebridge-hejhome/issues) with diagnostics without personal information, installed versions, the model, reproduction steps and the time of the problem. Do not share passwords, verification codes, tokens or cookies.

## Privacy and verification

Sign-in sessions are stored on Homebridge separately from `config.json`. Passwords and verification codes are not stored, and diagnostics are not sent to the developer automatically.

Automated tests cover device connections and reconnections, settings saves, command ordering, missing values, account changes and UI behavior. Automated checks and physical-device validation are tracked separately. Remaining checks are recorded in the [feature checklist (Korean)](docs/exec-plans/2026-09-30-homebridge-feature-action-checklist.md).

## Development and contributions

Use the Node.js version specified in `.nvmrc`.

```sh
nvm use
npm ci
npm run build
npm run homebridge:dev
```

| Task | Command |
| --- | --- |
| Run the development Homebridge UI | `npm run homebridge:ui` |
| Build only the settings UI | `npm run build:ui` |
| Preview with simulated devices | `npm run preview:ui` — after building, open `http://127.0.0.1:4173` |
| Install the browser for initial test setup | `npx playwright install chromium` |
| Run code, UI and documentation checks | `npm run verify` |
| Inspect package contents | `npm pack --dry-run` |

Development settings are in `test/hbConfig/config.json`. The UI preview uses simulated responses and does not control real devices.

Edit the React and Radix UI code in `homebridge-ui/src/`. Do not edit `homebridge-ui/public/index.html` directly; it is generated by the build. `npm run build` includes the UI build.

When adding device support, verify the actual reported values and command meanings, and add relevant tests. See the [architecture](ARCHITECTURE.md), [documentation index](docs/README.md) and [security notes](docs/SECURITY.md) for more information.

## License

Released under the [ISC license](LICENSE).
