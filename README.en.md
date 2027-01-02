[한국어](README.md) · **English**

<p align="center"><img src="https://raw.githubusercontent.com/homebridge-plugins/homebridge-hejhome/main/branding/logo.png" width="240" alt="Hejhome"></p>

# Hejhome for Homebridge

Use Hejhome lights, switches, plugs and sensors in Apple Home, Siri and home automations. A Matter-enabled Homebridge can also expose supported devices to other Matter controllers.

**The current stable release is `4.0.5`.** It connects through the Hejhome Partners Open API. Each user links their own Hejhome account and obtains an API key from the Partners portal. If you use v3, check your device models and the migration steps before upgrading. [Release notes](https://github.com/homebridge-plugins/homebridge-hejhome/releases/tag/v4.0.5) · [npm package](https://www.npmjs.com/package/@homebridge-plugins/homebridge-hejhome)

## Device support and limitations

Look up the **model number** on the product label or in the Hejhome app. Similar product names can have different support. The API lists supported devices in homes owned by the linked account. Devices shared with you as a member of another home are outside its scope. [Official device list](https://developers.goqual.com/#tag/지원-기기)

| Product or feature | What to expect |
|---|---|
| Lights and multi-channel switches | Power by channel, brightness, colour and colour temperature according to the device’s capabilities. |
| Smart Plug Mini `EP2-H` | Officially listed. The panel displays the power (W), current (A) and voltage (V) fields reported by each plug. |
| Smart mood light | The list includes `GKW-MD082`. In a live test, the Partners API did not return the **`GKW-MD081`** previously used through Square. |
| Motorized curtains, Starlight `GKW-SL241`, smart button `KRC-T402RC` | Absent from the published device list at the time of the first alpha. Automations that depend on them may stop working after an upgrade. |
| Camera streaming and Square recipes | The Partners API provides no endpoint for streaming or running these recipes. |

Door locks report their lock state. Device settings offer access logs, alarms and temporary passcode management where supported. Remote locking and unlocking are unavailable. IR remotes can send keys, but many TVs and air conditioners provide no feedback to confirm the action. [Official API documentation](https://developers.goqual.com/)

## Install and connect your first account

Use **Homebridge 2.4 or later** with **Node.js 22.x from 22.13 onward, 24.x or 26.x**. If you use Homebridge 2.6.0 on Node.js 22.x, install **22.20.0 or later**. If you run the v2 plugin on Homebridge 1.x, check host compatibility before upgrading. [v2 guide](https://github.com/homebridge-plugins/homebridge-hejhome/blob/v2.1.3/README.md)

1. **Get a key.** Apply for an organization in the Partners portal. Once approved, create an application, link the Hejhome account that owns the devices, and issue an API key. The portal displays the full key once. [Portal guide](https://partners-help.goqual.com/guide.html) · [Key issuance](https://partners-help.goqual.com/guide.html#key)
2. **Install v4.** Find `@homebridge-plugins/homebridge-hejhome` in Homebridge’s **Plugins** screen. Install or update to `4.0.5`. For installations managed with global npm, run the following command.

   ```sh
   npm install -g @homebridge-plugins/homebridge-hejhome@4.0.5
   ```

3. **Link the account.** Open **Accounts → Add account** in plugin settings, enter a display name and API key, then choose **Verify key**. Check the account and select **Connect account**. Restart Homebridge when prompted after first registering the platform.
4. **Check your devices.** Select the spaces to include if the account owns multiple homes. Under **Devices**, browse by home and room and choose the HomeKit or Matter visibility for each device. Repeat for additional accounts using the key from the Partners application linked to each one.

## Upgrading from v3

1. Before upgrading, use Homebridge to download a **full copy of the configuration and accessory cache**. Record the installed plugin version.
2. Install v4 and link the accounts that own your existing devices. Once inventory is complete, the plugin reuses HomeKit and Matter identities for available devices with an exact ID match and a single verified owner.
3. **Settings → Migrate existing accessories** appears when a device needs a manual choice. Check the home, room and physical device before linking it. **Register as new** creates a new identity. Check room assignments, scenes and automations in Apple Home before removing an old accessory.

To roll back, install the recorded v3 version and restore the copy saved before upgrading if needed. GOQUAL announced that Square will close on **December 22, 2026 at 14:00 KST**. Cloud features in older plugin versions depend on Square’s availability. [Service notice](https://hej.life/board/free/read.html?no=131487&board_no=1) · [v3 guide](https://github.com/homebridge-plugins/homebridge-hejhome/blob/v3.1.1/README.en.md)

## Updates and troubleshooting

- **Apple Home takes time to show a physical change.** The API returns the most recent device report. The plugin polls every **60 seconds** by default. Set the default under **Settings**, or override it per account, from **15 to 3,600 seconds**. A short-lived sensor event between two polls can be missed.
- **Power reads 0 W or is missing.** Zero is a reported measurement. Missing fields stay empty. For a single-load device without a meter, enter rated active and standby power to estimate energy use. The panel labels cumulative estimates separately from measured values.
- **A power strip has no `Outlet In Use` field.** In the Homebridge Accessories tab, `On` shows and controls each outlet’s power state. The plugin adds `Outlet In Use` only after that outlet reports watts. A shared meter for the whole strip cannot tell which outlets are in use.
- **The account cannot connect.** For `401`, check that the key is valid. For `403`, check home ownership and your application’s IP allowlist. If you configured an allowlist, include the public egress IP used by Homebridge. For persistent `429` responses, increase the polling interval. [Partners FAQ](https://partners-help.goqual.com/)

When reporting a device, include the **model number, plugin version, whether the device was discovered, and the action you tried**. Remove API keys, door PINs, account IDs and device IDs from public posts and logs. [Share migration feedback in issue #84](https://github.com/homebridge-plugins/homebridge-hejhome/issues/84) · [Report a bug](https://github.com/homebridge-plugins/homebridge-hejhome/issues/new/choose)
