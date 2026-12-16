import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { mockPublishedEncounters } from '@/mocks/fixtures/patientDashboard';
import { clinicalApi } from '@/api/endpoints/clinical';
import { tokenStore } from '@/api/tokenStore';
import { env } from '@/lib/env';
import { AppProviders } from '@/app/providers';
import { RouteGuard } from '@/features/auth/RouteGuard';
import { DoctorPrescriptionsPage } from '@/pages/doctor/DoctorPrescriptionsPage';
import type { PublishedEncounter } from '@/api/types';

const ENC_FULL = 'a0000000-0000-4000-8000-000000000010';
const ENC_NO_DIAGNOSIS = 'a0000000-0000-4000-8000-000000000011';
const RX_ID = 'rx000000-0000-4000-8000-000000000010';

function setDoctorToken() {
  tokenStore.setTokens({
    accessToken: 'mock-access:doctor.demo@medibook.local',
    refreshToken: 'mock-refresh:doctor.demo@medibook.local',
  });
}

function problem(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { status, code, detail, traceId: 'trace-test' },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function renderPrescriptionsPage() {
  setDoctorToken();
  const router = createMemoryRouter(
    [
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
    { initialEntries: [`/doctor/encounters/${ENC_FULL}/prescriptions`] },
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

describe('getEncounterSummary composed from real operations (#163)', () => {
  it('does not call /summary; composes counts/primaryDiagnosis/canComplete/canPublish from real GETs', async () => {
    setDoctorToken();
    let summaryCalled = false;
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/summary`, () => {
        summaryCalled = true;
        return problem(500, 'SUMMARY_NOT_ALLOWED', 'Must not be called');
      }),
    );

    const summary = await clinicalApi.getEncounterSummary(ENC_FULL);

    expect(summaryCalled).toBe(false);
    expect(summary.encounter.id).toBe(ENC_FULL);
    expect(summary.symptomsCount).toBe(1);
    expect(summary.findingsCount).toBe(1);
    expect(summary.diagnosesCount).toBe(1);
    expect(summary.notesCount).toBe(1);
    expect(summary.prescriptionsCount).toBe(1);
    expect(summary.testOrdersCount).toBe(1);
    expect(summary.primaryDiagnosis).toBe('J00 - Viêm mũi họng cấp');
    // IN_PROGRESS + diagnosis + chief complaint -> canComplete, not yet canPublish
    expect(summary.canComplete).toBe(true);
    expect(summary.canPublish).toBe(false);
    expect(summary.nextVersionNumber).toBe(1);
    expect(summary.checklist.map((c) => c.key)).toEqual(['diagnosis', 'summary', 'completed']);
    expect(summary.checklist.map((c) => c.passed)).toEqual([true, true, false]);
  });

  it('missing diagnosis -> canComplete and canPublish both false, primaryDiagnosis undefined', async () => {
    setDoctorToken();
    const summary = await clinicalApi.getEncounterSummary(ENC_NO_DIAGNOSIS);

    expect(summary.diagnosesCount).toBe(0);
    expect(summary.primaryDiagnosis).toBeUndefined();
    expect(summary.canComplete).toBe(false);
    expect(summary.canPublish).toBe(false);
  });

  it('COMPLETED encounter with data -> canPublish true, canComplete false', async () => {
    setDoctorToken();
    const completed: PublishedEncounter = {
      ...mockPublishedEncounters.find((e) => e.id === ENC_FULL)!,
      status: 'COMPLETED',
    };
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId`, () =>
        HttpResponse.json(completed),
      ),
    );

    const summary = await clinicalApi.getEncounterSummary(ENC_FULL);

    expect(summary.canPublish).toBe(true);
    expect(summary.canComplete).toBe(false);
    expect(summary.checklist.find((c) => c.key === 'completed')?.passed).toBe(true);
  });

  it('READY_FOR_REVIEW with diagnosis + chief complaint -> canPublish true', async () => {
    setDoctorToken();
    const ready: PublishedEncounter = {
      ...mockPublishedEncounters.find((e) => e.id === ENC_FULL)!,
      status: 'READY_FOR_REVIEW' as PublishedEncounter['status'],
    };
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId`, () =>
        HttpResponse.json(ready),
      ),
    );

    const summary = await clinicalApi.getEncounterSummary(ENC_FULL);

    expect(summary.canPublish).toBe(true);
  });

  it('nextVersionNumber = max(versionNumber) + 1 from listMedicalRecordVersions', async () => {
    setDoctorToken();
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/versions`, () =>
        HttpResponse.json([
          {
            versionId: 'v1',
            encounterId: ENC_FULL,
            versionNumber: 2,
            status: 'PUBLISHED',
            publishedAt: '2026-01-01T00:00:00.000Z',
          },
          {
            versionId: 'v2',
            encounterId: ENC_FULL,
            versionNumber: 5,
            status: 'PUBLISHED',
            publishedAt: '2026-02-01T00:00:00.000Z',
          },
        ]),
      ),
    );

    const summary = await clinicalApi.getEncounterSummary(ENC_FULL);

    expect(summary.nextVersionNumber).toBe(6);
  });
});

