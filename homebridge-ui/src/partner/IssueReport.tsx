import { useRef, useState } from 'react';
import { request, useT, type Actions } from './model';

interface Diagnostics {
  version: string;
  node: string;
  platform: string;
  accounts: { status: string; inventoryComplete: boolean; lastSuccessAt?: string; nextAttemptAt?: string; httpStatus?: number }[];
  devices: {
    account: number; model?: string; modelSource?: 'cloud' | 'legacy'; type?: string;
    available: boolean; capabilityRefreshFailed: boolean; lastPollAt?: string; capabilities: string[];
  }[];
  deviceCount: number;
  logs: string[];
  warnings: string[];
}

export function IssueReport({ run, busy }: Actions) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selected, setSelected] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);

  function prepare() {
    void run(async () => {
      const info = await request<Diagnostics>('report');
      setCopied(false);
      setSelected(false);
      setDraft([
        t('### 문제', '### Problem'),
        t('- 재현 단계 / 문제 발생 시각: ', '- Steps to reproduce / incident time: '),
        t('- 관련 기기 번호: ', '- Affected device number: '),
        t('- 기대한 결과: ', '- Expected result: '),
        t('- 실제 결과: ', '- Actual result: '),
        '',
        t('### 실행 환경과 계정', '### Environment and accounts'),
        'Hejhome ' + info.version + ' · Node.js ' + info.node + ' · ' + info.platform,
        ...info.accounts.map((account, index) => [
          t('계정', 'Account') + ' ' + (index + 1),
          account.status,
          account.inventoryComplete ? t('목록 동기화 완료', 'Inventory complete') : t('목록 동기화 미완료', 'Inventory incomplete'),
          account.httpStatus && 'HTTP ' + account.httpStatus,
          account.lastSuccessAt && t('마지막 동기화 성공', 'Last successful sync') + ': ' + account.lastSuccessAt,
          account.nextAttemptAt && t('다음 시도', 'Next attempt') + ': ' + account.nextAttemptAt,
        ].filter(Boolean).join(' · ')),
        '',
        t('### 기기 정보', '### Device information'),
        t('조회된 기기', 'Discovered devices') + ': ' + info.deviceCount,
        ...info.devices.map((device, index) => [
          (index + 1) + '. ' + t('계정', 'Account') + ' ' + device.account,
          device.model ? device.model + (device.modelSource === 'legacy' ? t(' (이전 기기 기록)', ' (legacy inventory)') : '')
            : t('모델 번호 미제공', 'Model number unavailable'),
          device.type,
          device.available ? t('사용 가능', 'Available') : t('확인 필요', 'Check status'),
          device.capabilityRefreshFailed && t('제어 기능 조회 실패', 'Capability fetch failed'),
          device.lastPollAt && t('마지막 상태 조회', 'Last state read') + ': ' + device.lastPollAt,
          device.capabilities.join(', '),
        ].filter(Boolean).join(' · ')),
        '',
        t('### 최근 Partners API 호출 (UTC, 최대 50건)', '### Recent Partners API calls (UTC, up to 50)'),
        '~~~text',
        ...(info.logs.length ? info.logs : [t('수집된 호출이 없습니다. 문제를 재현한 뒤 초안을 다시 생성해 주세요.', 'No calls captured. Reproduce the issue and regenerate the draft.')]),
        '~~~',
        ...(info.warnings.length ? [
          '', t('### 최근 플러그인 경고', '### Recent plugin warnings'), '~~~text', ...info.warnings, '~~~',
        ] : []),
      ].join('\n'));
    });
  }

  return (
    <section className="issue-report surface-panel">
      <div className="issue-report-heading">
        <h2>{t('문제 신고', 'Report a problem')}</h2>
        <button type="button" className="secondary" disabled={busy} onClick={prepare}>
          {t('이슈 리포트', 'Issue report')}
        </button>
      </div>
      {draft !== null && (
        <>
          <label className="field">
            {t('이슈 초안', 'Issue draft')}
            <textarea ref={editor} rows={12} value={draft} onChange={(event) => {
              setDraft(event.target.value);
              setCopied(false);
            }} />
          </label>
          <div className="form-actions">
            <a className="secondary" href="https://github.com/homebridge-plugins/homebridge-hejhome/issues/new" target="_blank" rel="noreferrer">
              {t('GitHub에서 이슈 열기', 'Open GitHub issue')}
            </a>
            <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => {
              try {
                await navigator.clipboard.writeText(draft);
                setCopied(true);
              } catch {
                editor.current?.focus();
                editor.current?.select();
                setSelected(true);
              }
            })}>
              {copied ? t('복사됨', 'Copied') : t('초안 복사', 'Copy draft')}
            </button>
          </div>
          {selected && <p className="muted">{t('선택된 초안을 복사해 주세요.', 'Copy the selected draft.')}</p>}
        </>
      )}
    </section>
  );
}
