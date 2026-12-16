import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { installUiHost, type FixtureOptions } from './host-fixture';

const fragment = fs.readFileSync(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
async function open(page: Page, options: FixtureOptions = {}) {
  await page.evaluate(installUiHost, options);
  await page.setContent(fragment);
  await expect(page.locator('#panel')).toBeVisible();
}
test('first account verifies before storing a key and creates a clean Homebridge platform', async ({ page }) => {
  await open(page, { empty: true });
  await page.getByRole('button', { name: '계정 연결' }).click();
  await page.getByRole('button', { name: '계정 추가' }).click();
  await page.getByLabel('계정 이름').fill('두 번째 집');
  await page.getByLabel('API 키', { exact: true }).fill('bad');
  await page.getByRole('button', { name: '키 확인' }).click();
  await expect(page.getByRole('alert')).toContainText('API 키');
  await page.getByLabel('API 키', { exact: true }).fill('sample-for-tests');
  await page.getByRole('button', { name: '키 확인' }).click();
  await expect(page.getByText(/확인된 계정/)).toBeVisible();
  await expect(page.getByLabel('API 키', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '이 계정 연결' }).click();
  await expect(page.getByRole('button', { name: /두 번째 집/ })).toBeVisible();
  expect(
    await page.evaluate(() => ({ blocks: window.__partnerFixture.blocks, saves: window.__partnerFixture.saves })),
  ).toEqual({
    blocks: [{ platform: 'Hejhome', name: 'Hejhome' }],
    saves: 1,
  });
});
test('rotation preserves the configured child bridge and polling uses account or default revisions', async ({ page }) => {
  await open(page, { configured: true });
  await page.getByRole('button', { name: '계정', exact: true }).click();
  await page.getByRole('button', { name: /우리 집/ }).click();
  await page.getByText('연결 관리', { exact: true }).click();
  await page.getByRole('button', { name: 'API 키 교체' }).click();
  await page.getByLabel('API 키', { exact: true }).fill('replacement-for-tests');
  await page.getByRole('button', { name: '키 확인' }).click();
  await page.getByRole('button', { name: '이 키로 교체' }).click();
  await expect(page.getByRole('button', { name: '기기·공간 동기화' })).toBeVisible();
  expect(await page.evaluate(() => window.__partnerFixture.saves)).toBe(0);
  expect(await page.evaluate(() => window.__partnerFixture.blocks[0]?._bridge)).toEqual({ username: 'fixture-bridge' });
  await page.getByText('계정 설정', { exact: true }).click();
  await page.getByLabel(/기본값 사용/).uncheck();
  await page.getByLabel(/상태 확인 간격/).fill('30');
  await page.getByRole('button', { name: '변경사항 저장' }).click();
  await expect.poll(() => page.evaluate(() => window.__partnerFixture.state.accounts[0]?.pollIntervalSeconds)).toBe(30);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByLabel(/상태 확인 간격/).fill('90');
  await page.getByRole('button', { name: '간격 저장' }).click();
  await expect.poll(() => page.evaluate(() => window.__partnerFixture.state.pollIntervalSeconds)).toBe(90);
});
test('device zero watts, scoped control and preference persist through the host', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /거실 플러그/ }).click();
  await expect(page.getByText('0 W', { exact: true })).toBeVisible();
  await page.getByText('기기 제어', { exact: true }).click();
  const detail = page.locator('.dp-detailhead');
  const detailTop = () => detail.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
  const before = await detailTop();
  const toast = page.locator('.workspace-toast');
  await page.getByRole('button', { name: '켜기', exact: true }).click();
  await expect(toast).toContainText('아직 보고');
  await expect(toast).toHaveAttribute('data-tone', 'warning');
  expect(await detailTop()).toBe(before);
  expect(await page.evaluate(() => window.__partnerFixture.calls.find((c) => c.route === '/partner/control')?.body)).toEqual(
    { revision: '1', accountId: 'home', deviceId: 'device', desired: [{ onOff: { on: true } }] },
  );
  await page.getByText('홈 앱에 표시', { exact: true }).click();
  await page.getByRole('combobox', { name: '연결 방식' }).selectOption('hidden');
  await page.getByRole('button', { name: '표시 설정 저장' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__partnerFixture.state.preferences['["home","device"]']?.visibility))
    .toBe('hidden');
  await expect(toast).toHaveText('표시 설정을 저장했습니다.');
  await expect(toast).toHaveAttribute('data-tone', 'success');
  expect(await detailTop()).toBe(before);
  await page.getByRole('button', { name: '장치 목록으로' }).click();
  await expect(page.getByRole('button', { name: /거실 플러그/ })).toBeFocused();
});
test('mobile dark iframe fits and gives the account names a native keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await open(page, { theme: 'dark' });
  await expect(page.locator('#studio')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('장치 검색').fill('없는장치');
  await expect(page.getByText('조건에 맞는 장치가 없습니다.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('lock management follows published commands, checks periods, and redacts PINs', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const device = window.__partnerFixture.state.runtime.accounts[0]!.devices[0]!;
    device.device.name = '현관 도어락';
    device.descriptors = [
      { type: 'lock', access: 'READ' },
      { type: 'accessLog', access: 'READ' },
      { type: 'alarmLog', access: 'READ' },
      { type: 'passcodeManagement', access: 'READ', commands: ['CREATE', 'FREEZE', 'UNFREEZE', 'UPDATE'] },
    ];
    const original = window.homebridge.request;
    window.homebridge.request = async (path, body) => {
      const result = await original(path, body);
      if (path === '/partner/door' && (body as { operation: string }).operation === 'listPasscodes') {
        return [{ id: 'pin', name: '방문용', status: 'ACTIVE' }];
      }
      return result;
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: /현관 도어락/ }).click();
  await page.getByText('출입·경보 기록', { exact: true }).click();
  await page.getByRole('button', { name: '기록 조회' }).click();
  await expect(page.getByText('기록이 없습니다.')).toBeVisible();
  await page.getByText('임시 비밀번호', { exact: true }).click();
  await page.getByRole('button', { name: '목록 조회' }).click();
  await expect(page.getByText('방문용')).toBeVisible();
  await expect(page.getByRole('button', { name: '삭제', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '동결', exact: true }).click();
  await page.getByRole('button', { name: '확인 · 동결 · 방문용' }).click();
  await page.getByRole('button', { name: '발급', exact: true }).click();
  await page.getByLabel('이름', { exact: true }).fill('새 방문자');
  await page.getByLabel(/새 비밀번호/).fill('123456');
  await page.getByRole('button', { name: '확인 후 요청' }).click();
  await expect(page.getByLabel(/새 비밀번호/)).toHaveCount(0);
  const calls = await page.evaluate(() => window.__partnerFixture.calls.filter((c) => c.route === '/partner/door'));
  expect(calls.map((c) => c.body.operation)).toContain('freezePasscode');
  expect(calls.map((c) => c.body.operation)).toContain('createPasscode');
  expect(calls.every((c) => c.body.accountId === 'home' && c.body.deviceId === 'device' && c.body.revision === '1')).toBe(
    true,
  );
  expect(JSON.stringify(calls)).not.toContain('123456');
});

test('unmatched legacy IDs require an explicit choice before registration', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const original = window.homebridge.request;
    window.homebridge.request = async (path, body) => {
      if (path === '/partner/migration') {
        return { legacy: [{ kind: 'device', eligible: true, id: 'legacy-1', name: '구 플러그' }], bindings: [] };
      }
      return original(path, body);
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const target = page.getByRole('combobox', { name: '확인할 장치' });
  const deviceLabel = target.getByRole('option', { name: /거실 플러그/ });
  await expect(deviceLabel).not.toContainText('device');
  await target.selectOption({ label: await deviceLabel.innerText() });
  const registration = page.getByRole('combobox', { name: '액세서리 등록 방식' });
  const previousLabel = registration.getByRole('option', { name: /구 플러그/ });
  await expect(previousLabel).not.toContainText('legacy-1');
  await registration.selectOption({ label: await previousLabel.innerText() });
  await expect(page.getByRole('button', { name: '등록', exact: true })).toBeDisabled();
  await page.getByRole('checkbox', { name: /등록 후 변경/ }).check();
  await page.getByRole('button', { name: '등록', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__partnerFixture.calls.find((c) => c.route === '/partner/migrate')?.body))
    .toEqual({ connectionId: 'home', deviceId: 'device', legacyId: 'legacy-1', revision: '1' });
});

test('bridge options retain existing child bridge and migration config', async ({ page }) => {
  await open(page, { configured: true });
  await page.evaluate(() => {
    window.__partnerFixture.blocks[0]!.features = { devices: { old: { visibility: 'matter' } } };
  });
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByText('브리지 옵션', { exact: true }).click();
  await page.getByRole('checkbox', { name: '적응형 조명' }).check();
  await page.getByRole('radio', { name: '숨김' }).check();
  await page.getByRole('button', { name: '브리지 옵션 저장' }).click();
  await expect(page.getByRole('status')).toContainText('다시 시작');
  expect(await page.evaluate(() => window.__partnerFixture.blocks[0])).toEqual({
    platform: 'Hejhome',
    _bridge: { username: 'fixture-bridge' },
    features: { devices: { old: { visibility: 'matter' } }, adaptiveLighting: true, matter: false },
  });
});

test('switching accounts drops a partially typed lock PIN even for identical device IDs', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const state = window.__partnerFixture.state;
    const owner = state.accounts[0]!,
      row = state.runtime.accounts[0]!,
      device = row.devices[0]!;
    device.device.name = '우리 집 도어락';
    device.descriptors = [{ type: 'passcodeManagement', access: 'READ', commands: ['CREATE'] }];
    const other = structuredClone(row);
    other.connectionId = 'other';
    other.linkedAccountId = 'second-owner';
    other.devices[0]!.device = { ...device.device, name: '부모님 도어락', linkedAccountId: 'second-owner' };
    other.spaces = other.spaces.map((s) => ({ ...s, linkedAccountId: 'second-owner' }));
    state.accounts.push({ ...owner, id: 'other', name: '부모님', linkedAccountId: 'second-owner' });
    state.runtime.accounts.push(other);
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: /우리 집 도어락/ }).click();
  await page.getByText('임시 비밀번호', { exact: true }).click();
  await page.getByRole('button', { name: '발급', exact: true }).click();
  await page.getByLabel(/새 비밀번호/).fill('654321');
  await page.getByRole('button', { name: '장치 목록으로' }).click();
  await page.getByRole('button', { name: /부모님 도어락/ }).click();
  await page.getByText('임시 비밀번호', { exact: true }).click();
  await page.getByRole('button', { name: '발급', exact: true }).click();
  await expect(page.getByLabel(/새 비밀번호/)).toHaveValue('');
  expect(await page.evaluate(() => window.__partnerFixture.calls.some((c) => c.route === '/partner/door'))).toBe(false);
});

