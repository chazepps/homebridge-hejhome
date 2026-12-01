import { useState } from 'react';
import { controlFieldRules, isPartnerFieldWritable, validateControl } from '../../../src/partner/runtime-validation.js';
import type { CapabilityCommand, CapabilityDescriptor, CapabilityState } from '../../../src/partner/types.js';
import { useT, type Actions, type RuntimeDevice, type Translate } from './model';

const names: Record<string, string> = {
  onOff: '전원',
  brightness: '밝기',
  colorSetting: '조명 색상',
  mode: '모드',
  toggle: '스위치',
  lock: '잠금 상태',
  targetTemperature: '설정 온도',
  fanSpeed: '풍량',
  siren: '사이렌',
  colorTemperature: '색온도',
  startUpOnOff: '전원 복구 동작',
  presenceHoldTime: '재실 유지 시간',
  sensitivity: '민감도',
  autoOffTimer: '자동 꺼짐',
  temperatureSensor: '온도',
  humiditySensor: '습도',
  battery: '배터리',
  onlineStatus: '연결',
  contactSensor: '열림',
  motionSensor: '움직임',
  presenceSensor: '재실',
  leakSensor: '누수',
  smokeSensor: '연기',
  airQualitySensor: '공기질',
  energyMeter: '전력 측정',
  thermostatRunningState: '냉난방 동작',
  filterState: '필터',
  illuminanceSensor: '조도',
  deviceTemperature: '본체 온도',
  passcodeManagement: '임시 비밀번호',
  accessLog: '출입 기록',
  alarmLog: '경보 기록',
  irKey: '리모컨',
  soundVolume: '음량',
  onOffTransition: '점등·소등 시간',
  startUpLight: '조명 시작 상태',
  pressMotion: '누름 동작',
  thresholdAlarmLimit: '경보 기준',
  actuationCount: '동작 횟수',
  carbonMonoxideSensor: '일산화탄소 경보기',
};
const labels: Record<string, string> = {
  on: '전원',
  percent: '백분율',
  hue: '색상',
  saturation: '채도',
  value: '명도',
  current: '모드',
  state: '상태',
  celsius: '온도 (°C)',
  level: '단계',
  numeric: '풍량',
  volume: '음량',
  visual: '시각 경보',
  maxDurationSeconds: '최대 지속 시간 (초)',
  kelvin: '색온도 (K)',
  holdSeconds: '유지 시간 (초)',
  timeoutSeconds: '남은 시간 (초)',
  onSeconds: '켜질 때 (초)',
  offSeconds: '꺼질 때 (초)',
  behavior: '동작',
  mode: '색상 모드',
  brightnessPercent: '밝기 (%)',
  pressPositionPercent: '누름 위치 (%)',
  releasePositionPercent: '복귀 위치 (%)',
  pressAngleDegrees: '누름 각도 (°)',
  forceFactor: '힘 계수',
  overTemperatureCelsius: '고온 (°C)',
  underTemperatureCelsius: '저온 (°C)',
  overHumidityPercent: '고습 (%)',
  underHumidityPercent: '저습 (%)',
  powerWatts: '전력 (W)',
  currentAmperes: '전류 (A)',
  voltageVolts: '전압 (V)',
  detected: '감지',
  present: '재실',
  open: '열림',
  online: '온라인',
  chargeState: '충전 상태',
  testInProgress: '점검 중',
  lifeRemainingPercent: '필터 수명 (%)',
  coPpm: '일산화탄소 (ppm)',
  lux: '조도 (lx)',
  count: '횟수',
};
export function title(type: string, t: Translate) {
  return t(Object.hasOwn(names, type) ? names[type]! : type, type.replace(/([a-z])([A-Z])/g, '$1 $2'));
}
export function capabilityValue(report: CapabilityState | undefined, type: string): unknown {
  return report && Object.entries(report).find(([key]) => key === type)?.[1];
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function at(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, k) => (object(v) ? v[k] : undefined), value);
}
function allowedFields(d: CapabilityDescriptor) {
  const fields = Object.hasOwn(controlFieldRules, d.type) ? Object.keys(controlFieldRules[d.type]!) : [];
  return fields.filter((field) => isPartnerFieldWritable(d, field));
}
function put(target: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split('.');
  let node = target;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) {
      node[k] = value;
    } else {
      const child = node[k];
      node = object(child) ? child : (node[k] = {});
    }
  });
}
function reportFor(d: CapabilityDescriptor, device: RuntimeDevice) {
  return device.reported.find((r) => r.instance === d.instance && capabilityValue(r, d.type) !== undefined);
}
function valueOptions(d: CapabilityDescriptor, path: string) {
  if (controlFieldRules[d.type]?.[path]?.type === 'boolean') {
    return ['true', 'false'];
  }
  if (d.type === 'mode' || (d.type === 'fanSpeed' && path === 'level')) {
    return d.values ?? controlFieldRules[d.type]?.[path]?.values;
  }
  return controlFieldRules[d.type]?.[path]?.values;
}
function fieldName(field: string, t: Translate) {
  const leaf = field.split('.').at(-1) ?? field;
  return t(Object.hasOwn(labels, leaf) ? labels[leaf]! : leaf, leaf.replace(/([a-z])([A-Z])/g, '$1 $2'));
}
function flattened(value: unknown, prefix = ''): Array<[string, string]> {
  if (!object(value)) {
    return value === undefined || value === null ? [] : [[prefix, String(value)]];
  }
  return Object.entries(value).flatMap(([k, v]) => flattened(v, prefix ? prefix + '.' + k : k));
}
function valueLabel(value: string, t: Translate) {
  return value === 'true' ? t('예', 'Yes') : value === 'false' ? t('아니요', 'No') : value;
}
export function Observations({ device }: { device: RuntimeDevice }) {
  const t = useT();
  return (
    <details>
      <summary>{t('보고된 상태', 'Reported state')}</summary>
      {!device.reported.length && <p className="muted">{t('보고된 값이 없습니다.', 'No reported values.')}</p>}
      {device.descriptors.map((d) => {
        const r = reportFor(d, device);
        if (!r) {
          return null;
        }
        return (
          <section key={JSON.stringify([d.type, d.instance])}>
            <h3>
              {title(d.type, t)} {d.instance}
            </h3>
            {r.readStatus === 'UNAVAILABLE' ? (
              <p>{t('확인 불가', 'Unavailable')}</p>
            ) : (
              <dl>
                {flattened(capabilityValue(r, d.type)).map(([field, value]) => (
                  <div className="line" key={field}>
                    <dt>{fieldName(field, t)}</dt>
                    <dd>{valueLabel(value, t)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {(r.receivedAt || r.reportedAt) && (
              <small className="muted">{new Date((r.receivedAt ?? r.reportedAt)!).toLocaleString()}</small>
            )}
          </section>
        );
      })}
    </details>
  );
}
interface Props extends Actions {
  accountId: string;
  device: RuntimeDevice;
}
export function Controls({ accountId, device, busy, write, run }: Props) {
  const t = useT(),
    [draft, setDraft] = useState<Record<string, string>>({});
  const [irr, setIrr] = useState('');
  const available = device.descriptors.filter((d) => d.access === 'READ_WRITE' || d.access === 'WRITE');
  const fieldKey = (d: CapabilityDescriptor, field: string) => JSON.stringify([d.type, d.instance, field]);
  const base = { accountId, deviceId: device.device.id };
  const infraredAc = device.device.connection === 'IR' && available.some((d) => d.type === 'targetTemperature');
  const quick = infraredAc
    ? []
    : available.filter((d) => (d.type === 'onOff' || d.type === 'toggle') && isPartnerFieldWritable(d, 'on'));
  const advanced = available.filter((d) => !quick.includes(d) && allowedFields(d).length > 0);
  const commands = device.descriptors.filter(
    (d) => d.type !== 'passcodeManagement' && d.commands?.some((c) => ['SEND', 'RESET', 'SELF_TEST'].includes(c)),
  );
  if (!quick.length && !advanced.length && !commands.length) {
    return null;
  }
  const send = async () => {
    const entries = advanced.flatMap((d) => {
      const values: Record<string, unknown> = {};
      let any = false;
      for (const field of allowedFields(d)) {
        const v = draft[fieldKey(d, field)];
        if (v === undefined || !v.length) {
          continue;
        }

        put(
          values,
          field,
          field === 'on' || field === 'visual'
            ? v === 'true'
            : controlFieldRules[d.type]?.[field]?.type === 'string'
              ? v
              : Number(v),
        );
        any = true;
      }
      return any ? [{ ...(d.instance !== undefined && { instance: d.instance }), [d.type]: values }] : [];
    });
    if (!entries.length) {
      return;
    }
    if (infraredAc) {
      for (const type of ['onOff', 'mode', 'targetTemperature', 'fanSpeed']) {
        if (entries.some((entry) => type in entry)) {
          continue;
        }
        const desc = available.find((d) => d.type === type);
        if (!desc) {
          continue;
        }
        const report = reportFor(desc, device);
        if (!report || report.readStatus === 'UNAVAILABLE') {
          continue;
        }
        const current = capabilityValue(report, type);
        if (object(current)) {
          entries.push({ [type]: current, ...(desc.instance !== undefined && { instance: desc.instance }) });
        }
      }
    }
    try {
      validateControl(device.device, device.descriptors, entries as CapabilityCommand[]);
    } catch {
      await run(async () => {
        throw Error(
          infraredAc
            ? t('전원·모드·온도·풍량을 모두 입력하세요.', 'Set power, mode, temperature and fan speed.')
            : t('허용 범위와 함께 필요한 설정을 확인하세요.', 'Check the allowed ranges and required field combinations.'),
        );
      });
      return;
    }
    const ok = await write(
      'control',
      { ...base, desired: entries },
      t('요청을 접수했습니다. 다음 보고값에서 반영 여부를 확인하세요.', 'Request accepted. Check the next reported state.'),
    );
    if (ok) {
      setDraft({});
    }
  };
  return (
    <>
      <details>
        <summary>{t('기기 제어', 'Device controls')}</summary>
        {quick.map((d) => {
          const label = [title(d.type, t), d.instance].filter(Boolean).join(' '),
            report = reportFor(d, device);
          const value = report?.readStatus === 'UNAVAILABLE' ? undefined : at(capabilityValue(report, d.type), 'on');
          return (
            <fieldset key={JSON.stringify([d.type, d.instance])}>
              <legend>{label}</legend>
              <div className="choice">
                {[true, false].map((on) => (
                  <button
                    type="button"
                    key={String(on)}
                    aria-pressed={value === on}
                    disabled={busy || !device.available}
                    onClick={() =>
                      void write('control', {
                        ...base,
                        desired: [{ [d.type]: { on }, ...(d.instance !== undefined && { instance: d.instance }) }],
                      })
                    }
                  >
                    {on ? t('켜기', 'Turn on') : t('끄기', 'Turn off')}
                  </button>
                ))}
              </div>
            </fieldset>
          );
        })}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {advanced.map((d) => {
            const fields = allowedFields(d);
            if (!fields.length) {
              return null;
            }
            return (
              <fieldset key={JSON.stringify([d.type, d.instance])}>
                <legend>
                  {title(d.type, t)} {d.instance}
                </legend>
                {fields.map((field) => {
                  const key = fieldKey(d, field),
                    options = valueOptions(d, field),
                    old = at(capabilityValue(reportFor(d, device), d.type), field);
                  const rule = controlFieldRules[d.type]?.[field];
                  const range = d.fieldRanges?.[field] ?? d.range ?? rule;
                  return (
                    <label className="field" key={key}>
                      {fieldName(field, t)}
                      {options ? (
                        <select value={draft[key] ?? ''} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}>
                          <option value="">
                            {old === undefined
                              ? t('선택', 'Choose')
                              : t('현재', 'Current') + ' · ' + valueLabel(String(old), t)}
                          </option>
                          {options.map((o) => (
                            <option value={o} key={o}>
                              {valueLabel(o, t)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={rule?.type === 'string' ? 'text' : 'number'}
                          min={range?.min}
                          max={range?.max}
                          step={d.fieldRanges?.[field]?.step ?? d.range?.step ?? (rule?.type === 'integer' ? 1 : 'any')}
                          placeholder={old === undefined ? '—' : String(old)}
                          value={draft[key] ?? ''}
                          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                        />
                      )}
                    </label>
                  );
                })}
              </fieldset>
            );
          })}
          {advanced.length > 0 && (
            <button className="primary" disabled={busy || !device.available || !Object.values(draft).some(Boolean)}>
              {t('제어 요청', 'Send control')}
            </button>
          )}
        </form>
        {commands.flatMap((d) =>
          (d.commands ?? [])
            .filter((c) => ['SEND', 'SELF_TEST', 'RESET'].includes(c))
            .map((cmd) => {
              const isIr = d.type === 'irKey';
              const text =
                cmd === 'SEND'
                  ? t('리모컨 키 보내기', 'Send remote key')
                  : cmd === 'RESET'
                    ? t('필터 수명 초기화', 'Reset filter life')
                    : t('자가 점검 (경보음 발생)', 'Self-test (sounds alarm)');
              return (
                <form
                  key={JSON.stringify([d.type, d.instance, cmd])}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void write(
                      'command',
                      {
                        ...base,
                        command: {
                          capability: d.type,
                          command: cmd,
                          ...(d.instance !== undefined && { instance: d.instance }),
                          ...(isIr && { arguments: { key: irr } }),
                        },
                      },
                      t('명령을 접수했습니다.', 'Command accepted.'),
                    );
                  }}
                >
                  {isIr && (
                    <label className="field">
                      {t('리모컨 키', 'Remote key')}
                      <select value={irr} required onChange={(e) => setIrr(e.target.value)}>
                        <option value="">{t('선택', 'Choose')}</option>
                        {d.values?.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button className="secondary" disabled={busy || !device.available || (isIr && !d.values?.includes(irr))}>
                    {text}
                  </button>
                </form>
              );
            }),
        )}
      </details>
    </>
  );
}
