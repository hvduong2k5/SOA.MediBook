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

export function getNavItemsForRole(user: CurrentUser, currentPath: string, encounterId?: string): NavItem[] {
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
    const workspace = encounterId ? '/doctor/encounters/' + encodeURIComponent(encounterId) : '/doctor/encounters';
    const clinicalLink = (section: string) => encounterId ? workspace + '/' + section : '/doctor/' + section;
    const doctorActive = (href: string) => currentPath === href;
    return [
      { label: 'Hàng đợi của tôi', href: '/doctor/queue', active: doctorActive('/doctor/queue') },
      { label: 'Lịch làm việc', href: '/doctor/schedules', active: doctorActive('/doctor/schedules') },
      { label: 'Workspace khám', href: workspace, active: doctorActive('/doctor/encounters') || doctorActive(workspace) },
      { label: 'Xét nghiệm', href: clinicalLink('diagnostics'), active: doctorActive('/doctor/diagnostics') || doctorActive(clinicalLink('diagnostics')) },
      { label: 'Đơn thuốc', href: clinicalLink('prescriptions'), active: doctorActive('/doctor/prescriptions') || doctorActive(clinicalLink('prescriptions')) },
      { label: 'Công bố hồ sơ', href: clinicalLink('publish'), active: doctorActive('/doctor/publish') || doctorActive(clinicalLink('publish')) },
    ];
  }

  if (user.roles.includes('RECEPTIONIST')) {
    const receptionActive = (href: string) =>
      currentPath === href || currentPath.startsWith(`${href}/`);
    return [
      {
        label: 'Bảng hàng đợi',
        href: '/reception/queue-board',
        active: receptionActive('/reception/queue-board') || currentPath === '/reception/queue',
      },
      { label: 'Bệnh nhân', href: '/reception/patients', active: receptionActive('/reception/patients') },
      { label: 'Đặt lịch tại quầy', href: '/reception/book', active: receptionActive('/reception/book') },
      { label: 'Check-in', href: '/reception/checkin', active: receptionActive('/reception/checkin') },
      { label: 'Walk-in', href: '/reception/walk-in', active: receptionActive('/reception/walk-in') },
      { label: 'Audit', href: '/reception/audit', active: receptionActive('/reception/audit') },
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
