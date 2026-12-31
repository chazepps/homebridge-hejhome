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
    page.locator('.dp-group').filter({ has: page.getByRole('heading', { name: '우리 집', exact: true }) }),
  ).toContainText('출입문');
  await expect(page.locator('.dp-card').filter({ hasText: '거실 플러그' })).not.toContainText('온라인');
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
  await page.getByRole('button', { name: '장치 목록으로' }).click();
  await expect(plug).toBeFocused();
});
test('zero metering, timestamps and device glyphs remain distinct from missing measurements at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openInventory(page);
  const plug = page.getByRole('button', { name: /거실 플러그/ });
  await expect(plug.locator('.dp-reading b')).toHaveText('0');
  await expect(plug.locator('time')).toHaveCount(0);
  await plug.click();
  await page.getByText('보고된 상태', { exact: true }).click();
  await expect(page.locator('.dp-observations time').first()).toHaveAttribute('datetime', '2026-11-30T08:12:00+09:00');
  await page.getByRole('button', { name: '장치 목록으로' }).click();
  await expect(plug.locator('.dp-plug')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /출입문/ }).locator('.dp-door')).toHaveCount(1);
  await page.getByRole('button', { name: '전력 측정 장치만' }).click();
  await expect(page.locator('.dp-card')).toHaveCount(2);
  await page.getByLabel('장치 검색').fill('별장');
  await expect(page.locator('.dp-count')).toContainText('1');
  await expect(page.locator('.dp-card')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

for (const theme of ['light', 'dark'] as const) {
  test(`active device styling matches the detail and the focused row darkens in ${theme} theme`, async ({ page }) => {
    await page.evaluate(installUiHost, { theme, configured: true });
    await page.evaluate(() => {
      window.__partnerFixture.state.runtime.accounts[0]!.devices[0]!.reported[0]!.onOff!.on = true;
    });
    await page.setContent(fragment);
    const row = page.getByRole('button', { name: /거실 플러그/ });
    const tile = row.locator('.dp-on');
    const color = theme === 'light' ? 'rgb(0, 106, 72)' : 'rgb(81, 207, 159)';
    const tileBackground = theme === 'light' ? 'rgb(237, 237, 237)' : 'rgb(56, 56, 56)';
    const rowBackground = theme === 'light' ? 'rgb(244, 244, 244)' : 'rgb(27, 27, 27)';
    await expect(tile).toHaveCSS('color', color);
    await expect(tile).toHaveCSS('background-color', tileBackground);
    await page.keyboard.press('Tab');
    await row.focus();
    await expect(row).toHaveCSS('outline-style', 'solid');
    await expect(row).toHaveCSS('background-color', rowBackground);
    await expect(tile).toHaveCSS('background-color', tileBackground);
    await page.getByRole('searchbox', { name: '통합 검색' }).focus();
    await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await row.hover();
    await expect(row).toHaveCSS('background-color', rowBackground);
    await row.click();
    const detailTile = page.locator('.dp-detailhead .dp-on');
    await expect(detailTile).toHaveCSS('color', color);
    await expect(detailTile).toHaveCSS('background-color', tileBackground);
  });
}

test('auto-off accepts only whole seconds, stays stable on wheel, and checks the supported range', async ({ page }) => {
  await page.evaluate(installUiHost, { theme: 'dark' });
  await page.evaluate(() => {
    const device = window.__partnerFixture.state.runtime.accounts[0]!.devices[0]!;
    device.descriptors.push({
      type: 'autoOffTimer', access: 'READ_WRITE', writableFields: ['timeoutSeconds'], range: { min: 0, max: 120 },
    });
    device.reported.push({ autoOffTimer: { timeoutSeconds: 0 } });
  });
  await page.setViewportSize({ width: 390, height: 720 });
  await page.setContent(fragment);
  const device = page.getByRole('button', { name: /거실 플러그/ });
  await device.click();
  await page.getByText('기기 제어', { exact: true }).click();
  const seconds = page.getByRole('textbox', { name: '자동 꺼짐 (초)' });
  for (const invalid of ['-1', '1.5', '1e2', '30초', '9007199254740992']) {
    await seconds.fill(invalid);
    await expect(seconds).toHaveValue('');
  }
  await seconds.fill('180');
  await page.getByRole('button', { name: '제어 요청' }).click();
  await expect(page.getByRole('alert')).toContainText('허용 범위');
  await seconds.fill('30');
  await seconds.focus();
  await seconds.hover();
  await page.mouse.wheel(0, -120);
  await expect(seconds).toHaveValue('30');
  await page.getByRole('button', { name: '제어 요청' }).click();
  const sent = await page.evaluate(() => window.__partnerFixture.calls.filter((c) => c.route === '/partner/control'));
  expect(sent).toHaveLength(1);
  expect(sent[0]?.body.desired).toEqual([{ autoOffTimer: { timeoutSeconds: 30 } }]);
  await page.getByRole('button', { name: '장치 목록으로' }).click();
  await expect(device).toBeFocused();
});

test('advanced controls keep nested HSV fields together and send only configured values', async ({ page }) => {
  await page.evaluate(installUiHost, {});
  await page.evaluate(() => {
    window.__partnerFixture.state.runtime.accounts[0]!.devices[0]!.descriptors.push({
      type: 'startUpLight', access: 'READ_WRITE', writableFields: ['behavior', 'light.mode', 'light.hsv', 'vendor.extra'],
    });
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: /거실 플러그/ }).click();
  await page.getByText('기기 제어', { exact: true }).click();
  const light = page.getByRole('group', { name: '조명 시작 상태' });
  await expect(light.getByRole('textbox')).toHaveCount(3);
  await light.getByRole('combobox', { name: '동작' }).selectOption('CUSTOM');
  await light.getByRole('combobox', { name: '색상 모드' }).selectOption('HSV');
  await light.getByRole('textbox', { name: '색상', exact: true }).fill('0');
  await light.getByRole('textbox', { name: '채도' }).fill('45');
  await light.getByRole('textbox', { name: '명도' }).fill('80');
  await page.getByRole('button', { name: '제어 요청' }).click();
  const sent = await page.evaluate(() => window.__partnerFixture.calls.filter(c => c.route === '/partner/control'));
  expect(sent.map(c => c.body.desired)).toEqual([[
    { startUpLight: { behavior: 'CUSTOM', light: { mode: 'HSV', hsv: { hue: 0, saturation: 45, value: 80 } } } },
  ]]);
});

test('collapsed device sections share a row height and their dividers touch adjacent rows', async ({ page }) => {
  await openInventory(page);
  await page.getByRole('button', { name: /거실 플러그/ }).click();
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 720 });
    const geometry = await page.locator('.dp-detail').evaluate((panel) => {
      const controls = panel.querySelector('.dp-controls > summary')!.getBoundingClientRect();
      const rows = Array.from(panel.querySelectorAll('.dp-detail-options > details')).map((details) => ({
        container: details.getBoundingClientRect(),
        summary: details.querySelector('summary')!.getBoundingClientRect(),
      }));
      return {
        minHeight: Math.min(controls.height, ...rows.map((r) => r.summary.height)),
        heights: rows.map((r) => r.summary.height),
        gaps: rows.slice(1).map((row, index) => row.container.top - rows[index]!.container.bottom),
        controlInset: controls.left - panel.querySelector('.dp-controls')!.getBoundingClientRect().left,
        optionsInset: rows[0]!.summary.left - panel.querySelector('.dp-detail-options')!.getBoundingClientRect().left,
      };
    });
    expect(geometry.minHeight).toBeGreaterThanOrEqual(52);
    expect(new Set(geometry.heights).size).toBe(1);
    expect(geometry.gaps).toEqual(geometry.gaps.map(() => 0));
    expect(geometry.optionsInset).toBe(geometry.controlInset);
  }
});
