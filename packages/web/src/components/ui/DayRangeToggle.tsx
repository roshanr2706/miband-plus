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
    <div className="flex gap-1 rounded-full bg-surface-low p-1">
      {options.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={days === d}
          onClick={() => onChangeDays(d)}
          className={`rounded-full px-3 py-1 font-label text-label-sm uppercase transition ${
            days === d
              ? 'bg-surface-lowest text-on-surface'
              : 'text-on-variant hover:text-on-surface'
          }`}
        >
          {d}D
        </button>
      ))}
    </div>
  );
}
