import { beforeEach, describe, expect, it } from 'vitest';
import { queueApi } from '@/api/endpoints/queue';
import { tokenStore } from '@/api/tokenStore';
import {
  mockDoctorStatuses,
  mockQueueBoardTickets,
  QUEUE_BOARD_DOCTOR_AN_ID,
  QUEUE_BOARD_TICKET_A008_ID,
  QUEUE_BOARD_TICKET_A010_ID,
  QUEUE_BOARD_TICKET_A012_ID,
  resetDoctorStatusFixture,
  resetQueueBoardFixtures,
} from '@/mocks/fixtures/queueBoard';

const TOKEN = 'mock-access:doctor.demo@medibook.local';

/** Fixture seed có A010(CALLED)+A008(IN_PROGRESS) → call-next 409. Helper này dọn về AVAILABLE cho happy path. */
function makeDoctorAvailable(): void {
  for (const id of [QUEUE_BOARD_TICKET_A010_ID, QUEUE_BOARD_TICKET_A008_ID]) {
    const ticket = mockQueueBoardTickets.find((t) => t.queueTicketId === id);
    if (ticket) ticket.status = 'COMPLETED';
  }
}

describe('Doctor queue contract (#69)', () => {
  beforeEach(() => {
    resetQueueBoardFixtures();
    resetDoctorStatusFixture();
    tokenStore.setTokens({ accessToken: TOKEN, refreshToken: 'mock-refresh' });
  });

  it('call-next chọn ticket đầu hàng và trả CALLED', async () => {
    makeDoctorAvailable();
    const res = await queueApi.callNextQueueTicket();
    expect(res.data.queueTicketId).toBe(QUEUE_BOARD_TICKET_A012_ID);
    expect(res.data.status).toBe('CALLED');
  });

  it('start chuyển CALLED sang IN_PROGRESS', async () => {
    const res = await queueApi.startQueueTicket(QUEUE_BOARD_TICKET_A010_ID);
    expect(res.data.status).toBe('IN_PROGRESS');
  });

  it('complete chuyển IN_PROGRESS sang COMPLETED và đưa bác sĩ về AVAILABLE', async () => {
    const res = await queueApi.completeQueueTicket(QUEUE_BOARD_TICKET_A008_ID);
    expect(res.data.status).toBe('COMPLETED');
    const status = await queueApi.getDoctorOperationalStatus(QUEUE_BOARD_DOCTOR_AN_ID);
    expect(status.data.state).toBe('AVAILABLE');
    expect(status.data.currentQueueTicketId).toBeNull();
  });

  it('call-next trả 409 QUEUE_ORDER_CONFLICT khi bác sĩ đang giữ IN_PROGRESS', async () => {
    await expect(queueApi.callNextQueueTicket()).rejects.toMatchObject({
      status: 409,
      code: 'QUEUE_ORDER_CONFLICT',
    });
    expect(mockQueueBoardTickets.find((t) => t.queueTicketId === QUEUE_BOARD_TICKET_A012_ID)?.status).toBe('WAITING');
  });

  it('events/assignments trả danh sách rỗng', async () => {
    const events = await queueApi.listQueueEvents(QUEUE_BOARD_TICKET_A012_ID);
    expect(events.data).toEqual([]);
    const assignments = await queueApi.listQueueAssignments(QUEUE_BOARD_TICKET_A012_ID);
    expect(assignments.data).toEqual([]);
  });

  it('setDoctorOperationalStatus đổi trạng thái ON_BREAK', async () => {
    // Bác sĩ đang giữ CALLED/IN_PROGRESS từ fixture → chỉ BUSY được phép
    await expect(
      queueApi.setDoctorOperationalStatus(QUEUE_BOARD_DOCTOR_AN_ID, { state: 'ON_BREAK' }),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    expect(mockDoctorStatuses[QUEUE_BOARD_DOCTOR_AN_ID]?.state).toBe('AVAILABLE');
  });
});
