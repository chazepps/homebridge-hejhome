import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { installUiHost } from './host-fixture';

const fragment = fs.readFileSync(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');

test('global search opens a device, account and setting directly', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.setContent(fragment);
  const search = page.getByRole('searchbox', { name: '통합 검색' });
  const nav = page.getByRole('navigation', { name: '설정 탐색' });
  const deviceHeading = page.getByRole('heading', { name: '거실 플러그', exact: true });
  async function openFromSearch() {
    await search.fill('거실 플러그');
    await expect(nav.getByRole('button', { name: /거실 플러그/ })).toBeEnabled();
    await search.press('Enter');
    await expect(deviceHeading).toBeFocused();
  }
  await openFromSearch();
  await page.getByRole('button', { name: '장치 목록으로' }).click();
  await openFromSearch();
  await search.fill('우리 집 계정');
  await nav.getByRole('button', { name: /우리 집.*계정/ }).click();
  await expect(page.getByRole('heading', { name: '우리 집', exact: true })).toBeVisible();
  await search.fill('Matter');
  await search.press('Enter');
  await expect(page.getByRole('checkbox', { name: '적응형 조명' })).toBeVisible();
});

test('pending navigation does not steal focus from a new search', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.setContent(fragment);
  const search = page.getByRole('searchbox', { name: '통합 검색' });
  await search.fill('우리 집 계정');
  const result = page.getByRole('navigation').getByRole('button', { name: /우리 집.*계정/ });
  await expect(result).toBeEnabled();
  const advanceFrame = await page.evaluateHandle(() => {
    const nativeFrame = window.requestAnimationFrame;
    const queued: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => queued.push(callback);
    return () => {
      window.requestAnimationFrame = nativeFrame;
      for (const callback of queued) {
        callback(performance.now());
      }
    };
  });
  await result.click();
  await expect(page.getByRole('heading', { name: '우리 집', exact: true })).toBeVisible();
  await search.fill('Matter');
  await expect(search).toBeFocused();
  await advanceFrame.evaluate((run) => run());
  await expect(search).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox', { name: '적응형 조명' })).toBeVisible();
});

