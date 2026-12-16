import type { Space, CapabilityState } from '../../../src/partner/types.js';
import { identity, type Account, type RuntimeAccount, type RuntimeDevice, type Translate } from './model';

export type Entry = { account: Account; runtime: RuntimeAccount; item: RuntimeDevice };
const lines = {
  plug: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm6 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm-2 4v2m4-2v2',
  light: 'M8.5 15c0-2-2.5-2.6-2.5-6a6 6 0 1 1 12 0c0 3.4-2.5 4-2.5 6m-6.8 1h6.6m-6 3h5.4m-4 2h2.6',
  switch: 'M6 3h12v18H6z M9 7h6v10H9z M11 9h2',
  door: 'M3 21h18M6 21V3h12v18M9 20V6l6 1v13m-2-7v1',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z M12 15v2',
  temperature: 'M9 14.8V5a3 3 0 0 1 6 0v9.8a5 5 0 1 1-6 0zm3-8v11',
  water: 'M12 2C10 6 5 10.5 5 15a7 7 0 0 0 14 0c0-4.5-5-9-7-13zm-3.5 13c0 2 1.2 3.5 3.2 4',
  motion: 'M12 5.2a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zM6 14l3-5 4-2 3 5 3 1m-8-3-1 6-4 5m5-6 4 2 2 4',
  alarm: 'M5 16h14l-2-3V9a5 5 0 0 0-10 0v4z M10 19a2.2 2.2 0 0 0 4 0 M3 7l2-3m16 3-2-3',
  remote: 'M9 2h6a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 4v1m-2 4h4m-4 4h4m-4 3h4',
  device: 'M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4m-8 4v10',
};
function kind(item: RuntimeDevice): keyof typeof lines {
  const has = (...types: string[]) => item.descriptors.some((c) => types.includes(c.type));
  if (item.device.connection === 'IR' || has('irKey')) {
    return 'remote';
  }
  if (has('lock')) {
    return 'lock';
  }
  if (has('energyMeter')) {
    return 'plug';
  }
  if (has('brightness', 'colorSetting', 'colorTemperature')) {
    return 'light';
  }
  if (has('contactSensor')) {
    return 'door';
  }
  if (has('smokeSensor', 'carbonMonoxideSensor', 'siren')) {
    return 'alarm';
  }
  if (has('leakSensor')) {
    return 'water';
  }
  if (has('presenceSensor', 'motionSensor')) {
    return 'motion';
  }
  if (has('temperatureSensor', 'humiditySensor', 'targetTemperature')) {
    return 'temperature';
  }
  if (has('onOff', 'toggle')) {
    return 'switch';
  }
  return 'device';
}
export function DeviceIcon({ item, active }: { item: RuntimeDevice; active: boolean }) {
  const k = kind(item);
  return (
    <span className={'dp-icon dp-' + k + (active ? ' dp-on' : '')} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d={lines[k]} />
      </svg>
    </span>
  );
}
export const hasMeter = (item: RuntimeDevice) => item.descriptors.some((d) => d.type === 'energyMeter');
export function readings(item: RuntimeDevice) {
  return item.descriptors
    .filter((d) => d.type === 'energyMeter')
    .map((d) => {
      const report = item.reported.find(
        (r) => r.instance === d.instance && r.energyMeter && r.readStatus === undefined,
      );
      const previous = item.lastKnownReported?.find(
        (r) => r.instance === d.instance && r.readStatus === undefined && r.energyMeter,
      );
      return { instance: d.instance, meter: report?.energyMeter, report, previous };
    });
}
export function reportTime(report?: CapabilityState, field?: string) {
  if (!report) {
    return;
  }
  const value = field && report.fieldReportedAt ? report.fieldReportedAt[field] : report.reportedAt;
  if (value && Number.isFinite(Date.parse(value))) {
    return value;
  }
}
export function Stamp({ value, t }: { value?: string | undefined; t: Translate }) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return null;
  }
  return (
    <time dateTime={value} title={date.toLocaleString(t('ko-KR', 'en'))}>
      {t('보고', 'Reported')}{' '}
      {new Intl.DateTimeFormat(t('ko-KR', 'en'), {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date)}
    </time>
  );
}
export function observation(item: RuntimeDevice, t: Translate) {
  const reports = item.reported.filter((r) => r.readStatus === undefined);
  // Multiple channels report independent power states, not a single device-wide switch value.
  const switches = reports.filter((r) => typeof r.onOff?.on === 'boolean');
  const channelCount = item.descriptors.filter((descriptor) => descriptor.type === 'onOff').length;
  if (switches.length > 1 || channelCount > 1) {
    const onCount = switches.filter((report) => report.onOff?.on).length;
    return {
      text: (switches.length === 0
        ? t('전원 미보고', 'Power not reported')
        : switches.length < channelCount
          ? t('보고된 {total}개 중 {on}개 켜짐', '{on} of {total} reported channels on')
          : t('{on}/{total}채널 켜짐', '{on}/{total} channels on')).replace('{on}', String(onCount)).replace('{total}', String(switches.length)),
      active: switches.some((r) => r.onOff?.on),
    };
  }
  for (const r of reports) {
    if (typeof r.onOff?.on === 'boolean') {
      return { text: r.onOff.on ? t('켜짐', 'On') : t('꺼짐', 'Off'), active: r.onOff.on, report: r, field: 'on' };
    }
    if (typeof r.contactSensor?.open === 'boolean') {
      return {
        text: r.contactSensor.open ? t('열림', 'Open') : t('닫힘', 'Closed'),
        active: r.contactSensor.open,
        report: r,
        field: 'open',
      };
    }
    if (typeof r.temperatureSensor?.celsius === 'number') {
      return { text: r.temperatureSensor.celsius + ' °C', active: false, report: r, field: 'celsius' };
    }
    if (typeof r.humiditySensor?.percent === 'number') {
      return { text: r.humiditySensor.percent + ' %', active: false, report: r, field: 'percent' };
    }
    if (typeof r.motionSensor?.detected === 'boolean') {
      return {
        text: r.motionSensor.detected ? t('움직임 감지', 'Motion detected') : t('움직임 없음', 'No motion'),
        active: r.motionSensor.detected,
        report: r,
        field: 'detected',
      };
    }
    if (r.lock?.state === 'LOCKED' || r.lock?.state === 'UNLOCKED') {
      return {
        text: r.lock.state === 'LOCKED' ? t('잠김', 'Locked') : t('잠금 해제', 'Unlocked'),
        active: false,
        report: r,
        field: 'state',
      };
    }
  }
  return { text: '', active: false };
}
export function connection(entry: Entry, t: Translate) {
  if (!entry.account.enabled || entry.runtime.status === 'disabled') {
    return { text: t('계정 사용 중지', 'Account disabled'), current: false };
  }
  if (entry.runtime.status === 'error') {
    return { text: t('계정 연결 확인', 'Check account connection'), current: false };
  }
  const online = entry.item.reported.find((r) => r.readStatus === undefined && r.onlineStatus)?.onlineStatus?.online;
  if (online === false) {
    return { text: t('오프라인', 'Offline'), current: false };
  }
  if (entry.item.capabilityRefreshFailed) {
    return { text: t('기기 기능 조회 실패', 'Device capabilities unavailable'), current: false };
  }
  if (!entry.item.available || entry.runtime.status !== 'ready') {
    return { text: t('상태 확인 전', 'Awaiting current status'), current: false };
  }
  return { text: online === true ? t('온라인', 'Online') : t('연결 상태 미상', 'Connection unknown'), current: true };
}
function ancestry(space: Space, spaces: Space[]) {
  const ids = new Set<string>();
  let node: Space | undefined = space;
  while (node && !ids.has(node.id)) {
    ids.add(node.id);
    if (node.type === 'HOME') {
      return node;
    }
    const parentId: string | undefined = node.parentId;
    node = spaces.find((s) => s.id === parentId);
  }
}
export function locations(entry: Entry, t: Translate) {
  const { spaces } = entry.runtime;
  const members = spaces.filter((s) => entry.item.spaceIds.includes(s.id));
  const homes = members.filter((s) => s.type === 'HOME');
  const groups = members.filter((s) => s.type === 'ROOM').map((room) => ({ home: ancestry(room, spaces), room }));
  const rows: Array<{ home?: Space | undefined; room?: Space }> = groups;
  for (const home of homes) {
    if (!groups.some((g) => g.home?.id === home.id)) {
      rows.push({ home });
    }
  }
  if (!rows.length) {
    rows.push({});
  }
  return rows.map(({ home, room }) => ({
    key: JSON.stringify([entry.account.id, home?.id ?? null, room?.id ?? null]),
    roomKey: room ? identity(entry.account.id, room.id) : '',
    homeKey: home ? identity(entry.account.id, home.id) : '',
    home: home?.name ?? t('집 확인 전', 'Home not identified'),
    room: room?.name ?? t('방 확인 전', 'Room not identified'),
  }));
}