describe('cancel prescription via PATCH status CANCELLED (#163)', () => {
  it('page PATCHes { status: CANCELLED } to encounter prescription path, never POSTs /cancel, no reason field', async () => {
    const user = userEvent.setup();
    let patchBody: unknown = null;
    let patchUrl = '';
    let postCancelCalled = false;
    server.use(
      http.patch(
        `${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/prescriptions/:prescriptionId`,
        async ({ request, params }) => {
          patchUrl = request.url;
          patchBody = await request.json();
          return HttpResponse.json({
            prescriptionId: params.prescriptionId,
            encounterId: params.encounterId,
            prescriptionCode: 'RX-1028-01',
            status: 'CANCELLED',
          });
        },
      ),
      http.post(
        `${env.VITE_API_BASE_URL}/api/v1/clinical/prescriptions/:prescriptionId/cancel`,
        () => {
          postCancelCalled = true;
          return problem(500, 'CANCEL_NOT_ALLOWED', 'Must not be called');
        },
      ),
    );

    renderPrescriptionsPage();
    // DataTable renders desktop + mobile copies of the drug name.
    await screen.findAllByText('Paracetamol 500mg', undefined, { timeout: 15000 });

    await user.click(screen.getAllByRole('button', { name: 'Hủy đơn' })[0]!);
    const dialog = await screen.findByRole('dialog');
    expect(screen.queryByLabelText(/Lý do hủy đơn/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận hủy' }));

    expect(
      await screen.findByText('Đã hủy đơn thuốc nháp.', undefined, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(postCancelCalled).toBe(false);
    expect(patchUrl).toContain(`/api/v1/clinical/encounters/${ENC_FULL}/prescriptions/${RX_ID}`);
    expect(patchBody).toEqual({ status: 'CANCELLED' });
  });

  it('409 on PATCH cancel of ISSUED prescription surfaces error, not fake success', async () => {
    const user = userEvent.setup();
    server.use(
      http.patch(
        `${env.VITE_API_BASE_URL}/api/v1/clinical/encounters/:encounterId/prescriptions/:prescriptionId`,
        () => problem(409, 'PRESCRIPTION_ALREADY_ISSUED', 'Không thể hủy đơn thuốc đã phát hành.'),
      ),
    );

    renderPrescriptionsPage();
    await screen.findAllByText('Paracetamol 500mg', undefined, { timeout: 15000 });

    await user.click(screen.getAllByRole('button', { name: 'Hủy đơn' })[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Xác nhận hủy' }));

    expect(
      await screen.findByText('Không thể hủy đơn thuốc đã phát hành.', undefined, {
        timeout: 15000,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Đã hủy đơn thuốc nháp.')).not.toBeInTheDocument();
  });
});
