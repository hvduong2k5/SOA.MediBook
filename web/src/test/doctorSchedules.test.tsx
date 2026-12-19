import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { HttpResponse, http } from 'msw';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { env } from '@/lib/env';
import { server } from '@/mocks/server';
import {
  PROVIDER_SCHEDULE_BRANCH_ID,
  PROVIDER_SCHEDULE_DOCTOR_AN_ID,
  PROVIDER_SCHEDULE_DOCTOR_HA_ID,
  PROVIDER_SCHEDULE_SPECIALTY_ID,
  fixedSchedule,
  resetProviderScheduleFixtures,
} from '@/mocks/fixtures/providerSchedule';
import {
  addDaysIso,
  formatWeekRangeVi,
  ictDateTimeUtc,
  ictToday,
  startOfWeekIso,
} from '@/lib/clinicTime';
import { DoctorSchedulesPage } from '@/pages/doctor/DoctorSchedulesPage';

function renderPage(accessToken = 'mock-access:doctor.demo@medibook.local') {
  const email = accessToken.slice('mock-access:'.length);
  tokenStore.setTokens({ accessToken, refreshToken: `mock-refresh:${email}` });

  const router = createMemoryRouter(
    [
      {
        path: '/doctor/schedules',
        element: (
          <RouteGuard roles={['DOCTOR', 'ADMIN']}>
            <DoctorSchedulesPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/doctor/schedules'] },
  );

  return render(
    <AppProviders
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('DoctorSchedulesPage (#68)', () => {
  beforeEach(() => {
    resetProviderScheduleFixtures();
  });

  it('bác sĩ chỉ thấy hàng của mình, có DRAFT và nghỉ PENDING', async () => {
    renderPage('mock-access:doctor.demo@medibook.local');
    const row = await screen.findByTestId(`schedule-row-${PROVIDER_SCHEDULE_DOCTOR_AN_ID}`);
    expect(row).toBeInTheDocument();
    expect(
      screen.queryByTestId(`schedule-row-${PROVIDER_SCHEDULE_DOCTOR_HA_ID}`),
    ).not.toBeInTheDocument();
    expect(within(row).getAllByText('Nháp').length).toBeGreaterThan(0);
    expect(within(row).getAllByText('Chờ duyệt').length).toBeGreaterThan(0);
  });

  it('admin thấy nhiều bác sĩ trong cơ sở và ô chọn bác sĩ', async () => {
    renderPage('mock-access:admin.demo@medibook.local');
    expect(
      await screen.findByTestId(`schedule-row-${PROVIDER_SCHEDULE_DOCTOR_AN_ID}`),
    ).toBeInTheDocument();
    expect(screen.getByTestId(`schedule-row-${PROVIDER_SCHEDULE_DOCTOR_HA_ID}`)).toBeInTheDocument();
    expect(
      screen.queryByTestId('schedule-row-40000000-0000-4000-8000-000000000003'),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Bác sĩ')).toBeInTheDocument();
  });

  it('hiển thị nhãn tuần và chuyển tuần trước/sau', async () => {
    renderPage('mock-access:doctor.demo@medibook.local');
    const thisWeek = startOfWeekIso(ictToday());
    expect(await screen.findByTestId('week-label')).toHaveTextContent(formatWeekRangeVi(thisWeek));
    await userEvent.click(screen.getByRole('button', { name: 'Tuần sau' }));
    expect(screen.getByTestId('week-label')).toHaveTextContent(
      formatWeekRangeVi(addDaysIso(thisWeek, 7)),
    );
  });

  it('ca kết thúc 00:00 vẫn nằm ở cột ngày bắt đầu', async () => {
    const day = addDaysIso(startOfWeekIso(ictToday()), 3);
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({
          items: [
            {
              scheduleId: 'aaaaaaaa-0000-4000-8000-000000000001',
              doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
              branchId: PROVIDER_SCHEDULE_BRANCH_ID,
              startsAt: ictDateTimeUtc(day, '23:30'),
              endsAt: ictDateTimeUtc(addDaysIso(day, 1), '00:00'),
              status: 'PUBLISHED',
            },
          ],
          page: 1,
          pageSize: 100,
          total: 1,
        }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    const startCell = await screen.findByTestId(
      `schedule-cell-${PROVIDER_SCHEDULE_DOCTOR_AN_ID}-${day}`,
    );
    expect(within(startCell).getByText('23:30–00:00')).toBeInTheDocument();
    const nextCell = screen.getByTestId(
      `schedule-cell-${PROVIDER_SCHEDULE_DOCTOR_AN_ID}-${addDaysIso(day, 1)}`,
    );
    expect(within(nextCell).queryByText('23:30–00:00')).not.toBeInTheDocument();
  });

  it('hiện empty state khi tuần không có lịch', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 100, total: 0 }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    expect(await screen.findByText('Tuần này chưa có lịch')).toBeInTheDocument();
  });

  it('hiện ErrorState khi tải lịch lỗi', async () => {
    server.use(
      http.get(
        `${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`,
        () =>
          HttpResponse.json(
            { status: 500, code: 'INTERNAL_ERROR', detail: 'Lỗi máy chủ' },
            { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
          ),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    expect(await screen.findByText('Không thể tải lịch làm việc')).toBeInTheDocument();
  });

  it('ghi chú khi dữ liệu bị cắt ở 100', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({
          items: [
            {
              scheduleId: 'aaaaaaaa-0000-4000-8000-000000000002',
              doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
              branchId: PROVIDER_SCHEDULE_BRANCH_ID,
              startsAt: ictDateTimeUtc(ictToday(), '08:00'),
              endsAt: ictDateTimeUtc(ictToday(), '12:00'),
              status: 'PUBLISHED',
            },
          ],
          page: 1,
          pageSize: 100,
          total: 150,
        }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    expect(await screen.findByTestId('schedule-truncated-note')).toHaveTextContent(
      'Hiển thị 1/150',
    );
  });

  it('tài khoản thiếu branchId hiện ErrorState thay vì crash', async () => {
    server.use(
      // getMe suy ra branchId từ lịch khám của bác sĩ; trả rỗng để giữ
      // đúng kịch bản tài khoản chưa được gán cơ sở.
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ data: [] }),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/auth/me`, () =>
        HttpResponse.json({
          data: {
            id: '00000000-0000-4000-8000-000000000102',
            email: 'doctor.demo@medibook.local',
            fullName: 'BS. Nguyễn Minh An',
            roles: ['DOCTOR'],
            permissions: ['doctor.schedule.manage.self'],
            doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
            branchId: null,
          },
        }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    expect(await screen.findByText('Tài khoản chưa được gán cơ sở')).toBeInTheDocument();
  });

  it('tạo nháp: gửi đúng UTC, specialty và Idempotency-Key', async () => {
    let captured: { body: unknown; key: string | null } | null = null;
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, async ({ request }) => {
        captured = { body: await request.json(), key: request.headers.get('idempotency-key') };
        return HttpResponse.json(
          { data: { ...fixedSchedule(), scheduleId: 'bbbbbbbb-0000-4000-8000-000000000001' } },
          { status: 201 },
        );
      }),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByRole('button', { name: '+ Thêm ca làm việc' }));
    await screen.findByTestId('schedule-form');
    await userEvent.selectOptions(
      screen.getByLabelText('Ca làm việc'),
      screen.getByRole('option', { name: 'Ca sáng 08:00–12:00' }),
    );
    fireEvent.change(screen.getByLabelText('Ngày áp dụng'), { target: { value: '2026-12-10' } });
    await userEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect(captured!.key).toBeTruthy();
    expect(captured!.body).toMatchObject({
      doctorId: PROVIDER_SCHEDULE_DOCTOR_AN_ID,
      branchId: PROVIDER_SCHEDULE_BRANCH_ID,
      specialtyId: PROVIDER_SCHEDULE_SPECIALTY_ID,
      startsAt: '2026-12-10T01:00:00.000Z',
      endsAt: '2026-12-10T05:00:00.000Z',
      status: 'DRAFT',
    });
  });

  it('Publish (lưu & phát hành) gọi create rồi publish đúng scheduleId', async () => {
    const createdId = 'bbbbbbbb-0000-4000-8000-000000000002';
    const calls: string[] = [];
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, async () => {
        calls.push('create');
        return HttpResponse.json({ data: { ...fixedSchedule(), scheduleId: createdId } }, { status: 201 });
      }),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v2/provider/doctor-schedules/${createdId}/publish`,
        () => {
          calls.push(`publish:${createdId}`);
          return HttpResponse.json({ data: { ...fixedSchedule(), scheduleId: createdId, status: 'PUBLISHED' } });
        },
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByRole('button', { name: '+ Thêm ca làm việc' }));
    await screen.findByTestId('schedule-form');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(calls).toEqual(['create', `publish:${createdId}`]));
  });

  it('cancel thiếu lý do bị chặn, có lý do gửi reason và lịch biến khỏi lưới', async () => {
    const schedule = fixedSchedule({ status: 'PUBLISHED' });
    let cancelled = false;
    let cancelBody: { reason?: string } | null = null;
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({
          items: cancelled ? [] : [schedule],
          page: 1,
          pageSize: 100,
          total: cancelled ? 0 : 1,
        }),
      ),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v2/provider/doctor-schedules/:id/cancel`,
        async ({ request, params }) => {
          cancelBody = (await request.json()) as { reason?: string };
          cancelled = true;
          return HttpResponse.json({ data: { ...schedule, scheduleId: params.id, status: 'CANCELLED' } });
        },
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByTestId(`schedule-block-${schedule.scheduleId}`));
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(await screen.findByText('Lý do huỷ là bắt buộc')).toBeInTheDocument();
    expect(cancelBody).toBeNull();
    await userEvent.type(screen.getByLabelText('Lý do huỷ'), 'Bác sĩ hội thảo');
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }));
    await waitFor(() => expect(cancelBody).toEqual({ reason: 'Bác sĩ hội thảo' }));
    await waitFor(() =>
      expect(screen.queryByTestId(`schedule-block-${schedule.scheduleId}`)).not.toBeInTheDocument(),
    );
  });

  it('modal huỷ đếm đúng lịch hẹn còn hiệu lực', async () => {
    const schedule = fixedSchedule({ status: 'PUBLISHED' });
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ items: [schedule], page: 1, pageSize: 100, total: 1 }),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/appointments`, () =>
        HttpResponse.json({
          data: [
            {
              appointmentId: '1',
              appointmentCode: 'APT-0001',
              patientId: '00000000-0000-4000-8000-000000000201',
              doctorId: schedule.doctorId,
              branchId: schedule.branchId ?? '20000000-0000-4000-8000-000000000001',
              slotId: 'slot-1',
              source: 'ONLINE',
              status: 'CONFIRMED',
              scheduledAt: `${ictToday()}T08:00:00+07:00`,
            },
            {
              appointmentId: '2',
              appointmentCode: 'APT-0002',
              patientId: '00000000-0000-4000-8000-000000000201',
              doctorId: schedule.doctorId,
              branchId: schedule.branchId ?? '20000000-0000-4000-8000-000000000001',
              slotId: 'slot-2',
              source: 'ONLINE',
              status: 'CANCELLED',
              scheduledAt: `${ictToday()}T08:30:00+07:00`,
            },
          ],
          meta: { page: 0, size: 100, totalElements: 2, totalPages: 1 },
        }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByTestId(`schedule-block-${schedule.scheduleId}`));
    await userEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(await screen.findByTestId('affected-appointments-count')).toHaveTextContent('1');
  });

  it('409 trùng lịch hiện banner, form giữ nguyên', async () => {
    server.use(
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`,
        () =>
          HttpResponse.json(
            { status: 409, code: 'CONFLICT', detail: 'Trùng lịch' },
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          ),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByRole('button', { name: '+ Thêm ca làm việc' }));
    await screen.findByTestId('schedule-form');
    await userEvent.selectOptions(
      screen.getByLabelText('Ca làm việc'),
      screen.getByRole('option', { name: 'Ca sáng 08:00–12:00' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    expect(await screen.findByTestId('schedule-form-error')).toHaveTextContent('trùng giờ');
    expect(screen.getByTestId('schedule-form')).toBeInTheDocument();
  });

  it('sửa DRAFT gửi PATCH đúng field thay đổi', async () => {
    const schedule = fixedSchedule();
    let patchBody: Record<string, unknown> | null = null;
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ items: [schedule], page: 1, pageSize: 100, total: 1 }),
      ),
      http.patch(
        `${env.VITE_API_BASE_URL}/api/v2/provider/doctor-schedules/:id`,
        async ({ request }) => {
          patchBody = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({ data: { ...schedule, ...patchBody } });
        },
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByTestId(`schedule-block-${schedule.scheduleId}`));
    await userEvent.selectOptions(
      screen.getByLabelText('Phòng khám'),
      screen.getByRole('option', { name: 'Phòng 205 - Tim mạch' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await waitFor(() => expect(patchBody).not.toBeNull());
    expect(Object.keys(patchBody!)).toEqual(['roomId']);
  });

  it('sửa PUBLISHED hiện ghi chú DoctorScheduleChanged', async () => {
    const schedule = fixedSchedule({ status: 'PUBLISHED' });
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ items: [schedule], page: 1, pageSize: 100, total: 1 }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByTestId(`schedule-block-${schedule.scheduleId}`));
    expect(screen.getByText(/DoctorScheduleChanged/)).toBeInTheDocument();
  });

  it('ô trống hiện + Thêm ca, bấm vào đặt Ngày áp dụng cho ngày đó', async () => {
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 100, total: 0 }),
      ),
    );
    renderPage('mock-access:doctor.demo@medibook.local');
    // Chọn ô "Thêm ca" cuối tuần thay vì một ngày cố định: tuần hiện tại có thể
    // đã có chip nghỉ phép/ngày đã qua tuỳ theo ngày chạy test.
    const addButtons = await screen.findAllByTestId(
      new RegExp(`^schedule-add-${PROVIDER_SCHEDULE_DOCTOR_AN_ID}-`),
    );
    const addButton = addButtons[addButtons.length - 1]!;
    const targetDay = addButton.getAttribute('data-testid')!.slice(-10);
    expect(addButton).toHaveTextContent('+ Thêm ca');
    await userEvent.click(addButton);
    expect(screen.getByLabelText('Ngày áp dụng')).toHaveValue(targetDay);
  });

  it('thanh lọc có Cơ sở, Tuần này và Áp dụng giữ nhãn tuần', async () => {
    renderPage('mock-access:doctor.demo@medibook.local');
    expect(await screen.findByLabelText('Cơ sở')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tuần sau' }));
    await userEvent.click(screen.getByRole('button', { name: 'Tuần này' }));
    expect(screen.getByTestId('week-label')).toHaveTextContent(
      formatWeekRangeVi(startOfWeekIso(ictToday())),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(screen.getByTestId('week-label')).toHaveTextContent(
      formatWeekRangeVi(startOfWeekIso(ictToday())),
    );
  });

  it('biểu mẫu ca có Bắt đầu/Kết thúc và Lý do thay đổi/hủy không kèm AuditReasonField', async () => {
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByRole('button', { name: '+ Thêm ca làm việc' }));
    await screen.findByTestId('schedule-form');
    expect(screen.getByText('Thêm ca làm việc')).toBeInTheDocument();
    expect(screen.getByLabelText('Bắt đầu')).toBeInTheDocument();
    expect(screen.getByLabelText('Kết thúc')).toBeInTheDocument();
    expect(screen.getByLabelText('Lý do thay đổi/hủy')).toBeInTheDocument();
    expect(screen.queryByText(/AuditReasonField/)).not.toBeInTheDocument();
    expect(screen.getByText('Nghỉ phép / xung đột')).toBeInTheDocument();
    expect(screen.getByText('Đơn nghỉ phép hiện tại')).toBeInTheDocument();
  });

  it('nút Tạo đơn nghỉ phép mở popup, thiếu lý do báo lỗi trong popup và không tự đóng', async () => {
    renderPage('mock-access:doctor.demo@medibook.local');
    await userEvent.click(await screen.findByRole('button', { name: '+ Tạo đơn nghỉ phép' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Tạo đơn nghỉ phép')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Gửi đơn nghỉ phép' }));
    expect(
      await within(dialog).findByText('Vui lòng nhập lý do nghỉ phép.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
