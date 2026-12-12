import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';
import { appointmentsApi } from '@/api/endpoints/appointments';

describe('Scheduling slot availability contract params', () => {
  it('sends fromDate/toDate/specialtyId per api-contract and normalizes {data, meta}', async () => {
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

    const res = await appointmentsApi.getSlotAvailability({
      doctorId: '40000000-0000-4000-8000-000000000001',
      fromDate: '2026-12-05',
      toDate: '2026-12-09',
      branchId: '20000000-0000-4000-8000-000000000001',
      specialtyId: '30000000-0000-4000-8000-000000000001',
    });

    const url = new URL(captured);
    expect(url.searchParams.get('doctorId')).toBe('40000000-0000-4000-8000-000000000001');
    expect(url.searchParams.get('fromDate')).toBe('2026-12-05');
    expect(url.searchParams.get('toDate')).toBe('2026-12-09');
    expect(url.searchParams.get('branchId')).toBe('20000000-0000-4000-8000-000000000001');
    expect(url.searchParams.get('date')).toBeNull();
    expect(url.searchParams.get('specialtyId')).toBe('30000000-0000-4000-8000-000000000001');
    expect(res.items).toEqual([]);
    expect(url.searchParams.get('page')).toBe('0');
    expect(url.searchParams.get('size')).toBe('100');
  });

  it('loads every availability page and preserves room and ICT clock mapping', async () => {
    const requestedPages: string[] = [];
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/slots/availability`, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page')!;
        requestedPages.push(page);
        return HttpResponse.json({
          data: [{
            date: '2026-12-09', branchId: 'branch', doctorId: 'doctor', specialtyId: null,
            slots: [{ slotId: `slot-${page}`, roomId: `room-${page}`,
              startsAt: '2026-12-09T01:00:00Z', endsAt: '2026-12-09T01:30:00Z', remainingCapacity: 1 }],
          }],
          meta: { page: Number(page), size: 1, totalElements: 2, totalPages: 2 },
        });
      }),
    );
    const result = await appointmentsApi.getSlotAvailability({
      fromDate: '2026-12-09', toDate: '2026-12-09',
    });
    expect(requestedPages).toEqual(['0', '1']);
    expect(result).toMatchObject({ page: 1, pageSize: 2, total: 2 });
    expect(result.items).toEqual([
      expect.objectContaining({ slotId: 'slot-0', roomId: 'room-0', startTime: '08:00', endTime: '08:30' }),
      expect.objectContaining({ slotId: 'slot-1', roomId: 'room-1', startTime: '08:00', endTime: '08:30' }),
    ]);
  });
});
