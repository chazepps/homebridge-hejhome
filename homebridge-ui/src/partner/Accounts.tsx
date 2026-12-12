import { useId, useState } from 'react';
import { NumericInput, parseNumericValue } from './NumericInput';
import { BackButton } from './BackButton';
import { restoreNavigationFocus, useT, request, runtimeFor, type Account, type Actions, type RuntimeAccount, type Snapshot } from './model';

interface Props extends Actions {
  data: Snapshot;
  initialAccount?: string | undefined;
}
function validInterval(value: string) {
  const seconds = parseNumericValue(value);
  return seconds !== undefined && seconds >= 15 && seconds <= 3600;
}
function IntervalInput({
  seconds,
  setSeconds,
  label,
}: {
  seconds: string;
  setSeconds: (value: string) => void;
  label: string;
}) {
  const t = useT();
  return (
    <span className="interval-number">
      <NumericInput aria-label={label} required value={seconds} onValueChange={setSeconds} />
      <span>{t('초', 's')}</span>
    </span>
  );
}
export function IntervalForm({
  initial,
  defaultValue,
  disabled,
  save,
}: {
  initial?: number | undefined;
  defaultValue: number;
  disabled: boolean;
  save: (value: number | null) => Promise<boolean>;
}) {
  const t = useT(),
    saved = initial ?? defaultValue;
  const [seconds, setSeconds] = useState(String(saved));
  const dirty = Number(seconds) !== saved;
  return (
    <form
      className="global-interval surface-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && validInterval(seconds) && !disabled) {
          void save(Number(seconds));
        }
      }}
    >
      <label className="account-setting-row">
        <span>{t('기본 상태 확인 간격', 'Default status update interval')}</span>
        <IntervalInput
          seconds={seconds}
          setSeconds={setSeconds}
          label={t('기본 상태 확인 간격', 'Default status update interval')}
        />
      </label>
      {dirty && (
        <div className="account-save">
          <small className="muted">{t('15~3,600초', '15–3,600 seconds')}</small>
          <button className="primary" disabled={disabled || !validInterval(seconds)}>
            {t('간격 저장', 'Save interval')}
          </button>
          <button className="plain" type="button" onClick={() => setSeconds(String(saved))}>
            {t('취소', 'Cancel')}
          </button>
        </div>
      )}
    </form>
  );
}

