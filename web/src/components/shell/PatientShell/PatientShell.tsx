import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { notificationsApi } from '@/api/endpoints/notifications';
import { patientsApi } from '@/api/endpoints/patients';
import type { CurrentUser } from '@/api/types';
import type { NavItem } from '@/components/shell/PageHeader/PageHeader';
import './PatientShell.css';

export interface PatientShellProps {
  brandName?: string;
  brandSubtitle?: string;
  navItems: NavItem[];
  user?: CurrentUser | null;
  onLogout?: () => void | Promise<void>;
  headerRight?: ReactNode;
  banner?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BN';
  const picked = parts.length === 1 ? parts : parts.slice(-2);
  return picked.map((part) => part[0]?.toUpperCase() ?? '').join('');
}

function isNotificationsItem(item: NavItem): boolean {
  return item.href === '/patient/notifications';
}

export function PatientShell({
  brandName = 'MediBook',
  brandSubtitle = 'Hệ thống Y tế Thông minh',
  navItems,
  user,
  onLogout,
  headerRight,
  banner,
  footer,
  children,
}: PatientShellProps) {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const identityRef = useRef<HTMLDivElement>(null);

  const profileQuery = useQuery({
    queryKey: ['patients', 'me'],
    queryFn: () => patientsApi.getMe(),
    enabled: Boolean(user),
    retry: false,
  });

  const unreadQuery = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => notificationsApi.listMyNotifications({ page: 1, pageSize: 1, unreadOnly: true }),
    enabled: Boolean(user),
  });

  useEffect(() => {
    setMenuOpen(false);
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!identityRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const displayName = profileQuery.data?.data.fullName ?? user?.fullName ?? 'Bệnh nhân';
  const patientCode = profileQuery.data?.data.patientCode;
  const unreadCount = unreadQuery.data?.total ?? 0;
  const initials = getInitials(displayName);

  const handleLogout = () => {
    setMenuOpen(false);
    void onLogout?.();
  };

  const renderNavLink = (item: NavItem, className: string) => (
    <Link
      key={item.href}
      to={item.href}
      aria-current={item.active ? 'page' : undefined}
      className={`${className} ${item.active ? `${className}--active` : ''}`.trim()}
      onClick={() => setMobileOpen(false)}
    >
      <span>{item.label}</span>
      {isNotificationsItem(item) && unreadCount > 0 && (
        <span className="shell-patient__nav-badge" aria-hidden="true">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </Link>
  );

  return (
    <div className="shell-patient">
      <header className="shell-patient__header">
        <div className="shell-patient__header-inner">
          <Link to="/patient/dashboard" className="shell-patient__brand">
            <span className="shell-patient__brand-mark" aria-hidden="true">
              M
            </span>
            <span className="shell-patient__brand-text">
              <span className="shell-patient__brand-title">{brandName}</span>
              <span className="shell-patient__brand-sub">{brandSubtitle}</span>
            </span>
          </Link>

          <nav aria-label="Cổng bệnh nhân" className="shell-patient__nav">
            {navItems.map((item) => renderNavLink(item, 'shell-patient__nav-link'))}
          </nav>

          <div className="shell-patient__right">
            {headerRight && <div className="shell-patient__actions">{headerRight}</div>}

            <div className="shell-patient__identity" ref={identityRef}>
              <div className="shell-patient__identity-text">
                <span className="shell-patient__identity-name">{displayName}</span>
                {patientCode && (
                  <span className="shell-patient__identity-code">Mã BN: {patientCode}</span>
                )}
              </div>
              <button
                type="button"
                className="shell-patient__avatar"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Tài khoản bệnh nhân"
                onClick={() => setMenuOpen((open) => !open)}
              >
                {initials}
              </button>

              {menuOpen && (
                <div className="shell-patient__menu" role="menu" aria-label="Tài khoản bệnh nhân">
                  <Link
                    to="/patient/profile"
                    role="menuitem"
                    className="shell-patient__menu-item"
                    onClick={() => setMenuOpen(false)}
                  >
                    Hồ sơ cá nhân
                  </Link>
                  <Link
                    to="/account/password"
                    role="menuitem"
                    className="shell-patient__menu-item"
                    onClick={() => setMenuOpen(false)}
                  >
                    Đổi mật khẩu
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className="shell-patient__menu-item shell-patient__menu-item--danger"
                    onClick={handleLogout}
                  >
                    Đăng xuất
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="shell-patient__menu-toggle"
              aria-label="Mở menu điều hướng"
              aria-expanded={mobileOpen}
              aria-controls="patient-mobile-nav"
              onClick={() => setMobileOpen((open) => !open)}
            >
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav
            id="patient-mobile-nav"
            aria-label="Điều hướng di động"
            className="shell-patient__drawer"
          >
            {navItems.map((item) => renderNavLink(item, 'shell-patient__drawer-link'))}
          </nav>
        )}
      </header>

      {banner}

      <main className="shell-patient__main">{children}</main>

      <footer className="shell-patient__footer">
        <div className="shell-patient__footer-inner">
          {footer ?? `© ${new Date().getFullYear()} ${brandName} — Cổng bệnh nhân trực tuyến`}
        </div>
      </footer>
    </div>
  );
}
