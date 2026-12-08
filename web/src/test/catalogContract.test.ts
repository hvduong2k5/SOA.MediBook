import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { catalogApi } from '@/api/endpoints/catalog';
import { env } from '@/lib/env';
import { server } from '@/mocks/server';

describe('Provider catalog contract (#137)', () => {
  it('gửi page 0-based + size và đọc envelope { data, meta }', async () => {
    let requestedUrl = '';
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/hospitals`, ({ request }) => {
        requestedUrl = request.url;
        return HttpResponse.json({
          data: [
            {
              hospitalId: '10000000-0000-4000-8000-000000000001',
              hospitalCode: 'MEDIBOOK-MAIN',
              hospitalName: 'Hệ thống Phòng khám MediBook',
              status: 'ACTIVE',
            },
          ],
          meta: { page: 0, size: 5, totalElements: 9, totalPages: 2 },
        });
      }),
    );

    const page = await catalogApi.listHospitals({ page: 1, pageSize: 5 });
    const url = new URL(requestedUrl);

    expect(url.searchParams.get('page')).toBe('0');
    expect(url.searchParams.get('size')).toBe('5');
    expect(page).toMatchObject({ page: 1, pageSize: 5, total: 9 });
    expect(page.items).toEqual([
      {
        id: '10000000-0000-4000-8000-000000000001',
        code: 'MEDIBOOK-MAIN',
        name: 'Hệ thống Phòng khám MediBook',
        status: 'ACTIVE',
      },
    ]);
  });

  it('hiển thị bác sĩ theo DTO contract dù thiếu dữ liệu liên kết', async () => {
    server.use(
      http.get(
        `${env.VITE_API_BASE_URL}/api/v1/provider/doctors/40000000-0000-4000-8000-000000000001`,
        () =>
          HttpResponse.json({
            data: {
              doctorId: '40000000-0000-4000-8000-000000000001',
              doctorCode: 'DOC-001',
              firstName: 'Nguyễn Minh An',
              lastName: '',
              displayName: 'BS. CKII Nguyễn Minh An',
              academicTitle: 'Bác sĩ Chuyên khoa II',
              biography: 'Hồ sơ công khai.',
              workStatus: 'ACTIVE',
            },
          }),
      ),
    );

    const res = await catalogApi.getDoctor('40000000-0000-4000-8000-000000000001');

    expect(res.data).toMatchObject({
      id: '40000000-0000-4000-8000-000000000001',
      fullName: 'BS. CKII Nguyễn Minh An',
      title: 'Bác sĩ Chuyên khoa II',
      bio: 'Hồ sơ công khai.',
      specialtyIds: [],
      branchIds: [],
      status: 'ACTIVE',
    });
  });

  it('giữ qualification khi academicTitle là chuỗi rỗng', async () => {
    const doctorId = '40000000-0000-4000-8000-000000000001';
    server.use(
      http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctors/${doctorId}`, () =>
        HttpResponse.json({
          data: {
            doctorId,
            doctorCode: 'DOC-001',
            firstName: 'An',
            lastName: 'Nguyễn',
            academicTitle: '',
            qualification: 'Bác sĩ chuyên khoa I',
            workStatus: 'ACTIVE',
          },
        }),
      ),
    );

    const { data } = await catalogApi.getDoctor(doctorId);
    expect(data.title).toBe('Bác sĩ chuyên khoa I');
  });
});
