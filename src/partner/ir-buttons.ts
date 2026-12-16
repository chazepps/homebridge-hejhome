import type { CapabilityDescriptor as Descriptor, DeviceCommandRequest } from './types.js';

export interface RemotePreferences {
  legacyDeviceType?: string;
  remoteButtons?: boolean;
  favoriteChannels?: { id: string; name: string; channel: number }[];
}
export interface IrButton {
  name: string;
  subtype?: string;
  sequence: DeviceCommandRequest[];
}

const tvButtons: Record<string, [string, string]> = {
  volume_up: ['remote-volume-up', '소리 크게'],
  volume_down: ['remote-volume-down', '소리 작게'],
  channel_up: ['remote-channel-up', '다음 채널'],
  channel_down: ['remote-channel-down', '이전 채널'],
  mute_on: ['remote-mute-on', '소리 끄기'],
  mute_off: ['remote-mute-off', '소리 켜기'],
};
const fanButtons: Record<string, [string, string]> = {
  cycle_speed: ['remote-fan-speed', '바람 세기 버튼'],
  swing: ['remote-fan-swing', '회전 버튼'],
};
export function partnerIrButtons(caps: Descriptor[], prefs: RemotePreferences): IrButton[] {
  const remotes = caps.filter(
    (d) => d.type === 'irKey' && (d.access === 'WRITE' || d.access === 'READ_WRITE') && d.commands?.includes('SEND'),
  );
  const television = prefs.legacyDeviceType === 'IrTv' || prefs.legacyDeviceType === 'IrSettopbox';
  const mapped: Record<string, [string, string]> = television ? tvButtons : prefs.legacyDeviceType === 'IrFan' ? fanButtons : {};
  const legacy = television || prefs.legacyDeviceType === 'IrFan';
  const buttons: IrButton[] = [];
  function add(d: Descriptor, keys: string[], name: string, subtype?: string) {
    const sequence = keys.map(key => ({ ...(d.instance === undefined ? {} : { instance: d.instance }),
      capability: 'irKey', command: 'SEND', arguments: { key } }));
    buttons.push({ name, sequence, ...(subtype ? { subtype } : {}) });
  }
  for (const d of remotes) {
    for (const key of new Set(d.values)) {
      const unambiguous = remotes.filter((x) => x.values?.includes(key)).length === 1;
      if (legacy && unambiguous && key === 'power') {
        add(d, [key], '전원 버튼');
      } else if (legacy && prefs.remoteButtons && unambiguous && Object.hasOwn(mapped, key)) {
        const [subtype, label] = mapped[key]!;
        add(d, [key], label, subtype);
      } else if (!legacy && prefs.remoteButtons !== false) {
        add(d, [key], key, 'ir:' + JSON.stringify([d.instance ?? null, key]));
      }
    }
  }
  if (television) {
    for (const f of prefs.favoriteChannels ?? []) {
      if (!Number.isInteger(f.channel) || f.channel < 0 || f.channel > 999 || !f.id || !f.name) {
        continue;
      }
      const digits = String(f.channel).split('');
      const eligible = remotes.filter((d) => digits.every((digit) => d.values?.includes(digit)));
      if (eligible.length === 1) {
        add(eligible[0]!, digits, f.name, 'favorite-channel-' + f.id);
      }
    }
  }
  return buttons;
}
