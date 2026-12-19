import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { ReceptionBookingPage } from '@/pages/reception/ReceptionBookingPage';
import { mockPatientProfiles } from '@/mocks/fixtures/patientDashboard';
import type { PatientProfile } from '@/api/types';

const demoPatient = mockPatientProfiles[0]!;
const BRANCH_ID = '20000000-0000-4000-8000-000000000001';
const SPECIALTY_ID = '30000000-0000-4000-8000-000000000001';
const DOCTOR_ID = '40000000-0000-4000-8000-000000000001';
const DOCTOR_NAME = 'BS. CKII Nguyễn Minh An';
const DATE = '2026-12-20';
const SLOT_ID = `slot-${DOCTOR_ID}-${DATE}-0800`;

async function chooseServices(user: UserEvent, date: string = DATE) {
  await waitFor(() => {
    expect(
      within(screen.getByLabelText('Chuyên khoa'))
        .getAllByRole('option')
        .length,
    ).toBeGreaterThan(1);
  });
  await user.selectOptions(screen.getByLabelText('Chuyên khoa'), SPECIALTY_ID);

  await waitFor(() => {
    expect(
      within(screen.getByLabelText('Bác sĩ'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toContain(DOCTOR_NAME);
  });
  await user.selectOptions(screen.getByLabelText('Bác sĩ'), DOCTOR_ID);

  fireEvent.change(screen.getByLabelText('Ngày khám'), { target: { value: date } });
}

function renderBooking(patient?: PatientProfile) {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/book',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionBookingPage />
          </RouteGuard>
        ),
      },
      { path: '/reception/patients', element: <div>Danh sách bệnh nhân</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    {
      initialEntries: [
        patient ? { pathname: '/reception/book', state: { patient } } : '/reception/book',
      ],
    },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('ReceptionBookingPage (#64)', () => {
  it('hiển thị panel bệnh nhân đã xác minh', async () => {
    renderBooking(demoPatient);

    expect((await screen.findAllByText('Nguyễn Văn Demo')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('BN-2026-0001').length).toBeGreaterThan(0);
    expect(screen.getByText('Đã xác minh')).toBeInTheDocument();
    expect(screen.getByLabelText('Bệnh nhân')).toHaveValue(demoPatient.id);
  });

  it('khóa cơ sở theo phân công, không có control đổi cơ sở', async () => {
    renderBooking(demoPatient);

    expect(
      await screen.findAllByText(/Cơ sở 1 — Quận 1/, {}, { timeout: 10_000 }),
    ).not.toHaveLength(0);
    expect(screen.queryByRole('combobox', { name: /cơ sở/i })).not.toBeInTheDocument();
    expect(screen.getByText('SCOPED')).toBeInTheDocument();
  });

  it('khóa bước đặt lịch khi thiếu patientId', async () => {
    renderBooking();

    expect(await screen.findByText('Chưa thể tra cứu')).toBeInTheDocument();
    expect(screen.getByText(/Không thể xác nhận khi thiếu patientId/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Quay lại danh sách bệnh nhân' })).toBeInTheDocument();
  });

  it('chỉ tải bác sĩ thuộc cơ sở được phân công', async () => {
    const user = userEvent.setup();
    let doctorsUrl = '';

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctors`, ({ request }) => {
        doctorsUrl = request.url;
        const url = new URL(request.url);
        const specialtyId = url.searchParams.get('specialtyId');
        const branchId = url.searchParams.get('branchId');
        const matched = specialtyId === SPECIALTY_ID && branchId === BRANCH_ID;
        return HttpResponse.json({
          data: matched
            ? [
                {
                  doctorId: DOCTOR_ID,
                  doctorCode: 'DOC-1',
                  firstName: DOCTOR_NAME,
                  lastName: '',
                  displayName: DOCTOR_NAME,
                  workStatus: 'ACTIVE',
                },
              ]
            : [],
          meta: { page: 0, size: 50, totalElements: matched ? 1 : 0, totalPages: matched ? 1 : 0 },
        });
      }),
    );

    renderBooking(demoPatient);
    await chooseServices(user);

    await waitFor(() => expect(doctorsUrl).toContain(`branchId=${BRANCH_ID}`));
    expect(doctorsUrl).toContain(`specialtyId=${SPECIALTY_ID}`);
  });

  it('chỉ hiển thị khung giờ còn chỗ và giữ chỗ đúng payload', async () => {
    const user = userEvent.setup();
    let reserveBody: Record<string, unknown> | null = null;
    let reserveIdemKey: string | null = null;

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, async ({ request }) => {
        reserveBody = (await request.json()) as Record<string, unknown>;
        reserveIdemKey = request.headers.get('idempotency-key');
        return HttpResponse.json({
          data: {
            reservationId: 'res-test-1',
            slotId: (reserveBody.slotId as string) ?? SLOT_ID,
            patientId: (reserveBody.patientId as string) ?? demoPatient.id,
            doctorId: DOCTOR_ID,
            date: DATE,
            startTime: '08:00',
            endTime: '08:30',
            reservedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            status: 'HELD',
          },
        });
      }),
    );

    renderBooking(demoPatient);
    await chooseServices(user);

    const slot0800 = await screen.findByRole('radio', { name: /08:00/ });
    const slot0830 = await screen.findByRole('radio', { name: /08:30/ });
    expect(slot0830).toBeEnabled();
    // Contract chỉ trả slot còn chỗ, slot đã kín không xuất hiện trong grid.
    expect(screen.queryByRole('radio', { name: /09:00/ })).not.toBeInTheDocument();

    await user.click(slot0800);

    await waitFor(() => expect(reserveBody).not.toBeNull());
    expect(reserveBody).toEqual({ slotId: SLOT_ID, patientId: demoPatient.id });
    expect(reserveIdemKey).toBeTruthy();
    expect(await screen.findByText(/Tạm giữ nguyên tử đến 04:5\d/)).toBeInTheDocument();
  });

  it('tạo lịch RECEPTION một lần duy nhất, hiện mã lịch và in phiếu', async () => {
    const user = userEvent.setup();
    let reserveCalls = 0;
    let appointmentBody: Record<string, unknown> | null = null;
    let appointmentCalls = 0;
    let appointmentIdemKey: string | null = null;
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, () => {
        reserveCalls += 1;
        return HttpResponse.json({
          data: {
            reservationId: 'res-test-2',
            slotId: SLOT_ID,
            patientId: demoPatient.id,
            doctorId: DOCTOR_ID,
            date: DATE,
            startTime: '08:00',
            endTime: '08:30',
            reservedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            status: 'HELD',
          },
        });
      }),
      http.post(`${env.VITE_API_BASE_URL}/api/v1/appointments`, async ({ request }) => {
        appointmentCalls += 1;
        appointmentIdemKey = request.headers.get('idempotency-key');
        appointmentBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          {
            data: {
              appointmentId: 'apt-test-1',
              appointmentCode: 'APT-20261220-0007',
              patientId: demoPatient.id,
              patientName: demoPatient.fullName,
              doctorId: DOCTOR_ID,
              doctorName: DOCTOR_NAME,
              branchId: BRANCH_ID,
              branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
              slotId: SLOT_ID,
              scheduledAt: `${DATE}T08:00:00+07:00`,
              endTime: '08:30',
              source: 'RECEPTION',
              status: 'CONFIRMED',
            },
          },
          { status: 201 },
        );
      }),
    );

    renderBooking(demoPatient);
    await chooseServices(user);

    await user.click(await screen.findByRole('radio', { name: /08:00/ }));
    await screen.findByText(/Tạm giữ nguyên tử đến/);

    const openButton = screen.getByRole('button', { name: 'Xác nhận thao tác' });
    expect(openButton).toBeEnabled();
    await user.click(openButton);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(demoPatient.fullName)).toBeInTheDocument();
    expect(within(dialog).getByText(/Kiểm tra thông tin bệnh nhân và giờ khám/)).toBeInTheDocument();
    const confirmButton = within(dialog).getByRole('button', { name: 'Xác nhận lịch' });
    expect(confirmButton).toBeEnabled();
    await user.dblClick(confirmButton);

    expect(await screen.findByText('APT-20261220-0007')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(appointmentCalls).toBe(1));
    expect(reserveCalls).toBe(1);
    expect(appointmentIdemKey).toBeTruthy();
    expect(appointmentBody).toEqual({
      slotId: SLOT_ID,
      patientId: demoPatient.id,
      reservationId: 'res-test-2',
      source: 'RECEPTION',
    });

    await user.click(screen.getByRole('button', { name: 'In phiếu' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Mã lịch: APT-20261220-0007/)).toBeInTheDocument();
    printSpy.mockRestore();
  });

  it('xử lý xung đột SLOT_ALREADY_BOOKED: báo lỗi, bỏ giữ chỗ và tải lại khung giờ', async () => {
    const user = userEvent.setup();
    let slotsCalls = 0;

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, () => {
        slotsCalls += 1;
        return HttpResponse.json({
          data: [
            {
              date: DATE,
              branchId: BRANCH_ID,
              doctorId: DOCTOR_ID,
              specialtyId: SPECIALTY_ID,
              slots: [
                {
                  slotId: SLOT_ID,
                  roomId: null,
                  startsAt: `${DATE}T08:00:00+07:00`,
                  endsAt: `${DATE}T08:30:00+07:00`,
                  remainingCapacity: 2,
                },
                {
                  slotId: `slot-${DOCTOR_ID}-${DATE}-0830`,
                  roomId: null,
                  startsAt: `${DATE}T08:30:00+07:00`,
                  endsAt: `${DATE}T09:00:00+07:00`,
                  remainingCapacity: 1,
                },
              ],
            },
          ],
          meta: { page: 0, size: 100, totalElements: 1, totalPages: 1 },
        });
      }),
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, () =>
        HttpResponse.json({
          data: {
            reservationId: 'res-conflict-1',
            slotId: SLOT_ID,
            patientId: demoPatient.id,
            doctorId: DOCTOR_ID,
            date: DATE,
            startTime: '08:00',
            endTime: '08:30',
            reservedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            status: 'HELD',
          },
        }),
      ),
      http.post(`${env.VITE_API_BASE_URL}/api/v1/appointments`, () =>
        HttpResponse.json(
          { status: 409, code: 'SLOT_ALREADY_BOOKED', detail: 'Khung giờ vừa bị đặt.' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );

    renderBooking(demoPatient);
    await chooseServices(user);
    await user.click(await screen.findByRole('radio', { name: /08:00/ }));
    await screen.findByText(/Tạm giữ nguyên tử/);
    const slotsBefore = slotsCalls;

    await user.click(screen.getByRole('button', { name: 'Xác nhận thao tác' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận lịch' }));

    expect(await within(dialog).findByText(/vừa được người khác đặt/)).toBeInTheDocument();
    // Popup không tự đóng khi lỗi.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(slotsCalls).toBeGreaterThan(slotsBefore));
    expect(screen.queryByText(/Tạm giữ nguyên tử/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();
    expect(screen.queryByText(/Mã lịch:/)).not.toBeInTheDocument();
  });

  it('cảnh báo lịch trùng giờ của bệnh nhân nhưng không chặn xác nhận', async () => {
    const user = userEvent.setup();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

    renderBooking(demoPatient);
    await chooseServices(user, tomorrow);

    expect(await screen.findByText('Bệnh nhân đã có lịch trùng giờ')).toBeInTheDocument();
    expect(screen.getByText(/08:30–08:50/)).toBeInTheDocument();

    await user.click(await screen.findByRole('radio', { name: /08:00/ }));
    await screen.findByText(/Tạm giữ nguyên tử/);

    await waitFor(() => {
      expect(screen.queryByText('Bệnh nhân đã có lịch trùng giờ')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Xác nhận thao tác' })).toBeEnabled();
  });

  it('báo lỗi quyền khi cơ sở ngoài phân công và không hiện mã lịch', async () => {
    const user = userEvent.setup();

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, () =>
        HttpResponse.json({
          data: {
            reservationId: 'res-forbidden-1',
            slotId: SLOT_ID,
            patientId: demoPatient.id,
            doctorId: DOCTOR_ID,
            date: DATE,
            startTime: '08:00',
            endTime: '08:30',
            reservedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            status: 'HELD',
          },
        }),
      ),
      http.post(`${env.VITE_API_BASE_URL}/api/v1/appointments`, () =>
        HttpResponse.json(
          { status: 403, code: 'FORBIDDEN', detail: 'Cơ sở ngoài phạm vi được phân công.' },
          { status: 403, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );

    renderBooking(demoPatient);
    await chooseServices(user);
    await user.click(await screen.findByRole('radio', { name: /08:00/ }));
    await screen.findByText(/Tạm giữ nguyên tử/);

    await user.click(screen.getByRole('button', { name: 'Xác nhận thao tác' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận lịch' }));

    expect(
      await within(dialog).findByText('Bạn không có quyền đặt lịch tại cơ sở này.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/Mã lịch:/)).not.toBeInTheDocument();
  });
});
