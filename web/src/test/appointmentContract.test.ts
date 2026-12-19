import { beforeEach, describe, expect, it } from 'vitest';
import { appointmentsApi } from '@/api/endpoints/appointments';
import { tokenStore } from '@/api/tokenStore';
import { DEMO_PATIENT_ID, OTHER_PATIENT_ID } from '@/mocks/fixtures/patientDashboard';
import { mockDoctors } from '@/mocks/fixtures/catalog';

const RECEPTION_TOKEN = 'mock-access:reception.demo@medibook.local';
const DOCTOR_ID = '40000000-0000-4000-8000-000000000001';
const DATE = '2026-12-15';

function slotId(suffix: '0800' | '0830' | '0900'): string {
  return `slot-${DOCTOR_ID}-${DATE}-${suffix}`;
}

describe('Scheduling contract payloads (#64)', () => {
  beforeEach(() => {
    tokenStore.setTokens({ accessToken: RECEPTION_TOKEN, refreshToken: 'mock-refresh' });
  });

  it('giữ chỗ nhận {slotId, patientId} và trả reservation có patientId', async () => {
    const res = await appointmentsApi.createSlotReservation(
      { slotId: slotId('0800'), patientId: DEMO_PATIENT_ID },
      'idem-res-1',
    );
    expect(res.data.slotId).toBe(slotId('0800'));
    expect(res.data.patientId).toBe(DEMO_PATIENT_ID);
    expect(res.data.status).toBe('HELD');
  });

  it('chặn receptionist giữ chỗ cho bệnh nhân ngoài cơ sở', async () => {
    await expect(
      appointmentsApi.createSlotReservation(
        { slotId: slotId('0830'), patientId: OTHER_PATIENT_ID },
        'idem-res-2',
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('tạo appointment theo contract: slotId, patientId, reservationId, source RECEPTION', async () => {
    const reservation = await appointmentsApi.createSlotReservation(
      { slotId: slotId('0800'), patientId: DEMO_PATIENT_ID },
      'idem-res-3',
    );

    const created = await appointmentsApi.createAppointment(
      {
        slotId: slotId('0800'),
        patientId: DEMO_PATIENT_ID,
        reservationId: reservation.data.reservationId,
        source: 'RECEPTION',
      },
      'idem-apt-1',
    );

    expect(created.data.source).toBe('RECEPTION');
    expect(created.data.appointmentCode).toMatch(/^APT-/);
    expect(created.data.patientId).toBe(DEMO_PATIENT_ID);
    expect(created.data.id).toBeTruthy();
    expect(mockDoctors.some((d) => d.id === created.data.doctorId)).toBe(true);
  });

  it('retry cùng Idempotency-Key trả lại đúng appointment cũ', async () => {
    const reservation = await appointmentsApi.createSlotReservation(
      { slotId: slotId('0830'), patientId: DEMO_PATIENT_ID },
      'idem-res-4',
    );
    const payload = {
      slotId: slotId('0830'),
      patientId: DEMO_PATIENT_ID,
      reservationId: reservation.data.reservationId,
      source: 'RECEPTION' as const,
    };
    const first = await appointmentsApi.createAppointment(payload, 'idem-apt-2');
    const second = await appointmentsApi.createAppointment(payload, 'idem-apt-2');
    expect(second.data.appointmentCode).toBe(first.data.appointmentCode);
    expect(second.data.id).toBe(first.data.id);
  });

  it('trả SLOT_NOT_AVAILABLE khi reservation không tồn tại/không còn HELD', async () => {
    await expect(
      appointmentsApi.createAppointment(
        {
          slotId: slotId('0900'),
          patientId: DEMO_PATIENT_ID,
          reservationId: 'res-khong-ton-tai',
          source: 'RECEPTION',
        },
        'idem-apt-3',
      ),
    ).rejects.toMatchObject({ code: 'SLOT_NOT_AVAILABLE' });
  });

  it('chặn receptionist lọc lịch hẹn của bệnh nhân ngoài cơ sở', async () => {
    await expect(
      appointmentsApi.listAppointments({ patientId: OTHER_PATIENT_ID, pageSize: 50 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
