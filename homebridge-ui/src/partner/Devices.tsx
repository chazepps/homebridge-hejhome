import { useEffect, useRef, useState } from 'react';
import { MagnifyingGlassIcon, ChevronRightIcon } from '@radix-ui/react-icons';
import { BackButton } from './BackButton';
import { Controls, Observations, title } from './Controls';
import { Door } from './Door';
import { Estimates } from './Estimates';
import { identity, restoreNavigationFocus, runtimeFor, useT, type Actions, type Snapshot, type Role, type Visibility } from './model';

import {
  DeviceIcon,
  Stamp,
  connection,
  hasMeter,
  locations,
  observation,
  readings,
  reportTime,
  type Entry,
} from './DevicePresentation';
interface Props extends Actions {
  data: Snapshot;
  openAccounts: () => void;
  initialDevice?: string | undefined;
}
function Display({ entry, data, write, busy }: { entry: Entry } & Props) {
  const t = useT(),
    { account, item } = entry,
    pref = data.preferences[identity(account.id, item.device.id)];
  const [visibility, setVisibility] = useState<Visibility>(pref?.visibility ?? 'both'),
    [role, setRole] = useState<Role>(pref?.role ?? ''),
    [name, setName] = useState(pref?.name ?? '');
  return (
    <details>
      <summary>{t('홈 앱에 표시', 'Home app appearance')}</summary>
      <form
        className="formcard"
        onSubmit={(e) => {
          e.preventDefault();
          void write(
            'preference',
            {
              revision: data.revision,
              accountId: account.id,
              deviceId: item.device.id,
              visibility,
              ...(role && { role }),
              ...(name.trim() && { name: name.trim() }),
            },
            t('표시 설정을 저장했습니다.', 'Display settings saved.'),
          );
        }}
      >
        <label className="field">
          {t('표시 이름', 'Display name')}
          <input value={name} placeholder={item.device.name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field dp-control-row">
          <span>{t('연결 방식', 'Bridge visibility')}</span>
          <select value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
            <option value="both">{t('모두', 'Both')}</option>
            <option value="hap">HomeKit</option>
            <option value="matter">Matter</option>
            <option value="hidden">{t('숨김', 'Hidden')}</option>
          </select>
        </label>
        {item.descriptors.some((d) => d.type === 'onOff') && (
          <label className="field dp-control-row">
            <span>{t('표시 유형', 'Display as')}</span>
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="">{t('자동', 'Automatic')}</option>
              <option value="switch">{t('스위치', 'Switch')}</option>
              <option value="outlet">{t('콘센트', 'Outlet')}</option>
              <option value="light">{t('조명', 'Light')}</option>
            </select>
          </label>
        )}
        <div className="form-actions">
          <button className="secondary" disabled={busy}>
            {t('표시 설정 저장', 'Save appearance')}
          </button>
        </div>
      </form>
    </details>
  );
}

export function Devices(props: Props) {
  const { data } = props,
    t = useT();
  const [location, setLocation] = useState(''),
    [room, setRoom] = useState(''),
    [query, setQuery] = useState(''),
    [meter, setMeter] = useState(false),
    [detail, setDetail] = useState(props.initialDevice ?? '');
  const heading = useRef<HTMLHeadingElement>(null);
  const entries = data.accounts.flatMap((account) => {
    const runtime = runtimeFor(data, account);
    return runtime ? runtime.devices.map((item) => ({ account, runtime, item })) : [];
  });
  const places = data.accounts.flatMap((account) => {
    const runtime = runtimeFor(data, account);
    if (!runtime) {
      return [];
    }
    return runtime.spaces
      .filter((s) => s.type === 'HOME')
      .map((s) => ({
        id: identity(account.id, s.id),
        accountId: account.id,
        space: s,
        label: s.name + ' · ' + account.name,
      }));
  });
  const place = places.find((p) => p.id === location);
  const source = entries.filter(
    (e) => !place || (e.account.id === place.accountId && e.item.spaceIds.includes(place.space.id)),
  );
  const groupsFor = (entry: Entry) => locations(entry, t).filter((g) => !place || g.homeKey === place.id);
  const roomChoices = new Map<string, string>();
  for (const entry of source) {
    for (const g of groupsFor(entry)) {
      if (g.roomKey) {
        roomChoices.set(g.roomKey, place ? g.room : [entry.account.name, g.home, g.room].join(' · '));
      }
    }
  }
  const rooms = [...roomChoices.entries()];
  const activeRoom = roomChoices.has(room) ? room : '';
  const cardKey = (e: Entry) => identity(e.account.id, e.item.device.id);
  const selected = entries.find((e) => cardKey(e) === detail);
  const name = (e: Entry) => data.preferences[cardKey(e)]?.name ?? e.item.device.name;
  const origin = useRef<string>('');
  const byRoom = new Map<string, { room: string; sub: string; entries: Entry[] }>();
  const visibleIds = new Set<string>();
  for (const e of source) {
    if (meter && !hasMeter(e.item)) {
      continue;
    }
    for (const g of groupsFor(e)) {
      if (activeRoom && g.roomKey !== activeRoom) {
        continue;
      }
      const haystack = [
        name(e),
        e.item.device.name,
        g.home,
        g.room,
        e.account.name,
        ...e.item.descriptors.map((d) => title(d.type, t)),
      ]
        .join(' ')
        .toLocaleLowerCase();
      if (!haystack.includes(query.trim().toLocaleLowerCase())) {
        continue;
      }
      const group = byRoom.get(g.key) ?? {
        room: g.roomKey ? g.room : g.home,
        sub: g.roomKey && !place ? g.home : '',
        entries: [],
      };
      group.entries.push(e);
      byRoom.set(g.key, group);
      visibleIds.add(cardKey(e));
    }
  }
  useEffect(() => {
    if (detail) {
      heading.current?.focus();
    }
  }, [detail]);
  if (selected) {
    const { item, runtime, account } = selected,
      meters = readings(item),
      canAct = account.enabled && runtime.status === 'ready' && item.available;
    const status = connection(selected, t), summary = observation(item, t);
    return (
      <article className="devices dp-detail" key={JSON.stringify([account.id, account.linkedAccountId, item.device.id])}>
        <div className="detail-navigation">
          <BackButton
            label={t('장치 목록으로', 'Back to devices')}
            onBack={() => {
              setDetail('');
              restoreNavigationFocus(() =>
                (
                  document.getElementById(origin.current) ?? document.querySelector<HTMLElement>('.dp-heading h1')
                )?.focus(),
              );
            }}
          />
        </div>
        <header className="dp-detailhead">

          <DeviceIcon item={item} active={status.current && summary.active} />
          <div>
            <h1 tabIndex={-1} ref={heading}>
              {name(selected)}
            </h1>
            <p>{[...new Set([account.name, ...locations(selected, t).map((g) => g.roomKey ? g.home + ' · ' + g.room : g.home)])].join(' · ')}</p>
            <div className="dp-summary">
              {summary.text && <strong>{summary.text}</strong>}
              <span className={status.current ? 'muted' : 'warning'}>{status.text}</span>
            </div>
          </div>
        </header>
        {!canAct && (
          <p className="warning">
            {runtime.status === 'error' || !account.enabled
              ? t(
                '계정 연결을 확인하세요. 마지막 보고값을 표시합니다.',
                'Check the account connection. Showing last reported values.',
              )
              : t(
                '현재 제어할 수 없습니다. 마지막 보고값을 표시합니다.',
                'Controls are unavailable. Showing last reported values.',
              )}
          </p>
        )}
        {canAct && <Controls {...props} accountId={account.id} device={item} />}
        {meters.map(({ instance, meter: measure, report, previous }) => (
          <section className="dp-meterblock" key={instance ?? ''}>
            <h2>
              {t('전력 측정', 'Meter readings')}
              {instance === undefined ? '' : ' · ' + instance}
            </h2>
            <dl>
              {(
                [
                  ['powerWatts', 'W', t('전력', 'Power')],
                  ['currentAmperes', 'A', t('전류', 'Current')],
                  ['voltageVolts', 'V', t('전압', 'Voltage')],
                ] as const
              ).map(([k, u, l]) => (
                <div key={k}>
                  <dt>{l}</dt>
                  <dd>{measure?.[k] === undefined ? t('미보고', 'Not reported') : measure[k] + ' ' + u}</dd>
                  <Stamp value={reportTime(report, k)} t={t} />
                  {measure?.[k] === undefined && previous?.energyMeter?.[k] !== undefined && (
                    <small className="dp-previous">
                      {t('이전 보고', 'Previous report')} {previous.energyMeter[k]} {u}{' '}
                      <Stamp value={reportTime(previous, k)} t={t} />
                    </small>
                  )}
                </div>
              ))}
            </dl>
          </section>
        ))}
        <div className="dp-detail-options surface-panel">
          {canAct && <Door {...props} revision={data.revision} accountId={account.id} device={item} />}
          <Display {...props} entry={selected} key={cardKey(selected)} />
          <Estimates {...props} item={item} accountId={account.id} />
          <Observations device={item} />
        </div>
      </article>
    );
  }
  return (
    <div className="devices">
      <header className="pagehead dp-heading">
        <div className="pagehead-title">
          <h1 tabIndex={-1}>{t('장치', 'Devices')}</h1>
          <span className="dp-count">
            {visibleIds.size}
            {t('개 장치', ' devices')}
          </span>
        </div>
      </header>
      {!data.accounts.length ? (
        <div className="dp-empty">
          <p>{t('첫 계정을 연결하면 기기가 여기에 표시됩니다.', 'Connect your first account to see its devices.')}</p>
          <button className="primary" onClick={props.openAccounts}>
            {t('계정 연결', 'Connect account')}
          </button>
        </div>
      ) : (
        <>
          <div className="dp-tools">
            {places.length > 1 && <details className="dp-picker">
              <summary>{place?.space.name ?? t('모든 집', 'All homes')} ⌄</summary>
              <div className="dp-picker-menu">
                {[{ id: '', label: t('모든 집', 'All homes') }, ...places].map((p) => (
                  <button
                    key={p.id}
                    aria-pressed={p.id === (place?.id ?? '')}
                    onClick={(e) => {
                      setLocation(p.id);
                      setRoom('');
                      const details = e.currentTarget.closest('details');
                      if (details) {
                        details.open = false;
                        details.querySelector('summary')?.focus();
                      }
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </details>}
            <label className="dp-search">
              <MagnifyingGlassIcon />
              <input
                type="search"
                aria-label={t('장치 검색', 'Search devices')}
                placeholder={t('이름·종류·방 검색', 'Search name, type or room')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {(meter || source.some((entry) => hasMeter(entry.item))) && (
              <button className="dp-meter" type="button" aria-pressed={meter} onClick={() => setMeter(!meter)}>
                {t('전력 측정 장치만', 'Metered devices')}
              </button>
            )}
          </div>
          {!!rooms.length && (
            <div className="dp-chips" aria-label={t('방 필터', 'Filter rooms')}>
              {[['', t('모든 방', 'All rooms')], ...rooms].map(([id, label]) => (
                <button key={id} aria-pressed={id === activeRoom} onClick={() => setRoom(id ?? '')}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {[...byRoom].map(([group, section]) => (
            <section className="dp-group" key={group}>
              <h2>
                {section.room}
                {section.sub && <span>{section.sub}</span>}
              </h2>
              <div className="dp-grid">
                {section.entries.map((e) => {
                  const key = cardKey(e),
                    id = 'device-' + encodeURIComponent(JSON.stringify([key, group]));
                  const read = observation(e.item, t),
                    status = connection(e, t),
                    meters = readings(e.item);
                  return (
                    <button
                      className="dp-card"
                      key={key}
                      id={id}
                      onClick={() => {
                        origin.current = id;
                        setDetail(key);
                      }}
                    >
                      <DeviceIcon item={e.item} active={status.current && read.active} />
                      <span className="dp-cardtext">
                        <strong>{name(e)}</strong>
                        {read.text && (
                          <span>
                            {!status.current ? t('마지막 보고 · ', 'Last reported · ') : ''}
                            {read.text}
                          </span>
                        )}
                        {(!status.current || status.text !== t('온라인', 'Online')) && (
                          <small className={!status.current ? 'dp-warn' : undefined}>{status.text}</small>
                        )}
                      </span>
                      {meters.length > 0 && (
                        <span className="dp-meters">
                          {meters.map(({ meter: values, instance, previous }) => (
                            <span
                              key={instance ?? ''}
                              className={'dp-reading' + (values?.powerWatts === undefined ? ' dp-unreported' : '')}
                            >
                              {instance !== undefined ? <small>{instance} · </small> : null}
                              {values?.powerWatts === undefined ? (
                                <>
                                  {t('전력 미보고', 'Power not reported')}
                                  {previous?.energyMeter?.powerWatts !== undefined && (
                                    <small className="dp-previous">
                                      {t('이전', 'Previous')} {previous.energyMeter.powerWatts} W
                                    </small>
                                  )}
                                </>
                              ) : (
                                <>
                                  <b>{values.powerWatts}</b> W
                                </>
                              )}
                            </span>
                          ))}
                        </span>
                      )}
                      <ChevronRightIcon className="dp-arrow" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {!visibleIds.size && (
            <p>
              {source.length
                ? t('조건에 맞는 장치가 없습니다.', 'No matching devices.')
                : t(
                  '아직 조회된 장치가 없습니다. 계정과 공간을 확인하세요.',
                  'No devices available yet. Check the account and spaces.',
                )}
            </p>
          )}
        </>
      )}
    </div>
  );
}
