import type { CurrentUser, TokenPair } from '@/api/types';

export const mockUsersByEmail: Record<string, CurrentUser> = {
  'patient.demo@medibook.local': {
    id: '00000000-0000-4000-8000-000000000101',
    email: 'patient.demo@medibook.local',
    fullName: 'Nguyễn Văn Demo',
    roles: ['PATIENT'],
    permissions: [
      'account.self.read',
      'account.self.update',
      'patient.read.self',
      'patient.update.self',
      'scheduling.read',
      'appointment.book.self',
      'queue.read.self',
      'encounter.read.self',
      'notification.read.self',
    ],
    patientId: '00000000-0000-4000-8000-000000000201',
  },
  'doctor.demo@medibook.local': {
    id: '00000000-0000-4000-8000-000000000102',
    email: 'doctor.demo@medibook.local',
    fullName: 'BS. Nguyễn Minh An',
    roles: ['DOCTOR'],
    permissions: [
      'account.self.read',
      'account.self.update',
      'queue.read.assigned',
      'queue.call',
      'queue.start',
      'queue.complete',
      'doctor.status.manage.self',
      'encounter.create',
      'encounter.read.assigned',
      'encounter.update.assigned',
      'diagnosis.manage',
      'diagnostic.manage',
      'encounter.publish',
      'clinical.audit.read',
      'doctor.schedule.manage.self',
      'doctor.schedule.read',
      'doctor.leave.create.self',
    ],
    doctorId: '40000000-0000-4000-8000-000000000001',
    branchId: '20000000-0000-4000-8000-000000000001',
  },
  'reception.demo@medibook.local': {
    id: '00000000-0000-4000-8000-000000000103',
    email: 'reception.demo@medibook.local',
    fullName: 'Lễ tân Cơ sở 1',
    roles: ['RECEPTIONIST'],
    permissions: [
      'account.self.read',
      'account.self.update',
      'patient.read.all',
      'patient.create',
      'scheduling.read',
      'appointment.book.all',
      'queue.read.all',
      'queue.checkin',
      'queue.walkin.create',
      'queue.dispatch',
      'queue.transfer',
      'queue.reprioritize',
    ],
    branchId: '20000000-0000-4000-8000-000000000001',
  },
  'reception.viewer@medibook.local': {
    id: '00000000-0000-4000-8000-000000000113',
    email: 'reception.viewer@medibook.local',
    fullName: 'Lễ tân Chỉ đọc',
    roles: ['RECEPTIONIST'],
    permissions: ['account.self.read', 'queue.read.all'],
    branchId: '20000000-0000-4000-8000-000000000001',
  },
  'admin.demo@medibook.local': {
    id: '00000000-0000-4000-8000-000000000104',
    email: 'admin.demo@medibook.local',
    fullName: 'Quản trị Hệ thống',
    roles: ['ADMIN'],
    permissions: [
      'account.self.read',
      'account.self.update',
      'account.manage',
      'audit.identity.read',
      'identity.admin',
      'provider.read',
      'provider.manage',
      'scheduling.admin',
      'booking_policy.manage',
      'queue.policy.manage',
      'notification.admin',
      'clinical.audit.read',
      'consumer.admin',
      'doctor.schedule.manage.all',
      'doctor.schedule.read',
      'doctor.leave.review',
    ],
    branchId: '20000000-0000-4000-8000-000000000001',
  },
};

export const mockCurrentUser: CurrentUser =
  mockUsersByEmail['patient.demo@medibook.local'] as CurrentUser;

export function makeMockTokensForEmail(email: string): TokenPair {
  return {
    accessToken: `mock-access:${email}`,
    refreshToken: `mock-refresh:${email}`,
    expiresIn: 900,
    tokenType: 'Bearer',
  };
}

export const mockTokenPair: TokenPair = makeMockTokensForEmail('patient.demo@medibook.local');
