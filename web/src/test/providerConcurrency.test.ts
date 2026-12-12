import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { adminCatalogApi } from '@/api/endpoints/adminCatalog';
import { providerApi } from '@/api/endpoints/provider';
import { server } from '@/mocks/server';
import { env } from '@/lib/env';

const version = '2026-12-01T00:00:00.000Z';
const nextVersion = '2026-12-01T00:00:00.001Z';
const cases = [
  { resource: 'hospitals', dto: { hospitalId: 'record', hospitalCode: 'H', hospitalName: 'Hospital' },
    body: { hospitalName: 'New' }, call: (v: string | undefined) => adminCatalogApi.updateHospital('record', { name: 'New' }, v) },
  { resource: 'branches', dto: { branchId: 'record', hospitalId: 'hospital', branchCode: 'B', branchName: 'Branch', country: 'VN', openingHours: {} },
    body: { branchName: 'New' }, call: (v: string | undefined) => adminCatalogApi.updateBranch('record', { name: 'New' }, v) },
  { resource: 'specialties', dto: { specialtyId: 'record', specialtyCode: 'S', specialtyName: 'Specialty' },
    body: { specialtyName: 'New' }, call: (v: string | undefined) => adminCatalogApi.updateSpecialty('record', { name: 'New' }, v) },
  { resource: 'rooms', dto: { roomId: 'record', branchId: 'branch', roomCode: 'R', roomName: 'Room' },
    body: { roomName: 'New' }, call: (v: string | undefined) => adminCatalogApi.updateRoom('record', { roomName: 'New' }, v) },
];

describe('Provider optimistic updates from Web', () => {
  it('admin reads both specialty statuses with contract filters, including later pages', async () => {
    const requested: string[] = [];
    server.use(http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/specialties`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      expect(query.has('includeInactive')).toBe(false);
      const status = query.get('status');
      const page = Number(query.get('page'));
      requested.push(`${status}:${page}`);
      return HttpResponse.json({ data: [{ specialtyId: `${status}-${page}`, specialtyCode: `S${page}`,
        specialtyName: 'Specialty', status }],
        meta: { page, size: 1, totalElements: status === 'ACTIVE' ? 2 : 1, totalPages: status === 'ACTIVE' ? 2 : 1 } });
    }));
    const result = await adminCatalogApi.listSpecialties();
    expect(result.items.map((item) => item.id)).toEqual(['ACTIVE-0', 'ACTIVE-1', 'INACTIVE-0']);
    expect(requested.sort()).toEqual(['ACTIVE:0', 'ACTIVE:1', 'INACTIVE:0']);
  });
  it.each(cases)('$resource sends the read version and contract fields, maps response and propagates stale conflict', async ({ resource, dto, body, call }) => {
    let requests = 0;
    server.use(http.patch(`${env.VITE_API_BASE_URL}/api/v2/provider/${resource}/record`, async ({ request }) => {
      requests += 1;
      expect(await request.json()).toEqual(body);
      if (request.headers.get('X-Expected-Updated-At') !== (requests === 1 ? version : nextVersion)) {
        return HttpResponse.json({ error: { code: 'STALE_RESOURCE_VERSION', message: 'Changed', requestId: 'test' } }, { status: 409 });
      }
      return HttpResponse.json({ data: { ...dto, status: 'ACTIVE', updatedAt: nextVersion } });
    }));
    expect((await call(version)).data.updatedAt).toBe(nextVersion);
    await expect(call(version)).rejects.toMatchObject({ code: 'STALE_RESOURCE_VERSION', status: 409 });
    await expect(call(undefined)).rejects.toMatchObject({ code: 'RESOURCE_VERSION_REQUIRED' });
    expect(requests).toBe(2);
  });

  it('schedule update, publish and cancel use the captured revision and never retry a stale mutation', async () => {
    let current = 2;
    const observed: string[] = [];
    const handler = async ({ request }: { request: Request }) => {
      observed.push(request.headers.get('X-Expected-Schedule-Version') ?? 'missing');
      if (Number(request.headers.get('X-Expected-Schedule-Version')) !== current) {
        return HttpResponse.json({ error: { code: 'STALE_RESOURCE_VERSION', message: 'Changed', requestId: 'test' } }, { status: 409 });
      }
      current += 1;
      return HttpResponse.json({ data: { scheduleId: 'schedule', scheduleVersion: current } });
    };
    server.use(
      http.patch(`${env.VITE_API_BASE_URL}/api/v2/provider/doctor-schedules/schedule`, handler),
      http.post(`${env.VITE_API_BASE_URL}/api/v2/provider/doctor-schedules/schedule/publish`, handler),
      http.post(`${env.VITE_API_BASE_URL}/api/v2/provider/doctor-schedules/schedule/cancel`, handler),
    );
    expect((await providerApi.updateSchedule('schedule', { roomId: 'room' }, 2)).data.scheduleVersion).toBe(3);
    await expect(providerApi.publishSchedule('schedule', 2)).rejects.toMatchObject({ code: 'STALE_RESOURCE_VERSION' });
    expect((await providerApi.publishSchedule('schedule', 3)).data.scheduleVersion).toBe(4);
    expect((await providerApi.cancelSchedule('schedule', 'Reason', 4)).data.scheduleVersion).toBe(5);
    expect(() => providerApi.updateSchedule('schedule', {}, undefined)).toThrow();
    expect(observed).toEqual(['2', '2', '3', '4']);
  });
});
