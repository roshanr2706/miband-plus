interface DayRangeToggleProps {
  days: number;
  onChangeDays: (days: number) => void;
  options?: readonly number[];
}

export function DayRangeToggle({
  days,
  onChangeDays,
  options = [7, 30, 60],
}: DayRangeToggleProps) {
  return (
    <div className="flex gap-1 rounded-full bg-white p-1 dark:bg-zinc-900">
      {options.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={days === d}
          onClick={() => onChangeDays(d)}
          className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
            days === d
              ? 'bg-zinc-900 text-white dark:bg-zinc-50 dark:text-zinc-950'
              : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
          }`}
        >
          {d}D
        </button>
      ))}
    </div>
  );
}