function CredentialForm({
  account,
  data,
  run,
  write,
  busy,
  close,
}: Props & { account?: Account | undefined; close: () => void }) {
  const t = useT();
  const [name, setName] = useState(account?.name ?? '');
  const [key, setKey] = useState('');
  const [verified, setVerified] = useState<{ ticket: string; linkedAccountId: string; username?: string } | null>(null);
  return (
    <form
      className="formcard"
      onSubmit={(e) => {
        e.preventDefault();
        if (verified) {
          void write(
            'connect',
            {
              ticket: verified.ticket,
              name: name.trim(),
              ...(account && { accountId: account.id }),
              revision: data.revision,
            },
            t('계정을 연결했습니다.', 'Account connected.'),
          ).then((ok) => {
            if (ok) {
              close();
            } else {
              setVerified(null);
            }
          });
        } else {
          void run(async () => {
            const result = await request<NonNullable<typeof verified>>('verify', {
              apiKey: key,
              ...(account && { accountId: account.id }),
            });
            setVerified(result);
            setKey('');
          });
        }
      }}
    >
      <h1>{account ? t('API 키 교체', 'Replace API key') : t('계정 추가', 'Add account')}</h1>
      {!account && (
        <label className="field">
          {t('계정 이름', 'Account name')}
          <input disabled={busy} value={name} required maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {verified ? (
        <p role="status">
          {t('확인된 계정', 'Verified account')} · {verified.username ?? verified.linkedAccountId}
        </p>
      ) : (
        <>
          <label className="field">
            API {t('키', 'key')}
            <input
              type="password"
              disabled={busy}
              required
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <a className="portal-link" href="https://partners-help.goqual.com/guide.html#key" target="_blank" rel="noreferrer">
            {t('파트너스에서 키 발급하기', 'Get a key from Partners')}
          </a>
        </>
      )}
      <div className="actions">
        <button className="primary" disabled={busy || !name.trim() || (!verified && !key.trim())}>
          {verified
            ? account
              ? t('이 키로 교체', 'Replace key')
              : t('이 계정 연결', 'Connect account')
            : t('키 확인', 'Verify key')}
        </button>
        <button type="button" className="plain" disabled={busy} onClick={close}>
          {t('취소', 'Cancel')}
        </button>
      </div>
    </form>
  );
}
function AccountStatus({ account, row }: { account: Account; row?: RuntimeAccount | undefined }) {
  const t = useT();
  if (!account.enabled) {
    return <span>{t('일시 중지', 'Paused')}</span>;
  }
  if (row?.status === 'stopped') {
    return <span>{t('Homebridge 중지됨', 'Homebridge stopped')}</span>;
  }
  if (row?.errorStatus === 429) {
    return <span className="repair">{t('호출 한도 대기 중', 'Waiting for rate limit')}</span>;
  }
  if (row?.errorStatus === 401) {
    return <span className="repair">{t('API 키 확인 필요', 'Check API key')}</span>;
  }
  if (row?.errorStatus === 403) {
    return <span className="repair">{t('허용 IP 및 권한 확인 필요', 'Check IP and permissions')}</span>;
  }
  if (row?.status === 'error') {
    return <span className="repair">{t('연결 확인 필요', 'Check connection')}</span>;
  }
  return <span>{row?.status === 'ready' ? t('연결됨', 'Connected') : t('확인 중', 'Checking')}</span>;
}

function ScopeChooser({
  account,
  row,
  custom,
  setCustom,
  spaces,
  setSpaces,
}: {
  account: Account;
  row?: RuntimeAccount | undefined;
  custom: boolean;
  setCustom: (value: boolean) => void;
  spaces: string[];
  setSpaces: (ids: string[]) => void;
}) {
  const t = useT();
  const places = row?.spaces ?? [];
  const group = useId();
  const byId = new Map(places.map((s) => [s.id, s]));
  const ancestors = (id: string) => {
    const chain: string[] = [];
    let parent = byId.get(id)?.parentId;
    while (parent && parent !== id && !chain.includes(parent) && byId.has(parent)) {
      chain.push(parent);
      parent = byId.get(parent)?.parentId;
    }
    return chain;
  };
  const listed = places.map((space, i) => ({ space, path: [...ancestors(space.id)].reverse(), i }));
  // Each group follows the API order, with the home immediately before its rooms.
  const order = new Map(places.map((s, i) => [s.id, i]));
  listed.sort((a, b) => {
    const ap = [...a.path, a.space.id],
      bp = [...b.path, b.space.id];
    for (let i = 0; i < Math.min(ap.length, bp.length); i++) {
      if (ap[i] !== bp[i]) {
        return order.get(ap[i]!)! - order.get(bp[i]!)!;
      }
    }
    return ap.length - bp.length;
  });
  const missing = account.spaceIds.filter((id) => !byId.has(id));
  return (
    <fieldset className="account-scope">
      <legend>{t('가져올 공간', 'Included spaces')}</legend>
      <div className="account-scope-mode">
        <label className="check">
          <input type="radio" name={group} checked={!custom} onChange={() => setCustom(false)} />
          {t('모든 공간', 'All spaces')}
        </label>
        <label className="check">
          <input
            type="radio"
            name={group}
            checked={custom}
            disabled={!places.length && !account.spaceIds.length}
            onChange={() => setCustom(true)}
          />
          {t('직접 선택', 'Choose spaces')}
        </label>
      </div>
      {custom && (
        <div className="account-places">
          {listed.map(({ space, path }) => {
            const inherited = path.some((id) => spaces.includes(id));
            return (
              <label className="check" style={{ paddingInlineStart: Math.min(path.length, 3) * 18 }} key={space.id}>
                <input
                  type="checkbox"
                  checked={inherited || spaces.includes(space.id)}
                  disabled={inherited}
                  onChange={(e) => {
                    const ids = spaces.filter((id) => id !== space.id && !ancestors(id).includes(space.id));
                    setSpaces(e.target.checked ? [...ids, space.id] : ids);
                  }}
                />
                {space.name}
              </label>
            );
          })}
          {missing.map((id) => (
            <label className="check" key={id}>
              <input
                type="checkbox"
                checked={spaces.includes(id)}
                onChange={(e) =>
                  setSpaces(e.target.checked ? [...spaces, id] : spaces.filter((existing) => existing !== id))
                }
              />
              {id} · {t('현재 조회되지 않음', 'Not currently listed')}
            </label>
          ))}
          {!spaces.length && (
            <p className="muted">{t('가져올 공간을 하나 이상 선택하세요.', 'Select at least one space to include.')}</p>
          )}
        </div>
      )}
    </fieldset>
  );
}

function AccountSettings({ account, data, write, busy, rotate }: Props & { account: Account; rotate: () => void }) {
  const t = useT(),
    row = runtimeFor(data, account);
  const [name, setName] = useState(account.name);
  const [spaces, setSpaces] = useState(account.spaceIds);
  const [custom, setCustom] = useState(!!account.spaceIds.length);
  const [inherit, setInherit] = useState(account.pollIntervalSeconds === undefined);
  const [seconds, setSeconds] = useState(String(account.pollIntervalSeconds ?? data.pollIntervalSeconds));
  const [remove, setRemove] = useState(false);
  const nextScope = custom ? spaces : [];
  const scopeChanged =
    nextScope.length !== account.spaceIds.length || nextScope.some((id) => !account.spaceIds.includes(id));
  const nextInterval = inherit ? null : Number(seconds);
  const intervalChanged = nextInterval !== (account.pollIntervalSeconds ?? null);
  const nameChanged = name.trim() !== account.name;
  const dirty = nameChanged || scopeChanged || intervalChanged || (custom && !spaces.length);
  const valid = !!name.trim() && (!custom || spaces.length > 0) && (inherit || validInterval(seconds));
  const update = (patch: object) =>
    write('account', { revision: data.revision, accountId: account.id, ...patch }, t('저장했습니다.', 'Saved.'));
  return (
    <>
      <form
        className="account-edit"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && dirty && !busy) {
            void update({
              ...(scopeChanged && { spaceIds: nextScope }),
              ...(nameChanged && { name: name.trim() }),
              ...(intervalChanged && { pollIntervalSeconds: nextInterval }),
            });
          }
        }}
      >
        <div className="account-space-panel surface-panel">
          <ScopeChooser
            account={account}
            row={row}
            custom={custom}
            setCustom={setCustom}
            spaces={spaces}
            setSpaces={setSpaces}
          />
        </div>
        <details className="account-disclosure surface-panel">
          <summary>{t('계정 설정', 'Account settings')}</summary>
          <label className="account-setting-row">
            <span>{t('계정 이름', 'Account name')}</span>
            <input type="text" required value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="account-setting-row">
            <span>{t('상태 확인 간격', 'Status update interval')}</span>
            <div>
              <label className="check">
                <input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} />
                {t('기본값 사용', 'Use default')} ({data.pollIntervalSeconds}
                {t('초', 's')})
              </label>
              {!inherit && (
                <IntervalInput
                  seconds={seconds}
                  setSeconds={setSeconds}
                  label={t('상태 확인 간격', 'Status update interval')}
                />
              )}
            </div>
          </div>
        </details>
        {dirty && (
          <div className="account-save">
            <button className="primary" disabled={busy || !valid}>
              {t('변경사항 저장', 'Save changes')}
            </button>
            <button
              className="plain"
              type="button"
              disabled={busy}
              onClick={() => {
                setName(account.name);
                setCustom(!!account.spaceIds.length);
                setSpaces(account.spaceIds);
                setInherit(account.pollIntervalSeconds === undefined);
                setSeconds(String(account.pollIntervalSeconds ?? data.pollIntervalSeconds));
              }}
            >
              {t('취소', 'Cancel')}
            </button>
          </div>
        )}
      </form>
      <details className="account-disclosure surface-panel">
        <summary>{t('연결 관리', 'Manage connection')}</summary>
        <div className="account-management">
          {row?.errorStatus !== 401 && (
            <button className="secondary" disabled={busy} onClick={rotate}>
              {t('API 키 교체', 'Replace API key')}
            </button>
          )}
          <button className="secondary" disabled={busy} onClick={() => void update({ enabled: !account.enabled })}>
            {account.enabled ? t('연결 일시 중지', 'Pause connection') : t('연결 재개', 'Resume connection')}
          </button>
          <button className="plain danger" disabled={busy} onClick={() => setRemove(!remove)}>
            {t('계정 삭제', 'Remove account')}
          </button>
        </div>
        {remove && (
          <div className="warning account-remove">
            <p>
              {t('이 계정의 기기 제어가 중단됩니다. 삭제할까요?', 'Device control for this account will stop. Remove it?')}
            </p>
            <button
              className="destructive"
              disabled={busy}
              onClick={() => void write('remove', { accountId: account.id, revision: data.revision })}
            >
              {t('삭제 확인', 'Confirm removal')}
            </button>
            <button className="plain" onClick={() => setRemove(false)}>
              {t('취소', 'Cancel')}
            </button>
          </div>
        )}
      </details>
    </>
  );
}

