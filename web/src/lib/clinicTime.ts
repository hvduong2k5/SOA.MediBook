export const CLINIC_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLINIC_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const clockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Ngày hiện tại theo giờ phòng khám, dạng `YYYY-MM-DD`. */
export function ictToday(): string {
  return dateFormatter.format(new Date());
}

/** Ngày ICT của một ISO timestamp, dạng `YYYY-MM-DD`. */
export function ictDateOf(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

/** Giờ ICT của một ISO timestamp, dạng `HH:mm`. */
export function formatClockIct(iso: string): string {
  return clockFormatter.format(new Date(iso));
}

/** Cộng/trừ ngày trên một ngày lịch `YYYY-MM-DD`. */
export function addDaysIso(isoDate: string, days: number): string {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

/** Thứ 2 của tuần chứa ngày `isoDate`. */
export function startOfWeekIso(isoDate: string): string {
  const dayOfWeek = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return addDaysIso(isoDate, -((dayOfWeek + 6) % 7));
}

/** Đúng 7 ngày lịch bắt đầu từ `weekStart`. */
export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDaysIso(weekStart, index));
}

/** Định dạng ngày `YYYY-MM-DD` thành `dd/MM/yyyy`. */
export function formatDateVi(isoDate: string): string {
  const [year = '', month = '', day = ''] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

/** Khoảng tuần `dd/MM/yyyy – dd/MM/yyyy`. */
export function formatWeekRangeVi(weekStart: string): string {
  return `${formatDateVi(weekStart)} – ${formatDateVi(addDaysIso(weekStart, 6))}`;
}

/** 00:00 ICT của ngày `isoDate` dưới dạng ISO UTC. */
export function ictDayStartUtc(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00+07:00`).toISOString();
}

/** 23:59:59.999 ICT của ngày `isoDate` dưới dạng ISO UTC. */
export function ictDayEndUtc(isoDate: string): string {
  return new Date(`${isoDate}T23:59:59.999+07:00`).toISOString();
}

/** Giờ `HH:mm` ICT của ngày `isoDate` dưới dạng ISO UTC. */
export function ictDateTimeUtc(isoDate: string, time: string): string {
  return new Date(`${isoDate}T${time}:00+07:00`).toISOString();
}
