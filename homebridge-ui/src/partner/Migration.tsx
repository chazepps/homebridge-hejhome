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
  }, [version, data.revision]);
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
  const unbound = data.accounts.flatMap((a) =>
    (runtimeFor(data, a)?.devices ?? [])
      .filter(
        (d) =>
          !plan.bindings.some(
            (b) => b.connectionId === a.id && b.linkedAccountId === a.linkedAccountId && b.deviceId === d.device.id,
          ),
      )
      .map((d) => ({ a, d, key: identity(a.id, d.device.id) })),
  );
  const selected = unbound.find((e) => e.key === target);
  const legacy = plan.legacy.filter((x) => x.eligible && !plan.bindings.some((b) => b.legacyId === x.id));
  return (
    <section>
      <h2>{t('기존 액세서리 이전', 'Migrate existing accessories')}</h2>
      <p>
        {t(
          '같은 실물 기기로 확인한 항목만 연결하세요. 새로 등록하면 기존 자동화와 별개의 액세서리가 됩니다.',
          'Link only a verified physical match. Registering as new creates a separate accessory for automations.',
        )}
      </p>
      <details>
        <summary>
          {t('이전 버전의 기기·장면', 'Previous devices and scenes')} ({plan.legacy.length})
        </summary>
        {plan.legacy.map((l) => (
          <div className="line" key={l.kind + l.id}>
            <span>
              {l.name} <small>{l.modelName ?? l.deviceType ?? l.kind}</small>
            </span>
            <code>{l.id}</code>
          </div>
        ))}
      </details>
      {unbound.length > 0 && (
        <label className="field">
          {t('새 계정의 장치', 'Device in connected account')}
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setChoice('');
              setConfirm(false);
            }}
          >
            <option value="">{t('장치 선택', 'Choose device')}</option>
            {unbound.map(({ key, a, d }) => (
              <option key={key} value={key}>
                {a.name} · {d.device.name} ({d.device.id})
              </option>
            ))}
          </select>
        </label>
      )}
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
                  {l.name} ({l.id})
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
            disabled={!confirm || !choice || busy}
            onClick={() =>
              void write('migrate', {
                connectionId: selected.a.id,
                deviceId: selected.d.device.id,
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
