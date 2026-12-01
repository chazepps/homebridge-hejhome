import { useState } from 'react';
import { identity, useT, type Actions, type Snapshot, type RuntimeDevice } from './model';

export function Estimates({
  item,
  accountId,
  data,
  write,
  busy,
}: Actions & { item: RuntimeDevice; accountId: string; data: Snapshot }) {
  const t = useT(),
    pref = data.preferences[identity(accountId, item.device.id)];
  const [active, setActive] = useState((pref?.powerSpec ?? item.effectivePowerSpec)?.activeWatts?.toString() ?? ''),
    [standby, setStandby] = useState((pref?.powerSpec ?? item.effectivePowerSpec)?.standbyWatts?.toString() ?? '');
  if (
    item.device.connection === 'IR' ||
    item.descriptors.filter((d) => d.type === 'onOff').length !== 1 ||
    item.descriptors.some((d) => d.type === 'energyMeter')
  ) {
    return null;
  }
  return (
    <details>
      <summary>{t('사용량 추정', 'Estimated energy use')}</summary>
      {item.estimatedEnergyMWh !== undefined && (
        <p>
          {t('추정 누적 사용량', 'Estimated energy')} · {item.estimatedEnergyMWh / 1_000_000} kWh
        </p>
      )}
      {item.estimatedPowerMilliwatts !== undefined && (
        <p>
          {t('추정 전력', 'Estimated power')} · {item.estimatedPowerMilliwatts / 1000} W
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const spec = {
            ...(active !== '' && { activeWatts: Number(active) }),
            ...(standby !== '' && { standbyWatts: Number(standby) }),
          };
          void write('preference', {
            ...pref,
            accountId,
            deviceId: item.device.id,
            visibility: pref?.visibility ?? 'both',
            powerSpec: active || standby ? spec : null,
          });
        }}
      >
        <p className="muted">
          {t(
            '기기가 켜져 있던 시간과 입력한 소비전력으로 추정합니다.',
            'Estimates use observed operating time and the power ratings you enter.',
          )}
        </p>
        <label className="field">
          {t('소비전력 (W)', 'Active power (W)')}
          <input type="number" step="any" min="0" max="1000000" value={active} onChange={(e) => setActive(e.target.value)} />
        </label>
        <label className="field">
          {t('대기전력 (W)', 'Standby power (W)')}
          <input
            type="number"
            step="any"
            min="0"
            max="1000000"
            value={standby}
            onChange={(e) => setStandby(e.target.value)}
          />
        </label>
        <button className="secondary" disabled={busy}>
          {t('추정 설정 저장', 'Save estimate settings')}
        </button>
      </form>
    </details>
  );
}
