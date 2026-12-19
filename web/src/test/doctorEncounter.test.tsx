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
import { DoctorEncounterPage } from '@/pages/doctor/DoctorEncounterPage';

function renderEncounterPage(initialEntry = '/doctor/encounters/a0000000-0000-4000-8000-000000000010') {
  tokenStore.setTokens({
    accessToken: 'mock-access:doctor.demo@medibook.local',
    refreshToken: 'mock-refresh:doctor.demo@medibook.local',
  });

  const router = createMemoryRouter(
    [
      {
        path: '/doctor/encounters',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorEncounterPage />
          </RouteGuard>
        ),
      },
      {
        path: '/doctor/encounters/:encounterId',
        element: (
          <RouteGuard roles={['DOCTOR']}>
            <DoctorEncounterPage />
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

describe('DoctorEncounterPage (#70)', () => {
  it('hiển thị workspace 2 pane cho encounter được phân công', async () => {
    renderEncounterPage();

    expect(
      await screen.findByRole('heading', { name: 'Workspace lần khám' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Encounter ENC-1028/)).toBeInTheDocument();
    expect(screen.getByText('Ngữ cảnh bệnh nhân')).toBeInTheDocument();
    expect(await screen.findByText('BN-2026-0001')).toBeInTheDocument();

    const chipGroup = screen.getByRole('group', { name: 'Lọc phần thông tin chuyên môn' });
    expect(within(chipGroup).getByRole('button', { name: 'Tất cả' })).toBeInTheDocument();
    expect(within(chipGroup).getByRole('button', { name: 'Lý do đến khám' })).toBeInTheDocument();
    expect(within(chipGroup).getByRole('button', { name: 'Triệu chứng' })).toBeInTheDocument();
    expect(
      within(chipGroup).getByRole('button', { name: 'Khám lâm sàng (Findings)' }),
    ).toBeInTheDocument();
    expect(
      within(chipGroup).getByRole('button', { name: 'Chẩn đoán (Diagnosis)' }),
    ).toBeInTheDocument();
    expect(within(chipGroup).getByRole('button', { name: 'Ghi chú (Notes)' })).toBeInTheDocument();

    // Mặc định "Tất cả": mọi section chuyên môn hiển thị cùng lúc.
    expect(screen.getByRole('heading', { name: 'Lý do đến khám' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Triệu chứng (Symptoms)' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Khám lâm sàng (Findings)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Chẩn đoán và ghi chú' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu nháp' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu thông tin khám' })).toBeInTheDocument();
  });

  it('chặn bác sĩ truy cập encounter không được phân công (403 ASSIGNED)', async () => {
    renderEncounterPage('/doctor/encounters/a0000000-0000-4000-8000-000000000003');

    expect(await screen.findByText('Không thể truy cập lần khám')).toBeInTheDocument();
    expect(
      screen.getByText('Chỉ bác sĩ được phân công mới truy cập được encounter.'),
    ).toBeInTheDocument();
  });

  it('validate và thêm/sửa triệu chứng thành công', async () => {
    const user = userEvent.setup();
    renderEncounterPage();
    await screen.findByText(/Encounter ENC-1028/);

    // Validate rỗng
    await user.click(screen.getByRole('button', { name: 'Lưu nội dung' }));
    expect(await screen.findByText('Tên triệu chứng là bắt buộc.')).toBeInTheDocument();

    // Thêm triệu chứng mới
    await user.type(screen.getByLabelText('Tên triệu chứng'), 'Ho khan kéo dài');
    await user.type(screen.getByLabelText('Thời gian'), '3 ngày');
    await user.click(screen.getByRole('button', { name: 'Lưu nội dung' }));

    expect(await screen.findByText('Ho khan kéo dài')).toBeInTheDocument();
    expect(screen.getByText(/Đã lưu lúc/)).toBeInTheDocument();

    // Sửa triệu chứng vừa thêm
    const list = screen.getByLabelText('Danh sách triệu chứng');
    const editButtons = within(list).getAllByRole('button', { name: 'Sửa' });
    await user.click(editButtons[editButtons.length - 1]!);

    const symptomInput = screen.getByLabelText('Tên triệu chứng');
    await user.clear(symptomInput);
    await user.type(symptomInput, 'Ho khan về đêm');
    await user.click(screen.getByRole('button', { name: 'Cập nhật triệu chứng' }));

    expect(await screen.findByText('Ho khan về đêm')).toBeInTheDocument();
  });

  it('thêm khám lâm sàng, chẩn đoán và ghi chú theo từng chip lọc', async () => {
    const user = userEvent.setup();
    renderEncounterPage();
    await screen.findByText(/Encounter ENC-1028/);

    // Chip Khám lâm sàng
    await user.click(screen.getByRole('button', { name: 'Khám lâm sàng (Findings)' }));
    await user.type(screen.getByLabelText('Cơ quan / Vùng khám'), 'Hô hấp');
    await user.type(screen.getByLabelText('Kết quả khám thực thể'), 'Phổi trong, không ran');
    await user.click(screen.getByRole('button', { name: 'Lưu khám lâm sàng' }));
    expect(await screen.findByText('Phổi trong, không ran')).toBeInTheDocument();

    // Chip Chẩn đoán
    await user.click(screen.getByRole('button', { name: 'Chẩn đoán (Diagnosis)' }));
    await user.type(screen.getByLabelText('Mã ICD-10'), 'J02');
    await user.type(screen.getByLabelText('Tên chẩn đoán'), 'Viêm họng cấp tính');
    await user.click(screen.getByRole('button', { name: 'Lưu chẩn đoán' }));
    expect(await screen.findByText(/\[J02\] Viêm họng cấp tính/)).toBeInTheDocument();

    // Chip Ghi chú
    await user.click(screen.getByRole('button', { name: 'Ghi chú (Notes)' }));
    await user.type(
      screen.getByLabelText('Nhận xét chuyên môn & Ghi chú (Notes)'),
      'Uống nhiều nước ấm',
    );
    await user.click(screen.getByRole('button', { name: 'Lưu ghi chú' }));
    expect(await screen.findByText('Uống nhiều nước ấm')).toBeInTheDocument();
  });

  it('lưu tóm tắt: PATCH chỉ gửi chiefComplaint, tóm tắt lưu thành SUMMARY note (không gửi summary)', async () => {
    const user = userEvent.setup();
    let patchBody: Record<string, unknown> | null = null;
    let noteBody: Record<string, unknown> | null = null;
    server.use(
      http.patch(
        `${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId`,
        async ({ request, params }) => {
          patchBody = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({
            encounterId: params.encounterId,
            encounterCode: 'ENC-1028',
            patientId: 'patient-1',
            doctorId: 'doctor-1',
            status: 'IN_PROGRESS',
            chiefComplaint: patchBody.chiefComplaint,
          });
        },
      ),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/notes`,
        async ({ request, params }) => {
          noteBody = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json(
            {
              noteId: 'n0000000-0000-4000-8000-000000000099',
              encounterId: params.encounterId,
              noteType: noteBody.noteType,
              content: noteBody.content,
              createdAt: new Date().toISOString(),
            },
            { status: 201 },
          );
        },
      ),
    );
    renderEncounterPage();
    await screen.findByText(/Encounter ENC-1028/);

    const summaryInput = screen.getByLabelText('Tóm tắt lâm sàng');
    await user.clear(summaryInput);
    await user.type(summaryInput, 'Bệnh nhân tỉnh, không sốt.');
    await user.click(screen.getByRole('button', { name: 'Lưu tóm tắt' }));

    expect(await screen.findByText(/Đã lưu lúc/)).toBeInTheDocument();
    // UpdateEncounterDto forbids `summary` (422 forbidNonWhitelisted on real API).
    expect(patchBody).toEqual({ chiefComplaint: 'Đau đầu, mệt mỏi kéo dài 2 ngày' });
    expect(noteBody).toEqual({ noteType: 'SUMMARY', content: 'Bệnh nhân tỉnh, không sốt.' });
  });

  it('lưu triệu chứng: gửi severity integer + onsetAt/description theo DTO, không gửi durationText/label', async () => {
    const user = userEvent.setup();
    let symptomBody: Record<string, unknown> | null = null;
    server.use(
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/symptoms`,
        async ({ request, params }) => {
          symptomBody = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json(
            {
              symptomId: 's0000000-0000-4000-8000-000000000099',
              encounterId: params.encounterId,
              symptomName: symptomBody.symptomName,
              onsetAt: symptomBody.onsetAt ?? null,
              severity: symptomBody.severity,
              description: symptomBody.description,
              createdAt: new Date().toISOString(),
            },
            { status: 201 },
          );
        },
      ),
    );
    renderEncounterPage();
    await screen.findByText(/Encounter ENC-1028/);

    await user.type(screen.getByLabelText('Tên triệu chứng'), 'Ho khan kéo dài');
    await user.type(screen.getByLabelText('Thời gian'), '3 ngày');
    await user.click(screen.getByRole('button', { name: 'Lưu nội dung' }));

    expect(await screen.findByText(/Đã lưu lúc/)).toBeInTheDocument();
    expect(symptomBody).not.toHaveProperty('durationText');
    expect(symptomBody).toMatchObject({ symptomName: 'Ho khan kéo dài', severity: 5 });
    // Free-text duration is not an ISO date, so it round-trips in description.
    expect((symptomBody as unknown as { description?: string }).description).toContain('Thời gian: 3 ngày');
  });

  it('lưu nháp cả chẩn đoán đã nhập cùng tóm tắt', async () => {
    const user = userEvent.setup();
    renderEncounterPage();
    await user.type(await screen.findByLabelText('Tóm tắt lâm sàng'), 'Tóm tắt nháp');
    await user.type(screen.getByLabelText('Tên chẩn đoán'), 'Chẩn đoán kiểm thử nháp');
    await user.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    expect(await screen.findByText(/Chẩn đoán kiểm thử nháp/)).toBeInTheDocument();
  });

  it('cảnh báo unsaved changes khi rời trang và cho phép ở lại', async () => {
    const user = userEvent.setup();
    renderEncounterPage();
    await screen.findByText(/Encounter ENC-1028/);

    await user.type(screen.getByLabelText('Tên triệu chứng'), 'Chóng mặt nhẹ');
    expect(screen.getByText('Chưa lưu thay đổi')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /Hàng đợi của tôi/ }));
    expect(await screen.findByText('Bạn có thay đổi chưa lưu')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ở lại trang' }));
    expect(screen.queryByText('Bạn có thay đổi chưa lưu')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('Chóng mặt nhẹ')).toBeInTheDocument();
  });
});
