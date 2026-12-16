import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { installUiHost } from './host-fixture';

const fragment = fs.readFileSync(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');

test('coalesces concurrent state notifications while the first request is outstanding', async ({ page }) => {
  await page.evaluate(installUiHost, {});
  await page.evaluate(() => {
    const original = window.homebridge.request;
    window.homebridge.request = async (path, body) => {
      const response = await original.call(window.homebridge, path, body);
      if (path === '/partner/state') {
        await new Promise<void>((resolve) => window.addEventListener('fixture-unblock', () => resolve(), { once: true }));
      }
      return response;
    };
  });
  await page.setContent(fragment);
  const stateCalls = () => page.evaluate(() => window.__partnerFixture.calls.filter((item) => item.route === '/partner/state').length);
  await expect.poll(stateCalls).toBe(1);
  await page.evaluate(() => {
    for (let n = 0; n < 4; n++) {
      (window.homebridge as unknown as EventTarget).dispatchEvent(new Event('partner-updated'));
    }
    window.dispatchEvent(new Event('fixture-unblock'));
  });
  await expect(page.getByRole('button', { name: /거실 플러그/ })).toBeVisible();
  expect(await stateCalls()).toBe(1);
});
