import { build } from 'esbuild';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = await build({
  absWorkingDir: root,
  stdin: { contents: 'export { installUiHost } from "./tests/ui/host-fixture";', resolveDir: root },
  bundle: true,
  format: 'iife',
  globalName: 'preview',
  write: false,
});
const port = Number(process.env.HEJ_UI_PREVIEW_PORT ?? 4173);
createServer(async (req, res) => {
  try {
    const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const options = {
      empty: params.get('empty') === 'true',
      language: params.get('language') === 'en' ? 'en' : 'ko',
      theme: params.get('theme') === 'dark' ? 'dark' : 'light',
    };
    const fragment = await readFile(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hejhome fixture</title></head>' +
        '<body><script>' +
        fixture.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') +
        ';preview.installUiHost(' +
        JSON.stringify(options) +
        ');</script>' +
        fragment +
        '</body></html>',
    );
  } catch {
    res.writeHead(500);
    res.end('Preview unavailable.');
  }
}).listen(port, '127.0.0.1', () => console.log('Local simulated settings preview: http://127.0.0.1:' + port));