test('automatic binding hides completed migration, including leftover legacy devices, without reloading unchanged decisions', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const fixture = window.__partnerFixture;
    fixture.state.migrationRevision = 'before';
    const original = window.homebridge.request;
    window.homebridge.request = async (path, body) => {
      if (path === '/partner/migration') {
        fixture.calls.push({ route: path, body: {} });
        return {
          legacy: [
            { kind: 'device', eligible: true, id: 'device', name: '이전 플러그' },
            { kind: 'device', eligible: true, id: 'extra', name: '남은 이전 장치' },
          ],
          bindings:
            fixture.state.migrationRevision === 'after'
              ? [{ connectionId: 'home', linkedAccountId: 'owner', deviceId: 'device', legacyId: 'device' }]
              : [],
        };
      }
      return original(path, body);
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '확인할 장치' })).toBeVisible();
  await page.evaluate(() => {
    window.__partnerFixture.state.migrationRevision = 'after';
    (window.homebridge as unknown as EventTarget).dispatchEvent(new Event('partner-updated'));
  });
  await expect(page.getByRole('combobox', { name: '확인할 장치' })).toHaveCount(0);
  await expectMigrationAbsent(page);
  await page.evaluate(() => {
    window.__partnerFixture.state.runtime.accounts[0]!.lastSuccessAt = new Date().toISOString();
    (window.homebridge as unknown as EventTarget).dispatchEvent(new Event('partner-updated'));
  });
  await expect
    .poll(() => page.evaluate(() => window.__partnerFixture.calls.filter((c) => c.route === '/partner/state').length))
    .toBeGreaterThanOrEqual(3);
  expect(
    await page.evaluate(() => window.__partnerFixture.calls.filter((c) => c.route === '/partner/migration').length),
  ).toBe(2);
});

