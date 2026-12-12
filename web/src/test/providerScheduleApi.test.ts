import { beforeEach, describe, expect, it } from 'vitest';
import { providerApi } from '@/api/endpoints/provider';
import { tokenStore } from '@/api/tokenStore';
import { addDaysIso, ictDayEndUtc, ictDayStartUtc, ictToday, startOfWeekIso } from '@/lib/clinicTime';
import {
  PROVIDER_SCHEDULE_BRANCH_ID,
  PROVIDER_SCHEDULE_DOCTOR_AN_ID,
  PROVIDER_SCHEDULE_SPECIALTY_ID,
  getMockLeaves,
  getMockSchedules,
  resetProviderScheduleFixtures,
} from '@/mocks/fixtures/providerSchedule';

const WEEK_START = startOfWeekIso(ictToday());
const WEEK_FROM = ictDayStartUtc(WEEK_START);
const WEEK_TO = ictDayEndUtc(addDaysIso(WEEK_START, 6));

function signIn(email: string) {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });
}

describe('providerApi (#68)', () => {
  beforeEach(() => {
    resetProviderScheduleFixtures();
    tokenStore.clear();
  });

  it('chỉ trả PUBLISHED khi không có token', async () => {
    const res = await providerApi.listSchedules({
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      size: 100,
    });
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.every((item) => item.status === 'PUBLISHED')).toBe(true);
  });

  it('bác sĩ có token thấy cả DRAFT của mình', async () => {
    signIn('doctor.demo@medibook.local');
    const res = await providerApi.listSchedules({
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      from: WEEK_FROM,
      to: WEEK_TO,
      size: 100,
    });
    expect(res.items.some((item) => item.status === 'DRAFT')).toBe(true);
    expect(res.items.every((item) => item.doctorId === PROVIDER_SCHEDULE_DOCTOR_AN_ID)).toBe(true);
  });

  it('tạo lịch idempotent và trả lại bản ghi cũ khi retry cùng key/payload', async () => {
    signIn('doctor.demo@medibook.local');
    const body = {
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      specialtyId: PROVIDER_SCHEDULE_SPECIALTY_ID,
      branchId: PROVIDER_SCHEDULE_BRANCH_ID,
      startsAt: '2026-12-10T14:00:00.000Z',
      endsAt: '2026-12-10T15:00:00.000Z',
    };
    const first = await providerApi.createSchedule(body, 'schedule-key-1');
    const second = await providerApi.createSchedule(body, 'schedule-key-1');
    expect(second.data.scheduleId).toBe(first.data.scheduleId);
    expect(getMockSchedules().filter((item) => item.scheduleId === first.data.scheduleId)).toHaveLength(
      1,
    );
  });

  it('replay cùng key nhưng payload khác trả 409 IDEMPOTENCY_KEY_REUSED', async () => {
    signIn('doctor.demo@medibook.local');
    const body = {
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      specialtyId: PROVIDER_SCHEDULE_SPECIALTY_ID,
      branchId: PROVIDER_SCHEDULE_BRANCH_ID,
      startsAt: '2026-12-11T14:00:00.000Z',
      endsAt: '2026-12-11T15:00:00.000Z',
    };
    await providerApi.createSchedule(body, 'schedule-key-2');
    await expect(
      providerApi.createSchedule({ ...body, endsAt: '2026-12-11T15:30:00.000Z' }, 'schedule-key-2'),
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('publish đổi trạng thái, cancel thiếu lý do trả 422 và có lý do đổi CANCELLED', async () => {
    signIn('doctor.demo@medibook.local');
    const draft = getMockSchedules().find((item) => item.status === 'DRAFT');
    expect(draft).toBeTruthy();
    const published = await providerApi.publishSchedule(draft!.scheduleId, draft!.scheduleVersion);
    expect(published.data.status).toBe('PUBLISHED');

    await expect(providerApi.cancelSchedule(draft!.scheduleId, '', published.data.scheduleVersion)).rejects.toMatchObject({
      status: 422,
    });
    const cancelled = await providerApi.cancelSchedule(draft!.scheduleId, 'Bác sĩ hội thảo', published.data.scheduleVersion);
    expect(cancelled.data.status).toBe('CANCELLED');
  });

  it('duyệt nghỉ cập nhật trạng thái và reviewedAt', async () => {
    signIn('admin.demo@medibook.local');
    const pending = await providerApi.listLeaves({ status: 'PENDING', size: 100 });
    expect(pending.items.length).toBeGreaterThan(0);
    const decided = await providerApi.decideLeave(pending.items[0]!.leaveId, {
      decision: 'APPROVED',
      reason: 'Đồng ý',
    });
    expect(decided.data.status).toBe('APPROVED');
    expect(decided.data.reviewedAt).toBeTruthy();
  });

  it('getSchedule trả chi tiết và 404 khi không có', async () => {
    signIn('doctor.demo@medibook.local');
    const existing = getMockSchedules()[0]!;
    const detail = await providerApi.getSchedule(existing.scheduleId);
    expect(detail.data.scheduleId).toBe(existing.scheduleId);
    await expect(providerApi.getSchedule('does-not-exist')).rejects.toMatchObject({ status: 404 });
  });

  it('updateLeave cập nhật lý do của yêu cầu nghỉ', async () => {
    signIn('admin.demo@medibook.local');
    const leave = getMockLeaves()[0]!;
    const updated = await providerApi.updateLeave(leave.leaveId, { reason: 'Đổi lịch hội thảo' });
    expect(updated.data.reason).toBe('Đổi lịch hội thảo');
  });

  it('trả 3 ca ACTIVE của cơ sở', async () => {
    const shifts = await providerApi.listWorkShifts({
      branchId: PROVIDER_SCHEDULE_BRANCH_ID,
      status: 'ACTIVE',
      size: 100,
    });
    expect(shifts.items).toHaveLength(3);
    expect(shifts.items.map((item) => item.shiftName)).toEqual([
      'Ca sáng',
      'Ca chiều',
      'Ca tối',
    ]);
  });
});
