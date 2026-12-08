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
import { PatientProfilePage } from '@/pages/patient/PatientProfilePage';

function renderProfile() {
  tokenStore.setTokens({
    accessToken: 'mock-access:patient.demo@medibook.local',
    refreshToken: 'mock-refresh:patient.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/patient/profile',
        element: (
          <RouteGuard roles={['PATIENT']}>
            <PatientProfilePage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login Page</div> },
    ],
    { initialEntries: ['/patient/profile'] },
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

describe('PatientProfilePage (#57)', () => {
  it('displays readonly patientCode, updates profile, and preserves form on server 422 error', async () => {
    const user = userEvent.setup();
    renderProfile();

    expect(
      await screen.findByText('BN-2026-0001', {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    const nameInput = await screen.findByLabelText(/Họ và tên/);
    expect(nameInput).toHaveValue('Nguyễn Văn Demo');

    // Update succeeds
    await user.clear(nameInput);
    await user.type(nameInput, 'Nguyễn Văn Updated');
    await user.click(screen.getByRole('button', { name: 'Lưu hồ sơ' }));
    expect(await screen.findByText('Đã cập nhật hồ sơ cá nhân.')).toBeInTheDocument();

    // Server 422 preserves user input
    server.use(
      http.patch(`${env.VITE_API_BASE_URL}/api/v1/patients/:patientId`, () => {
        return HttpResponse.json(
          { status: 422, code: 'VALIDATION_ERROR', detail: 'Tên không hợp lệ.' },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );

    await user.clear(nameInput);
    await user.type(nameInput, 'Draft Name Kept');
    await user.click(screen.getByRole('button', { name: 'Lưu hồ sơ' }));

    expect(await screen.findByText('Tên không hợp lệ.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Họ và tên/)).toHaveValue('Draft Name Kept');
  });

  it('handles contacts CRUD with 409 code mapping rollback and delete confirmation', async () => {
    const user = userEvent.setup();
    renderProfile();

    await screen.findByText('BN-2026-0001', {}, { timeout: 3000 });
    await user.click(screen.getByRole('tab', { name: 'Thông tin liên hệ' }));
    expect(await screen.findByText('0901234567')).toBeInTheDocument();

    // Duplicate 409 rolls back optimistic insert and shows mapped message
    await user.type(screen.getByLabelText(/Giá trị/), '0901234567');
    await user.click(screen.getByRole('button', { name: 'Thêm liên hệ' }));
    expect(await screen.findByText('Thông tin liên hệ này đã tồn tại.')).toBeInTheDocument();

    // Add new phone contact
    await user.clear(screen.getByLabelText(/Giá trị/));
    await user.type(screen.getByLabelText(/Giá trị/), '0988777666');
    await user.click(screen.getByRole('button', { name: 'Thêm liên hệ' }));
    expect(await screen.findByText('0988777666')).toBeInTheDocument();

    // Delete requires confirm modal
    const deleteButtons = screen.getAllByRole('button', { name: 'Xóa' });
    await user.click(deleteButtons[deleteButtons.length - 1]!);
    expect(await screen.findByRole('heading', { name: 'Xác nhận xóa' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Xác nhận xóa' }));

    await waitFor(() => {
      expect(screen.queryByText('0988777666')).not.toBeInTheDocument();
    });
  });

  it('switches to addresses and emergency contacts tabs and adds records', async () => {
    const user = userEvent.setup();
    renderProfile();

    await screen.findByText('BN-2026-0001', {}, { timeout: 3000 });

    // Addresses tab
    await user.click(screen.getByRole('tab', { name: 'Địa chỉ' }));
    expect(await screen.findByText('120 Nguyễn Đình Chiểu')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Số nhà, đường/), '45 Lê Lợi');
    await user.type(screen.getByLabelText(/Tỉnh \/ Thành phố/), 'TP. Hồ Chí Minh');
    await user.click(screen.getByRole('button', { name: 'Thêm địa chỉ' }));
    expect(await screen.findByText('45 Lê Lợi')).toBeInTheDocument();

    // Emergency contacts tab
    await user.click(screen.getByRole('tab', { name: 'Liên hệ khẩn cấp' }));
    expect(await screen.findByText('Nguyễn Thị Bình')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Họ và tên/), 'Nguyễn Văn Cha');
    await user.type(screen.getByLabelText(/Quan hệ/), 'Bố');
    await user.type(screen.getByLabelText(/Số điện thoại/), '0933222111');
    await user.click(screen.getByRole('button', { name: 'Thêm người liên hệ' }));
    expect(await screen.findByText('Nguyễn Văn Cha')).toBeInTheDocument();
  });

  it('reads real Consumer { data, meta } contract payloads and empty states across contacts, addresses, and emergency tabs', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/patients/:patientId/contacts`, () =>
        HttpResponse.json({
          data: [
            {
              contactId: 'c-real-1',
              patientId: '11111111-1111-4111-8111-111111111101',
              contactType: 'PHONE',
              contactValue: '0912345000',
              isPrimary: true,
              isVerified: true,
            },
          ],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        }),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/patients/:patientId/addresses`, () =>
        HttpResponse.json({
          data: [],
          meta: { page: 0, size: 20, totalElements: 0, totalPages: 0 },
        }),
      ),
      http.get(`${env.VITE_API_BASE_URL}/api/v1/patients/:patientId/emergency-contacts`, () =>
        HttpResponse.json({
          data: [
            {
              emergencyContactId: 'e-real-1',
              patientId: '11111111-1111-4111-8111-111111111101',
              fullName: 'Lê Thị Hợp Đồng',
              relationship: 'SPOUSE',
              phone: '0988111222',
            },
          ],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        }),
      ),
    );

    renderProfile();
    await screen.findByText('BN-2026-0001', {}, { timeout: 3000 });

    await user.click(screen.getByRole('tab', { name: 'Thông tin liên hệ' }));
    expect(await screen.findByText('0912345000')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Địa chỉ' }));
    expect(await screen.findByText('Chưa có địa chỉ nào')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Liên hệ khẩn cấp' }));
    expect(await screen.findByText('Lê Thị Hợp Đồng')).toBeInTheDocument();
  });
});
