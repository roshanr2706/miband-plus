import { type ReactNode, useEffect, useRef } from 'react';
import { Activity, BarChart3, Check, Flame, Loader2, Settings, User, Watch } from 'lucide-react';
import { useDismissableOverlay } from '../../hooks/useDismissableOverlay';
import { IS_DEMO_MODE } from '../../lib/demoMode';
import { copy, type CopyDict, type Lang, useCopy } from '../../lib/i18n';
import type { AuthUser, FamilyMemberSummary } from '../../lib/types';

export type AppTab = 'today' | 'trends' | 'activity' | 'settings';

export function buildNavItems(lang: Lang, dict?: CopyDict) {
  const t = dict ?? copy[lang];
  return [
    { id: 'today' as const, label: t.tabToday, icon: Activity },
    { id: 'trends' as const, label: t.tabTrends, icon: BarChart3 },
    { id: 'activity' as const, label: t.tabActivity, icon: Flame },
    { id: 'settings' as const, label: t.tabSettings, icon: Settings },
  ];
}

interface AppHeaderProps {
  lang: Lang;
  tab: AppTab;
  effectiveSyncing: boolean;
  isNightlyDemo: boolean;
  buildEnvVersion: string;
  authRequired: boolean;
  multiUser: boolean;
  currentUser: AuthUser | null;
  familyUsers: FamilyMemberSummary[];
  switcherOpen: boolean;
  onSetSwitcherOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  onSelectTab: (tab: AppTab) => void;
  onSwitchUser: (userId: string) => void;
  center?: ReactNode;
  miConnected: boolean;
  onSyncNow: () => void;
}

export function AppHeader({
  lang,
  tab,
  effectiveSyncing,
  isNightlyDemo,
  buildEnvVersion,
  authRequired,
  multiUser,
  currentUser,
  familyUsers,
  switcherOpen,
  onSetSwitcherOpen,
  onSelectTab,
  onSwitchUser,
  center,
  miConnected,
  onSyncNow,
}: AppHeaderProps) {
  const t = useCopy(lang);
  const headerRef = useRef<HTMLElement>(null);
  const switcherRef = useRef<HTMLDivElement>(null);
  const navItems = buildNavItems(lang, t);

  // Toggle pinned header border/shadow via DOM ref so scrolling never re-renders <App>
  useEffect(() => {
    let wasScrolled = false;
    function onScroll() {
      const scrolled = window.scrollY > 6;
      if (scrolled === wasScrolled) return;
      wasScrolled = scrolled;
      const el = headerRef.current;
      if (!el) return;
      el.classList.toggle('border-transparent', !scrolled);
      el.classList.toggle('border-outline-variant', scrolled);
    }
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useDismissableOverlay({
    open: switcherOpen,
    onDismiss: () => onSetSwitcherOpen(false),
    refs: [switcherRef],
    stopBackImmediatePropagation: false,
  });

  const showUserBadge = currentUser !== null && (multiUser || currentUser.id !== 'default');

  return (
    <header
      ref={headerRef}
      className="safe-header-top fixed inset-x-0 top-0 z-30 border-b border-transparent bg-surface transition-[border-color,box-shadow] duration-200"
    >
      <div className="safe-x relative z-10 mx-auto grid h-[60px] max-w-6xl grid-cols-[auto_1fr_auto] items-center gap-3 md:h-[64px] md:px-6 lg:px-8">
        {/* Left: profile avatar (member switcher when several family members exist) */}
        <div ref={switcherRef} className="relative justify-self-start">
          <button
            type="button"
            onClick={() => {
              if (!authRequired && familyUsers.length > 1) {
                onSetSwitcherOpen((v) => !v);
              } else {
                onSelectTab('settings');
              }
            }}
            aria-label={
              !authRequired && familyUsers.length > 1
                ? t.switchMemberLabel
                : `${currentUser?.displayName ?? t.appName} — ${t.tabSettings}`
            }
            aria-haspopup={!authRequired && familyUsers.length > 1 ? 'menu' : undefined}
            aria-expanded={!authRequired && familyUsers.length > 1 ? switcherOpen : undefined}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-high font-title text-title-md text-on-surface transition hover:bg-surface-highest"
          >
            {showUserBadge && currentUser?.displayName ? (
              <span aria-hidden="true">{(currentUser?.displayName || '').trim().charAt(0).toUpperCase()}</span>
            ) : (
              <User className="h-4 w-4 text-on-variant" aria-hidden="true" />
            )}
          </button>

          {switcherOpen && !authRequired && familyUsers.length > 1 && currentUser && (
            <div
              role="menu"
              aria-label={t.switchMemberLabel}
              className="absolute left-0 top-11 z-40 w-48 rounded-xl bg-surface-mid p-1 shadow-xl"
            >
              {familyUsers.map((member) => {
                const active = member.id === currentUser.id;
                return (
                  <button
                    key={member.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => onSwitchUser(member.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left font-body text-body-md transition ${
                      active ? 'bg-surface-high text-on-surface' : 'text-on-variant hover:bg-surface-high'
                    }`}
                  >
                    <span className="truncate">{member.displayName}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Centre: date pill on Today, range label elsewhere; desktop adds the tab bar */}
        <div className="flex min-w-0 items-center justify-center gap-3 justify-self-center">
          {center}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-1 rounded-full bg-surface-high p-1 md:flex"
          >
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectTab(item.id)}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 font-label text-label-sm uppercase transition ${
                    active ? 'bg-on-surface text-surface' : 'text-on-variant hover:text-on-surface'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: band status — tap to sync */}
        <div className="flex items-center gap-1.5 justify-self-end">
          {IS_DEMO_MODE && (
            <a
              href={isNightlyDemo ? '../../' : '../'}
              title={isNightlyDemo ? `MiBand Pulse v${buildEnvVersion}` : 'MiBand Pulse'}
              className="font-mono text-mono-sm text-on-variant hover:text-on-surface"
            >
              {isNightlyDemo ? 'nightly' : 'demo'}
            </a>
          )}
          <button
            type="button"
            onClick={onSyncNow}
            disabled={effectiveSyncing}
            aria-label={effectiveSyncing ? t.syncing : t.syncNow}
            title={effectiveSyncing ? t.syncing : t.syncNow}
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-on-variant transition hover:text-on-surface disabled:opacity-80"
          >
            {effectiveSyncing ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Watch className="h-5 w-5" aria-hidden="true" />
            )}
            <span
              aria-hidden="true"
              className={`absolute right-1 top-1 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${
                miConnected ? 'bg-recovery-green' : 'bg-outline'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Hairline sync progress indicator along pinned header bottom edge */}
      {effectiveSyncing && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[2px] overflow-hidden bg-zinc-300/40 dark:bg-zinc-700/40"
        >
          <div className="animate-sync-slide h-full w-1/3 rounded-full bg-zinc-700 dark:bg-zinc-300" />
        </div>
      )}
    </header>
  );
}
