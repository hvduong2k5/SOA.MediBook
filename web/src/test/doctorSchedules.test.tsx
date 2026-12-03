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
});
