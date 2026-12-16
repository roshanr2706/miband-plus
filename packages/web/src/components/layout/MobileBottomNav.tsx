import { memo } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import { type AppTab, buildNavItems } from './AppHeader';

interface MobileBottomNavProps {
  lang: Lang;
  tab: AppTab;
  onSelectTab: (tab: AppTab) => void;
}

export const MobileBottomNav = memo(function MobileBottomNav({
  lang,
  tab,
  onSelectTab,
}: MobileBottomNavProps) {
  const t = useCopy(lang);
  const navItems = buildNavItems(lang, t);

  return (
    <nav
      aria-label="Primary"
      className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 md:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-4 px-2 pt-1.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectTab(item.id)}
              className={`relative flex flex-col items-center gap-1 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.08em] transition active:scale-95 ${
                active
                  ? 'text-zinc-900 dark:text-zinc-50'
                  : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-300'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute -top-1.5 h-0.5 w-8 rounded-full transition-colors ${
                  active ? 'bg-zinc-900 dark:bg-zinc-50' : 'bg-transparent'
                }`}
              />
              <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.8} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