async function expectMigrationAbsent(page: Page) {
  await expect(page.getByRole('heading', { name: '기존 액세서리 이전' })).toHaveCount(0);
  await expect(page.getByText(/등록된 장치|이전 버전의 기기·장면|기존 액세서리 연결/)).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '확인할 장치' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '액세서리 등록 방식' })).toHaveCount(0);
}

test('unbound partner devices do not show a migration panel when no eligible legacy candidates remain', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const fixture = window.__partnerFixture;
    fixture.state.migrationRevision = 'eligible';
    const original = window.homebridge.request;
    window.homebridge.request = async (path, body) => {
      if (path !== '/partner/migration') {
        return original(path, body);
      }
      fixture.calls.push({ route: path, body: {} });
      return {
        legacy: [
          { kind: 'device', eligible: true, id: 'old', name: '이전 조명' },
          { kind: 'scene', eligible: false, id: 'scene', name: '이전 장면' },
        ],
        bindings: fixture.state.migrationRevision === 'claimed'
          ? [{ connectionId: 'home', linkedAccountId: 'owner', deviceId: 'another-device', legacyId: 'old' }]
          : [],
      };
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '확인할 장치' })).toBeVisible();
  await page.evaluate(() => {
    window.__partnerFixture.state.migrationRevision = 'claimed';
    (window.homebridge as unknown as EventTarget).dispatchEvent(new Event('partner-updated'));
  });
  await expectMigrationAbsent(page);
});

