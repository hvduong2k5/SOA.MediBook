import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from '@/mocks/server';
import { tokenStore } from '@/api/tokenStore';
import { getMockSchedules, getMockLeaves, getMockWorkShifts } from '@/mocks/fixtures/providerSchedule';
import { mockSpecialties, mockDoctors, mockBranches } from '@/mocks/fixtures/catalog';
import { http } from 'msw';
import { env } from '@/lib/env';

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'warn' });
  
  // Set up default MSW handlers for schedule queries
  server.use(
    http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-schedules`, ({ request }) => {
      const { searchParams } = new URL(request.url);
      const doctorId = searchParams.get('doctorId');
      const branchId = searchParams.get('branchId');
      const status = searchParams.get('status');
      const from = searchParams.get('from');
      const to = searchParams.get('to');
      const page = Number(searchParams.get('page') ?? '1');
      const size = Number(searchParams.get('size') ?? '100');
      
      let items = getMockSchedules();
      
      if (doctorId) {
        items = items.filter((s) => s.doctorId === doctorId);
      }
      if (branchId) {
        items = items.filter((s) => s.branchId === branchId);
      }
      if (status) {
        items = items.filter((s) => s.status === status as any);
      }
      if (from) {
        items = items.filter((s) => new Date(s.startsAt) >= new Date(from));
      }
      if (to) {
        items = items.filter((s) => new Date(s.endsAt) <= new Date(to));
      }
      
      const total = items.length;
      items = items.slice((page - 1) * size, page * size);
      
      return HttpResponse.json({
        items,
        page,
        pageSize: size,
        total,
      });
    }),
    
    http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/doctor-leaves`, ({ request }) => {
      const { searchParams } = new URL(request.url);
      const doctorId = searchParams.get('doctorId');
      const status = searchParams.get('status');
      const from = searchParams.get('from');
      const to = searchParams.get('to');
      const page = Number(searchParams.get('page') ?? '1');
      const size = Number(searchParams.get('size') ?? '100');
      
      let items = getMockLeaves();
      
      if (doctorId) {
        items = items.filter((l) => l.doctorId === doctorId);
      }
      if (status) {
        items = items.filter((l) => l.status === status as any);
      }
      if (from) {
        items = items.filter((l) => new Date(l.startsAt) >= new Date(from));
      }
      if (to) {
        items = items.filter((l) => new Date(l.endsAt) <= new Date(to));
      }
      
      const total = items.length;
      items = items.slice((page - 1) * size, page * size);
      
      return HttpResponse.json({
        items,
        page,
        pageSize: size,
        total,
      });
    }),
    
    http.get(`${env.VITE_API_BASE_URL}/api/v1/provider/work-shifts`, () => {
      const shifts = getMockWorkShifts();
      const total = shifts.length;
      return HttpResponse.json({
        items: shifts,
        page: 1,
        pageSize: 20,
        total,
      });
    }),
    
    http.get(`${env.VITE_API_BASE_URL}/api/v1/catalog/doctors`, () => {
      const items = mockDoctors()
        .filter((d) => !branchId || d.branchId === branchId)
        .slice(0, 100);
      const total = items.length;
      return HttpResponse.json({
        items,
        page: 1,
        pageSize: 100,
        total,
      });
    }),
    
    http.get(`${env.VITE_API_BASE_URL}/api/v1/catalog/rooms`, ({ request }) => {
      const { searchParams } = new URL(request.url);
      const branchIdParam = searchParams.get('branchId');
      const filtered = mockBranches.filter(
        (b) => !branchIdParam || b.id === branchIdParam
      );
      return HttpResponse.json({
        items: filtered,
        page: 1,
        pageSize: 20,
        total: filtered.length,
      });
    }),
    
    http.get(`${env.VITE_API_BASE_URL}/api/v1/catalog/specialties`, ({ request }) => {
      const { searchParams } = new URL(request.url);
      const doctorId = searchParams.get('doctorId');
      const items = doctorId
        ? [mockSpecialties[0]] // Simplified: return one specialty for a doctor
        : mockSpecialties;
      return HttpResponse.json({
        items,
        page: 1,
        pageSize: 20,
        total: items.length,
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  tokenStore.clear();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterAll(() => {
  server.close();
});
