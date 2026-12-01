import { useState } from 'react';
import { useT, request, runtimeFor, type Account, type Actions, type RuntimeAccount, type Snapshot } from './model';

interface Props extends Actions {
  data: Snapshot;
}
export function IntervalForm({
  initial,
  inherited,
  defaultValue,
  disabled,
  save,
}: {
  initial?: number | undefined;
  inherited?: boolean;
  defaultValue: number;
  disabled: boolean;
  save: (value: number | null) => Promise<boolean>;
}) {
  const t = useT();
  const [inherit, setInherit] = useState(Boolean(inherited && initial === undefined));
  const [seconds, setSeconds] = useState(String(initial ?? defaultValue));
  return (
    <form
      className="formcard interval-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save(inherit ? null : Number(seconds));
      }}
    >
      {inherited && (
        <label className="check">
          <input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} />
          {t('기본값 사용', 'Use default')} ({defaultValue}
          {t('초', 's')})
        </label>
      )}
      {!inherit && (
        <label className="field">
          {t('상태 확인 간격 (초)', 'Status update interval (seconds)')}
          <input
            type="number"
            min="15"
            max="3600"
            step="1"
            required
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
          />
          <small className="muted">{t('15초에서 3,600초 사이', '15 to 3,600 seconds')}</small>
        </label>
      )}
      <button className="secondary" disabled={disabled || (inherit ? initial === undefined : Number(seconds) === initial)}>
        {t('간격 저장', 'Save interval')}
      </button>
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

function AccountSettings({ account, data, write, busy }: Props & { account: Account }) {
  const t = useT(),
    row = runtimeFor(data, account);
  const [name, setName] = useState(account.name);
  const [spaces, setSpaces] = useState(account.spaceIds);
  const [remove, setRemove] = useState(false);
  const update = (patch: object) =>
    write('account', { revision: data.revision, accountId: account.id, ...patch }, t('저장했습니다.', 'Saved.'));
  return (
    <>
      <h2 className="section-title">{t('가져올 공간', 'Included spaces')}</h2>
      {row?.spaces.length ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void update({ spaceIds: spaces });
          }}
        >
          <label className="check">
            <input type="checkbox" checked={!spaces.length} onChange={() => setSpaces([])} />
            {t('모든 공간', 'All spaces')}
          </label>
          {row.spaces.map((space) => (
            <label className="check" key={space.id}>
              <input
                type="checkbox"
                checked={spaces.includes(space.id)}
                onChange={(e) =>
                  setSpaces(e.target.checked ? [...spaces, space.id] : spaces.filter((id) => id !== space.id))
                }
              />
              {row.spaces.find((p) => p.id === space.parentId)?.name} {space.name}
            </label>
          ))}
          <button className="secondary" disabled={busy || JSON.stringify(spaces) === JSON.stringify(account.spaceIds)}>
            {t('공간 저장', 'Save spaces')}
          </button>
        </form>
      ) : (
        <p className="muted">{t('조회된 공간이 없습니다.', 'No spaces available.')}</p>
      )}
      <details>
        <summary>{t('계정 설정', 'Account settings')}</summary>
        <form
          className="formcard"
          onSubmit={(e) => {
            e.preventDefault();
            void update({ name: name.trim() });
          }}
        >
          <label className="field">
            {t('계정 이름', 'Account name')}
            <input required value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="secondary" disabled={busy || !name.trim() || name.trim() === account.name}>
            {t('이름 저장', 'Save name')}
          </button>
        </form>
        <IntervalForm
          inherited
          initial={account.pollIntervalSeconds}
          defaultValue={data.pollIntervalSeconds}
          disabled={busy}
          save={(pollIntervalSeconds) => update({ pollIntervalSeconds })}
        />
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => void update({ enabled: !account.enabled })}>
            {account.enabled ? t('연결 일시 중지', 'Pause connection') : t('연결 재개', 'Resume connection')}
          </button>
          <button className="plain danger" onClick={() => setRemove(!remove)}>
            {t('계정 삭제', 'Remove account')}
          </button>
        </div>
        {remove && (
          <div className="warning">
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
  const [id, setId] = useState(''),
    [credentialTarget, setCredentialTarget] = useState<string | null>(null);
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
        <button className="back" onClick={() => setId('')}>
          ‹ {t('계정', 'Accounts')}
        </button>
        <header className="pagehead">
          <h1>{account.name}</h1>
          <AccountStatus account={account} row={row} />
        </header>
        {row?.lastSuccessAt && (
          <p className="muted">
            {t('마지막 확인', 'Last checked')} · {new Date(row.lastSuccessAt).toLocaleString()}
          </p>
        )}
        {row?.nextAttemptAt && (
          <p className="muted">
            {t('다음 확인', 'Next check')} · {new Date(row.nextAttemptAt).toLocaleString()}
          </p>
        )}
        <div className="actions">
          <button
            className="secondary"
            disabled={busy || !account.enabled}
            onClick={() =>
              void write(
                'refresh',
                { accountId: account.id, revision: data.revision },
                t('동기화를 요청했습니다.', 'Sync requested.'),
              )
            }
          >
            {t('기기·공간 동기화', 'Sync devices and spaces')}
          </button>
          <button className="plain" onClick={() => setCredentialTarget(owner!)}>
            {t('API 키 교체', 'Replace API key')}
          </button>
        </div>
        <AccountSettings {...props} account={account} key={identityForSettings(account)} />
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
