import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/errors';
import {
  ictDayRange,
  isValidSlot,
  mapBookingError,
  timeRangesOverlap,
} from '@/lib/booking';
import type { SlotAvailabilityItem } from '@/api/types';

const baseSlot: SlotAvailabilityItem = {
  slotId: 'slot-1',
  doctorId: 'doc-1',
  branchId: 'branch-1',
  date: '2026-12-02',
  startTime: '08:00',
  endTime: '08:30',
  remaining: 1,
  status: 'AVAILABLE',
};

describe('booking helpers', () => {
  it('coi slot chỉ hợp lệ khi AVAILABLE và còn chỗ', () => {
    expect(isValidSlot(baseSlot)).toBe(true);
    expect(isValidSlot({ ...baseSlot, remaining: 0, status: 'BOOKED' })).toBe(false);
    expect(isValidSlot({ ...baseSlot, slotId: '' })).toBe(false);
  });

  it('phát hiện trùng giờ theo nửa mở [start, end)', () => {
    expect(timeRangesOverlap('08:00', '08:30', '08:15', '08:45')).toBe(true);
    expect(timeRangesOverlap('08:00', '08:30', '08:30', '09:00')).toBe(false);
    expect(timeRangesOverlap('08:00', '08:30', '07:30', '08:00')).toBe(false);
  });

  it('chuyển ngày ICT sang khoảng UTC phủ trọn ngày', () => {
    expect(ictDayRange('2026-12-02')).toEqual({
      from: '2026-12-02T00:00:00.000Z',
      to: '2026-12-02T16:59:59.999Z',
    });
  });

  it('map lỗi booking theo code', () => {
    expect(
      mapBookingError(
        new ApiError({ status: 409, code: 'SLOT_ALREADY_BOOKED', message: 'x' }),
      ),
    ).toContain('vừa được người khác đặt');
    expect(
      mapBookingError(
        new ApiError({ status: 403, code: 'FORBIDDEN', message: 'x' }),
      ),
    ).toContain('không có quyền');
    expect(mapBookingError(new Error('boom'))).toContain('lỗi kết nối');
  });
});
