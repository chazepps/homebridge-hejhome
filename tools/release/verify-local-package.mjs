import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'hejhome-packed-plugin-'));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run npm run verify:package after npm run build.');
try {
  const [pack] = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', work], { cwd: root }));
  const paths = pack.files.map(item => item.path);
  for (const entry of ['dist/index.js', 'dist/partner/client.js', 'dist/partner/platform.js', 'dist/partner/ui-rpc.js',
    'homebridge-ui/server.js', 'homebridge-ui/partner-migration.js', 'homebridge-ui/public/index.html']) {
    assert.ok(paths.includes(entry), 'Missing packaged entry ' + entry);
  }
  assert.equal(paths.some(entry => /^(dist\/(?:hej\/|matter\/adapter\.js|devices\/|runtime\/|features\.js)|homebridge-ui\/src\/)/.test(entry)), false);
  const prefix = path.join(work, 'node_modules');
  const installed = path.join(prefix, '@homebridge-plugins/homebridge-hejhome');
  await fs.mkdir(installed, { recursive: true });
  execFileSync('tar', ['-xzf', path.join(work, pack.filename), '--strip-components=1', '-C', installed]);
  const metadata = JSON.parse(await fs.readFile(path.join(installed, 'package.json'), 'utf8'));
  assert.equal(metadata.dependencies.mqtt, undefined);
  // Keep plugin code isolated while testing against the exact host version selected by CI.
  for (const dep of ['homebridge', '@matter', '@homebridge']) {
    await fs.symlink(path.join(root, 'node_modules', dep), path.join(prefix, dep), 'dir');
  }
  for (const entry of paths.filter(entry => entry.endsWith('.js'))) {
    const source = await fs.readFile(path.join(installed, entry), 'utf8');
    for (const [, target] of source.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)) {
      await fs.access(path.resolve(installed, path.dirname(entry), target));
    }
  }
  const initialize = path.join(installed, 'dist/index.js');
  const { default: initializePlugin } = await import(initialize);
  let alias;
  initializePlugin({
    registerPlatform(name, platform) {
      alias = name;
      assert.equal(typeof platform, 'function');
    },
  });
  assert.equal(alias, 'Hejhome');
  await fs.copyFile(new URL('./host-matrix-smoke.mjs', import.meta.url), path.join(work, 'smoke.mjs'));
  for (const phase of [0, 1, 2]) {
    execFileSync(process.execPath, ['--expose-gc', 'smoke.mjs', String(phase), path.join(work, 'state')], { cwd: work, stdio: 'inherit', timeout: 60000 });
  }
  console.log('Verified ' + pack.filename + ' (' + paths.length + ' files).');
} finally {
  await fs.rm(work, { recursive: true, force: true });
}
