import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { ApiError } from '@/api/errors';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminCatalogPage } from '@/pages/admin/AdminCatalogPage';

function renderAdminCatalogPage(email = 'admin.demo@medibook.local') {
  tokenStore.setTokens({
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
  });

  const router = createMemoryRouter(
    [
      {
        path: '/admin/catalog',
        element: (
          <RouteGuard roles={['ADMIN']}>
            <AdminCatalogPage />
          </RouteGuard>
        ),
      },
      { path: '/login', element: <div>Login</div> },
    ],
    { initialEntries: ['/admin/catalog'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('AdminCatalogPage (#85)', () => {
  it('chuyển tab danh mục, tạo mới chuyên khoa và bật/tắt trạng thái không xóa record', async () => {
    const user = userEvent.setup();
    renderAdminCatalogPage();

    expect(
      await screen.findByRole('heading', { name: 'Quản lý cơ sở và nguồn lực' }),
    ).toBeInTheDocument();

    // Tab Bác sĩ mặc định
    const doctorPanel = screen.getByLabelText('Danh sách Bác sĩ');
    expect(await within(doctorPanel).findByText('BS. CKII Nguyễn Minh An')).toBeInTheDocument();

    // Chuyển sang tab Chuyên khoa, tạo mới và tạm ngưng
    await user.click(screen.getByRole('tab', { name: 'Chuyên khoa' }));
    const specPanel = await screen.findByLabelText('Danh sách Chuyên khoa');
    expect(await within(specPanel).findByText('Nội tổng quát')).toBeInTheDocument();

    await user.click(within(specPanel).getByRole('button', { name: '+ Thêm chuyên khoa' }));
    const modal = await screen.findByRole('dialog');
    await user.type(within(modal).getByLabelText('Mã'), 'TAI_MUI_HONG');
    await user.type(within(modal).getByLabelText('Tên'), 'Tai Mũi Họng');
    await user.click(within(modal).getByRole('button', { name: 'Tạo mới' }));

    const createdCell = await within(specPanel).findByText('Tai Mũi Họng');
    const createdRow = createdCell.closest('tr')!;
    expect(within(createdRow).getByText('ACTIVE')).toBeInTheDocument();

    await user.click(within(createdRow).getByRole('button', { name: 'Tạm ngưng' }));
    expect(await within(createdRow).findByText('INACTIVE')).toBeInTheDocument();
  });

  it('quản lý phân công bác sĩ và chặn gán chéo cơ sở (422)', async () => {
    const user = userEvent.setup();
    renderAdminCatalogPage();

    const assignPanel = await screen.findByLabelText('Phân công bác sĩ');
    expect(await within(assignPanel).findByText(/Ca sáng/)).toBeInTheDocument();

    await user.click(within(assignPanel).getByRole('button', { name: 'Thêm phân công' }));
    expect(await screen.findByText('Đã thêm phân công bác sĩ.')).toBeInTheDocument();

    // Kiểm tra guard không gán chéo cơ sở qua API
    await expect(
      adminCatalogApi.createDoctorAssignment({
        doctorId: '40000000-0000-4000-8000-000000000001',
        branchId: '20000000-0000-4000-8000-000000000002',
        roomId: 'room-101',
        specialtyId: '30000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('phát hành snapshot giá dịch vụ mới và không cho sửa hồi tố giá cũ', async () => {
    const user = userEvent.setup();
    renderAdminCatalogPage();

    await user.click(await screen.findByRole('tab', { name: 'Dịch vụ' }));
    const pricePanel = await screen.findByLabelText('Bảng giá dịch vụ snapshot');
    expect(await within(pricePanel).findByText(/v1/)).toBeInTheDocument();

    await user.type(within(pricePanel).getByLabelText('Giá mới (VND)'), '320000');
    await user.click(
      within(pricePanel).getByRole('button', { name: 'Phát hành phiên bản giá mới' }),
    );

    expect(await within(pricePanel).findByText(/v2 · 320\.000 đ/)).toBeInTheDocument();
    expect(within(pricePanel).getByText('ARCHIVED')).toBeInTheDocument();
  });

  it('chặn role không phải ADMIN truy cập /admin/catalog', async () => {
    renderAdminCatalogPage('reception.demo@medibook.local');
    expect(await screen.findByText(/Không có quyền truy cập/i)).toBeInTheDocument();
  });
});
