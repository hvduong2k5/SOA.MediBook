import { useEffect, useState } from 'react';
import './MonthCalendar.css';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

function parseIso(iso: string): Date {
  const [year = 0, month = 1, day = 1] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function toIso(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function sameMonth(a: Date, year: number, month: number): boolean {
  return a.getFullYear() === year && a.getMonth() === month;
}

export interface MonthCalendarProps {
  value: string;
  onChange: (isoDate: string) => void;
  minDate?: string;
  ariaLabel?: string;
}

export function MonthCalendar({
  value,
  onChange,
  minDate,
  ariaLabel = 'Chọn ngày khám',
}: MonthCalendarProps) {
  const selected = parseIso(value);
  const [viewYear, setViewYear] = useState(selected.getFullYear());
  const [viewMonth, setViewMonth] = useState(selected.getMonth());

  useEffect(() => {
    const next = parseIso(value);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }, [value]);

  const firstWeekday = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const min = minDate ? parseIso(minDate) : null;

  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const moveMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div className="ui-calendar" role="group" aria-label={ariaLabel}>
      <div className="ui-calendar__header">
        <button
          type="button"
          className="ui-calendar__nav"
          aria-label="Tháng trước"
          onClick={() => moveMonth(-1)}
        >
          ‹
        </button>
        <span className="ui-calendar__month" aria-live="polite">
          Tháng {viewMonth + 1}/{viewYear}
        </span>
        <button
          type="button"
          className="ui-calendar__nav"
          aria-label="Tháng sau"
          onClick={() => moveMonth(1)}
        >
          ›
        </button>
      </div>

      <div className="ui-calendar__weekdays" aria-hidden="true">
        {WEEKDAYS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      <div className="ui-calendar__grid">
        {cells.map((day, index) => {
          if (day === null) {
            return <span key={`empty-${index}`} className="ui-calendar__empty" aria-hidden="true" />;
          }

          const date = new Date(viewYear, viewMonth, day);
          const iso = toIso(date);
          const isSelected = sameMonth(selected, viewYear, viewMonth) && selected.getDate() === day;
          const isDisabled = min !== null && date.getTime() < min.getTime();

          return (
            <button
              key={iso}
              type="button"
              className={`ui-calendar__day ${isSelected ? 'ui-calendar__day--selected' : ''}`.trim()}
              aria-label={`${day} tháng ${viewMonth + 1}, ${viewYear}`}
              aria-pressed={isSelected}
              disabled={isDisabled}
              onClick={() => onChange(iso)}
            >
              {day}
            </button>
          );
        })}
      </div>

      <div className="ui-calendar__legend">
        <span>
          <i className="ui-calendar__dot ui-calendar__dot--selected" aria-hidden="true" /> Đang chọn
        </span>
        <span>
          <i className="ui-calendar__dot ui-calendar__dot--available" aria-hidden="true" /> Còn lịch
          trống
        </span>
      </div>
    </div>
  );
}
