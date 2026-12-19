import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { clinicalApi } from '@/api/endpoints/clinical';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { DoctorPrescriptionsPage } from '@/pages/doctor/DoctorPrescriptionsPage';

function renderPrescriptionsPage(
  initialEntry = '/doctor/encounters/a0000000-0000-4000-8000-000000000010/prescriptions',
) {
  tokenStore.setTokens({
    accessToken: 'mock-access:doctor.demo@medibook.local',
    refreshToken: 'mock-refresh:doctor.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/doctor/prescriptions',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorPrescriptionsPage />
          </RouteGuard>
        ),
      },
      {
        path: '/doctor/encounters/:encounterId/prescriptions',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorPrescriptionsPage />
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

describe('DoctorPrescriptionsPage (#82)', () => {
  it('hiển thị đơn thuốc nháp, danh sách thuốc và khu vực tái khám', async () => {
    renderPrescriptionsPage();

    expect(
      await screen.findByRole('heading', { name: 'Đơn thuốc và tái khám' }),
    ).toBeInTheDocument();
    expect((await screen.findAllByText('Paracetamol 500mg', {}, { timeout: 8000 })).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Amoxicillin 500mg').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Tái khám' })).toBeInTheDocument();
    expect(await screen.findByLabelText('Encounter được phân công')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Danh sách thuốc' })).toBeInTheDocument();
  });

  it('thêm, sửa, xóa thuốc trước khi issue và lưu bản nháp tái khám', async () => {
    const user = userEvent.setup();
    renderPrescriptionsPage();
    await screen.findAllByText('Paracetamol 500mg', {}, { timeout: 8000 });

    // Thêm thuốc mới
    await user.type(screen.getByLabelText('Tên thuốc*'), 'Vitamin C 500mg');
    await user.type(screen.getByLabelText('Liều dùng*'), '1 viên');
    await user.type(screen.getByLabelText('Tần suất*'), '2 lần/ngày');
    expect(screen.getByLabelText('Số lượng*')).toHaveValue(null);
    await user.type(screen.getByLabelText('Số lượng*'), '7');
    await user.click(screen.getByRole('button', { name: '+ Thêm vào danh sách' }));
    expect(
      (await screen.findAllByText('Vitamin C 500mg', {}, { timeout: 8000 })).length,
    ).toBeGreaterThan(0);

    // Lưu tái khám
    await user.type(screen.getByLabelText('Khuyến nghị'), '14');
    await user.type(screen.getByLabelText('Điều kiện tái khám'), 'Tái khám sau 2 tuần');
    await user.click(screen.getByRole('button', { name: 'Lưu tái khám' }));
    expect(await screen.findByText('Đã lưu tái khám.')).toBeInTheDocument();
  });

  it('phát hành đơn thuốc với confirm và khóa chỉnh sửa sau issue (409)', async () => {
    const user = userEvent.setup();
    renderPrescriptionsPage();
    await screen.findAllByText('Paracetamol 500mg', {}, { timeout: 8000 });

    await user.click(screen.getByRole('button', { name: 'Xác nhận & Phát hành đơn thuốc' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận phát hành' }));

    expect(
      await screen.findByText(/Đơn thuốc đã phát hành \(ISSUED\) và đã khóa chỉnh sửa/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Thêm vào danh sách' })).not.toBeInTheDocument();

    await expect(
      clinicalApi.updatePrescriptionItem('rxi00000-0000-4000-8000-000000000011', {
        dosage: '2 viên',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'PRESCRIPTION_ALREADY_ISSUED' });
  });

  it('vào từ sidebar (không kèm encounterId) thì tự chọn encounter IN_PROGRESS được phân công', async () => {
    renderPrescriptionsPage('/doctor/prescriptions');

    expect(
      (await screen.findAllByText('Paracetamol 500mg', {}, { timeout: 8000 })).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/ENC-1028/).length).toBeGreaterThan(0);
  });

  it('listEncounters chuẩn hóa envelope thật {data, meta} + encounterId thành view model id', async () => {
    tokenStore.setTokens({
      accessToken: 'mock-access:doctor.demo@medibook.local',
      refreshToken: 'mock-refresh:doctor.demo@medibook.local',
    });
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters`, () =>
        HttpResponse.json({
          data: [
            {
              encounterId: 'a0000000-0000-4000-8000-000000000010',
              encounterCode: 'ENC-1028',
              patientId: '50000000-0000-4000-8000-000000000001',
              doctorId: '40000000-0000-4000-8000-000000000001',
              status: 'IN_PROGRESS',
              chiefComplaint: 'Đau đầu',
              createdAt: '2026-12-17T00:00:00.000Z',
            },
          ],
          meta: { page: 0, size: 20, totalElements: 1, totalPages: 1 },
        }),
      ),
    );

    const res = await clinicalApi.listEncounters({ pageSize: 20 });

    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.id).toBe('a0000000-0000-4000-8000-000000000010');
    expect(res.items[0]?.status).toBe('IN_PROGRESS');
    expect(res.total).toBe(1);
  });

  it('chặn bác sĩ không được phân công truy cập/tạo đơn thuốc (403 ASSIGNED)', async () => {
    renderPrescriptionsPage('/doctor/encounters/a0000000-0000-4000-8000-000000000003/prescriptions');

    expect(await screen.findByText('Không thể truy cập đơn thuốc')).toBeInTheDocument();
  });
});

afterEach(() => { vi.restoreAllMocks(); });

it('không chuyển hướng dẫn từ đơn đã phát hành sang lượt khám chưa có đơn', async () => {
  const user = userEvent.setup();
  const [a, b] = ['visit-a', 'visit-b'];
  const visits = [a, b].map((id) => ({
    id, patientId: id, patientName: id, doctorName: 'Bác sĩ', visitDate: '2026-12-19',
    publishedAt: '', status: 'DRAFT' as const,
  }));
  vi.spyOn(clinicalApi, 'listEncounters').mockResolvedValue({ items: visits, page: 1, pageSize: 20, total: 2 });
  vi.spyOn(clinicalApi, 'getEncounter').mockImplementation(async (id) => visits.find((x) => x.id === id)!);
  vi.spyOn(clinicalApi, 'listEncounterPrescriptions').mockImplementation(async (id) =>
    id === a ? [{ prescriptionId: 'rx1', encounterId: a, status: 'ISSUED', instructions: 'Chỉ dùng cho A' }] : []);
  vi.spyOn(clinicalApi, 'listPrescriptionItems').mockResolvedValue([]);
  vi.spyOn(clinicalApi, 'listEncounterFollowUps').mockResolvedValue([]);
  const draft = { prescriptionId: 'new', encounterId: b, status: 'DRAFT' as const };
  const create = vi.spyOn(clinicalApi, 'createEncounterPrescription').mockResolvedValue(draft);
  vi.spyOn(clinicalApi, 'updateEncounterPrescription').mockResolvedValue(draft);
  renderPrescriptionsPage('/doctor/encounters/visit-a/prescriptions');
  await screen.findByDisplayValue('Chỉ dùng cho A');
  await user.selectOptions(screen.getByLabelText('Encounter được phân công'), b);
  const save = await screen.findByRole('button', { name: 'Lưu nháp đơn thuốc' });
  expect(screen.getByLabelText('Hướng dẫn điều trị chung')).toHaveValue('');
  await user.click(save);
  await waitFor(() => expect(create).toHaveBeenCalledWith(b, { instructions: undefined }, expect.any(String)));
});
