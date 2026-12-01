[한국어](README.md) | **English**

<p align="center"><img src="https://raw.githubusercontent.com/chazepps/homebridge-hejhome/main/branding/logo.png" alt="Hejhome" height="110"></p>

# Homebridge Hejhome v4

Connect Hejhome devices to Apple Home and Matter through the Hejhome Partners Open API. The v4 beta targets Homebridge 2.4 or later and Node.js 22.13 or later on 22.x, 24.x, or 26.x. You need internet access and a Hejhome account that owns the devices.

## Connect your first account

1. Register on the Partners portal, apply for an organization, then create an application once approved. Link the Hejhome account that owns your devices. Pair physical devices and assign their rooms in the Hejhome app. [Portal guide](https://partners-help.goqual.com/guide.html)
2. Issue an API key for the application. The portal shows the key only once. [API key guide](https://partners-help.goqual.com/guide.html#key)
3. Open the plugin settings in Homebridge and choose **Accounts → Add account**. Enter a display name and the key, select **Verify key**, then select **Connect account** after checking the returned identity.
4. Choose the homes or rooms to include. Under **Devices**, check the discovered devices and their last reported values. Pair Apple Home with the HomeKit credentials from Homebridge. For Matter, enable Matter on the Homebridge bridge and pair with its Matter credentials.

Repeat these steps for other accounts. To rotate a key, verify the new one on the existing connection and check that it works before revoking the old one in the portal. Restrict access to the Homebridge storage directory, which holds the keys.

## Upgrade from 3.x

Before upgrading, download a complete copy of your Homebridge configuration and accessory cache through the Homebridge administration UI. Record your installed plugin version. Connect your accounts again with their Partners API keys. Square credentials cannot be converted into Partners keys.

Connect the partner accounts that own your existing devices. Once discovery is complete across your connections and verifies that exactly one account owns an available device with the same ID as an eligible v3 accessory, v4 automatically reuses its HomeKit and Matter identifiers. Existing registration choices are preserved.

**Settings → Migrate existing accessories** appears only when a device needs a manual choice. Check the home, room and physical device before choosing an existing accessory. Names alone do not establish a match. **Register as new** creates a separate accessory, so check its room assignments and automations. Devices and scenes unavailable through the Partners API cannot migrate automatically.

GOQUAL announced that Square will close on **December 22, 2026 at 14:00 KST**. Restoring an older plugin and its saved configuration still depends on Square for v3 cloud operations. [Service notice](https://hej.life/board/free/read.html?board_no=1&no=131487) · [v3 guide](https://github.com/chazepps/homebridge-hejhome/blob/v3.1.1/README.en.md)

If you run v2 on Homebridge 1.x, check whether your host supports upgrading Node.js and Homebridge before installing v4. [v2.1.3 guide](https://github.com/chazepps/homebridge-hejhome/blob/v2.1.3/README.en.md)

## State and control

- **Polling** defaults to 60 seconds. Set a global or per-account interval between 15 and 3,600 seconds. Changes made outside Homebridge appear after the device reports them and the plugin polls again. Rate limiting or network errors can increase latency. A bulk state request returns up to 100 devices per page. [State FAQ](https://partners-help.goqual.com/index.html#control)
- **Accepted commands** may take time to change the reported state. The plugin cannot confirm a write-only action such as sending an IR key. Door locks can report lock state but the API does not support remotely locking or unlocking them. [Device control reference](https://developers.goqual.com/#operation/controlDevice)
- **Meter readings** show reported watts, volts and amperes independently. A reported 0 W is distinct from a missing reading. The API's energy meter fields do not contain cumulative kWh. For devices with a single readable power channel and no meter, enter active and standby wattage to estimate consumption. The plugin labels totals derived from reported power states as estimates. [Device state reference](https://developers.goqual.com/#operation/getDeviceState)

## When a device is missing

Check ownership and the selected spaces. The API excludes devices visible only through membership in somebody else’s home. Devices in a single product family can expose different capabilities. The published support list includes the EP2-H Mini plug. It currently omits motorized curtains and the GKW-SL241 starlight. Camera streaming and Square recipes are unavailable in v4. [Supported products](https://developers.goqual.com/#tag/지원-기기) · [Migration discussion](https://github.com/chazepps/homebridge-hejhome/issues/84)

| Response | What to check |
| --- | --- |
| 401 | Verify that the key is correct and still active in the portal. |
| 403 | Check ownership of the requested space. If the application restricts IP addresses, check that it permits the public IP of your Homebridge host. |
| 429 | The application hit a rate limit. Wait for the next poll. Increase the interval if the condition persists. |

When reporting an issue, include the model, the time of the problem and the last successful report. Remove API keys, lock passcodes, account identifiers and device identifiers before sharing. [Report an issue](https://github.com/chazepps/homebridge-hejhome/issues)