test('narrow touch layout opens the drawer on an edge swipe, keeps input at 16px and restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.evaluate(installUiHost, { configured: true, theme: 'dark' });
  await page.setContent(fragment);
  const opener = page.getByRole('button', { name: '메뉴 열기' });
  await expect(opener).toBeVisible();
  await page.locator('.workspace').evaluate((workspace) => {
    const left = workspace.getBoundingClientRect().left;
    const start = new Touch({ identifier: 1, target: workspace, clientX: left + 8, clientY: 100 });
    const end = new Touch({ identifier: 1, target: workspace, clientX: left + 82, clientY: 100 });
    workspace.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [start] }));
    workspace.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [end] }));
  });
  const drawer = page.getByRole('dialog', { name: '설정 메뉴' });
  await expect(drawer).toBeVisible();
  const search = drawer.getByRole('searchbox');
  await expect(search).toHaveCSS('font-size', '16px');
  await expect(drawer.getByRole('img', { name: 'Hejhome' })).toBeVisible();
  await expect(drawer.getByRole('button', { name: '지원' })).toBeInViewport({ ratio: 1 });
  await search.focus();
  for (const name of ['장치', '계정', '설정', '지원']) {
    await page.keyboard.press('Tab');
    const focused = drawer.getByRole('button', { name, exact: true });
    await expect(focused).toBeFocused();
    await expect(focused).toHaveCSS('outline-style', 'solid');
    await expect(focused).toHaveCSS('outline-offset', '-3px');
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.click();
  await drawer.getByRole('button', { name: '설정', exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} theme applies the Hejhome palette with readable controls and navigation`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme === 'light' ? 'dark' : 'light' });
    await page.evaluate(installUiHost, { theme, configured: true });
    await page.setContent(fragment);
    const studio = page.locator('#studio');
    await expect(studio).toHaveAttribute('data-theme', theme);
    await expect(studio).toHaveCSS('color-scheme', theme);
    const brand = page.locator('.workspace-brand');
    const logo = brand.getByRole('img', { name: 'Hejhome' });
    await expect(logo).toHaveJSProperty('naturalWidth', 192);
    await expect(brand.getByText('for Homebridge', { exact: true })).toBeVisible();
    expect(await brand.evaluate((element) => {
      const search = element.closest('header')?.nextElementSibling?.getBoundingClientRect();
      return (search?.top ?? 0) - element.getBoundingClientRect().bottom;
    })).toBeGreaterThanOrEqual(12);
    await expect(page.locator('.workspace')).toHaveCSS('background-color',
      theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(32, 32, 32)');
    await expect(studio).toHaveCSS('color', theme === 'light' ? 'rgb(33, 33, 33)' : 'rgb(233, 233, 233)');
    await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color',
      theme === 'light' ? 'rgb(246, 246, 246)' : 'rgb(40, 40, 40)');
    const nav = page.getByRole('navigation', { name: '설정 탐색' });
    const selected = ['장치', '계정', '설정', '지원'];
    for (const name of selected) {
      const button = nav.getByRole('button', { name, exact: true });
      await button.click();
      const tile = button.locator('.workspace-glyph');
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(tile).toHaveCSS('background-color', theme === 'light' ? 'rgb(210, 210, 210)' : 'rgb(32, 32, 32)');
      await expect(tile).toHaveCSS('color', theme === 'light' ? 'rgb(0, 84, 59)' : 'rgb(81, 207, 159)');
      const contrast = await tile.evaluate((element) => {
        const luminance = (color: string) => color.match(/\d+/g)!.slice(0, 3)
          .map((value) => Number(value) / 255)
          .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
          .reduce((total, value, index) => total + value * [.2126, .7152, .0722][index]!, 0);
        const tileStyle = getComputedStyle(element);
        const rowStyle = getComputedStyle(element.parentElement!);
        const ratio = (a: number, b: number) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const background = luminance(tileStyle.backgroundColor);
        return {
          icon: ratio(luminance(tileStyle.color), background),
          label: ratio(luminance(rowStyle.color), luminance(rowStyle.backgroundColor)),
          tile: ratio(luminance(rowStyle.backgroundColor), background),
        };
      });
      expect(contrast.icon).toBeGreaterThanOrEqual(4.5);
      expect(contrast.label).toBeGreaterThanOrEqual(4.5);
      expect(contrast.tile).toBeGreaterThanOrEqual(1.2);
    }

    await nav.getByRole('button', { name: '계정', exact: true }).click();
    await expect(page.getByRole('button', { name: /계정 추가/ })).toHaveCSS('background-color', 'rgb(0, 168, 114)');
  });
}

test('automatic appearance follows a system theme change', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(installUiHost, { theme: 'auto' });
  await page.setContent(fragment);
  await expect(page.locator('#studio')).toHaveCSS('color-scheme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('#studio')).toHaveCSS('color-scheme', 'dark');
});

test('language selection translates the workspace and persists for this browser', async ({ page }) => {
  const url = 'http://hejhome.test/settings';
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: fragment }));
  await page.addInitScript(installUiHost, { language: 'zh-TW', configured: true });
  await page.goto(url);
  const nav = page.locator('.workspace-nav');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant');
  await nav.getByRole('button', { name: '設定', exact: true }).click();
  const select = page.locator('.language-setting select');
  await expect(select).toHaveAccessibleName('顯示語言');
  await expect(select).toHaveCSS('appearance', 'none');
  await expect(select).toHaveCSS('padding-right', '34px');
  await expect(select).toHaveCSS('background-position-x', /right 10px|calc\(100% - 10px\)/);
  await expect(select).toHaveCSS('background-image', /data:image\/svg/);
  await expect(select.getByRole('option')).toHaveText([
    '🇰🇷 한국어', '🇺🇸 English', '🇯🇵 日本語', '🇨🇳 简体中文', '🇹🇼 繁體中文',
  ]);
  const locales = [
    ['ko', '설정', '표시 언어', '장치'],
    ['en', 'Settings', 'Display language', 'Devices'],
    ['ja', '設定', '表示言語', 'デバイス'],
    ['zh-Hans', '设置', '显示语言', '设备'],
    ['zh-Hant', '設定', '顯示語言', '裝置'],
    ['ja', '設定', '表示言語', 'デバイス'],
  ] as const;
  for (const [locale, settings, label, devices] of locales) {
    await select.selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByRole('heading', { name: settings, exact: true })).toBeVisible();
    await expect(select).toHaveAccessibleName(label);
    await expect(nav.getByRole('button', { name: devices, exact: true })).toBeVisible();
  }
  await nav.getByRole('button', { name: 'サポート', exact: true }).click();
  await page.getByRole('button', { name: '問題レポート', exact: true }).click();
  await expect(page.locator('.issue-report textarea')).toHaveValue(/### デバイス情報/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await nav.getByRole('button', { name: '設定', exact: true }).click();
  await expect(select).toHaveValue('ja');
});
