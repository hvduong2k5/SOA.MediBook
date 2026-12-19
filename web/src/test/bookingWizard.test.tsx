import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { BookAppointmentPage } from '@/pages/patient/BookAppointmentPage';

function renderWizard(initialEntry = '/patient/book') {
  tokenStore.setTokens({
    accessToken: 'mock-access:patient.demo@medibook.local',
    refreshToken: 'mock-refresh:patient.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/book',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <BookAppointmentPage />
          </RouteGuard>
        ),
      },
      { path: '/patient/dashboard', element: <div>Dashboard Page</div> },
      { path: '/login', element: <div>Login Page</div> },
    ],
    { initialEntries: [initialEntry] },
  );

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('BookAppointmentPage wizard (#58)', () => {
  it.each([false, true])(
    'keeps secondary-specialty slots available on a doctor link (explicit specialty: %s)',
    async (explicitSpecialty) => {
      const doctorId = '40000000-0000-4000-8000-000000000001';
      const primary = '30000000-0000-4000-8000-000000000001';
      const secondary = '30000000-0000-4000-8000-000000000002';
      const branchId = '20000000-0000-4000-8000-000000000001';
      const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const requestedSpecialties: Array<string | null> = [];
      server.use(
        http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctors/${doctorId}/specialties`, () =>
          HttpResponse.json({
            data: [
              { doctorId, specialtyId: primary, isPrimary: true },
              { doctorId, specialtyId: secondary, isPrimary: false },
            ],
            meta: { page: 0, size: 2, totalElements: 2, totalPages: 1 },
          }),
        ),
        http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, ({ request }) => {
          const specialty = new URL(request.url).searchParams.get('specialtyId');
          requestedSpecialties.push(specialty);
          const data = !specialty || specialty === secondary ? [{
            date, branchId, doctorId, specialtyId: secondary,
            slots: [{
              slotId: 'secondary-slot', startsAt: `${date}T01:00:00Z`,
              endsAt: `${date}T01:30:00Z`, remainingCapacity: 1,
            }],
          }] : [];
          return HttpResponse.json({
            data, meta: { page: 0, size: 100, totalElements: data.length, totalPages: data.length ? 1 : 0 },
          });
        }),
      );
      const query = new URLSearchParams({ doctorId, date });
      if (explicitSpecialty) query.set('specialtyId', secondary);
      renderWizard(`/patient/book?${query}`);
      expect(await screen.findByRole('radio', { name: /08:00 – 08:30/ })).toBeInTheDocument();
      expect(requestedSpecialties.length).toBeGreaterThan(0);
      expect(requestedSpecialties.every((id) => id === (explicitSpecialty ? secondary : null))).toBe(true);
      expect(screen.queryByText('Không có khung giờ trống trong ngày này')).not.toBeInTheDocument();
    },
  );

  it('completes end-to-end booking with Idempotency-Key and prevents double submit', async () => {
    const user = userEvent.setup();
    let convertCalls = 0;
    let reserveIdemKey: string | null = null;
    let convertIdemKey: string | null = null;

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, ({ request }) => {
        reserveIdemKey = request.headers.get('idempotency-key');
        return HttpResponse.json(
          {
            data: {
              reservationId: 'res-e2e-1',
              slotId: 'slot-1',
              doctorId: '40000000-0000-4000-8000-000000000001',
              date: '2026-12-01',
              startTime: '08:00',
              endTime: '08:30',
              expiresAt: new Date(Date.now() + 180_000).toISOString(),
              status: 'HELD',
            },
          },
          { status: 201 },
        );
      }),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/slot-reservations/:reservationId/convert`,
        async ({ request }) => {
          convertCalls += 1;
          convertIdemKey = request.headers.get('idempotency-key');
          await new Promise((r) => setTimeout(r, 40));
          return HttpResponse.json(
            {
              data: {
                appointmentId: 'apt-e2e-1',
                appointmentCode: 'APT-20261201-0001',
                patientId: '00000000-0000-4000-8000-000000000201',
                patientName: 'Nguyễn Văn Demo',
                doctorId: '40000000-0000-4000-8000-000000000001',
                doctorName: 'BS. CKII Nguyễn Minh An',
                branchId: '20000000-0000-4000-8000-000000000001',
                branchName: 'Cơ sở 1 — Quận 1, TP. Hồ Chí Minh',
                slotId: 'slot-1',
                scheduledAt: '2026-12-01T08:00:00+07:00',
                endTime: '08:30',
                source: 'ONLINE',
                status: 'CONFIRMED',
              },
            },
            { status: 201 },
          );
        },
      ),
    );

    renderWizard();

    // Step 1: Select Specialty
    const specBtn = await screen.findByRole('button', { name: /Nội tổng quát/ }, { timeout: 3000 });
    await user.click(specBtn);
    await user.click(screen.getByRole('button', { name: 'Tiếp tục: Chọn bác sĩ' }));

    // Step 2: Select Doctor
    const docBtn = await screen.findByRole('button', { name: /BS\. CKII Nguyễn Minh An/ });
    await user.click(docBtn);
    await user.click(screen.getByRole('button', { name: 'Tiếp tục: Chọn ngày & giờ' }));

    // Step 3: Select Slot & Reserve
    const slotRadio = await screen.findByRole('radio', { name: /08:00 – 08:30/ });
    await user.click(slotRadio);
    await user.click(screen.getByRole('button', { name: 'Giữ chỗ & Tiếp tục' }));

    // Step 4: Countdown & Confirm Modal
    expect(await screen.findByText(/Giữ chỗ còn/)).toBeInTheDocument();
    expect(reserveIdemKey).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
    const finalBtn = await screen.findByRole('button', { name: 'Hoàn tất đặt lịch' });

    // Rapid double click
    await user.dblClick(finalBtn);

    expect(await screen.findByText(/APT-20261201-0001/)).toBeInTheDocument();
    expect(convertCalls).toBe(1);
    expect(convertIdemKey).toBeTruthy();
  });

  it('supports deep link from DoctorDetailPage and preserves state on Back', async () => {
    const user = userEvent.setup();
    renderWizard('/patient/book?doctorId=40000000-0000-4000-8000-000000000001&date=2026-12-05');

    expect(
      await screen.findByRole('heading', { name: /BS\. CKII Nguyễn Minh An/ }, { timeout: 3000 }),
    ).toBeInTheDocument();
    // Native date input replaced by the MonthCalendar picker
    expect(screen.getByRole('group', { name: 'Chọn ngày khám' })).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: '5 tháng 12, 2026' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /Quay lại/ }));
    expect(await screen.findByRole('heading', { name: 'Chọn bác sĩ' })).toBeInTheDocument();
  });

  it('handles SLOT_ALREADY_BOOKED 409 by showing message and reloading slots', async () => {
    const user = userEvent.setup();
    let slotFetches = 0;

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, () => {
        slotFetches += 1;
        return HttpResponse.json({
          data: [
            {
              date: '2026-12-01',
              branchId: '20000000-0000-4000-8000-000000000001',
              doctorId: '40000000-0000-4000-8000-000000000001',
              specialtyId: '30000000-0000-4000-8000-000000000001',
              slots: [
                {
                  slotId: 'slot-conflict',
                  roomId: null,
                  startsAt: '2026-12-01T08:00:00+07:00',
                  endsAt: '2026-12-01T08:30:00+07:00',
                  remainingCapacity: 1,
                },
              ],
            },
          ],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        });
      }),
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, () => {
        return HttpResponse.json(
          { status: 409, code: 'SLOT_ALREADY_BOOKED', detail: 'Already taken' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );

    renderWizard('/patient/book?doctorId=40000000-0000-4000-8000-000000000001&date=2026-12-01');

    const slotRadio = await screen.findByRole(
      'radio',
      { name: /08:00 – 08:30/ },
      { timeout: 3000 },
    );
    const fetchesBefore = slotFetches;
    await user.click(slotRadio);
    await user.click(screen.getByRole('button', { name: 'Giữ chỗ & Tiếp tục' }));

    expect(
      await screen.findByText('Khung giờ này vừa được người khác đặt. Vui lòng chọn khung giờ khác.'),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(slotFetches).toBeGreaterThan(fetchesBefore);
    });
  });

  it('handles expired reservation by returning to slot selection with clear message', async () => {
    const user = userEvent.setup();

    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/slot-reservations`, () => {
        return HttpResponse.json(
          {
            data: {
              reservationId: 'res-expired-1',
              slotId: 'slot-1',
              doctorId: '40000000-0000-4000-8000-000000000001',
              date: '2026-12-01',
              startTime: '08:00',
              endTime: '08:30',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              status: 'HELD',
            },
          },
          { status: 201 },
        );
      }),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/slot-reservations/:reservationId/convert`,
        () => {
          return HttpResponse.json(
            { status: 409, code: 'RESERVATION_EXPIRED', detail: 'Expired' },
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          );
        },
      ),
    );

    renderWizard('/patient/book?doctorId=40000000-0000-4000-8000-000000000001&date=2026-12-01');

    const slotRadio = await screen.findByRole(
      'radio',
      { name: /08:00 – 08:30/ },
      { timeout: 3000 },
    );
    await user.click(slotRadio);
    await user.click(screen.getByRole('button', { name: 'Giữ chỗ & Tiếp tục' }));

    await user.click(await screen.findByRole('button', { name: 'Xác nhận đặt lịch' }));
    await user.click(await screen.findByRole('button', { name: 'Hoàn tất đặt lịch' }));

    expect(
      await screen.findByText('Thời gian giữ chỗ đã hết hạn. Vui lòng chọn lại khung giờ.'),
    ).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: /08:00 – 08:30/ })).toBeInTheDocument();
  });
});
