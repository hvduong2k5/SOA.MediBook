import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { ReceptionPatientsPage } from '@/pages/reception/ReceptionPatientsPage';

function renderReceptionPatients() {
  tokenStore.setTokens({
    accessToken: 'mock-access:reception.demo@medibook.local',
    refreshToken: 'mock-refresh:reception.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/reception/patients',
        element: (
          <RouteGuard roles={['RECEPTIONIST']}>
            <ReceptionPatientsPage />
          </RouteGuard>
        ),
      },
      { path: '/reception/queue', element: <div>Reception Queue</div> },
      { path: '/reception/book', element: <div>Trang đặt lịch tại quầy</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/reception/patients'] },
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

describe('ReceptionPatientsPage (#63)', () => {
  it('enforces BRANCH scope, searches by name/code/phone, and gates checkin behind checklist', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    await waitFor(() => {
      expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
    });

    // Must NOT show patient from branch 2
    expect(screen.queryByText('Trần Thị Người Lạ')).not.toBeInTheDocument();

    // Check-in button is disabled until both checklist items are checked
    const checkinBtn = await screen.findByRole('button', { name: 'Tiếp nhận vào hàng đợi khám' });
    expect(checkinBtn).toBeDisabled();

    await user.click(screen.getByLabelText('Đối chiếu thông tin (Họ tên, ngày sinh, CCCD)'));
    await user.click(screen.getByLabelText('Kiểm tra trùng lặp hồ sơ chi nhánh'));
    expect(checkinBtn).toBeEnabled();

    // Search by patientCode
    const searchInput = screen.getByPlaceholderText('Nhập mã bệnh nhân, họ tên, số điện thoại...');
    await user.type(searchInput, 'PAT-000104');
    await user.click(screen.getByRole('button', { name: 'Tìm kiếm' }));

    await waitFor(() => {
      expect(screen.queryByText('Lê Thu Hà')).not.toBeInTheDocument();
    });
    expect(screen.getAllByText('Trần Văn Nam').length).toBeGreaterThan(0);
  });

  it('shows duplicate warning and creates walk-in patient without userId', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    await waitFor(() => {
      expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
    });

    await user.click(screen.getByRole('button', { name: '+ Tạo hồ sơ' }));

    const dialog = screen.getByRole('dialog');
    // Typing an existing phone triggers duplicate warning
    await user.type(within(dialog).getByLabelText(/Họ và tên/i), 'Phạm Minh Tuấn');
    await user.type(within(dialog).getByLabelText(/Ngày sinh/i), '1992-05-10');
    const phoneInput = within(dialog).getByLabelText(/Số điện thoại/i);
    await user.type(phoneInput, '0901234567');

    await waitFor(() => {
      expect(within(dialog).getByText(/Cảnh báo trùng hồ sơ/i)).toBeInTheDocument();
    });

    // Change to unique phone and submit
    await user.clear(phoneInput);
    await user.type(phoneInput, '0909888777');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận tạo hồ sơ' }));

    await waitFor(() => {
      expect(screen.getByText(/Đã tạo hồ sơ bệnh nhân mới: Phạm Minh Tuấn/i)).toBeInTheDocument();
    });
    expect(screen.getAllByText('Phạm Minh Tuấn').length).toBeGreaterThan(0);
  });

  it('chỉ mở được màn đặt lịch tại quầy sau khi xác minh bệnh nhân', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    await waitFor(() => {
      expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
    });

    await user.click(screen.getAllByRole('button', { name: 'Chọn' })[0]!);

    const bookingButton = screen.getByRole('button', { name: 'Đặt lịch tại quầy' });
    expect(bookingButton).toBeDisabled();

    await user.click(screen.getByLabelText('Đối chiếu thông tin (Họ tên, ngày sinh, CCCD)'));
    await user.click(screen.getByLabelText('Kiểm tra trùng lặp hồ sơ chi nhánh'));
    expect(bookingButton).toBeEnabled();

    await user.click(bookingButton);
    expect(await screen.findByText('Trang đặt lịch tại quầy')).toBeInTheDocument();
  });
});
