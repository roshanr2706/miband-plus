import { type Lang, useCopy } from '../../lib/i18n';

export type TodaySubTab = 'overview' | 'health' | 'recovery' | 'strain';

export function resolveInitialSubTab(): TodaySubTab {
  if (typeof window === 'undefined') return 'overview';
  const p = new URLSearchParams(window.location.search).get('sub');
  return p === 'health' || p === 'recovery' || p === 'strain' ? p : 'overview';
}

export function TodaySubNav({
  lang,
  value,
  onChange,
}: {
  lang: Lang;
  value: TodaySubTab;
  onChange: (sub: TodaySubTab) => void;
}) {
  const t = useCopy(lang);
  const items: Array<{ id: TodaySubTab; label: string }> = [
    { id: 'overview', label: t.subOverview },
    { id: 'health', label: t.subHealth },
    { id: 'recovery', label: t.recovery },
    { id: 'strain', label: t.strain },
  ];
  return (
    <nav
      aria-label={t.tabToday}
      className="grid grid-cols-4 border-b border-outline-variant text-center"
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onChange(item.id)}
            className={`-mb-px truncate border-b-2 pb-2 font-label text-label-sm uppercase transition-colors ${
              active
                ? 'border-on-surface text-on-surface'
                : 'border-transparent text-on-variant hover:text-on-surface'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}
