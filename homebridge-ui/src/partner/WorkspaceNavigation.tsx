import { useEffect, useRef, useState } from 'react';
import { Cross2Icon, HamburgerMenuIcon, MagnifyingGlassIcon, MixerHorizontalIcon, PersonIcon, QuestionMarkCircledIcon } from '@radix-ui/react-icons';
import { identity, restoreNavigationFocus, runtimeFor, useT, type Snapshot } from './model';
import type { ReactNode, TouchEvent } from 'react';
import hejhomeWordmark from '../../../branding/hejhome-wordmark.svg';

type Tab = 'devices' | 'accounts' | 'settings' | 'support';
export interface Destination { tab: Tab; item?: string | undefined }

function DeviceGridIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="4" y="4" width="6" height="6" rx="1.3" />
      <rect x="14" y="4" width="6" height="6" rx="1.3" />
      <rect x="4" y="14" width="6" height="6" rx="1.3" />
      <rect x="14" y="14" width="6" height="6" rx="1.3" />
    </svg>
  );
}

export function WorkspaceNavigation({ data, current, busy, onNavigate, children }: {
  data: Snapshot | null; current: Destination; busy: boolean;
  onNavigate: (destination: Destination) => void; children: ReactNode;
}) {
  const t = useT();
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 600px)').matches);
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState('');
  const menu = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ x: number; y: number } | null>(null);
  const open = compact && drawer;
  const nav = [
    { tab: 'devices', icon: DeviceGridIcon, label: t('장치', 'Devices') },
    { tab: 'accounts', icon: PersonIcon, label: t('계정', 'Accounts') },
    { tab: 'settings', icon: MixerHorizontalIcon, label: t('설정', 'Settings') },
    { tab: 'support', icon: QuestionMarkCircledIcon, label: t('지원', 'Support') },
  ] as const;
  const sections: Array<Destination & { label: string; context: string; terms: string }> = [
    { tab: 'settings', item: 'language', label: t('표시 언어', 'Display language'),
      context: t('설정', 'Settings'), terms: '언어 번역 language translation 言語 语言 語言 locale' },
    { tab: 'settings', item: 'interval', label: t('기본 상태 확인 간격', 'Default status update interval'),
      context: t('설정', 'Settings'), terms: '조회 주기 동기화 polling interval' },
    { tab: 'settings', item: 'bridge', label: t('브리지 옵션', 'Bridge options'),
      context: t('설정', 'Settings'), terms: 'Matter HomeKit 적응형 조명 adaptive lighting' },
    { tab: 'support', label: t('이슈 리포트', 'Issue report'), context: t('지원', 'Support'), terms: '문제 로그 버그 diagnostics logs bug' },
  ];
  const results = [
    ...nav.map((x) => ({ ...x, context: '', terms: '', item: undefined })),
    ...sections,
    ...((data?.accounts ?? []).flatMap((account) => {
      const runtime = data && runtimeFor(data, account);
      return [
        { tab: 'accounts' as const, item: account.id, label: account.name, context: t('계정', 'Account'), terms: 'API 키 공간 동기화' },
        ...((runtime?.devices ?? []).map(({ device, spaceIds }) => {
          const place = runtime?.spaces.filter((s) => spaceIds.includes(s.id)).map((s) => s.name).join(' · ') ?? '';
          const item = identity(account.id, device.id);
          return { tab: 'devices' as const, item, label: data?.preferences[item]?.name ?? device.name, context: place || account.name,
            terms: [account.name, device.name, place].join(' ') };
        })),
      ];
    })),
  ];
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? results.filter((item) => {
    const haystack = [item.label, item.context, item.terms].join(' ').toLocaleLowerCase();
    return words.every((word) => haystack.includes(word));
  }).slice(0, 25) : [];
  useEffect(() => {
    const media = window.matchMedia('(max-width: 600px)');
    const update = (event: MediaQueryListEvent) => {
      setCompact(event.matches);
      setDrawer(false);
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (open) {
      document.getElementById('workspace-drawer-close')?.focus();
    }
  }, [open]);

  function closeDrawer() {
    setDrawer(false);
    requestAnimationFrame(() => menu.current?.focus());
  }

  function choose(destination: Destination) {
    setQuery('');
    setDrawer(false);
    onNavigate(destination);
    if (compact || query.trim()) {
      restoreNavigationFocus(() => {
        const heading = content.current?.querySelector<HTMLElement>('h1');
        if (heading) {
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
      });
    }
  }

  function touchStart(event: TouchEvent) {
    const touch = event.touches[0];
    const left = event.currentTarget.getBoundingClientRect().left;
    gesture.current = compact && !drawer && touch && event.touches.length === 1 && touch.clientX - left <= 22
      ? { x: touch.clientX, y: touch.clientY } : null;
  }

  function touchEnd(event: TouchEvent) {
    const start = gesture.current;
    gesture.current = null;
    const touch = event.changedTouches[0];
    if (start && touch && touch.clientX - start.x >= 56 && Math.abs(touch.clientY - start.y) <= 36) {
      setDrawer(true);
    }
  }

  return (
    <div
      className="workspace"
      data-drawer-open={open}
      onTouchStart={touchStart}
      onTouchEnd={touchEnd}
      onTouchCancel={() => {
        gesture.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Tab' && open) {
          const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
            '.workspace-sidebar :is(button:not(:disabled), input)',
          )];
          const first = focusable[0], last = focusable.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          closeDrawer();
        } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          if (compact) {
            setDrawer(true);
            requestAnimationFrame(() => search.current?.focus());
          } else {
            search.current?.focus();
          }
        }
      }}
    >
      {open && <div className="workspace-scrim" aria-hidden="true" onClick={closeDrawer} />}
      <aside id="workspace-sidebar" className="workspace-sidebar"
        role={open ? 'dialog' : undefined} aria-modal={open || undefined} aria-label={t('설정 메뉴', 'Settings menu')}>
        <header className="workspace-sidebar-head">
          <div className="workspace-brand">
            <img src={hejhomeWordmark} alt="Hejhome" width="112" height="28" />
            <span>for Homebridge</span>
          </div>
          <button type="button" id="workspace-drawer-close" className="workspace-icon workspace-close"
            aria-label={t('메뉴 닫기', 'Close menu')} onClick={closeDrawer}><Cross2Icon aria-hidden="true" /></button>
        </header>
        <form className="workspace-search" role="search" onSubmit={(event) => {
          event.preventDefault();
          if (!busy && matches[0]) {
            choose(matches[0]);
          }
        }}>
          <MagnifyingGlassIcon aria-hidden="true" />
          <input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={t('설정 검색', 'Search settings')} aria-label={t('통합 검색', 'Search all settings')} />
        </form>
        <nav className="workspace-nav" aria-label={t('설정 탐색', 'Settings navigation')}>
          {words.length ? (
            matches.length ? matches.map((result, index) => (
              <button key={JSON.stringify([result.tab, result.item, index])} type="button" disabled={busy} onClick={() => choose(result)}>
                <span>{result.label}{result.context && <small>{result.context}</small>}</span>
              </button>
            )) : <p className="muted" role="status">{t('검색 결과 없음', 'No results')}</p>
          ) : nav.map(({ tab, icon: Icon, label }) => (
            <button key={tab} type="button" aria-current={tab === current.tab ? 'page' : undefined}
              disabled={busy} onClick={() => choose({ tab })}>
              <span className={'workspace-glyph ' + tab}><Icon aria-hidden="true" /></span>{label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="workspace-content" ref={content} inert={open || undefined}>
        <div className="workspace-mobile-bar">
          <button ref={menu} type="button" className="workspace-icon" aria-controls="workspace-sidebar"
            aria-expanded={open} aria-label={t('메뉴 열기', 'Open menu')} onClick={() => setDrawer(true)}>
            <HamburgerMenuIcon aria-hidden="true" />
          </button>
          <span>{nav.find((item) => item.tab === current.tab)?.label}</span>
        </div>
        {children}
      </div>
    </div>
  );
}
