import { describe, expect, it } from 'vitest';
import type { QueueTicket } from '@/api/types';
import { maskPatientName, splitDoctorQueue } from '@/pages/doctor/doctorQueueModel';

function ticket(code: string, status: QueueTicket['status']): QueueTicket {
  return {
    queueTicketId: code,
    patientId: code,
    ticketCode: code,
    ticketNumber: Number(code.slice(1)),
    priorityScore: 300,
    status,
    position: null,
    estimatedWaitMinutes: null,
    checkedInAt: '2026-12-03T01:00:00.000Z',
  };
}

describe('doctorQueueModel', () => {
  it('giữ nguyên thứ tự server của WAITING/LATE và chọn next là đầu hàng', () => {
    const tickets = [
      ticket('A012', 'WAITING'),
      ticket('A015', 'LATE'),
      ticket('A008', 'IN_PROGRESS'),
      ticket('A010', 'CALLED'),
      ticket('A006', 'COMPLETED'),
    ];
    const result = splitDoctorQueue(tickets);
    expect(result.waiting.map((t) => t.ticketCode)).toEqual(['A012', 'A015']);
    expect(result.active.map((t) => t.ticketCode)).toEqual(['A008', 'A010']);
    expect(result.completed.map((t) => t.ticketCode)).toEqual(['A006']);
    expect(result.next?.ticketCode).toBe('A012');
  });

  it('next là null khi không có lượt chờ', () => {
    const result = splitDoctorQueue([ticket('A008', 'IN_PROGRESS')]);
    expect(result.next).toBeNull();
  });

  it('maskPatientName giữ họ và tên đầu, che phần còn lại', () => {
    expect(maskPatientName('Nguyễn Minh An')).toBe('Nguyễn Minh A.');
    expect(maskPatientName('Trần Văn Nam')).toBe('Trần Văn N.');
    expect(maskPatientName('Bảo')).toBe('Bảo');
  });
});
