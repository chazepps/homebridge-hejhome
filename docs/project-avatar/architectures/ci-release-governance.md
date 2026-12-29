# CI and Release Governance

## CI Gates

Pull requests and pushes run lint, typecheck, unit tests, UI tests, build, documentation validation, and npm package dry run on supported Node lines.

The host matrix covers Homebridge 2.4.0, latest and beta on Node 22.13, 24 and 26. Pinning 2.4.0 keeps its additive-parts compatibility tests active after newer Homebridge releases.

## Security Gates

Dependency review and CodeQL run separately with read-only source access except for security event upload permissions required by GitHub.

The security workflow also audits the complete dependency tree, including development tools, and fails on moderate or higher advisories. It runs for pull requests, configured branch pushes, and the weekly schedule. The minimatch overrides are limited to nodemon and typescript-eslint's parser dependency until those tools adopt the patched major; they do not alter production dependencies.

The development UI uses patched Axios and node-forge versions and shares its `@fastify/static` version with the NestJS adapter. Its `node-schedule` 2.1.2 still imports the v4 date path and expects a recurrence flag. [The local adapter](../../../tools/homebridge/cron-parser-compat/index.js) delegates parsing to cron-parser v5. Remove it and the matching override when the scheduler supports the patched parser directly. Check UI startup, recurring jobs and cancellation with `tests/homebridge-dev-ui.test.ts`.

The matrix installs each host without the lockfile. Version-specific overrides keep Homebridge 2.4.0 on patched semver and the UI's ffmpeg-for-homebridge 2.2.2 installer on patched tar. Check the host installation log as well as the initial `npm ci` audit.

## Release

Matching `v*` tags start validated Trusted Publishing after supported-Node verification. `tools/release/channel.mjs` rejects version/tag/lockfile/channel mismatches. Numbered alpha releases use the npm `alpha` tag, numbered beta releases use `beta`, and stable versions use `latest`. Preparation does not push tags or publish.