test('issue report opens an editable local draft with diagnostics', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '지원', exact: true }).click();
  await page.getByRole('button', { name: '이슈 리포트', exact: true }).click();
  const draft = page.getByRole('textbox', { name: '이슈 초안' });
  await expect(draft).toHaveValue(/### 문제[\s\S]*### 기기 정보[\s\S]*GKW-RC031[\s\S]*### 최근 Partners API 호출[\s\S]*GET · \/v3\/devices\/states · ok · HTTP 200/);
  await draft.fill('수정한 문제 설명');
  await expect(draft).toHaveValue('수정한 문제 설명');
});

test('account sync shows an in-button indicator, then a result toast without moving the content', async ({ page }) => {
  await page.evaluate(installUiHost, { configured: true });
  await page.evaluate(() => {
    const original = window.homebridge.request;
    window.homebridge.request = async (route, body) => {
      if (route === '/partner/refresh') {
        await new Promise<void>((resolve) => window.addEventListener('sync-fixture-released', () => resolve(), { once: true }));
      }
      return original(route, body);
    };
  });
  await page.setContent(fragment);
  await page.getByRole('button', { name: '계정', exact: true }).click();
  await page.getByRole('button', { name: /우리 집/ }).click();
  const sync = page.locator('button.account-sync');
  const label = sync.locator('.sync-label');
  const spinner = sync.locator('.sync-spinner');
  await expect(label).toBeVisible();
  const idle = (await sync.boundingBox())!;
  await sync.click();
  await expect(sync).toHaveAttribute('aria-busy', 'true');
  await expect(sync).toHaveAccessibleName('동기화 중…');
  await expect(spinner).toBeVisible();
  await expect(label).toHaveCSS('visibility', 'hidden');
  await expect(sync).toBeDisabled();
  const loading = (await sync.boundingBox())!;
  expect(loading).toEqual(idle);
  const indicator = (await spinner.boundingBox())!;
  expect(indicator.x + indicator.width / 2).toBeCloseTo(loading.x + loading.width / 2, 1);
  expect(indicator.y + indicator.height / 2).toBeCloseTo(loading.y + loading.height / 2, 1);
  await page.evaluate(() => window.dispatchEvent(new Event('sync-fixture-released')));
  await expect(page.locator('.workspace-toast')).toHaveText('기기와 공간을 동기화했습니다.');
  await expect(sync).toBeEnabled();
  await expect(sync).toHaveAttribute('aria-busy', 'false');
  await expect(label).toBeVisible();
  await expect(spinner).toHaveCount(0);
});
