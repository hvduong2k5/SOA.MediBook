import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  formatClockIct,
  formatDateVi,
  formatWeekRangeVi,
  ictDateOf,
  ictDateTimeUtc,
  ictDayEndUtc,
  ictDayStartUtc,
  ictToday,
  startOfWeekIso,
  weekDates,
} from '@/lib/clinicTime';

describe('clinicTime', () => {
  it('startOfWeekIso trả về thứ 2 của tuần chứa ngày', () => {
    expect(startOfWeekIso('2026-12-03')).toBe('2026-11-30');
    expect(startOfWeekIso('2026-11-30')).toBe('2026-11-30');
    expect(startOfWeekIso('2026-12-06')).toBe('2026-11-30');
  });

  it('weekDates trả đúng 7 ngày và đi qua năm mới', () => {
    expect(weekDates('2026-12-28')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(startOfWeekIso('2027-01-03')).toBe('2026-12-28');
  });

  it('addDaysIso và formatDateVi đúng qua tháng/năm', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(formatDateVi('2027-01-01')).toBe('01/01/2027');
  });

  it('formatWeekRangeVi hiển thị khoảng tuần', () => {
    expect(formatWeekRangeVi('2026-11-30')).toBe('30/11/2026 – 06/12/2026');
    expect(formatWeekRangeVi('2026-12-28')).toBe('28/12/2026 – 03/01/2027');
  });

  it('ictDateTimeUtc và ictDay* đổi giờ ICT sang UTC', () => {
    expect(ictDayStartUtc('2026-12-03')).toBe('2026-12-02T17:00:00.000Z');
    expect(ictDayEndUtc('2026-12-03')).toBe('2026-12-03T16:59:59.999Z');
    expect(ictDateTimeUtc('2026-12-03', '08:00')).toBe('2026-12-03T01:00:00.000Z');
    expect(ictDateTimeUtc('2026-12-03', '23:30')).toBe('2026-12-03T16:30:00.000Z');
  });

  it('ictDateOf và formatClockIct xử lý ca qua nửa đêm', () => {
    expect(ictDateOf('2026-12-03T17:00:00.000Z')).toBe('2026-12-04');
    expect(formatClockIct('2026-12-03T17:00:00.000Z')).toBe('00:00');
    expect(formatClockIct('2026-12-03T01:00:00.000Z')).toBe('08:00');
  });

  it('ictToday trả đúng định dạng YYYY-MM-DD', () => {
    expect(ictToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
