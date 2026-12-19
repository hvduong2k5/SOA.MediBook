import { beforeEach, describe, expect, it } from 'vitest';
import { catalogApi } from '@/api/endpoints/catalog';
import { queueApi } from '@/api/endpoints/queue';
import { tokenStore } from '@/api/tokenStore';
import {
  mockQueueBoardTickets,
  QUEUE_BOARD_BRANCH_ID,
  QUEUE_BOARD_DOCTOR_AN_ID,
  QUEUE_BOARD_DOCTOR_HA_ID,
  QUEUE_BOARD_ROOM_205_ID,
  resetQueueBoardFixtures,
} from '@/mocks/fixtures/queueBoard';

const TOKEN = 'mock-access:reception.demo@medibook.local';

function ticketByCode(code: string) {
  const ticket = mockQueueBoardTickets.find((item) => item.ticketCode === code);
  if (!ticket) throw new Error(`Missing mock ticket ${code}`);
  return ticket;
}

describe('Queue board contract (#67)', () => {
  beforeEach(() => {
    resetQueueBoardFixtures();
    tokenStore.setTokens({ accessToken: TOKEN, refreshToken: 'mock-refresh' });
  });

  it('lọc rooms và trạng thái bác sĩ theo cơ sở', async () => {
    const rooms = await catalogApi.listRooms({ branchId: QUEUE_BOARD_BRANCH_ID });
    expect(rooms.items.length).toBeGreaterThan(0);
    expect(rooms.items.every((room) => room.branchId === QUEUE_BOARD_BRANCH_ID)).toBe(true);

    const status = await queueApi.getDoctorOperationalStatus(QUEUE_BOARD_DOCTOR_AN_ID);
    expect(status.data.state).toBe('AVAILABLE');
  });

  it('dispatch gán bác sĩ/phòng và trả ticket đã cập nhật', async () => {
    const res = await queueApi.dispatchQueueTicket(ticketByCode('A012').queueTicketId, {
      doctorId: QUEUE_BOARD_DOCTOR_HA_ID,
      roomId: QUEUE_BOARD_ROOM_205_ID,
    });
    expect(res.data.doctorId).toBe(QUEUE_BOARD_DOCTOR_HA_ID);
    expect(res.data.roomId).toBe(QUEUE_BOARD_ROOM_205_ID);
  });

  it('dispatch trùng bác sĩ + phòng trả 422', async () => {
    const ticket = ticketByCode('A014');
    await expect(
      queueApi.dispatchQueueTicket(ticket.queueTicketId, {
        doctorId: ticket.doctorId!,
        roomId: ticket.roomId!,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
  });

  it('transfer thiếu lý do trả 422, đủ lý do đổi bác sĩ', async () => {
    const ticket = ticketByCode('A014');
    await expect(
      queueApi.transferQueueTicket(ticket.queueTicketId, {
        toDoctorId: QUEUE_BOARD_DOCTOR_AN_ID,
        reason: '',
      }),
    ).rejects.toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });

    const res = await queueApi.transferQueueTicket(ticket.queueTicketId, {
      toDoctorId: QUEUE_BOARD_DOCTOR_AN_ID,
      reason: 'Bác sĩ phụ trách hết ca',
    });
    expect(res.data.doctorId).toBe(QUEUE_BOARD_DOCTOR_AN_ID);
  });

  it('reprioritize đổi điểm, chặn ticket đang khám bằng 409', async () => {
    const waiting = ticketByCode('A014');
    const res = await queueApi.reprioritizeQueueTicket(waiting.queueTicketId, {
      priorityScore: 450,
      reason: 'Bệnh nhân có chỉ định ưu tiên',
    });
    expect(res.data.priorityScore).toBe(450);

    const inProgress = ticketByCode('A008');
    await expect(
      queueApi.reprioritizeQueueTicket(inProgress.queueTicketId, {
        priorityScore: 900,
        reason: 'Thử',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
  });

  it('không thao tác được ticket của cơ sở khác', async () => {
    const other = mockQueueBoardTickets.find(
      (ticket) => ticket.branchId !== QUEUE_BOARD_BRANCH_ID,
    )!;
    await expect(
      queueApi.dispatchQueueTicket(other.queueTicketId, {
        doctorId: QUEUE_BOARD_DOCTOR_AN_ID,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
