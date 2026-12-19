import { ApiError } from '@/api/errors';
import type { SlotAvailabilityItem } from '@/api/types';

export function durationMinutes(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const [sh = 0, sm = 0] = start.split(':').map(Number);
  const [eh = 0, em = 0] = end.split(':').map(Number);
  if ([sh, sm, eh, em].some((part) => Number.isNaN(part))) return null;
  const diff = eh * 60 + em - (sh * 60 + sm);
  return diff > 0 ? diff : null;
}

/**
 * Chỉ coi slot là hợp lệ khi đủ dữ liệu và còn chỗ nhận lịch.
 * Slot thiếu dữ liệu / không khả dụng sẽ bị chặn ngay ở tầng UI.
 */
export function isValidSlot(slot?: SlotAvailabilityItem): slot is SlotAvailabilityItem {
  return Boolean(
    slot &&
      slot.slotId &&
      slot.doctorId &&
      slot.date &&
      slot.startTime &&
      slot.endTime &&
      slot.status === 'AVAILABLE' &&
      slot.remaining > 0,
  );
}

export function mapBookingError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'SLOT_ALREADY_BOOKED':
        return 'Khung giờ này vừa được người khác đặt. Vui lòng chọn khung giờ khác.';
      case 'SLOT_NOT_AVAILABLE':
      case 'INVALID_STATE_TRANSITION':
        return 'Khung giờ không còn trống hoặc giữ chỗ không còn hiệu lực. Vui lòng chọn lại khung giờ.';
      case 'RESERVATION_EXPIRED':
        return 'Thời gian giữ chỗ đã hết hạn. Vui lòng chọn lại khung giờ.';
      case 'IDEMPOTENCY_KEY_REUSED':
        return 'Yêu cầu trước đã được xử lý với dữ liệu khác. Vui lòng thử lại.';
      case 'FORBIDDEN':
        return 'Bạn không có quyền đặt lịch tại cơ sở này.';
      case 'VALIDATION_ERROR':
        return err.message || 'Thông tin đặt lịch chưa hợp lệ.';
      default:
        return 'Không thể hoàn tất đặt lịch. Vui lòng thử lại.';
    }
  }
  return 'Đã có lỗi kết nối. Vui lòng thử lại.';
}

function toMinutes(time: string): number | null {
  const [hour, minute] = time.split(':').map(Number);
  if (hour === undefined || minute === undefined) return null;
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
  return hour * 60 + minute;
}

/** Hai khoảng giờ giao nhau theo nửa mở [start, end). */
export function timeRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  const aS = toMinutes(aStart);
  const aE = toMinutes(aEnd);
  const bS = toMinutes(bStart);
  const bE = toMinutes(bEnd);
  if (aS === null || aE === null || bS === null || bE === null) return false;
  return aS < bE && bS < aE;
}

/** Khoảng UTC phủ trọn một ngày giờ phòng khám (ICT, UTC+7). */
export function ictDayRange(date: string): { from: string; to: string } {
  return { from: `${date}T00:00:00.000Z`, to: `${date}T16:59:59.999Z` };
}