export function Accounts(props: Props) {
  const { data, write, busy } = props,
    t = useT();
  const [id, setId] = useState(props.initialAccount ?? ''),
    [credentialTarget, setCredentialTarget] = useState<string | null>(null),
    [syncing, setSyncing] = useState(false);
  const account = data.accounts.find((a) => a.id === id);
  const owner = account ? JSON.stringify([account.id, account.linkedAccountId]) : undefined;
  if (credentialTarget === 'add' || (account && credentialTarget === owner)) {
    return (
      <CredentialForm
        key={credentialTarget}
        {...props}
        account={credentialTarget === 'add' ? undefined : account}
        close={() => setCredentialTarget(null)}
      />
    );
  }
  if (account) {
    const row = runtimeFor(data, account);
    return (
      <>
        <div className="detail-navigation">
          <BackButton
            label={t('계정 목록으로', 'Back to accounts')}
            onBack={() => {
              setId('');
              restoreNavigationFocus(() => document.getElementById('account-' + account.id)?.focus());
            }}
          />
        </div>
        <header className="account-head account-overview">
          <div>
            <h1>{account.name}</h1>
            <div className="account-meta">
              <AccountStatus account={account} row={row} />
              {row?.lastSuccessAt && (
                <span>
                  {t('마지막 확인', 'Last checked')}{' '}
                  <time dateTime={row.lastSuccessAt} title={new Date(row.lastSuccessAt).toLocaleString(t('ko-KR', 'en'))}>
                    {new Date(row.lastSuccessAt).toLocaleTimeString(t('ko-KR', 'en'), { hour: '2-digit', minute: '2-digit' })}
                  </time>
                </span>
              )}
              {row?.errorStatus === 429 && row.nextAttemptAt && (
                <span>
                  {t('다음 확인', 'Next check')} {new Date(row.nextAttemptAt).toLocaleTimeString(t('ko-KR', 'en'))}
                </span>
              )}
            </div>
          </div>
          {row?.errorStatus === 401 ? (
            <button className="primary" onClick={() => setCredentialTarget(owner!)}>
              {t('API 키 교체', 'Replace API key')}
            </button>
          ) : (
            <button
              className="secondary account-sync"
              disabled={busy || syncing || !account.enabled}
              aria-busy={syncing}
              aria-label={syncing ? t('동기화 중…', 'Syncing…') : undefined}
              onClick={async () => {
                setSyncing(true);
                try {
                  await write('refresh', { accountId: account.id, revision: data.revision });
                } finally {
                  setSyncing(false);
                }
              }}
            >
              {syncing && <span className="sync-spinner" aria-hidden="true" />}
              <span className="sync-label">{t('기기·공간 동기화', 'Sync devices and spaces')}</span>
            </button>
          )}
        </header>
        <AccountSettings
          {...props}
          account={account}
          rotate={() => setCredentialTarget(owner!)}
          key={identityForSettings(account)}
        />
      </>
    );
  }
  return (
    <>
      <header className="pagehead">
        <h1>{t('연결 계정', 'Connected accounts')}</h1>
        <button
          className="primary"
          onClick={() => {
            setId('');
            setCredentialTarget('add');
          }}
        >
          + {t('계정 추가', 'Add account')}
        </button>
      </header>
      {!data.accounts.length && (
        <p>
          {t(
            '헤이홈 파트너스에서 발급한 API 키로 계정을 연결하세요.',
            'Connect an account with an API key from Hejhome Partners.',
          )}
        </p>
      )}
      {data.accounts.map((a) => (
        <button
          className="line acc-row"
          id={'account-' + a.id}
          key={a.id}
          onClick={() => {
            setCredentialTarget(null);
            setId(a.id);
          }}
        >
          <span>
            <strong>{a.name}</strong>
            <small className="muted">
              <AccountStatus account={a} row={runtimeFor(data, a)} />
            </small>
          </span>
          <span aria-hidden="true">›</span>
        </button>
      ))}
    </>
  );
}
function identityForSettings(a: Account) {
  return JSON.stringify([a.id, a.name, a.pollIntervalSeconds, a.spaceIds]);
}
