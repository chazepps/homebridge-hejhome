import { useState } from 'react';
import { readBridgeOptions, saveBridgeOptions, type BridgeOptions } from './host';
import { useT, type Actions } from './model';

export function BridgeSettings({ run, busy }: Actions) {
  const t = useT(),
    [saved, setSaved] = useState<BridgeOptions | null>(null),
    [draft, setDraft] = useState<BridgeOptions | null>(null);
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !saved) {
          void run(async () => {
            const opts = await readBridgeOptions();
            setSaved(opts);
            setDraft(opts);
          });
        }
      }}
    >
      <summary>{t('브리지 옵션', 'Bridge options')}</summary>
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              async () => {
                await saveBridgeOptions(draft);
                setSaved(draft);
              },
              t('옵션을 저장했습니다. Homebridge를 다시 시작하세요.', 'Options saved. Restart Homebridge to apply.'),
            );
          }}
        >
          <label className="check">
            <input
              type="checkbox"
              checked={draft.adaptiveLighting}
              onChange={(e) => setDraft({ ...draft, adaptiveLighting: e.target.checked })}
            />
            {t('적응형 조명', 'Adaptive Lighting')}
          </label>
          <label className="field">
            {t('장치별 설정이 없는 경우의 Matter 표시', 'Matter visibility without a device override')}
            <select
              value={draft.matter}
              onChange={(e) => setDraft({ ...draft, matter: e.target.value as BridgeOptions['matter'] })}
            >
              <option value="default">{t('플러그인 기본값', 'Plugin default')}</option>
              <option value="on">{t('표시', 'Visible')}</option>
              <option value="off">{t('숨김', 'Hidden')}</option>
            </select>
          </label>
          <button
            className="secondary"
            disabled={busy || (saved?.matter === draft.matter && saved?.adaptiveLighting === draft.adaptiveLighting)}
          >
            {t('브리지 옵션 저장', 'Save bridge options')}
          </button>
        </form>
      ) : (
        <p className="muted">{t('계정 연결 후 설정할 수 있습니다.', 'Available after account setup.')}</p>
      )}
    </details>
  );
}
