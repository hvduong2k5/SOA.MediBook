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
import { NotificationsPage } from '@/pages/patient/NotificationsPage';

function renderNotifications() {
  tokenStore.setTokens({
    accessToken: 'mock-access:patient.demo@medibook.local',
    refreshToken: 'mock-refresh:patient.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/notifications',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <NotificationsPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/patient/notifications'] },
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

describe('NotificationsPage (#61, #136)', () => {
  it('renders the first Reminder page with one read and one unread notification', async () => {
    const requestedUrls: URL[] = [];

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/notifications`, ({ request }) => {
        requestedUrls.push(new URL(request.url));
        return HttpResponse.json({
          data: {
            items: [
              {
                notificationId: '90000000-0000-4000-8000-000000000001',
                notificationType: 'APPOINTMENT_CONFIRMED',
                title: 'Xác nhận lịch hẹn',
                body: 'Lịch hẹn đã được xác nhận.',
                deepLink: '/patient/appointments',
                readAt: null,
                createdAt: new Date().toISOString(),
              },
              {
                notificationId: '90000000-0000-4000-8000-000000000002',
                notificationType: 'MEDICAL_RECORD_PUBLISHED',
                title: 'Hồ sơ khám đã công bố',
                body: 'Kết quả khám đã sẵn sàng để xem.',
                deepLink: '/patient/records',
                readAt: new Date().toISOString(),
                createdAt: new Date(Date.now() - 86_400_000).toISOString(),
              },
            ],
            page: 0,
            pageSize: 50,
            total: 2,
          },
          requestId: 'mock-req-notif-contract',
        });
      }),
    );

    renderNotifications();

    expect(
      await screen.findByText('Xác nhận lịch hẹn', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Hồ sơ khám đã công bố')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tất cả (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Chưa đọc (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Đã đọc (1)' })).toBeInTheDocument();

    const listRequest = requestedUrls.find((url) => url.searchParams.get('pageSize') === '50');
    expect(listRequest?.searchParams.get('page')).toBe('0');
    const unreadRequest = requestedUrls.find(
      (url) => url.searchParams.get('unreadOnly') === 'true',
    );
    expect(unreadRequest?.searchParams.get('page')).toBe('0');
  });

  it('loads only SELF notifications, filters unread, opens detail and marks read', async () => {
    const user = userEvent.setup();
    renderNotifications();

    expect(
      await screen.findByText('Xác nhận lịch hẹn', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Hồ sơ khám đã công bố')).toBeInTheDocument();
    expect(screen.queryByText('Thông báo của bệnh nhân khác')).not.toBeInTheDocument();

    // Filter unread
    await user.click(screen.getByRole('tab', { name: /Chưa đọc/ }));
    expect(screen.getByText('Xác nhận lịch hẹn')).toBeInTheDocument();
    expect(screen.queryByText('Hồ sơ khám đã công bố')).not.toBeInTheDocument();

    // Click item opens detail modal & marks read
    await user.click(screen.getByRole('button', { name: /Xác nhận lịch hẹn/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Đóng' }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Chưa đọc (0)' })).toBeInTheDocument();
    });
  });

  it('saves preferences via PUT, disables policy-disabled channel, and maps 422 error', async () => {
    const user = userEvent.setup();

    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/notification-preferences/me`, () => {
        return HttpResponse.json({
          data: {
            emailEnabled: true,
            smsEnabled: false,
            inAppEnabled: true,
            appointmentReminders: true,
            queueUpdates: true,
            clinicalResults: true,
            disabledChannels: ['SMS'],
          },
        });
      }),
      http.put(`${env.VITE_API_BASE_URL}/api/v1/notification-preferences/me`, () => {
        return HttpResponse.json(
          { status: 422, code: 'CHANNEL_DISABLED', detail: 'Disabled' },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );

    renderNotifications();

    const smsCheckbox = await screen.findByLabelText('Kênh SMS', {}, { timeout: 3000 });
    expect(smsCheckbox).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Lưu tùy chọn' }));
    expect(
      await screen.findByText(
        'Kênh nhận thông báo này đang bị vô hiệu hóa theo chính sách hệ thống.',
      ),
    ).toBeInTheDocument();
  });
});
