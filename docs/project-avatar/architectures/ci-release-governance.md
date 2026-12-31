# CI and Release Governance

## CI Gates

Pull requests and pushes run lint, typecheck, unit tests, UI tests, build, documentation validation, and npm package dry run on supported Node lines.

The host matrix covers Homebridge 2.4.0, latest and beta on Node 22, 24 and 26. It tests the plugin floor on Node 22.13.0 with Homebridge 2.4.0, including the additive-parts compatibility tests. The latest and beta jobs use Node 22.20.0 on the 22.x line to meet the Homebridge 2.6 engine requirement.

## Security Gates

Dependency review and CodeQL run separately with read-only source access except for security event upload permissions required by GitHub.

The security workflow also audits the complete dependency tree, including development tools, and fails on moderate or higher advisories. It runs for pull requests, configured branch pushes, and the weekly schedule. The minimatch overrides are limited to nodemon and typescript-eslint's parser dependency until those tools adopt the patched major; they do not alter production dependencies.

The development UI uses patched Axios and node-forge versions and shares its `@fastify/static` version with the NestJS adapter. Its `node-schedule` 2.1.2 still imports the v4 date path and expects a recurrence flag. [The local adapter](../../../tools/homebridge/cron-parser-compat/index.js) delegates parsing to cron-parser v5. Remove it and the matching override when the scheduler supports the patched parser directly. Check UI startup, recurring jobs and cancellation with `tests/homebridge-dev-ui.test.ts`.

The matrix installs the selected host with `--no-save --engine-strict` so unrelated build tools stay locked and incompatible engines fail the job. Scoped overrides keep the UI's static file plugin on patched glob, the UI and its FFmpeg installer on patched tar, and Homebridge 2.4.0 on patched semver. Check the host installation log as well as the initial `npm ci` audit.

## Release

Matching `v*` tags start validated Trusted Publishing after supported-Node verification. `tools/release/channel.mjs` rejects version/tag/lockfile/channel mismatches. Numbered alpha releases use the npm `alpha` tag, numbered beta releases use `beta`, and stable versions use `latest`. Preparation does not push tags or publish.
