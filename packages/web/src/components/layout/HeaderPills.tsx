import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type Lang, useCopy } from '../../lib/i18n';
import type { RecoveryResult } from '../../lib/types';
import { DatePickerPopover } from '../DatePickerPopover';

const PILL_CLS =
  'inline-flex items-center gap-1 rounded-full bg-surface-high px-2 py-1 text-on-surface';
const ARROW_CLS =
  'flex h-7 w-7 items-center justify-center rounded-full text-on-variant transition hover:text-on-surface disabled:opacity-30';

/** Template header pill: ‹ TODAY › with the calendar picker on the label. */
export function HeaderDatePill({
  lang,
  selectedDate,
  todayDate,
  isToday,
  dayZones,
  onShiftDate,
  onSelectDate,
  onGoToday,
}: {
  lang: Lang;
  selectedDate: string;
  todayDate: string;
  isToday: boolean;
  dayZones?: Record<string, RecoveryResult['zone']>;
  onShiftDate: (delta: number) => void;
  onSelectDate: (isoDate: string) => void;
  onGoToday: () => void;
}) {
  const t = useCopy(lang);
  return (
    <div className={PILL_CLS}>
      <button
        type="button"
        aria-label={t.swipePrevDay}
        onClick={() => onShiftDate(-1)}
        className={ARROW_CLS}
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <DatePickerPopover
        lang={lang}
        selectedDate={selectedDate}
        todayDate={todayDate}
        isToday={isToday}
        label={isToday ? t.today : selectedDate.slice(5) || '—'}
        dayZones={dayZones}
        onSelectDate={onSelectDate}
        onGoToday={onGoToday}
      />
      <button
        type="button"
        aria-label={t.swipeNextDay}
        disabled={isToday}
        onClick={() => onShiftDate(1)}
        className={ARROW_CLS}
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Static header pill (range or screen name) for the other tabs. */
export function HeaderLabelPill({ label }: { label: string }) {
  return (
    <div className={`${PILL_CLS} px-4 py-2`}>
      <span className="font-label text-label-sm uppercase tracking-widest">{label}</span>
    </div>
  );
}
