import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { clinicalApi } from '@/api/endpoints/clinical';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { DoctorDiagnosticsPage } from '@/pages/doctor/DoctorDiagnosticsPage';

function renderDiagnosticsPage(
  initialEntry = '/doctor/encounters/a0000000-0000-4000-8000-000000000010/diagnostics',
) {
  tokenStore.setTokens({
    accessToken: 'mock-access:doctor.demo@medibook.local',
    refreshToken: 'mock-refresh:doctor.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/doctor/diagnostics',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorDiagnosticsPage />
          </RouteGuard>
        ),
      },
      {
        path: '/doctor/encounters/:encounterId/diagnostics',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorDiagnosticsPage />
          </RouteGuard>
        ),
      },
      { path: '/doctor/queue', element: <div>Hàng đợi khám</div> },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: [initialEntry] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('DoctorDiagnosticsPage (#71)', () => {
  it('hiển thị danh mục xét nghiệm, danh sách chỉ định, tệp đính kèm và hướng dẫn xác minh', async () => {
    renderDiagnosticsPage();

    expect(
      await screen.findByRole('heading', { name: 'Chỉ định và kết quả xét nghiệm' }),
    ).toBeInTheDocument();

    const catalogPanel = await screen.findByLabelText('Danh sách danh mục xét nghiệm');
    expect(await within(catalogPanel).findByText('Chức năng gan')).toBeInTheDocument();

    const orderPanel = screen.getByLabelText('Danh sách chỉ định');
    expect(await within(orderPanel).findByText('Công thức máu')).toBeInTheDocument();
    expect(within(orderPanel).getByText('Đường huyết')).toBeInTheDocument();
    expect(within(orderPanel).getByRole('columnheader', { name: 'Mã' })).toBeInTheDocument();
    expect(within(orderPanel).getByRole('columnheader', { name: 'Ngày' })).toBeInTheDocument();
    expect(within(orderPanel).getByRole('columnheader', { name: 'Trạng thái' })).toBeInTheDocument();

    expect(await screen.findByText('KQ_DuongHuyet_241126.pdf')).toBeInTheDocument();

    expect(screen.getByLabelText('Encounter được phân công')).toBeInTheDocument();
    expect(await screen.findByLabelText('Giá trị')).toBeInTheDocument();
    expect(screen.getByLabelText('Đơn vị')).toBeInTheDocument();
    expect(screen.getByLabelText('Khoảng tham chiếu')).toBeInTheDocument();
    expect(screen.getByLabelText('Trạng thái')).toBeInTheDocument();
    expect(screen.getByLabelText('Nhận xét chuyên môn')).toBeInTheDocument();
    expect(screen.getByText(/Kiểm tra thông tin xét nghiệm trước khi xác minh/)).toBeInTheDocument();
    expect(screen.queryByText(/Đang chọn:/)).not.toBeInTheDocument();
  });

  it('bấm chọn dòng chỉ định để xem kết quả của xét nghiệm đó', async () => {
    const user = userEvent.setup();
    renderDiagnosticsPage();
    await screen.findByText('KQ_DuongHuyet_241126.pdf', undefined, { timeout: 4000 });

    const orderPanel = screen.getByLabelText('Danh sách chỉ định');
    await user.click(within(orderPanel).getByText('Công thức máu'));

    await waitFor(() => {
      expect(screen.getByLabelText('Giá trị')).toHaveValue('');
    });
    expect(screen.queryByText(/Đang chọn:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Đang nhập cho:/)).not.toBeInTheDocument();
  });

  it('thêm chỉ định xét nghiệm từ danh mục và snapshot đúng thông tin', async () => {
    const user = userEvent.setup();
    renderDiagnosticsPage();
    await screen.findByText('Chức năng gan');

    const catalogPanel = await screen.findByLabelText('Danh sách danh mục xét nghiệm');
    const addButtons = within(catalogPanel).getAllByRole('button', { name: '+ Thêm' });
    // Chức năng gan là item thứ 3
    await user.click(addButtons[2]!);

    expect(await screen.findByText(/Đã thêm chỉ định Chức năng gan/)).toBeInTheDocument();
    const orderPanel = screen.getByLabelText('Danh sách chỉ định');
    expect(within(orderPanel).getByText('Chức năng gan')).toBeInTheDocument();
  });

  it('đính kèm tệp và xác minh kết quả xét nghiệm có confirm, sau verify khóa sửa', async () => {
    const user = userEvent.setup();
    renderDiagnosticsPage();
    await screen.findByText('KQ_DuongHuyet_241126.pdf', undefined, { timeout: 4000 });

    // Đính kèm tệp mới
    const file = new File(['test'], 'KQ_BoSung.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('Tệp đối chiếu'), file);
    await user.type(screen.getByLabelText('Khóa lưu trữ'), 'demo/KQ_BoSung.pdf');
    await user.click(screen.getByRole('button', { name: 'Liên kết tệp' }));
    expect(await screen.findByText('KQ_BoSung.pdf')).toBeInTheDocument();

    // Xác minh kết quả với confirm
    await user.click(screen.getByRole('button', { name: 'Xác minh kết quả' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận xác minh' }));

    expect(
      await screen.findByText(/Kết quả đã được xác minh \(FINAL\), đã khóa chỉnh sửa/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Giá trị')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Lưu kết quả' })).not.toBeInTheDocument();

    // Gọi PATCH trực tiếp sau khi đã verify phải bị chặn 409 RESULT_ALREADY_VERIFIED
    await expect(
      clinicalApi.updateTestResult('tr000000-0000-4000-8000-000000000010', {
        resultSummary: 'Thử sửa lại',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'RESULT_ALREADY_VERIFIED' });
  });

  it('bệnh nhân không xem được test order của encounter chưa publish', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });

    await expect(
      clinicalApi.listEncounterTestOrders('a0000000-0000-4000-8000-000000000010'),
    ).rejects.toMatchObject({ status: 403, code: 'ENCOUNTER_NOT_PUBLISHED' });
  });
});
