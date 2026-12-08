import { beforeEach, describe, expect, it } from 'vitest';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { queueApi } from '@/api/endpoints/queue';
import { tokenStore } from '@/api/tokenStore';
import { ictDayRange } from '@/lib/booking';

const RECEPTION_TOKEN = 'mock-access:reception.demo@medibook.local';
const BRANCH_ID = '20000000-0000-4000-8000-000000000001';
const now = new Date();
const TODAY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
  now.getDate(),
).padStart(2, '0')}`;

async function todayAppointments() {
  const { from, to } = ictDayRange(TODAY);
  return appointmentsApi.listAppointments({ branchId: BRANCH_ID, from, to, pageSize: 50 });
}

describe('Check-in contract (#65)', () => {
  beforeEach(() => {
    tokenStore.setTokens({ accessToken: RECEPTION_TOKEN, refreshToken: 'mock-refresh' });
  });

  it('liệt kê lịch hẹn hôm nay trong cơ sở', async () => {
    const res = await todayAppointments();
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.every((item) => item.branchId === BRANCH_ID)).toBe(true);
    expect(res.items.some((item) => item.status === 'CONFIRMED')).toBe(true);
  });

  it('check-in tạo ticket và retry cùng Idempotency-Key trả cùng ticket', async () => {
    const list = await todayAppointments();
    const appointment = list.items.find(
      (item) => item.status === 'CONFIRMED' && item.appointmentCode === 'AP-00128',
    );
    expect(appointment).toBeTruthy();

    const first = await queueApi.checkInPatient(
      { appointmentId: appointment!.id, checkInMethod: 'RECEPTION' },
      'ci-key-1',
    );
    expect(first.data.appointmentId).toBe(appointment!.id);
    expect(first.data.queueTicket.ticketCode).toMatch(/^[A-Z]\d{3}$/);
    expect(first.data.queueTicket.status).toBe('WAITING');

    const second = await queueApi.checkInPatient(
      { appointmentId: appointment!.id, checkInMethod: 'RECEPTION' },
      'ci-key-1',
    );
    expect(second.data.queueTicket.queueTicketId).toBe(
      first.data.queueTicket.queueTicketId,
    );
  });

  it('check-in lại với key mới trả 409 INVALID_STATE_TRANSITION', async () => {
    const list = await todayAppointments();
    const appointment = list.items.find((item) => item.appointmentCode === 'AP-00131');
    expect(appointment).toBeTruthy();

    await queueApi.checkInPatient({ appointmentId: appointment!.id }, 'ci-key-2');
    await expect(
      queueApi.checkInPatient({ appointmentId: appointment!.id }, 'ci-key-3'),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
  });

  it('quá grace period trả 422 GRACE_PERIOD_EXCEEDED', async () => {
    const list = await todayAppointments();
    const appointment = list.items.find((item) => item.appointmentCode === 'AP-PAST');
    expect(appointment).toBeTruthy();

    await expect(
      queueApi.checkInPatient({ appointmentId: appointment!.id }, 'ci-key-4'),
    ).rejects.toMatchObject({ status: 422, code: 'GRACE_PERIOD_EXCEEDED' });
  });

  it('chặn check-in lịch hẹn của cơ sở khác', async () => {
    const list = await todayAppointments();
    const appointment = list.items.find((item) => item.appointmentCode === 'AP-OTHER-BRANCH');
    // Lịch của cơ sở khác không xuất hiện trong danh sách đã scope.
    expect(appointment).toBeUndefined();
  });

  it('mark-late và mark-no-show cập nhật ticket', async () => {
    const list = await todayAppointments();
    const appointment = list.items.find((item) => item.appointmentCode === 'AP-00135');
    expect(appointment).toBeTruthy();

    const checkIn = await queueApi.checkInPatient(
      { appointmentId: appointment!.id },
      'ci-key-5',
    );
    const ticketId = checkIn.data.queueTicket.queueTicketId;

    const late = await queueApi.markQueueTicketLate(ticketId, { reason: 'Kẹt xe' });
    expect(late.data.status).toBe('LATE');

    const noShow = await queueApi.markQueueTicketNoShow(ticketId, { reason: 'Không đến' });
    expect(noShow.data.status).toBe('NO_SHOW');
  });
});
