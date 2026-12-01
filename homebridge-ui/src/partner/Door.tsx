import { useRef, useState } from 'react';
import type { AccessLog, AlarmLog, DayOfWeek, PasscodeSchedule, TemporaryPasscode } from '../../../src/partner/types.js';
import { request, useT, type Actions, type RuntimeDevice } from './model';

const days: DayOfWeek[] = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
function localDate(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
type Operation = (operation: string, query?: object, body?: object, passcodeId?: string) => Promise<unknown>;

function PasscodeForm({
  existing,
  busy,
  save,
  cancel,
}: {
  existing?: TemporaryPasscode | undefined;
  busy: boolean;
  save: (body: object) => Promise<boolean>;
  cancel: () => void;
}) {
  const t = useT(),
    [name, setName] = useState(existing?.name ?? ''),
    [pin, setPin] = useState(''),
    [type, setType] = useState(existing?.type ?? 'ONE_TIME');
  const [start, setStart] = useState(existing?.startDateTime ? localDate(new Date(existing.startDateTime)) : '');
  const [end, setEnd] = useState(existing?.endDateTime ? localDate(new Date(existing.endDateTime)) : '');
  const [schedule, setSchedule] = useState<PasscodeSchedule[]>(existing?.schedules ?? []);
  const setSlot = (index: number, next: PasscodeSchedule) =>
    setSchedule((old) => old.map((slot, i) => (i === index ? next : slot)));
  return (
    <form
      className="formcard"
      onSubmit={(e) => {
        e.preventDefault();
        const body = {
          name: name.trim(),
          passcode: pin,
          type,
          ...(start && { startDateTime: new Date(start).toISOString() }),
          ...(end && { endDateTime: new Date(end).toISOString() }),
          ...(schedule.length && { schedules: schedule }),
        };
        // Loss of a write acknowledgement does not make a passcode request safe to repeat.
        setPin('');
        void save(body).then((ok) => {
          if (ok) {
            cancel();
          }
        });
      }}
    >
      <h3>{existing ? t('임시 비밀번호 재설정', 'Replace passcode') : t('임시 비밀번호 발급', 'Create passcode')}</h3>
      {existing && (
        <p className="warning">
          {t(
            '재설정하면 기존 설정 전체를 교체하고 동결된 비밀번호가 다시 활성화됩니다. 사용 기간과 요일을 확인하세요.',
            'Replacing a passcode replaces all its settings and reactivates a frozen passcode. Check the dates, days and time windows.',
          )}
        </p>
      )}
      <label className="field">
        {t('이름', 'Name')}
        <input required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        {t('새 비밀번호 (숫자 6자리)', 'New passcode (6 digits)')}
        <input
          autoComplete="new-password"
          disabled={busy}
          type="password"
          inputMode="numeric"
          required
          pattern="[0-9]{6}"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
      </label>
      <label className="field">
        {t('사용 횟수', 'Use')}
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="ONE_TIME">{t('한 번', 'One time')}</option>
          <option value="MULTIPLE">{t('여러 번', 'Multiple')}</option>
        </select>
      </label>
      <label className="field">
        {t('시작 시각 (선택)', 'Start (optional)')}
        <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <label className="field">
        {t('종료 시각 (선택)', 'End (optional)')}
        <input type="datetime-local" min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} />
      </label>
      {schedule.map((s, i) => (
        <fieldset key={i}>
          <legend>
            {t('허용 시간대', 'Allowed schedule')} {i + 1}
          </legend>
          <div className="days">
            {days.map((day, j) => (
              <label key={day}>
                <input
                  type="checkbox"
                  checked={s.days?.includes(day) ?? false}
                  onChange={(e) =>
                    setSlot(i, {
                      ...s,
                      days: e.target.checked ? [...(s.days ?? []), day] : (s.days ?? []).filter((v) => v !== day),
                    })
                  }
                />
                {t(['월', '화', '수', '목', '금', '토', '일'][j]!, day.slice(0, 3))}
              </label>
            ))}
          </div>
          <label className="field">
            {t('시작', 'From')}
            <input
              type="time"
              required
              value={s.startTime ?? ''}
              onChange={(e) => setSlot(i, { ...s, startTime: e.target.value })}
            />
          </label>
          <label className="field">
            {t('종료', 'Until')}
            <input
              type="time"
              required
              value={s.endTime ?? ''}
              onChange={(e) => setSlot(i, { ...s, endTime: e.target.value })}
            />
          </label>
          <button className="plain" type="button" onClick={() => setSchedule(schedule.filter((_, k) => k !== i))}>
            {t('시간대 삭제', 'Remove schedule')}
          </button>
        </fieldset>
      ))}
      <button type="button" className="secondary" onClick={() => setSchedule([...schedule, { days: [] }])}>
        {t('사용 시간대 추가', 'Add schedule')}
      </button>
      <div className="actions">
        <button
          className="primary"
          disabled={busy || pin.length !== 6 || !name.trim() || schedule.some((s) => !s.days?.length)}
        >
          {t('확인 후 요청', 'Submit')}
        </button>
        <button className="plain" type="button" disabled={busy} onClick={cancel}>
          {t('취소', 'Cancel')}
        </button>
      </div>
    </form>
  );
}
export function Door({
  device,
  accountId,
  revision,
  run,
  busy,
}: { device: RuntimeDevice; accountId: string; revision: string } & Actions) {
  const t = useT(),
    [logs, setLogs] = useState<Array<AccessLog | AlarmLog> | null>(null),
    [codes, setCodes] = useState<TemporaryPasscode[] | null>(null);
  const [start, setStart] = useState(() => localDate(new Date(Date.now() - 86400000))),
    [end, setEnd] = useState(() => localDate(new Date()));
  const [logType, setLogType] = useState(
    device.descriptors.some((d) => d.type === 'accessLog') ? 'listAccessLogs' : 'listAlarmLogs',
  );
  const [allAlarms, setAllAlarms] = useState(false),
    [expired, setExpired] = useState(false);
  const [form, setForm] = useState<TemporaryPasscode | 'new' | null>(null),
    [confirm, setConfirm] = useState<{ operation: string; label: string; id: string } | null>(null);
  const has = (type: string) => device.descriptors.some((d) => d.type === type);
  const passcodeStatus: Record<string, string> = {
    CREATING: t('도어락에 반영 중', 'Applying to lock'),
    ACTIVE: t('사용 가능', 'Active'),
    FROZEN: t('동결됨', 'Frozen'),
    PENDING_DELETE: t('삭제 반영 중 · 아직 사용할 수 있습니다', 'Deletion pending · may still unlock'),
    DELETED: t('삭제됨', 'Deleted'),
    FAILED: t('도어락 반영 실패', 'Failed to apply'),
  };
  const methods = device.descriptors.find((d) => d.type === 'passcodeManagement')?.commands ?? [];
  const op: Operation = (operation, query, body, passcodeId) =>
    request('door', { accountId, revision, deviceId: device.device.id, operation, query, body, passcodeId });
  const sensitivePanel = useRef<HTMLDetailsElement>(null);
  const codesEpoch = useRef(0);
  const logsEpoch = useRef(0);
  const clearLogs = () => {
    logsEpoch.current++;
    setLogs(null);
  };
  const reload = async () => {
    const generation = ++codesEpoch.current;
    setConfirm(null);
    const rows = (await op('listPasscodes', { includeExpired: expired })) as TemporaryPasscode[];
    if (!sensitivePanel.current?.open || generation !== codesEpoch.current) {
      return;
    }
    setCodes(
      rows.map((c) => ({
        id: c.id,
        status: c.status,
        ...(c.name && { name: c.name }),
        ...(c.type && { type: c.type }),
        ...(c.startDateTime && { startDateTime: c.startDateTime }),
        ...(c.endDateTime && { endDateTime: c.endDateTime }),
        ...(c.schedules && {
          schedules: c.schedules.map((s) => ({
            ...(s.days && { days: s.days }),
            ...(s.startTime && { startTime: s.startTime }),
            ...(s.endTime && { endTime: s.endTime }),
          })),
        }),
      })),
    );
  };
  if (!has('accessLog') && !has('alarmLog') && !has('passcodeManagement')) {
    return null;
  }
  return (
    <>
      {(has('accessLog') || has('alarmLog')) && (
        <details
          onToggle={(e) => {
            if (!e.currentTarget.open) {
              clearLogs();
            }
          }}
        >
          <summary>{t('출입·경보 기록', 'Access and alarm history')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const from = new Date(start),
                  to = new Date(end),
                  all = logType === 'listAlarmLogs' && allAlarms;
                if (
                  !all &&
                  (to <= from ||
                    to.getTime() - from.getTime() > 14 * 86400000 ||
                    from.getTime() < Date.now() - 30 * 86400000 - 60000)
                ) {
                  throw Error(
                    t('최근 30일 안의 기간을 최대 14일로 선택하세요.', 'Choose up to 14 days within the last 30 days.'),
                  );
                }
                const generation = ++logsEpoch.current;
                const rows = (await op(
                  logType,
                  all ? undefined : { startDateTime: from.toISOString(), endDateTime: to.toISOString() },
                )) as Array<AccessLog | AlarmLog>;
                if (generation === logsEpoch.current) {
                  setLogs(rows);
                }
              });
            }}
          >
            <label className="field">
              {t('기록 종류', 'History type')}
              <select
                value={logType}
                onChange={(e) => {
                  setLogType(e.target.value);
                  clearLogs();
                }}
              >
                {has('accessLog') && <option value="listAccessLogs">{t('출입 기록', 'Access history')}</option>}
                {has('alarmLog') && <option value="listAlarmLogs">{t('경보 기록', 'Alarm history')}</option>}
              </select>
            </label>
            {logType === 'listAlarmLogs' && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={allAlarms}
                  onChange={(e) => {
                    clearLogs();
                    setAllAlarms(e.target.checked);
                  }}
                />
                {t('기간 지정 없이 조회', 'Any period')}
              </label>
            )}
            {!(logType === 'listAlarmLogs' && allAlarms) && (
              <>
                <label className="field">
                  {t('시작', 'From')}
                  <input
                    type="datetime-local"
                    required
                    value={start}
                    onChange={(e) => {
                      clearLogs();
                      setStart(e.target.value);
                    }}
                  />
                </label>
                <label className="field">
                  {t('종료', 'Until')}
                  <input
                    required
                    type="datetime-local"
                    min={start}
                    value={end}
                    onChange={(e) => {
                      clearLogs();
                      setEnd(e.target.value);
                    }}
                  />
                </label>
              </>
            )}
            <button className="secondary" disabled={busy}>
              {t('기록 조회', 'Load history')}
            </button>
          </form>
          {logs?.length === 0 && <p>{t('기록이 없습니다.', 'No records.')}</p>}
          {logs?.map((l, i) => (
            <div className="line" key={i}>
              <time>{new Date(l.occurredAt).toLocaleString(t('ko-KR', 'en'))}</time>
              <span>{'method' in l ? l.method : 'types' in l ? l.types?.join(', ') : '—'}</span>
            </div>
          ))}
        </details>
      )}
      {has('passcodeManagement') && (
        <details
          ref={sensitivePanel}
          onToggle={(e) => {
            if (!e.currentTarget.open) {
              codesEpoch.current++;
              setCodes(null);
              setForm(null);
              setConfirm(null);
            }
          }}
        >
          <summary>{t('임시 비밀번호', 'Temporary passcodes')}</summary>
          <label className="check">
            <input
              type="checkbox"
              checked={expired}
              onChange={(e) => {
                codesEpoch.current++;
                setCodes(null);
                setConfirm(null);
                setForm(null);
                setExpired(e.target.checked);
              }}
            />
            {t('만료 항목 포함', 'Include expired')}
          </label>
          <div className="actions">
            <button className="secondary" disabled={busy} onClick={() => void run(reload)}>
              {t('목록 조회', 'Load passcodes')}
            </button>
            {methods.includes('CREATE') && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setConfirm(null);
                  setForm('new');
                }}
              >
                {t('발급', 'Create passcode')}
              </button>
            )}
          </div>
          {codes?.length === 0 && <p>{t('비밀번호가 없습니다.', 'No passcodes.')}</p>}
          {codes?.map((c) => (
            <section key={c.id}>
              <h3>{c.name || c.id}</h3>
              <p className="muted">
                {Object.hasOwn(passcodeStatus, c.status) ? passcodeStatus[c.status] : c.status}{' '}
                {c.type === 'ONE_TIME' ? t('한 번', 'One time') : c.type === 'MULTIPLE' ? t('여러 번', 'Multiple') : c.type}
              </p>
              <div className="actions">
                {methods.includes('UPDATE') && (
                  <button
                    className="plain"
                    disabled={busy}
                    onClick={() => {
                      setConfirm(null);
                      setForm(c);
                    }}
                  >
                    {t('재설정', 'Replace')}
                  </button>
                )}
                {(
                  [
                    ['FREEZE', 'freezePasscode', t('동결', 'Freeze')],
                    ['UNFREEZE', 'unfreezePasscode', t('동결 해제', 'Unfreeze')],
                    ['DELETE', 'deletePasscode', t('삭제', 'Delete')],
                  ] as const
                )
                  .filter(
                    ([cmd]) =>
                      methods.includes(cmd) &&
                      (cmd !== 'FREEZE' || c.status === 'ACTIVE') &&
                      (cmd !== 'UNFREEZE' || c.status === 'FROZEN'),
                  )
                  .map(([cmd, operation, label]) => (
                    <button
                      key={cmd}
                      className="plain"
                      disabled={busy}
                      onClick={() => {
                        setForm(null);
                        setConfirm({ id: c.id, operation, label });
                      }}
                    >
                      {label}
                    </button>
                  ))}
              </div>
              {confirm?.id === c.id && (
                <div className="actions">
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const generation = codesEpoch.current;
                        setConfirm(null);
                        await op(confirm.operation, undefined, undefined, c.id);
                        if (generation === codesEpoch.current && sensitivePanel.current?.open) {
                          await reload();
                        }
                      })
                    }
                  >
                    {t('확인', 'Confirm')} · {confirm.label} · {c.name || c.id}
                  </button>
                  <button className="plain" onClick={() => setConfirm(null)}>
                    {t('취소', 'Cancel')}
                  </button>
                </div>
              )}
            </section>
          ))}
          {form && (
            <PasscodeForm
              key={form === 'new' ? 'new' : form.id}
              existing={form === 'new' ? undefined : form}
              cancel={() => setForm(null)}
              busy={busy}
              save={async (body) => {
                const generation = codesEpoch.current;
                const ok = await run(
                  async () => {
                    await op(
                      form === 'new' ? 'createPasscode' : 'updatePasscode',
                      undefined,
                      body,
                      form === 'new' ? undefined : form.id,
                    );
                  },
                  t(
                    '요청을 접수했습니다. 목록에서 반영 상태를 확인하세요.',
                    'Request accepted. Check the passcode list for confirmation.',
                  ),
                );
                if (ok && generation === codesEpoch.current && sensitivePanel.current?.open) {
                  await run(reload);
                }
                return ok;
              }}
            />
          )}
        </details>
      )}
    </>
  );
}
