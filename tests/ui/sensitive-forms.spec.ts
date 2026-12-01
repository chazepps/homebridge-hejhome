import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { installUiHost } from './host-fixture';

const fragment = fs.readFileSync(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');

test('removing the account externally discards its key rotation form', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.setContent(fragment);
  await page.getByRole('button', { name: '계정', exact: true }).click();
  await page.getByRole('button', { name: /우리 집/ }).click();
  await page.getByText('연결 관리', { exact: true }).click();
  await page.getByRole('button', { name: 'API 키 교체' }).click();
  await page.getByLabel('API 키', { exact: true }).fill('rotation-only');
  await page.evaluate(() => {
    window.__partnerFixture.state.accounts = [];
    window.__partnerFixture.state.revision = 'removed';
    (window.homebridge as unknown as EventTarget).dispatchEvent(new Event('partner-updated'));
  });
  await expect(page.getByRole('heading', { name: '연결 계정' })).toBeVisible();
  await page.getByRole('button', { name: '계정 추가' }).click();
  await expect(page.getByLabel('API 키', { exact: true })).toHaveValue('');
});

test('delayed access logs and passcodes stay discarded after the user changes query or closes the list', async ({
  page,
}) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const device = window.__partnerFixture.state.runtime.accounts[0]!.devices[0]!;
    device.device.name = '현관 도어락';
    device.descriptors = [
      { type: 'accessLog', access: 'READ' },
      { type: 'alarmLog', access: 'READ' },
      { type: 'passcodeManagement', access: 'READ' },
    ];
    const original = window.homebridge.request;
    window.homebridge.request = (path, body) => {
      if (path !== '/partner/door') {
        return original(path, body);
      }
      return new Promise((resolve) =>
        window.addEventListener(
          'release-door-read',
          () =>
            resolve(
              (body as { operation: string }).operation === 'listAccessLogs'
                ? [{ occurredAt: '2026-12-01T12:00:00+09:00', method: 'prior-access-record' }]
                : [{ id: 'old-pin', name: 'prior-private-name', status: 'ACTIVE' }],
            ),
          { once: true },
        ),
      );
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: /현관 도어락/ }).click();
  await page.getByText('출입·경보 기록', { exact: true }).click();
  await page.getByRole('button', { name: '기록 조회' }).click();
  await page.getByRole('combobox', { name: '기록 종류' }).selectOption('listAlarmLogs');
  await page.evaluate(() => window.dispatchEvent(new Event('release-door-read')));
  await expect(page.getByRole('button', { name: '기록 조회' })).toBeEnabled();
  await expect(page.getByText('prior-access-record')).toHaveCount(0);
  const list = page.getByText('임시 비밀번호', { exact: true });
  await list.click();
  await page.getByRole('button', { name: '목록 조회' }).click();
  await list.click();
  await expect(page.getByRole('button', { name: '목록 조회' })).toBeHidden();
  await list.click();
  await page.evaluate(() => window.dispatchEvent(new Event('release-door-read')));
  await expect(page.getByRole('button', { name: '목록 조회' })).toBeEnabled();
  await expect(page.getByText('prior-private-name')).toHaveCount(0);
});

test('an unacknowledged PIN write cannot be repeated with the submitted secret', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const device = window.__partnerFixture.state.runtime.accounts[0]!.devices[0]!;
    device.descriptors = [{ type: 'passcodeManagement', access: 'READ', commands: ['CREATE'] }];
    const original = window.homebridge.request;
    window.homebridge.request = async (route, body) => {
      if (route === '/partner/door') {
        throw new Error('Delivery unknown');
      }
      return original(route, body);
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: /거실 플러그/ }).click();
  await page.getByText('임시 비밀번호', { exact: true }).click();
  await page.getByRole('button', { name: '발급', exact: true }).click();
  await page.getByLabel('이름', { exact: true }).fill('방문용');
  await page.getByLabel(/새 비밀번호/).fill('136902');
  await page.getByRole('button', { name: '확인 후 요청' }).click();
  await expect(page.getByRole('alert')).toContainText('Delivery unknown');
  await expect(page.getByLabel(/새 비밀번호/)).toHaveValue('');
  await expect(page.getByRole('button', { name: '확인 후 요청' })).toBeDisabled();
});

test('a migration decision must be confirmed again after inventory bindings change', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const fixture = window.__partnerFixture;
    fixture.state.migrationRevision = 'one';
    const original = window.homebridge.request;
    window.homebridge.request = async (path, body) => {
      if (path !== '/partner/migration') {
        return original(path, body);
      }
      if (fixture.state.migrationRevision === 'two') {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-migration-read', () => resolve(), { once: true }),
        );
      }
      return { legacy: [{ kind: 'device', eligible: true, id: 'old', name: '플러그' }], bindings: [] };
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('combobox', { name: '확인할 장치' }).selectOption('["home","device"]');
  await page.getByRole('combobox', { name: '액세서리 등록 방식' }).selectOption('new');
  await page.getByRole('checkbox', { name: /등록 후 변경/ }).check();
  await expect(page.getByRole('button', { name: '등록', exact: true })).toBeEnabled();
  await page.evaluate(() => {
    window.__partnerFixture.state.migrationRevision = 'two';
    (window.homebridge as unknown as EventTarget).dispatchEvent(new Event('partner-updated'));
  });
  await expect(page.getByRole('button', { name: '등록', exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('finish-migration-read')));
  await expect(page.getByRole('combobox', { name: '확인할 장치' })).toHaveValue('');
});
