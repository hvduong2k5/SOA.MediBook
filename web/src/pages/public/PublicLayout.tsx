import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button, PublicShell } from '@/components';
import { useAuth } from '@/features/auth/AuthContext';
import { getDefaultRouteForRole } from '@/features/auth/roles';
import './PublicPages.css';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();

  const navItems = [
    { label: 'Trang chủ', href: '/', active: location.pathname === '/' },
    {
      label: 'Chuyên khoa',
      href: '/specialties',
      active: location.pathname.startsWith('/specialties'),
    },
    {
      label: 'Bác sĩ',
      href: '/doctors',
      active: location.pathname.startsWith('/doctors'),
    },
  ];

  const headerActions = user ? (
    <Link to={getDefaultRouteForRole(user.roles)}>
      <Button size="sm">Vào cổng của tôi</Button>
    </Link>
  ) : (
    <div className="public-header-actions">
      <Link to="/login">
        <Button variant="outline" size="sm">
          Đăng nhập
        </Button>
      </Link>
      <Link to="/register">
        <Button size="sm">Đăng ký</Button>
      </Link>
    </div>
  );

  return (
    <PublicShell
      navItems={navItems}
      headerActions={headerActions}
      footer="© 2026 MediBook — Hệ thống đặt lịch khám & quản lý hàng đợi thông minh"
    >
      {children}
    </PublicShell>
  );
}
