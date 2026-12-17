import { describe, expect, it } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { ApiError } from '@/api/errors';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { AdminCatalogPage } from '@/pages/admin/AdminCatalogPage';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';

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
      { path: '/reception/queue-board', element: <h1>Bảng hàng đợi & điều phối</h1> },
    ],
    { initialEntries: ['/admin/catalog'] },
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const view = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...view, queryClient };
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
    expect(within(createdRow).getByText('Hoạt động')).toBeInTheDocument();

    await user.click(within(createdRow).getByRole('button', { name: 'Tạm ngưng' }));
    const statusDialog = await screen.findByRole('dialog');
    await user.type(within(statusDialog).getByLabelText('Lý do đổi trạng thái'), 'Tạm ngưng để cập nhật');
    await user.click(within(statusDialog).getByRole('button', { name: 'Xác nhận đổi trạng thái' }));
    expect(await within(createdRow).findByText('Tạm ngừng')).toBeInTheDocument();
  });

  it('keeps the edit revision across background refetch; stale changes require an explicit reload', async () => {
    const user = userEvent.setup();
    let revision = '2026-12-01T00:00:00.000Z';
    let name = 'Specialty original';
    let patchVersion: string | null = null;
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/specialties`, () => HttpResponse.json({
        data: [{ specialtyId: 'specialty', specialtyCode: 'SPEC', specialtyName: name, status: 'ACTIVE', updatedAt: revision }],
        meta: { page: 0, size: 100, totalElements: 1, totalPages: 1 },
      })),
      http.patch(`${env.VITE_API_BASE_URL}/api/v2/provider/specialties/specialty`, async ({ request }) => {
        patchVersion = request.headers.get('X-Expected-Updated-At');
        if (patchVersion !== revision) return HttpResponse.json({
          error: { code: 'STALE_RESOURCE_VERSION', message: 'Changed', requestId: 'test' },
        }, { status: 409 });
        const body = await request.json() as { specialtyName: string };
        name = body.specialtyName;
        revision = '2026-12-01T00:00:00.002Z';
        return HttpResponse.json({ data: { specialtyId: 'specialty', specialtyCode: 'SPEC', specialtyName: name, status: 'ACTIVE', updatedAt: revision } });
      }),
    );
    const { queryClient } = renderAdminCatalogPage();
    await user.click(await screen.findByRole('tab', { name: 'Chuyên khoa' }));
    const specPanel = await screen.findByLabelText('Danh sách Chuyên khoa');
    await user.click((await within(specPanel).findAllByRole('button', { name: 'Chi tiết' }))[0]!);
    const input = await screen.findByLabelText('Tên nguồn lực');
    await waitFor(() => expect(input).toHaveValue(name));
    await user.clear(input);
    await user.type(input, 'My unsaved edit');
    revision = '2026-12-01T00:00:00.001Z';
    name = 'Edited by someone else';
    await queryClient.invalidateQueries({ queryKey: ['admin', 'catalog', 'specialties'] });
    await user.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText(/Bản ghi đã thay đổi hoặc thiếu phiên bản/)).toBeInTheDocument();
    expect(patchVersion).toBe('2026-12-01T00:00:00.000Z');
    expect(input).toHaveValue('My unsaved edit');
    await user.click(screen.getByRole('button', { name: 'Tải lại bản ghi' }));
    await waitFor(() => expect(input).toHaveValue('Edited by someone else'));
    await user.clear(input);
    await user.type(input, 'Reviewed edit');
    await user.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Đã lưu thay đổi nguồn lực.')).toBeInTheDocument();
    expect(patchVersion).toBe('2026-12-01T00:00:00.001Z');
  });

  it('quản lý phân công bác sĩ và chặn gán chéo cơ sở (422)', async () => {
    const user = userEvent.setup();
    renderAdminCatalogPage();

    const doctorPanel = await screen.findByLabelText('Danh sách Bác sĩ');
    await user.click((await within(doctorPanel).findAllByRole('button', { name: 'Chi tiết' }))[0]!);
    await user.click(screen.getByRole('tab', { name: 'Phân công bác sĩ' }));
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
    const servicePanel = await screen.findByLabelText('Danh sách Dịch vụ');
    await user.click((await within(servicePanel).findAllByRole('button', { name: 'Chi tiết' }))[0]!);
    await user.click(screen.getByRole('tab', { name: 'Bảng giá dịch vụ' }));
    const pricePanel = await screen.findByLabelText('Bảng giá dịch vụ snapshot');
    expect(await within(pricePanel).findByText(/v1/)).toBeInTheDocument();

    await user.type(within(pricePanel).getByLabelText('Giá mới (VND)'), '320000');
    await user.click(
      within(pricePanel).getByRole('button', { name: 'Phát hành phiên bản giá mới' }),
    );

    expect(await within(pricePanel).findByText(/v2 · 320\.000 đ/)).toBeInTheDocument();
    expect(within(pricePanel).getByText('ARCHIVED')).toBeInTheDocument();
  });

  it('tạo bác sĩ kèm liên kết tài khoản Identity và hiển thị trong cột Thông tin liên kết', async () => {
    const user = userEvent.setup();
    renderAdminCatalogPage();

    const doctorPanel = await screen.findByLabelText('Danh sách Bác sĩ');
    expect(await within(doctorPanel).findByText('BS. CKII Nguyễn Minh An')).toBeInTheDocument();
    // Bác sĩ seed đã liên kết sẵn với tài khoản doctor01 trong mock.
    expect(await within(doctorPanel).findByText(/TK: doctor01@clinic\.vn/)).toBeInTheDocument();

    await user.click(within(doctorPanel).getByRole('button', { name: '+ Thêm bác sĩ' }));
    const modal = await screen.findByRole('dialog');
    await user.type(within(modal).getByLabelText('Tên'), 'BS. Test Liên Kết');
    const accountSelect = within(modal).getByLabelText('Tài khoản bác sĩ (Identity)');
    // doctor01 đã liên kết với hồ sơ BS. CKII Nguyễn Minh An nên không còn trong danh sách chọn;
    // patient01 chưa liên kết hồ sơ nào (nhãn kèm role hiện tại).
    await within(modal).findByRole('option', { name: 'patient01 · patient01@clinic.vn (PATIENT)' });
    await user.selectOptions(accountSelect, 'USR-00421');
    await user.click(within(modal).getByRole('button', { name: 'Tạo mới' }));

    const createdCell = await within(doctorPanel).findByText('BS. Test Liên Kết');
    const createdRow = createdCell.closest('tr')!;
    expect(within(createdRow).getByText(/TK: patient01@clinic\.vn/)).toBeInTheDocument();
  });

  it('tạo bác sĩ gửi payload đúng contract (không trường thừa ngoài schema)', async () => {
    const seen: { body: Record<string, unknown> | null } = { body: null };
    server.use(
      http.post(`${env.VITE_API_BASE_URL}/api/v1/provider/doctors`, async ({ request }) => {
        seen.body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          {
            data: {
              id: 'doc-new',
              userId: null,
              fullName: 'BS Test',
              specialtyIds: [],
              branchIds: [],
              status: 'ACTIVE',
            },
          },
          { status: 201 },
        );
      }),
    );

    const created = await adminCatalogApi.createDoctor({
      fullName: 'BS Nguyễn Văn Test',
      title: 'Bác sĩ Chuyên khoa I',
      specialtyIds: ['spec-1'],
      branchIds: ['branch-1'],
    });

    expect(created.data.id).toBe('doc-new');
    expect(seen.body).toMatchObject({
      displayName: 'BS Nguyễn Văn Test',
      firstName: 'Test',
      lastName: 'BS Nguyễn Văn',
      academicTitle: 'Bác sĩ Chuyên khoa I',
    });
    expect(seen.body).not.toHaveProperty('fullName');
    expect(seen.body).not.toHaveProperty('title');
    expect(seen.body).not.toHaveProperty('specialtyIds');
    expect(seen.body).not.toHaveProperty('branchIds');
    expect(seen.body?.doctorCode).toBeTruthy();
  });

  it('lưu bác sĩ không gửi specialtyIds rỗng (DTO danh sách không có specialtyIds)', async () => {
    const user = userEvent.setup();
    const seen: { specialtyIds: string[] | null } = { specialtyIds: null };
    server.use(
      http.put(
        `${env.VITE_API_BASE_URL}/api/v1/provider/doctors/:doctorId/specialties`,
        async ({ request }) => {
          const body = (await request.json()) as { specialtyIds: string[] };
          seen.specialtyIds = body.specialtyIds;
          if (!body.specialtyIds || body.specialtyIds.length === 0) {
            return HttpResponse.json(
              { code: 'VALIDATION_ERROR', message: '/specialtyIds must NOT have fewer than 1 items' },
              { status: 422 },
            );
          }
          return HttpResponse.json({
            items: body.specialtyIds.map((specialtyId, index) => ({
              doctorId: '40000000-0000-4000-8000-000000000001',
              specialtyId,
              specialtyCode: 'NOI',
              specialtyName: 'Nội tổng quát',
              isPrimary: index === 0,
            })),
            page: 1,
            pageSize: 100,
            total: body.specialtyIds.length,
          });
        },
      ),
    );
    renderAdminCatalogPage();

    const doctorPanel = await screen.findByLabelText('Danh sách Bác sĩ');
    await user.click((await within(doctorPanel).findAllByRole('button', { name: 'Chi tiết' }))[0]!);
    // Không đụng vào select Chuyên khoa chính — giá trị phải lấy từ
    // listDoctorSpecialties đã tải riêng, không phải specialtyIds [] của DTO.
    const specialtySelect = await screen.findByLabelText('Chuyên khoa chính');
    expect(specialtySelect).toHaveValue('30000000-0000-4000-8000-000000000001');
    await user.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Đã lưu thay đổi nguồn lực.')).toBeInTheDocument();
    // Không đổi select => giữ nguyên toàn bộ chuyên khoa hiện tại của bác sĩ (2 mục trong mock).
    expect(seen.specialtyIds).toEqual([
      '30000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000002',
    ]);
  });

  it('chặn role không phải ADMIN truy cập /admin/catalog', async () => {
    renderAdminCatalogPage('reception.demo@medibook.local');
    expect(
      await screen.findByRole('heading', { name: 'Bảng hàng đợi & điều phối' }),
    ).toBeInTheDocument();
  });
});
