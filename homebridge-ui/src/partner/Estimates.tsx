import { NumericInput, parseNumericValue } from './NumericInput';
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
  const activeWatts = parseNumericValue(active, { decimal: true });
  const standbyWatts = parseNumericValue(standby, { decimal: true });
  const valid = (active === '' || (activeWatts !== undefined && activeWatts <= 1_000_000))
    && (standby === '' || (standbyWatts !== undefined && standbyWatts <= 1_000_000));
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
          if (busy || !valid) {
            return;
          }
          const spec = {
            ...(activeWatts !== undefined && { activeWatts }),
            ...(standbyWatts !== undefined && { standbyWatts }),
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
          <NumericInput decimal value={active} onValueChange={setActive} />
        </label>
        <label className="field">
          {t('대기전력 (W)', 'Standby power (W)')}
          <NumericInput decimal value={standby} onValueChange={setStandby} />
        </label>
        <div className="form-actions">
          <button className="secondary" disabled={busy || !valid}>
            {t('추정 설정 저장', 'Save estimate settings')}
          </button>
        </div>
      </form>
    </details>
  );
}
