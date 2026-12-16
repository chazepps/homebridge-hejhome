import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { installUiHost } from './host-fixture';

const fragment = fs.readFileSync(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const publicDir = path.join(path.dirname(require.resolve('homebridge-config-ui-x/package.json')), 'public');
const stylesheet = fs.readdirSync(publicDir).find((file) => /^styles-.*\.css$/.test(file));
if (!stylesheet) {
  throw Error('The installed Homebridge UI stylesheet is missing.');
}
const hostStyles = fs.readFileSync(path.join(publicDir, stylesheet), 'utf8');

async function openAccount(page: Page, width: number) {
  await page.setViewportSize({ width, height: 720 });
  await page.evaluate(installUiHost, { theme: 'dark', configured: true });
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">' + fragment);
  await page.addStyleTag({ content: hostStyles });
  if (width <= 600) {
    await page.getByRole('button', { name: '메뉴 열기' }).click();
  }
  await page.getByRole('button', { name: '계정', exact: true }).click();
  await page.getByRole('button', { name: /우리 집/ }).click();
}

test('account fields fit the real Homebridge stylesheet at phone and modal widths', async ({ page }) => {
  for (const width of [320, 768]) {
    await openAccount(page, width);
    await expect(page.getByRole('radio', { name: '모든 공간' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: '거실' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '변경사항 저장' })).toHaveCount(0);
    await page.getByText('계정 설정', { exact: true }).click();
    const inherit = page.getByRole('checkbox', { name: /기본값 사용/ });
    const box = await inherit.boundingBox(),
      label = await inherit.locator('..').boundingBox();
    expect(box?.width).toBe(17);
    expect(box?.height).toBe(17);
    expect(label!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByRole('button', { name: '계정 삭제' })).toBeHidden();
  }
});

test('choosing rooms requires an explicit subset and saves name, interval and scope together', async ({ page }) => {
  await openAccount(page, 768);
  await page.getByRole('radio', { name: '직접 선택' }).check();
  const apply = page.getByRole('button', { name: '변경사항 저장' });
  await expect(apply).toBeDisabled();
  const room = page.getByRole('checkbox', { name: '거실', exact: true });
  const home = page.getByRole('checkbox', { name: '우리 집', exact: true });
  await home.check();
  await expect(room).toBeChecked();
  await expect(room).toBeDisabled();
  await home.uncheck();
  await room.check();
  await page.getByText('계정 설정', { exact: true }).click();
  await page.getByLabel('계정 이름', { exact: true }).fill('우리 가족');
  await page.getByRole('checkbox', { name: /기본값 사용/ }).uncheck();
  await page.getByRole('textbox', { name: '상태 확인 간격' }).fill('30');
  await apply.click();
  await expect(page.getByRole('heading', { name: '우리 가족' })).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__partnerFixture.calls.filter((c) => c.route === '/partner/account').map((c) => c.body),
    ),
  ).toEqual([{ revision: '1', accountId: 'home', name: '우리 가족', pollIntervalSeconds: 30, spaceIds: ['room'] }]);
  await expect(apply).toHaveCount(0);
  await page.getByRole('radio', { name: '모든 공간' }).check();
  await page.getByRole('button', { name: '취소' }).click();
  await expect(room).toBeChecked();
  await expect(apply).toHaveCount(0);
});

test.describe('phone touch layout', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('account back button matches the device control and returns focus to the selected account', async ({ page }) => {
    await openAccount(page, 390);
    const back = page.getByRole('button', { name: '계정 목록으로' });
    await expect(back.locator('svg')).toBeVisible();
    const size = await back.boundingBox();
    expect(Math.round(size?.width ?? 0)).toBeGreaterThanOrEqual(44);
    expect(Math.round(size?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await page.getByText('계정 설정', { exact: true }).click();
    const name = page.getByLabel('계정 이름', { exact: true });
    await name.focus();
    expect(await name.evaluate((input) => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
    await back.click();
    await expect(page.getByRole('button', { name: /우리 집/ })).toBeFocused();
  });
});

test('top-level headings align across all tabs, and global numeric input ignores wheel events', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.evaluate(installUiHost, { configured: true, theme: 'dark' });
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">' + fragment);
  await page.addStyleTag({ content: hostStyles });
  const layouts = [];
  for (const tab of ['장치', '계정', '설정']) {
    await page.getByRole('button', { name: '메뉴 열기' }).click();
    await page.getByRole('navigation').getByRole('button', { name: tab, exact: true }).click();
    layouts.push(await page.locator('.pagehead h1').evaluate((title) => {
      const rect = title.getBoundingClientRect(), style = getComputedStyle(title);
      return [rect.top, rect.left, style.fontSize, style.fontWeight];
    }));
  }
  expect(layouts).toEqual([layouts[0], layouts[0], layouts[0]]);
  const interval = page.getByRole('textbox', { name: '기본 상태 확인 간격' });
  await interval.fill('75');
  await interval.focus();
  await interval.hover();
  await page.mouse.wheel(0, -120);
  await expect(interval).toHaveValue('75');
  await interval.fill('7e2');
  await expect(interval).toHaveValue('75');
  await expect(page.locator('input[type=number]')).toHaveCount(0);
});
