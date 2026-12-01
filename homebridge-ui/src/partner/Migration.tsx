import { useEffect, useState } from 'react';
import { errorText, identity, request, runtimeFor, useT, type Actions, type Snapshot } from './model';
import type { LegacyItem, MigrationBinding } from '../../../src/partner/migration.js';

export function Migration({ data, write, busy }: { data: Snapshot } & Actions) {
  const t = useT(),
    [plan, setPlan] = useState<{ legacy: LegacyItem[]; bindings: MigrationBinding[] } | null>(null),
    [error, setError] = useState('');
  const [version, setVersion] = useState(0),
    [target, setTarget] = useState(''),
    [choice, setChoice] = useState(''),
    [confirm, setConfirm] = useState(false);
  useEffect(() => {
    let active = true;
    void request<NonNullable<typeof plan>>('migration').then(
      (result) => {
        if (active) {
          setError('');
          setPlan(result);
        }
      },
      (e) => {
        if (active) {
          setError(errorText(e));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [version, data.revision, data.migrationRevision]);
  if (error) {
    return (
      <p role="alert">
        {error}{' '}
        <button className="plain" onClick={() => setVersion((v) => v + 1)}>
          {t('다시 조회', 'Retry')}
        </button>
      </p>
    );
  }
  if (!plan?.legacy.length) {
    return null;
  }
  const legacy = plan.legacy.filter((item) =>
    item.kind === 'device' && item.eligible && !plan.bindings.some((binding) => binding.legacyId === item.id),
  );
  const unbound = data.accounts.flatMap((account) => {
    const runtime = runtimeFor(data, account);
    if (!account.enabled || runtime?.status !== 'ready' || !runtime.inventoryComplete) {
      return [];
    }
    return runtime.devices
      .filter(({ device, descriptors }) => descriptors.length > 0 && !plan.bindings.some(
        (binding) => binding.connectionId === account.id && binding.linkedAccountId === account.linkedAccountId
          && binding.deviceId === device.id,
      ))
      .map(({ device }) => ({ account, device, key: identity(account.id, device.id) }));
  });
  if (!legacy.length || !unbound.length) {
    return null;
  }
  const selected = unbound.find((item) => item.key === target);
  return (
    <section>
      <h2>{t('기존 액세서리 이전', 'Migrate existing accessories')}</h2>
      <label className="field">
        {t('확인할 장치', 'Devices to review')}
        <select
          value={selected?.key ?? ''}
          onChange={(e) => {
            setTarget(e.target.value);
            setChoice('');
            setConfirm(false);
          }}
        >
          <option value="">{t('장치 선택', 'Choose device')}</option>
          {unbound.map(({ key, account, device }) => (
            <option key={key} value={key}>
              {account.name} · {device.name}
              {unbound.some((item) => item.key !== key && item.account.name === account.name && item.device.name === device.name)
                && ` (${device.id})`}
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <>
          <label className="field">
            {t('액세서리 등록 방식', 'Register accessory')}
            <select
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value);
                setConfirm(false);
              }}
            >
              <option value="">{t('선택', 'Choose')}</option>
              <option value="new">{t('새 액세서리로 등록', 'Register as new')}</option>
              {legacy.map((l) => (
                <option key={l.id} value={'legacy:' + l.id}>
                  {l.name}{legacy.some((item) => item.id !== l.id && item.name === l.name) && ` (${l.id})`}
                </option>
              ))}
            </select>
          </label>
          {choice && (
            <label className="check">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
              {t(
                '장치와 등록 방식을 확인했습니다. 등록 후 변경할 수 없습니다.',
                'I verified the device and registration. This choice is permanent.',
              )}
            </label>
          )}
          <button
            className="primary"
            disabled={!confirm || !choice || busy || (choice !== 'new' && !legacy.some((l) => 'legacy:' + l.id === choice))}
            onClick={() =>
              void write('migrate', {
                connectionId: selected.account.id,
                deviceId: selected.device.id,
                legacyId: choice === 'new' ? null : choice.slice(7),
              }).then((ok) => {
                if (ok) {
                  setTarget('');
                  setConfirm(false);
                  setVersion((v) => v + 1);
                }
              })
            }
          >
            {t('등록', 'Register')}
          </button>
        </>
      )}
    </section>
  );
}
