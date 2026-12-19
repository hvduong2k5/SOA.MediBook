import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { clinicalApi } from '@/api/endpoints/clinical';
import { tokenStore } from '@/api/tokenStore';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { DoctorPublishPage } from '@/pages/doctor/DoctorPublishPage';

function renderPublishPage(
  initialEntry = '/doctor/encounters/a0000000-0000-4000-8000-000000000010/publish',
) {
  tokenStore.setTokens({
    accessToken: 'mock-access:doctor.demo@medibook.local',
    refreshToken: 'mock-refresh:doctor.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/doctor/publish',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorPublishPage />
          </RouteGuard>
        ),
      },
      {
        path: '/doctor/encounters/:encounterId/publish',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorPublishPage />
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

describe('DoctorPublishPage (#83)', () => {
  it('hiển thị checklist 2/3 ĐẠT khi chưa hoàn tất và chỉ mở nút Hoàn tất (#163: publish cần COMPLETED)', async () => {
    renderPublishPage();

    expect(
      await screen.findByRole('heading', { name: 'Hoàn tất và công bố hồ sơ' }),
    ).toBeInTheDocument();
    // Composed summary fans out to 8 GETs (#163) — allow more than the 1s default.
    expect(
      await screen.findByText('2/3 ĐẠT (67%)', undefined, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('INCOMPLETE')).toBeInTheDocument();
    expect(screen.getByLabelText('Encounter được phân công')).toBeInTheDocument();
    expect(screen.getByText('Encounter ENC-1028')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hoàn tất lần khám' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Hoàn tất và công bố' })).toBeDisabled();
  });

  it('khóa nút Hoàn tất và Công bố khi thiếu chẩn đoán / ghi chú tối thiểu', async () => {
    renderPublishPage('/doctor/encounters/a0000000-0000-4000-8000-000000000011/publish');

    expect(
      await screen.findByText('INCOMPLETE', undefined, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hoàn tất lần khám' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Hoàn tất và công bố' })).toBeDisabled();
  });

  it('complete -> publish tạo version v1, audit log, khóa sửa và cho phép patient xem kết quả', async () => {
    const user = userEvent.setup();
    renderPublishPage();
    await screen.findByText('2/3 ĐẠT (67%)', undefined, { timeout: 15000 });

    // Complete encounter
    await user.click(screen.getByRole('button', { name: 'Hoàn tất lần khám' }));
    expect(
      await screen.findByText(/Đã hoàn tất lần khám\. Sẵn sàng công bố hồ sơ cho bệnh nhân\./),
    ).toBeInTheDocument();
    // After completion the summary must allow publish (COMPLETED guard, #133/#163)
    expect(
      await screen.findByText('3/3 ĐẠT (100%)', undefined, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hoàn tất và công bố' })).toBeEnabled();

    // Publish encounter with confirmation modal
    await user.click(screen.getByRole('button', { name: 'Hoàn tất và công bố' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận công bố' }));

    expect(
      await screen.findByText(/Đã công bố hồ sơ thành công — Trạng thái PUBLISHED \(phiên bản v1\)/),
    ).toBeInTheDocument();

    // Audit log & version rendered
    const versionPanel = screen.getByLabelText('Lịch sử phiên bản và audit');
    expect(within(versionPanel).getByText('v1')).toBeInTheDocument();

    const auditPanel = screen.getByLabelText('Nhật ký kiểm toán');
    expect(within(auditPanel).getByText('PUBLISH')).toBeInTheDocument();
    expect(within(auditPanel).getAllByText(/BS\. Nguyễn Minh An/).length).toBeGreaterThan(0);

    // Immutable after publish
    await expect(
      clinicalApi.updateEncounter('a0000000-0000-4000-8000-000000000010', {
        chiefComplaint: 'Thử sửa sau publish',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'ENCOUNTER_ALREADY_PUBLISHED' });

    // Patient can now view the published encounter
    tokenStore.setTokens({
      accessToken: 'mock-access:patient.demo@medibook.local',
      refreshToken: 'mock-refresh:patient.demo@medibook.local',
    });
    const patientEnc = await clinicalApi.getEncounter('a0000000-0000-4000-8000-000000000010');
    expect(patientEnc.status).toBe('PUBLISHED');
    expect(patientEnc.encounterCode).toBe('ENC-1028');
  });
});
