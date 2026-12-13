import { describe, expect, it } from 'vitest';
import { getNavItemsForRole, getStaffRoleLabel } from '@/features/auth/roles';
import type { CurrentUser } from '@/api/types';

const base: CurrentUser = {
  id: 'u1',
  email: 'staff@medibook.local',
  fullName: 'Nguyễn Thu An',
  roles: ['RECEPTIONIST'],
  permissions: [],
  branchId: 'b1',
};

describe('getNavItemsForRole — nhân viên', () => {
  it('trả 9 mục cho tiếp đón, 4 mục disabled, 5 href chạy được', () => {
    const nav = getNavItemsForRole(base, '/reception/patients');
    expect(nav.map((i) => i.label)).toEqual([
      'Tổng quan',
      'Bệnh nhân',
      'Lịch hẹn',
      'Tiếp nhận',
      'Hàng đợi',
      'Lịch bác sĩ',
      'Hồ sơ khám',
      'Danh mục',
      'Cấu hình',
    ]);
    expect(nav.filter((i) => i.disabled).map((i) => i.label)).toEqual([
      'Lịch bác sĩ',
      'Hồ sơ khám',
      'Danh mục',
      'Cấu hình',
    ]);
    expect(nav.filter((i) => !i.disabled).map((i) => i.href)).toEqual([
      '/reception/queue',
      '/reception/patients',
      '/reception/book',
      '/reception/checkin',
      '/reception/queue-board',
    ]);
    expect(nav.find((i) => i.href === '/reception/patients')?.active).toBe(true);
  });

  it('bác sĩ và admin chỉ còn mục làm việc, không còn Đổi mật khẩu trong nav', () => {
    const doctor = getNavItemsForRole({ ...base, roles: ['DOCTOR'] }, '/doctor/queue');
    const admin = getNavItemsForRole({ ...base, roles: ['ADMIN'] }, '/admin/catalog');
    expect(doctor.map((i) => i.href)).toEqual(['/doctor/queue']);
    expect(admin.map((i) => i.href)).toEqual([
      '/admin/catalog',
      '/admin/schedules',
      '/admin/policies',
      '/admin/notifications',
      '/admin/audit',
      '/admin/users',
      '/admin/statistics',
    ]);
  });
});

describe('getStaffRoleLabel', () => {
  it('trả nhãn tiếng Việt theo role', () => {
    expect(getStaffRoleLabel(base)).toBe('Quầy tiếp đón');
    expect(getStaffRoleLabel({ ...base, roles: ['DOCTOR'] })).toBe('Bác sĩ');
    expect(getStaffRoleLabel({ ...base, roles: ['ADMIN'] })).toBe('Quản trị');
  });
});
