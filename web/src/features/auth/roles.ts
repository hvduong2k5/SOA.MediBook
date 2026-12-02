import type { CurrentUser, UserRole } from '@/api/types';
import type { NavItem } from '@/components';

export function getDefaultRouteForRole(roles: UserRole[]): string {
  if (roles.includes('ADMIN')) return '/admin/catalog';
  if (roles.includes('DOCTOR')) return '/doctor/queue';
  if (roles.includes('RECEPTIONIST')) return '/reception/queue';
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

export function getNavItemsForRole(user: CurrentUser, currentPath: string): NavItem[] {
  const active = (href: string) => currentPath === href;

  if (user.roles.includes('ADMIN')) {
    return [
      { label: 'Danh mục nguồn lực', href: '/admin/catalog', active: active('/admin/catalog') },
      { label: 'Đổi mật khẩu', href: '/account/password', active: active('/account/password') },
    ];
  }

  if (user.roles.includes('DOCTOR')) {
    return [
      { label: 'Hàng đợi khám', href: '/doctor/queue', active: active('/doctor/queue') },
      { label: 'Đổi mật khẩu', href: '/account/password', active: active('/account/password') },
    ];
  }

  if (user.roles.includes('RECEPTIONIST')) {
    return [
      { label: 'Bảng điều phối', href: '/reception/queue', active: active('/reception/queue') },
      { label: 'Check-in', href: '/reception/checkin', active: active('/reception/checkin') },
      { label: 'Bệnh nhân', href: '/reception/patients', active: active('/reception/patients') },
      { label: 'Đổi mật khẩu', href: '/account/password', active: active('/account/password') },
    ];
  }

  return [
    { label: 'Tổng quan', href: '/patient/dashboard', active: active('/patient/dashboard') },
    { label: 'Lịch hẹn', href: '/patient/appointments', active: active('/patient/appointments') },
    { label: 'Theo dõi khám', href: '/patient/queue', active: active('/patient/queue') },
    { label: 'Đặt lịch khám', href: '/patient/book', active: active('/patient/book') },
    { label: 'Hồ sơ cá nhân', href: '/patient/profile', active: active('/patient/profile') },
    { label: 'Lịch sử khám', href: '/patient/history', active: active('/patient/history') },
    { label: 'Thông báo', href: '/patient/notifications', active: active('/patient/notifications') },
    { label: 'Đổi mật khẩu', href: '/account/password', active: active('/account/password') },
  ];
}
