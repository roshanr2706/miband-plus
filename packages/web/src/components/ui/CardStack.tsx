import { ArrowDown, ArrowUp, Eye, EyeOff, SlidersHorizontal } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';

export interface StackItem {
  /** Stable id, saved in the layout. */
  id: string;
  /** Name shown in edit mode. */
  label: string;
  /** The card; null when it has nothing to show today (kept in the layout, not rendered). */
  node: ReactNode | null;
  /** Spans both columns on wide screens. */
  wide?: boolean;
}

interface PageLayout {
  order: string[];
  hidden: string[];
}

const STORAGE_KEY = 'miband_pulse_card_layout_v1';
const CHANGE_EVENT = 'miband-pulse-card-layout';

function readAll(): Record<string, PageLayout> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PageLayout>) : {};
  } catch {
    return {};
  }
}

function writePage(pageKey: string, layout: PageLayout | null): void {
  try {
    const all = readAll();
    if (layout) all[pageKey] = layout;
    else delete all[pageKey];
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(all));
    globalThis.dispatchEvent?.(new Event(CHANGE_EVENT));
  } catch {
    // Storage unavailable: the layout simply is not saved.
  }
}

/** Saved order first, then any cards added since (in their default place). */
export function resolveOrder(ids: string[], saved: PageLayout | undefined): string[] {
  if (!saved) return ids;
  const known = saved.order.filter((id) => ids.includes(id));
  const fresh = ids.filter((id) => !known.includes(id));
  const out = [...known];
  for (const id of fresh) {
    const at = ids.indexOf(id);
    const before = ids
      .slice(0, at)
      .reverse()
      .find((x) => out.includes(x));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, id);
  }
  return out;
}

function usePageLayout(pageKey: string): PageLayout | undefined {
  const [layout, setLayout] = useState<PageLayout | undefined>(() => readAll()[pageKey]);
  useEffect(() => {
    const sync = () => setLayout(readAll()[pageKey]);
    sync();
    globalThis.addEventListener?.(CHANGE_EVENT, sync);
    return () => globalThis.removeEventListener?.(CHANGE_EVENT, sync);
  }, [pageKey]);
  return layout;
}

/**
 * A page's cards in the user's chosen order, with hidden cards left out. "Edit cards" at the
 * bottom lists every card with move up / move down / show-hide; the layout is saved per page in
 * localStorage.
 */
export function CardStack({
  pageKey,
  lang,
  items,
  className = 'flex flex-col gap-4',
}: {
  pageKey: string;
  lang: Lang;
  items: StackItem[];
  className?: string;
}) {
  const t = useCopy(lang);
  const saved = usePageLayout(pageKey);
  const [editing, setEditing] = useState(false);
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const order = resolveOrder(ids, saved);
  const hidden = new Set(saved?.hidden ?? []);
  const byId = new Map(items.map((i) => [i.id, i]));

  const save = useCallback(
    (nextOrder: string[], nextHidden: Set<string>) =>
      writePage(pageKey, { order: nextOrder, hidden: [...nextHidden] }),
    [pageKey],
  );
  // Read the stored layout on every change so quick successive taps never save stale state.
  const current = () => {
    const page = readAll()[pageKey];
    return { order: resolveOrder(ids, page), hidden: new Set(page?.hidden ?? []) };
  };
  const move = (id: string, dir: -1 | 1) => {
    const cur = current();
    const next = [...cur.order];
    const at = next.indexOf(id);
    const to = at + dir;
    if (to < 0 || to >= next.length) return;
    [next[at], next[to]] = [next[to], next[at]];
    save(next, cur.hidden);
  };
  const toggle = (id: string) => {
    const cur = current();
    if (cur.hidden.has(id)) cur.hidden.delete(id);
    else cur.hidden.add(id);
    save(cur.order, cur.hidden);
  };

  return (
    <div className={className}>
      {order.map((id) => {
        const item = byId.get(id);
        if (!item || item.node == null || hidden.has(id)) return null;
        return (
          <div key={id} className={item.wide ? 'lg:col-span-2' : undefined}>
            {item.node}
          </div>
        );
      })}

      {editing ? (
        <section
          aria-label={t.customizeCards}
          className="flex flex-col gap-2 rounded-2xl bg-surface-low p-4 lg:col-span-2"
        >
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-label text-label-sm uppercase text-on-surface">
              {t.customizeCards}
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => writePage(pageKey, null)}
                className="rounded-full px-3 py-1 font-label text-label-sm uppercase text-on-variant hover:text-on-surface"
              >
                {t.resetLayout}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-full bg-on-surface px-3 py-1 font-label text-label-sm uppercase text-surface"
              >
                {t.doneEditing}
              </button>
            </div>
          </header>
          <ul className="flex flex-col gap-1.5">
            {order.map((id, idx) => {
              const item = byId.get(id);
              if (!item) return null;
              const isHidden = hidden.has(id);
              return (
                <li
                  key={id}
                  className="flex items-center gap-2 rounded-xl bg-surface-mid px-3 py-2"
                >
                  <span
                    className={`min-w-0 flex-1 truncate font-body text-body-md ${
                      isHidden ? 'text-outline line-through' : 'text-on-surface'
                    }`}
                  >
                    {item.label}
                  </span>
                  <button
                    type="button"
                    aria-label={t.moveUp}
                    disabled={idx === 0}
                    onClick={() => move(id, -1)}
                    className="rounded-md p-1.5 text-on-variant hover:bg-surface-high disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={t.moveDown}
                    disabled={idx === order.length - 1}
                    onClick={() => move(id, 1)}
                    className="rounded-md p-1.5 text-on-variant hover:bg-surface-high disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={isHidden ? t.showCard : t.hideCard}
                    aria-pressed={!isHidden}
                    onClick={() => toggle(id)}
                    className={`rounded-md p-1.5 hover:bg-surface-high ${
                      isHidden ? 'text-outline' : 'text-on-surface'
                    }`}
                  >
                    {isHidden ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="mx-auto inline-flex items-center lg:col-span-2 gap-1.5 rounded-full bg-surface-low px-4 py-2 font-label text-label-sm uppercase text-on-variant transition-colors hover:text-on-surface"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          {t.customizeCards}
        </button>
      )}
    </div>
  );
}
