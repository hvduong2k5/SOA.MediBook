import { describe, expect, it } from 'vitest';
import type { QueueTicket } from '@/api/types';
import {
  mergeQueueOrdered,
  priorityLabel,
  splitQueueLanes,
  todayYmd,
} from '@/pages/reception/queueBoardModel';

function ticket(partial: Partial<QueueTicket> & { queueTicketId: string }): QueueTicket {
  return {
    patientId: 'p1',
    ticketCode: 'A001',
    ticketNumber: 1,
    status: 'WAITING',
    priorityScore: 300,
    checkedInAt: '2026-12-03T01:00:00.000Z',
    position: null,
    estimatedWaitMinutes: null,
    ...partial,
  };
}

describe('queueBoardModel', () => {
  it('hợp nhất WAITING và LATE theo đúng comparator server', () => {
    const waiting = [
      ticket({
        queueTicketId: 'w1',
        ticketCode: 'A014',
        priorityScore: 200,
        ticketNumber: 14,
        checkedInAt: '2026-12-03T02:05:00.000Z',
      }),
    ];
    const late = [
      ticket({
        queueTicketId: 'l1',
        ticketCode: 'A015',
        status: 'LATE',
        priorityScore: 200,
        ticketNumber: 15,
        checkedInAt: '2026-12-03T02:02:00.000Z',
      }),
    ];
    expect(mergeQueueOrdered([waiting, late]).map((item) => item.ticketCode)).toEqual([
      'A015',
      'A014',
    ]);
  });

  it('ưu tiên cao hơn đứng trước, cùng điểm xét check-in rồi ticketNumber', () => {
    const a = ticket({
      queueTicketId: 'a',
      ticketCode: 'A1',
      priorityScore: 300,
      ticketNumber: 2,
      checkedInAt: '2026-12-03T02:00:00.000Z',
    });
    const b = ticket({
      queueTicketId: 'b',
      ticketCode: 'A2',
      priorityScore: 300,
      ticketNumber: 1,
      checkedInAt: '2026-12-03T02:00:00.000Z',
    });
    const c = ticket({
      queueTicketId: 'c',
      ticketCode: 'A3',
      priorityScore: 100,
      ticketNumber: 3,
      checkedInAt: '2026-12-03T01:00:00.000Z',
    });
    expect(mergeQueueOrdered([[b, a], [c]]).map((item) => item.ticketCode)).toEqual([
      'A2',
      'A1',
      'A3',
    ]);
  });

  it('chia lane: chưa có phòng, đã có phòng, đang khám', () => {
    const merged = [
      ticket({ queueTicketId: 'x', ticketCode: 'A012', roomId: null }),
      ticket({ queueTicketId: 'y', ticketCode: 'A014', roomId: 'room-1' }),
    ];
    const lanes = splitQueueLanes(
      merged,
      [ticket({ queueTicketId: 'c', status: 'CALLED' })],
      [ticket({ queueTicketId: 'i', status: 'IN_PROGRESS' })],
    );
    expect(lanes.unassigned.map((item) => item.ticketCode)).toEqual(['A012']);
    expect(lanes.assigned.map((item) => item.ticketCode)).toEqual(['A014']);
    expect(lanes.inRoom.map((item) => item.status)).toEqual(['CALLED', 'IN_PROGRESS']);
  });

  it('nhãn ưu tiên theo policy và Tuỳ chỉnh cho điểm khác', () => {
    expect(priorityLabel(300)).toBe('300 • Đúng giờ');
    expect(priorityLabel(200)).toBe('200 • Đến trễ');
    expect(priorityLabel(100, 'WALK_IN')).toBe('100 • Walk-in');
    expect(priorityLabel(450)).toBe('450 • Tuỳ chỉnh');
  });

  it('todayYmd trả ngày địa phương', () => {
    expect(todayYmd(new Date(2026, 11, 3, 23, 30))).toBe('2026-12-03');
  });
});
