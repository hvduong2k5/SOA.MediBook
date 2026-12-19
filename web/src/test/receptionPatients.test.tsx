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

async function openFirstPatientDetail(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
  });
  await user.click(screen.getAllByRole('button', { name: 'Chi tiết' })[0]!);
  return screen.getByRole('dialog');
}

describe('ReceptionPatientsPage (#63)', () => {
  it('enforces BRANCH scope, searches by name/code/phone, and gates checkin behind checklist in the detail popup', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    await waitFor(() => {
      expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
    });

    // Must NOT show patient from branch 2, and phone is masked in the table
    expect(screen.queryByText('Trần Thị Người Lạ')).not.toBeInTheDocument();
    expect(screen.queryByText('0901234567')).not.toBeInTheDocument();
    expect(screen.getByText(/0901\*\*\*67/)).toBeInTheDocument();

    const dialog = await openFirstPatientDetail(user);
    expect(within(dialog).getByText('BHYT / giấy tờ danh tính')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('tab', { name: 'Xác minh hồ sơ' }));

    // Check-in button is disabled until checklist is done and the profile is verified
    const checkinBtn = within(dialog).getByRole('button', { name: 'Tiếp nhận vào hàng đợi khám' });
    const verifyBtn = within(dialog).getByRole('button', { name: 'Xác minh hồ sơ' });
    expect(checkinBtn).toBeDisabled();
    expect(verifyBtn).toBeDisabled();

    await user.click(
      within(dialog).getByLabelText('Đối chiếu thông tin (Họ tên, ngày sinh, CCCD)'),
    );
    await user.click(
      within(dialog).getByLabelText('Đã kiểm tra thẻ BHYT tại quầy (nếu bệnh nhân có BHYT)'),
    );
    await user.click(within(dialog).getByLabelText('Kiểm tra trùng lặp hồ sơ chi nhánh'));
    expect(verifyBtn).toBeEnabled();
    expect(checkinBtn).toBeDisabled();

    await user.click(verifyBtn);
    expect(checkinBtn).toBeEnabled();

    await user.click(within(dialog).getByRole('button', { name: 'Đóng hộp thoại' }));

    // Search by patientCode
    const searchInput = screen.getByPlaceholderText(
      'Tìm theo tên, SĐT, email hoặc mã bệnh nhân...',
    );
    await user.type(searchInput, 'PAT-000104');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));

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

    await user.click(screen.getByRole('button', { name: 'Tạo mới' }));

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

  it('chỉ mở được màn đặt lịch tại quầy sau khi xác minh bệnh nhân trong popup', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    const dialog = await openFirstPatientDetail(user);
    await user.click(within(dialog).getByRole('tab', { name: 'Xác minh hồ sơ' }));

    const bookingButton = within(dialog).getByRole('button', { name: 'Đặt lịch tại quầy' });
    expect(bookingButton).toBeDisabled();

    await user.click(
      within(dialog).getByLabelText('Đối chiếu thông tin (Họ tên, ngày sinh, CCCD)'),
    );
    await user.click(
      within(dialog).getByLabelText('Đã kiểm tra thẻ BHYT tại quầy (nếu bệnh nhân có BHYT)'),
    );
    await user.click(within(dialog).getByLabelText('Kiểm tra trùng lặp hồ sơ chi nhánh'));
    // Checklist xong vẫn chưa đủ: phải bấm Xác minh hồ sơ
    expect(bookingButton).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Xác minh hồ sơ' }));
    expect(bookingButton).toBeEnabled();

    await user.click(bookingButton);
    expect(await screen.findByText('Trang đặt lịch tại quầy')).toBeInTheDocument();
  });

  it('popup chi tiết báo lỗi audit trong popup khi cập nhật liên hệ thiếu lý do và không tự đóng', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    const dialog = await openFirstPatientDetail(user);
    await user.click(within(dialog).getByRole('tab', { name: 'Liên hệ & địa chỉ' }));
    expect(within(dialog).getByText(/Liên hệ khẩn cấp \(/)).toBeInTheDocument();

    const updateBtn = within(dialog).getByRole('button', { name: 'Cập nhật liên hệ' });
    await user.click(updateBtn);

    expect(
      await within(dialog).findByText('Vui lòng nhập lý do cập nhật liên hệ để ghi audit.'),
    ).toBeInTheDocument();
    // Popup không tự đóng khi chưa xử lý xong
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.type(
      within(dialog).getByLabelText(/Lý do cập nhật liên hệ/),
      'Bệnh nhân xác nhận lại SĐT tại quầy',
    );
    await user.click(updateBtn);

    await waitFor(() => {
      expect(
        within(dialog).getByText('Đã cập nhật thông tin liên hệ bệnh nhân.'),
      ).toBeInTheDocument();
    });
  });

  it('lọc theo trạng thái hồ sơ khi bấm Áp dụng', async () => {
    const user = userEvent.setup();
    renderReceptionPatients();

    await waitFor(() => {
      expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
    });

    const statusSelect = screen.getByLabelText(/Trạng thái \/ phạm vi/);
    await user.selectOptions(statusSelect, 'INACTIVE');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));

    await waitFor(() => {
      expect(screen.getByText('Không tìm thấy bệnh nhân phù hợp')).toBeInTheDocument();
    });

    await user.selectOptions(statusSelect, 'ACTIVE');
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }));
    await waitFor(() => {
      expect(screen.getAllByText('Nguyễn Văn Demo').length).toBeGreaterThan(0);
    });
  });
});
