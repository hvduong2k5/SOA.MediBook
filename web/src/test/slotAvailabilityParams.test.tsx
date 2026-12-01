import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { appointmentsApi } from '@/api/endpoints/appointments';

describe('Scheduling slot availability contract params', () => {
  it('sends fromDate/toDate per api-contract and requests enough page size', async () => {
    let captured = '';
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, ({ request }) => {
        captured = request.url;
        return HttpResponse.json({
          data: [],
          meta: { page: 0, size: 100, totalElements: 0, totalPages: 0 },
        });
      }),
    );

    await appointmentsApi.getSlotAvailability({
      doctorId: '40000000-0000-4000-8000-000000000001',
      fromDate: '2026-12-05',
      toDate: '2026-12-09',
      branchId: '20000000-0000-4000-8000-000000000001',
    });

    const url = new URL(captured);
    expect(url.searchParams.get('doctorId')).toBe('40000000-0000-4000-8000-000000000001');
    expect(url.searchParams.get('fromDate')).toBe('2026-12-05');
    expect(url.searchParams.get('toDate')).toBe('2026-12-09');
    expect(url.searchParams.get('branchId')).toBe('20000000-0000-4000-8000-000000000001');
    expect(url.searchParams.get('date')).toBeNull();
    expect(url.searchParams.get('page')).toBe('0');
    expect(url.searchParams.get('size')).toBe('100');
  });
});
