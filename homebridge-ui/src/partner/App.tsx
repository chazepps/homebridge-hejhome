import { useCallback, useEffect, useRef, useState } from 'react';
import { WorkspaceNavigation, type Destination } from './WorkspaceNavigation';
import { Accounts, IntervalForm } from './Accounts';
import { Devices } from './Devices';
import { IssueReport } from './IssueReport';
import { Migration } from './Migration';
import { ensurePlatform } from './host';
import { BridgeSettings } from './BridgeSettings';
import { LanguageSetting } from './LanguageSetting';
import { homebridgeLocale, readLocale, saveLocale, translate, type Locale } from './localization';
import { errorText, translateError, Language, request, type Run, type Snapshot, type Write } from './model';

export function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [hostLanguage, setHostLanguage] = useState<Locale>('ko'),
    [preferredLanguage, setPreferredLanguage] = useState(readLocale),
    [hostTheme, setHostTheme] = useState<'light' | 'dark'>(),
    [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const theme = hostTheme ?? (systemDark ? 'dark' : 'light');
  useEffect(() => {
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(scheme.matches);
    scheme.addEventListener('change', update);
    update();
    return () => scheme.removeEventListener('change', update);
  }, []);
  const [destination, setDestination] = useState<Destination>({ tab: 'devices' }),
    [error, setError] = useState(''),
    [toast, setToast] = useState<{ tone: 'success' | 'warning' | 'error'; message: string } | null>(null),
    [busy, setBusy] = useState(false),
    [navigationId, setNavigationId] = useState(0);
  const { tab, item } = destination;
  useEffect(() => {
    if (tab === 'settings' && (item === 'interval' || item === 'language')) {
      document.querySelector(item === 'language' ? '.language-setting select' : '.global-interval')
        ?.scrollIntoView({ block: 'nearest' });
    }
  }, [tab, item, navigationId]);
  const lock = useRef(false),
    readGeneration = useRef(0),
    readInFlight = useRef<Promise<void> | null>(null),
    panel = useRef<HTMLDivElement>(null);
  const language = preferredLanguage ?? hostLanguage;
  const t = translate(language);
  const refresh = useCallback(function pull(fresh = false): Promise<void> {
    if (readInFlight.current) {
      if (!fresh) {
        return readInFlight.current;
      }
      // A read started before the mutation may carry the old settings revision.
      readGeneration.current++;
      return readInFlight.current.catch(() => {}).then(() => pull());
    }
    const sequence = ++readGeneration.current;
    const requestState = request<Snapshot>('state').then((result) => {
      if (sequence === readGeneration.current) {
        setData(result);
      }
    }).finally(() => {
      if (readInFlight.current === requestState) {
        readInFlight.current = null;
      }
    });
    readInFlight.current = requestState;
    return requestState;
  }, []);
  useEffect(() => {
    const host = window.homebridge;
    host?.disableSaveButton?.();
    host?.hideSpinner?.();
    if (!host) {
      setError('Homebridge 연결을 확인하세요.');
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
            setHostLanguage(homebridgeLocale(lang));
          }
        })
        .catch(() => {});
      void Promise.resolve(host.userCurrentLightingMode?.())
        .then((mode) => {
          if (active) {
            setHostTheme(mode === 'light' || mode === 'dark' ? mode : undefined);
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
      readInFlight.current = null;
      window.clearInterval(timer);
      host.removeEventListener?.('partner-updated', pull);
      document.removeEventListener('visibilitychange', pull);
      observer.disconnect();
    };
  }, [refresh]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = (tone: 'success' | 'warning' | 'error', message: string) => {
    const hostToast = window.homebridge?.toast;
    if (hostToast?.[tone]) {
      hostToast[tone](message);
    } else {
      setToast({ tone, message });
    }
  };
  const run = async (action: Parameters<Run>[0], success?: string, toastErrors = false) => {
    if (lock.current) {
      return false;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      if (success) {
        notify('success', success);
      }
      return true;
    } catch (e) {
      if (toastErrors || success) {
        notify('error', translateError(errorText(e), t));
      } else {
        setError(errorText(e));
      }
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
      if (route === 'refresh') {
        notify('success', t('기기와 공간을 동기화했습니다.', 'Devices and spaces synced.'));
      } else if (outcome) {
        notify(
          outcome === 'unknown' || outcome === 'unconfirmed' ? 'warning' : 'success',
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
        notify(
          'success',
          addedPlatform
            ? t('계정을 연결했습니다. Homebridge를 다시 시작하세요.', 'Account connected. Restart Homebridge.')
            : (success ?? t('저장했습니다.', 'Saved.')),
        );
      }
      // A completed mutation has already taken effect even if the follow-up read fails.
      try {
        await refresh(true);
      } catch (e) {
        setError(errorText(e));
      }
    }, undefined, true);
  const actions = { run, write, busy };
  return (
    <Language.Provider value={t}>
      <div id="studio" data-theme={theme} ref={panel}>
        <WorkspaceNavigation data={data} current={destination} busy={busy} onNavigate={(next) => {
          setDestination(next);
          setNavigationId((id) => id + 1);
          setError('');
        }}>
          <main id="panel">
            {error && (
              <div className="warning" role="alert">
                {translateError(error, t)}
                <button className="plain" onClick={() => void run(refresh)}>
                  {t('다시 조회', 'Refresh')}
                </button>
              </div>
            )}
            {!data && !error && <p role="status">{t('설정을 불러오는 중…', 'Loading settings…')}</p>}
            {data && tab === 'devices' && (
              <Devices
                key={navigationId}
                {...actions}
                data={data}
                initialDevice={item}
                openAccounts={() => setDestination({ tab: 'accounts' })}
              />
            )}
            {data && tab === 'accounts' && <Accounts key={navigationId} {...actions} data={data} initialAccount={item} />}
            {data && tab === 'settings' && (
              <>
                <header className="pagehead">
                  <h1>{t('설정', 'Settings')}</h1>
                </header>
                <LanguageSetting language={language} onChange={(value) => {
                  setPreferredLanguage(value);
                  saveLocale(value);
                  setToast(null);
                }} />
                <IntervalForm
                  key={data.pollIntervalSeconds}
                  initial={data.pollIntervalSeconds}
                  defaultValue={data.pollIntervalSeconds}
                  disabled={busy}
                  save={(pollIntervalSeconds) => write('settings', { pollIntervalSeconds })}
                />
                <BridgeSettings key={navigationId} {...actions} initiallyOpen={item === 'bridge'} />
                <Migration key={JSON.stringify([data.revision, data.migrationRevision])} {...actions} data={data} />
              </>
            )}
            {data && tab === 'support' && (
              <>
                <header className="pagehead"><h1>{t('지원', 'Support')}</h1></header>
                <IssueReport {...actions} />
              </>
            )}
            {toast && (
              <p className="workspace-toast" data-tone={toast.tone} role={toast.tone === 'error' ? 'alert' : 'status'}>{toast.message}</p>
            )}
          </main>
        </WorkspaceNavigation>
      </div>
    </Language.Provider>
  );
}
