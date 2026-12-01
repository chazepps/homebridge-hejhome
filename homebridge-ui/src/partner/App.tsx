import { useCallback, useEffect, useRef, useState } from 'react';
import { DashboardIcon, MixerHorizontalIcon, PersonIcon } from '@radix-ui/react-icons';
import { Accounts, IntervalForm } from './Accounts';
import { Devices } from './Devices';
import { Migration } from './Migration';
import { ensurePlatform } from './host';
import { BridgeSettings } from './BridgeSettings';
import { errorText, Language, request, type Run, type Snapshot, type Write } from './model';

export function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [language, setLanguage] = useState('ko'),
    [theme, setTheme] = useState('');
  const [tab, setTab] = useState<'devices' | 'accounts' | 'settings'>('devices'),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    readGeneration = useRef(0),
    panel = useRef<HTMLDivElement>(null);
  const t = (ko: string, en: string) => (language === 'en' ? en : ko);
  const refresh = useCallback(async () => {
    const sequence = ++readGeneration.current;
    const result = await request<Snapshot>('state');
    if (sequence === readGeneration.current) {
      setData(result);
    }
  }, []);
  useEffect(() => {
    const host = window.homebridge;
    host?.disableSaveButton?.();
    host?.hideSpinner?.();
    if (!host) {
      setError('Homebridge 연결을 확인하세요. / Homebridge connection unavailable.');
      return;
    }
    let active = true;
    const pull = () => {
      if (!document.hidden) {
        void refresh().catch((e) => {
          if (active) {
            setError(errorText(e));
          }
        });
      }
    };
    const appearance = () => {
      void Promise.resolve(host.i18nCurrentLang?.())
        .then((lang) => {
          if (active) {
            setLanguage(lang?.startsWith('en') ? 'en' : 'ko');
          }
        })
        .catch(() => {});
      void Promise.resolve(host.userCurrentLightingMode?.())
        .then((mode) => {
          if (active) {
            setTheme(mode === 'light' ? 'light' : mode === 'dark' ? 'dark' : '');
          }
        })
        .catch(() => {});
    };
    pull();
    appearance();
    const timer = window.setInterval(pull, 15000);
    host.addEventListener?.('partner-updated', pull);
    document.addEventListener('visibilitychange', pull);
    const observer = new ResizeObserver(() => host.fixScrollHeight?.());
    if (panel.current) {
      observer.observe(panel.current);
    }
    return () => {
      active = false;
      readGeneration.current++;
      window.clearInterval(timer);
      host.removeEventListener?.('partner-updated', pull);
      document.removeEventListener('visibilitychange', pull);
      observer.disconnect();
    };
  }, [refresh]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const run: Run = async (action, success) => {
    if (lock.current) {
      return false;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      if (success) {
        setNotice(success);
      }
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const write: Write = (route, body, success) =>
    run(async () => {
      const addedPlatform = route === 'connect' ? await ensurePlatform() : false;
      const result = await request<{ outcome?: string }>(route, { revision: data?.revision, ...body });
      const outcome = result?.outcome;
      if (outcome) {
        setNotice(
          outcome === 'confirmed'
            ? t('기기 상태에 반영되었습니다.', 'Device state confirmed.')
            : outcome === 'unknown'
              ? t(
                '전달 여부를 확인할 수 없습니다. 상태 확인 후 다시 시도하세요.',
                'Delivery is uncertain. Check the device before retrying.',
              )
              : outcome === 'unconfirmed'
                ? t('요청 후 변경된 상태가 아직 보고되지 않았습니다.', 'A state change has not been reported yet.')
                : t('명령을 접수했습니다.', 'Command accepted.'),
        );
      } else {
        setNotice(
          addedPlatform
            ? t('계정을 연결했습니다. Homebridge를 다시 시작하세요.', 'Account connected. Restart Homebridge.')
            : (success ?? t('저장했습니다.', 'Saved.')),
        );
      }
      // A completed mutation has already taken effect even if the follow-up read fails.
      try {
        await refresh();
      } catch (e) {
        setError(errorText(e));
      }
    });
  const actions = { run, write, busy },
    nav = [
      ['devices', DashboardIcon, t('장치', 'Devices')],
      ['accounts', PersonIcon, t('계정', 'Accounts')],
      ['settings', MixerHorizontalIcon, t('설정', 'Settings')],
    ] as const;
  return (
    <Language.Provider value={t}>
      <div id="studio" data-theme={theme || undefined} ref={panel}>
        <nav className="topnav" aria-label={t('설정 탐색', 'Settings navigation')}>
          {nav.map(([id, Icon, label]) => (
            <button
              key={id}
              aria-current={id === tab ? 'page' : undefined}
              disabled={busy}
              onClick={() => {
                setTab(id);
                setNotice('');
                setError('');
              }}
            >
              <Icon aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <main id="panel">
          {error && (
            <div className="warning" role="alert">
              {error}
              <button className="plain" onClick={() => void run(refresh)}>
                {t('다시 조회', 'Refresh')}
              </button>
            </div>
          )}
          {notice && (
            <p className="feedback" role="status">
              {notice}
            </p>
          )}
          {!data && !error && <p role="status">{t('설정을 불러오는 중…', 'Loading settings…')}</p>}
          {data && tab === 'devices' && <Devices {...actions} data={data} openAccounts={() => setTab('accounts')} />}
          {data && tab === 'accounts' && <Accounts {...actions} data={data} />}
          {data && tab === 'settings' && (
            <>
              <header className="pagehead">
                <h1>{t('설정', 'Settings')}</h1>
              </header>
              <h2 className="section-title">{t('기본 상태 확인 간격', 'Default status update interval')}</h2>
              <IntervalForm
                key={data.pollIntervalSeconds}
                initial={data.pollIntervalSeconds}
                defaultValue={data.pollIntervalSeconds}
                disabled={busy}
                save={(pollIntervalSeconds) => write('settings', { pollIntervalSeconds })}
              />
              <BridgeSettings {...actions} />
              <Migration key={JSON.stringify([data.revision, data.migrationRevision])} {...actions} data={data} />
            </>
          )}
        </main>
      </div>
    </Language.Provider>
  );
}
