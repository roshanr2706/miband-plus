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
      className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-outline-variant bg-surface-lowest md:hidden"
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
              className={`flex flex-col items-center gap-1 pb-1 pt-2 font-label text-label-lg transition active:scale-95 ${
                active ? 'text-on-surface' : 'text-on-variant hover:text-on-surface'
              }`}
            >
              <Icon
                className="h-5 w-5"
                strokeWidth={active ? 2.4 : 1.8}
                fill={active ? 'currentColor' : 'none'}
                fillOpacity={active ? 0.25 : 0}
                aria-hidden="true"
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
