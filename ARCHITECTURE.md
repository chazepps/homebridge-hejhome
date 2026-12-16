# Architecture

## v4 Partners runtime

Homebridge registers the dynamic platform in `src/partner/platform.ts`. The settings iframe talks to the plugin UI server. The server verifies API keys and stores account settings locally. Device writes go through a private local connection to the live platform so HomeKit, Matter and the device inspector share authorization, validation and command ordering.

The runtime discovers linked accounts, spaces and capability descriptors through the official API. It polls batched reported states, confirms observable writes with a state read and keeps requests for different accounts isolated. HAP and Matter adapters translate the same reports. Explicit migration bindings protect the accessory identity of each adopted v3 device. See the [implementation plan and operation inventory](docs/exec-plans/2026-12-01-v4-partners-openapi.md).

## Historical Square implementation

The remaining sections describe the v3 architecture.

## Scope

This plugin bridges Hejhome cloud devices into Homebridge as a dynamic platform. It owns authentication, session persistence, device discovery, accessory lifecycle, and realtime state updates.

## Runtime Shape

```mermaid
flowchart LR
  UI["Homebridge settings UI"] --> UIServer["homebridge-ui/server.js"]
  UIServer --> Auth["HejAuthClient"]
  Auth --> Session["SessionStore"]
  Platform["HejhomePlatform"] --> Session
  Platform --> REST["HejRestClient"]
  Platform --> RT["HejRealtimeClient"]
  REST --> Accessories["Platform accessories"]
  RT --> Accessories
  Accessories --> HomeKit["Homebridge HAP services"]
```

## Boundaries

- `src/index.ts` registers the platform alias.
- `src/platform.ts` manages Homebridge dynamic platform lifecycle.
- `src/platformAccessory.ts` maps one Hejhome device to HomeKit service characteristics.
- `src/hej/auth.ts` owns verification, password login, and OAuth exchange.
- `src/storage/sessionStore.ts` persists session files only below `api.user.storagePath()`.
- `homebridge-ui/` owns the Homebridge Config UI custom settings screen.

## Accessory Lifecycle

Cached accessories are restored in `configureAccessory()`. New registration, updates, and removal are deferred until `didFinishLaunching`, matching Homebridge dynamic platform rules.

## Data Handling

The plugin stores access token, session cookie value, encoded username cookie, expiry, and identifier. It does not store passwords or verification codes. Logs and documentation validation redact token, cookie, password, authorization, and email-like material.
