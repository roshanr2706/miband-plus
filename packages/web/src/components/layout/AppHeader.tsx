import { useEffect, useRef } from 'react';
import { Activity, BarChart3, Check, ChevronDown, Flame, Settings, User } from 'lucide-react';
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
      el.classList.toggle('border-zinc-200/80', scrolled);
      el.classList.toggle('shadow-2xs', scrolled);
      el.classList.toggle('dark:border-white/10', scrolled);
      el.classList.toggle('dark:shadow-none', scrolled);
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
      className="safe-header-top fixed inset-x-0 top-0 z-30 border-b border-transparent bg-zinc-100 transition-[border-color,box-shadow] duration-200 dark:bg-zinc-950"
    >
      <div className="safe-x relative z-10 mx-auto flex h-[52px] max-w-6xl items-center justify-between gap-1 sm:gap-2 md:grid md:h-[56px] md:grid-cols-[1fr_auto_1fr] md:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 justify-self-start">
          <span className="shrink-0 whitespace-nowrap text-[13px] font-semibold uppercase tracking-[0.18em] text-zinc-900 dark:text-zinc-50 md:text-sm">
            {t.appName}
          </span>
          {IS_DEMO_MODE && (
            <a
              href={isNightlyDemo ? '../../' : '../'}
              title={isNightlyDemo ? `MiBand Pulse v${buildEnvVersion}` : 'MiBand Pulse'}
              className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-300"
            >
              {isNightlyDemo ? 'Nightly' : 'Demo'}
            </a>
          )}
        </div>

        {/* Tablet & Desktop segmented navigation (strictly centered) */}
        <nav
          aria-label="Primary"
          className="hidden items-center gap-1 justify-self-center rounded-full bg-white p-1 dark:bg-zinc-900 md:flex"
        >
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onSelectTab(item.id)}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-xs font-medium transition lg:px-3.5 ${
                  active
                    ? 'bg-zinc-900 text-zinc-50 dark:bg-zinc-50 dark:text-zinc-950'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2 justify-self-end">
          {showUserBadge && currentUser && (
            <div ref={switcherRef} className="relative">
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
                    : `${currentUser.displayName} — ${t.tabSettings}`
                }
                aria-haspopup={!authRequired && familyUsers.length > 1 ? 'menu' : undefined}
                aria-expanded={!authRequired && familyUsers.length > 1 ? switcherOpen : undefined}
                className="flex h-8 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <User className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
                <span className="max-w-[96px] truncate sm:max-w-[120px]">
                  {currentUser.displayName}
                </span>
                {!authRequired && familyUsers.length > 1 && (
                  <ChevronDown className="h-3 w-3 shrink-0 text-zinc-400" />
                )}
              </button>

              {switcherOpen && !authRequired && familyUsers.length > 1 && (
                <div
                  role="menu"
                  aria-label={t.switchMemberLabel}
                  className="absolute right-0 top-10 z-40 w-44 rounded-xl border border-zinc-200 bg-white p-1 shadow-xl dark:border-white/10 dark:bg-zinc-900"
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
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                          active
                            ? 'bg-emerald-500/15 font-medium text-emerald-700 dark:text-emerald-400'
                            : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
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
          )}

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
