import { useId, useState } from 'react';
import { readBridgeOptions, saveBridgeOptions, type BridgeOptions } from './host';
import { useT, type Actions } from './model';

export function BridgeSettings({ run, busy, initiallyOpen = false }: Actions & { initiallyOpen?: boolean }) {
  const t = useT(),
    [saved, setSaved] = useState<BridgeOptions | null>(null),
    [draft, setDraft] = useState<BridgeOptions | null>(null);
  const group = useId();
  const dirty = !!draft && (saved?.matter !== draft.matter || saved?.adaptiveLighting !== draft.adaptiveLighting);
  return (
    <details
      open={initiallyOpen}
      className="account-disclosure bridge-options surface-panel"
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
            if (!dirty || busy) {
              return;
            }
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
              disabled={busy}
              onChange={(e) => setDraft({ ...draft, adaptiveLighting: e.target.checked })}
            />
            {t('적응형 조명', 'Adaptive Lighting')}
          </label>
          <fieldset className="bridge-mode">
            <legend>{t('기본 Matter 표시', 'Default Matter visibility')}</legend>
            <div className="account-scope-mode">
              {(['default', 'on', 'off'] as const).map((value, i) => (
                <label className="check" key={value}>
                  <input
                    type="radio"
                    name={group}
                    checked={draft.matter === value}
                    disabled={busy}
                    onChange={() => setDraft({ ...draft, matter: value })}
                  />
                  {[t('플러그인 기본값', 'Plugin default'), t('표시', 'Visible'), t('숨김', 'Hidden')][i]}
                </label>
              ))}
            </div>
          </fieldset>
          {dirty && (
            <div className="account-save">
              <button className="primary" disabled={busy}>
                {t('브리지 옵션 저장', 'Save bridge options')}
              </button>
              <button className="plain" type="button" disabled={busy} onClick={() => setDraft(saved)}>
                {t('취소', 'Cancel')}
              </button>
            </div>
          )}
        </form>
      ) : (
        <p className="muted">{t('계정 연결 후 설정할 수 있습니다.', 'Available after account setup.')}</p>
      )}
    </details>
  );
}
