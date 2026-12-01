import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { installUiHost } from './host-fixture';

const fragment = fs.readFileSync(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
async function openInventory(page: Page) {
  await page.evaluate(installUiHost, {});
  await page.evaluate(() => {
    const runtime = window.__partnerFixture.state.runtime.accounts[0]!;
    const first = runtime.devices[0]!;
    first.reported[0]!.reportedAt = '2026-11-30T08:12:00+09:00';
    runtime.spaces.push(
      { id: 'cabin', name: '별장', type: 'HOME', linkedAccountId: 'owner' },
      { id: 'cabin-room', name: '거실', type: 'ROOM', parentId: 'cabin', linkedAccountId: 'owner' },
    );
    runtime.devices.push({
      ...first,
      device: { ...first.device, id: 'cabin-plug', name: '별장 플러그' },
      available: false,
      lastKnownReported: [{ energyMeter: { powerWatts: 12.5 } }],
      reported: [{ energyMeter: {}, readStatus: 'UNAVAILABLE' }, { onlineStatus: { online: false } }],
      spaceIds: ['cabin', 'cabin-room'],
    });
    runtime.devices.push({
      ...first,
      device: { ...first.device, id: 'door-1', name: '출입문' },
      descriptors: [{ type: 'contactSensor', access: 'READ' }],
      reported: [{ contactSensor: { open: true } }],
      spaceIds: ['house'],
    });
  });
  await page.setContent(fragment);
  await expect(page.locator('.dp-card')).toHaveCount(3);
}
test('duplicate room names retain their home and device identity through search, filtering and keyboard navigation', async ({
  page,
}) => {
  await openInventory(page);
  const groups = page.locator('.dp-group').filter({ has: page.getByRole('heading', { name: /거실/ }) });
  await expect(groups).toHaveCount(2);
  const cabin = groups.filter({ has: page.getByRole('heading', { name: /별장/ }) });
  await expect(cabin.locator('.dp-card')).toHaveText(/별장 플러그.*오프라인.*전력 미보고/);
  await expect(
    page.locator('.dp-group').filter({ has: page.getByRole('heading', { name: /방 확인 전/ }) }),
  ).toContainText('출입문');
  await expect(page.locator('.dp-online').first()).toHaveText('온라인');
  const picker = page.locator('details.dp-picker summary');
  await picker.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '별장 · 우리 집' }).click();
  await expect(picker).toBeFocused();
  await expect(page.locator('.dp-card')).toHaveCount(1);
  await expect(page.locator('.dp-group h2')).toHaveText('거실');
  const plug = page.getByRole('button', { name: /별장 플러그/ });
  await plug.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '별장 플러그' })).toBeFocused();
  await expect(page.locator('.dp-meterblock dd')).toHaveText(['미보고', '미보고', '미보고']);
  await expect(page.locator('.dp-meterblock .dp-previous')).toContainText('12.5 W');
  await expect(page.getByText('기기 제어', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '‹ 장치' }).click();
  await expect(plug).toBeFocused();
});
test('zero metering, timestamps and device glyphs remain distinct from missing measurements at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openInventory(page);
  const plug = page.getByRole('button', { name: /거실 플러그/ });
  await expect(plug.locator('.dp-reading b')).toHaveText('0');
  await expect(plug.locator('time')).toHaveAttribute('datetime', '2026-11-30T08:12:00+09:00');
  await expect(plug.locator('.dp-plug')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /출입문/ }).locator('.dp-door')).toHaveCount(1);
  await page.getByRole('button', { name: '전력 측정 장치만' }).click();
  await expect(page.locator('.dp-card')).toHaveCount(2);
  await page.getByLabel('장치 검색').fill('별장');
  await expect(page.locator('.dp-count')).toContainText('1');
  await expect(page.locator('.dp-card')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
