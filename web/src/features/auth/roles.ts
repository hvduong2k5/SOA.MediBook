import type { CurrentUser, UserRole } from '@/api/types';
import type { NavItem } from '@/components';

export function getDefaultRouteForRole(roles: UserRole[]): string {
  if (roles.includes('ADMIN')) return '/admin/catalog';
  if (roles.includes('DOCTOR')) return '/doctor/queue';
  if (roles.includes('RECEPTIONIST')) return '/reception/queue-board';
  return '/patient/dashboard';
}

export function hasRequiredAccess(
  user: CurrentUser | null,
  requirements?: { roles?: UserRole[]; permissions?: string[] },
): boolean {
  if (!user) return false;
  if (!requirements) return true;

  const { roles, permissions } = requirements;
  if (roles && roles.length > 0 && !roles.some((role) => user.roles.includes(role))) {
    return false;
  }
  if (
    permissions &&
    permissions.length > 0 &&
    !permissions.some((perm) => user.permissions.includes(perm))
  ) {
    return false;
  }
  return true;
}

export function getStaffRoleLabel(user: CurrentUser): string {
  if (user.roles.includes('ADMIN')) return 'Quản trị';
  if (user.roles.includes('DOCTOR')) return 'Bác sĩ';
  if (user.roles.includes('RECEPTIONIST')) return 'Quầy tiếp đón';
  return user.roles.join(', ');
}

export function getNavItemsForRole(user: CurrentUser, currentPath: string): NavItem[] {
  const active = (href: string) => currentPath === href;

  if (user.roles.includes('ADMIN')) {
    return [
      { label: 'Danh mục nguồn lực', href: '/admin/catalog', active: active('/admin/catalog') },
      { label: 'Lịch & ca trực', href: '/admin/schedules', active: active('/admin/schedules') },
      { label: 'Chính sách hệ thống', href: '/admin/policies', active: active('/admin/policies') },
      { label: 'Thông báo & nhắc nhở', href: '/admin/notifications', active: active('/admin/notifications') },
      { label: 'Audit & vận hành', href: '/admin/audit', active: active('/admin/audit') },
      { label: 'Người dùng & quyền', href: '/admin/users', active: active('/admin/users') },
      { label: 'Thống kê vận hành', href: '/admin/statistics', active: active('/admin/statistics') },
    ];
  }

  if (user.roles.includes('DOCTOR')) {
    const doctorActive = (href: string) =>
      currentPath === href || currentPath.startsWith(`${href}/`);
    return [
      { label: 'Hàng đợi của tôi', href: '/doctor/queue', active: doctorActive('/doctor/queue') },
      { label: 'Lịch làm việc', href: '/doctor/schedules', active: doctorActive('/doctor/schedules') },
      { label: 'Workspace khám', href: '/doctor/encounters', active: doctorActive('/doctor/encounters') },
      { label: 'Xét nghiệm', href: '/doctor/diagnostics', active: doctorActive('/doctor/diagnostics') },
      { label: 'Đơn thuốc', href: '/doctor/prescriptions', active: doctorActive('/doctor/prescriptions') },
      { label: 'Công bố hồ sơ', href: '/doctor/publish', active: doctorActive('/doctor/publish') },
    ];
  }

  if (user.roles.includes('RECEPTIONIST')) {
    return [
      { label: 'Tổng quan', href: '/reception/queue', active: active('/reception/queue') },
      { label: 'Bệnh nhân', href: '/reception/patients', active: active('/reception/patients') },
      { label: 'Lịch hẹn', href: '/reception/book', active: active('/reception/book') },
      { label: 'Tiếp nhận', href: '/reception/checkin', active: active('/reception/checkin') },
      {
        label: 'Hàng đợi',
        href: '/reception/queue-board',
        active: active('/reception/queue-board'),
      },
      { label: 'Lịch bác sĩ', href: '/reception/doctor-schedules', disabled: true },
      { label: 'Hồ sơ khám', href: '/reception/records', disabled: true },
      { label: 'Danh mục', href: '/reception/catalog', disabled: true },
      { label: 'Cấu hình', href: '/reception/settings', disabled: true },
    ];
  }

  return [
    { label: 'Tổng quan', href: '/patient/dashboard', active: active('/patient/dashboard') },
    { label: 'Lịch hẹn', href: '/patient/appointments', active: active('/patient/appointments') },
    { label: 'Theo dõi khám', href: '/patient/queue', active: active('/patient/queue') },
    {
      label: 'Hồ sơ',
      href: '/patient/profile',
      active: currentPath === '/patient/profile' || currentPath === '/patient/history',
    },
    { label: 'Thông báo', href: '/patient/notifications', active: active('/patient/notifications') },
  ];
}
