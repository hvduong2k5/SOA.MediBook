import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { ReceptionAuditPage } from '@/pages/reception/ReceptionAuditPage';

function renderReceptionAuditPage(email = 'reception.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/audit',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionAuditPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
      { path: '/reception/queue', element: <div>Reception Queue</div> },
    ],
    { initialEntries: ['/reception/audit'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('ReceptionAuditPage (R06 — Audit theo cơ sở)', () => {
  it('hiển thị header BRANCH, đủ 6 tab và dữ liệu thật của tab Queue theo cơ sở được phân công', async () => {
    renderReceptionAuditPage();

    expect(
      await screen.findByRole('heading', { name: 'Audit theo cơ sở' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Scope: BRANCH')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Chỉ xem nhật ký thuộc cơ sở được phân công/).length,
    ).toBeGreaterThan(0);

    for (const label of [
      'Queue (Scheduling)',
      'Provider / Resource',
      'Patient Profile',
      'Identity & Access',
      'Reminder & Notification',
      'Clinical (Metadata)',
    ]) {
      expect(screen.getByRole('tab', { name: label })).toBeInTheDocument();
    }

    const panel = await screen.findByLabelText('Nhật ký kiểm toán theo cơ sở');
    expect(await within(panel).findByText('QUEUE_DISPATCH')).toBeInTheDocument();
    expect(within(panel).getByText('reception.demo@medibook.local')).toBeInTheDocument();
    expect(within(panel).getAllByText('Thành công').length).toBeGreaterThan(0);
    // UPDATE_QUEUE_POLICY thuộc CS2-HN nên bị lọc theo BRANCH (CS1) ở MSW/backend.
    expect(within(panel).queryByText('UPDATE_QUEUE_POLICY')).not.toBeInTheDocument();

    // Nav lễ tân: mục Audit đã bật link tới /reception/audit.
    const nav = screen.getByRole('navigation', { name: 'Menu chính' });
    expect(within(nav).getByRole('link', { name: 'Audit' })).toHaveAttribute(
      'href',
      '/reception/audit',
    );
    expect(within(nav).queryByText('Sắp có')).not.toBeInTheDocument();
  });

  it('mở popup Chi tiết với DetailInfoGrid, Audit Reason đã tóm tắt và ghi chú không lộ PHI', async () => {
    const user = userEvent.setup();
    renderReceptionAuditPage();

    const panel = await screen.findByLabelText('Nhật ký kiểm toán theo cơ sở');
    expect(await within(panel).findByText('QUEUE_DISPATCH')).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Chi tiết' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Chi tiết nhật ký audit')).toBeInTheDocument();
    for (const label of [
      'Actor',
      'Action',
      'Loại/Mã đối tượng',
      'Cơ sở',
      'Thời gian',
      'Request/Correlation ID',
      'Audit Reason',
    ]) {
      expect(within(dialog).getByText(label)).toBeInTheDocument();
    }
    expect(within(dialog).getByText(/Điều phối lượt khám A012/)).toBeInTheDocument();
    expect(
      within(dialog).getAllByText(
        /Chỉ metadata vận hành theo quyền BRANCH, không hiển thị nội dung hồ sơ y tế \(PHI\) ngoài quyền/,
      ).length,
    ).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lọc theo từ khóa actor rồi nhấn Áp dụng; không có kết quả thì hiện EmptyState thân thiện', async () => {
    const user = userEvent.setup();
    renderReceptionAuditPage();

    const panel = await screen.findByLabelText('Nhật ký kiểm toán theo cơ sở');
    expect(await within(panel).findByText('QUEUE_DISPATCH')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Actor'), 'admin.demo@medibook.local');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));

    expect(await within(panel).findByText('Không có nhật ký Queue phù hợp')).toBeInTheDocument();
    expect(within(panel).queryByText('QUEUE_DISPATCH')).not.toBeInTheDocument();
  });

  it('các tab ngoài Queue chưa được cấp quyền GLOBAL cho Lễ tân nên hiện ForbiddenState, không gọi API service đó', async () => {
    const user = userEvent.setup();
    let otherServiceCalls = 0;
    const countCall = () => {
      otherServiceCalls += 1;
      return HttpResponse.json({ status: 403, code: 'FORBIDDEN' }, { status: 403 });
    };
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/audit-logs`, countCall),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/admin/identity-audit-logs`, countCall),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/admin/notification-audit-logs`, countCall),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/patients/:patientId/audit-logs`, countCall),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/audit-logs`, countCall),
    );

    renderReceptionAuditPage();
    const panel = await screen.findByLabelText('Nhật ký kiểm toán theo cơ sở');
    expect(await within(panel).findByText('QUEUE_DISPATCH')).toBeInTheDocument();

    for (const label of [
      'Provider / Resource',
      'Patient Profile',
      'Identity & Access',
      'Reminder & Notification',
      'Clinical (Metadata)',
    ]) {
      await user.click(screen.getByRole('tab', { name: label }));
      expect(
        await within(panel).findByText(
          `Chưa được cấp quyền xem nhật ký ${label} theo cơ sở`,
        ),
      ).toBeInTheDocument();
      expect(within(panel).queryByText('QUEUE_DISPATCH')).not.toBeInTheDocument();
    }

    expect(otherServiceCalls).toBe(0);
  });
});
