import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { catalogApi } from '@/api/endpoints/catalog';
import type { CurrentUser } from '@/api/types';
import type { NavItem } from '@/components/shell/PageHeader/PageHeader';
import './StaffShell.css';

export interface StaffShellProps {
  brandName?: string;
  roleLabel: string;
  contextLabel?: string;
  pageTitle?: string;
  branchLabel?: string;
  navItems: NavItem[];
  user?: CurrentUser | null;
  onLogout?: () => void | Promise<void>;
  topbarRight?: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NV';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

const ICON_PROPS = {
  viewBox: '0 0 24 24',
  width: 20,
  height: 20,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  'aria-hidden': true,
} as const;

function iconFor(href: string): ReactNode {
  switch (href) {
    case '/reception/queue':
      return (
        <svg {...ICON_PROPS}>
          <path d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
        </svg>
      );
    case '/reception/patients':
      return (
        <svg {...ICON_PROPS}>
          <path d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
        </svg>
      );
    case '/reception/book':
      return (
        <svg {...ICON_PROPS}>
          <path d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      );
    case '/reception/checkin':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      );
    case '/reception/queue-board':
      return (
        <svg {...ICON_PROPS}>
          <path d="M4 6h16M4 12h16M4 18h7" />
        </svg>
      );
    case '/reception/records':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
        </svg>
      );
    case '/reception/catalog':
      return (
        <svg {...ICON_PROPS}>
          <path d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
        </svg>
      );
    case '/reception/settings':
      return (
        <svg {...ICON_PROPS}>
          <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
          <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      );
    case '/admin/catalog':
      return (
        <svg {...ICON_PROPS}>
          <path d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18s-3.332.477-4.5-1.253" />
        </svg>
      );
    case '/admin/schedules':
      return (
        <svg {...ICON_PROPS}>
          <path d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      );
    case '/admin/policies':
      return (
        <svg {...ICON_PROPS}>
          <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.372 2.37a1.724 1.724 0 002.372 2.372c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 00-1.065 2.572c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 001.065-2.572c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
          <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      );
    case '/admin/notifications':
      return (
        <svg {...ICON_PROPS}>
          <path d="M18 16v-5a6 6 0 10-12 0v5l-1.5 3h15L18 16z" />
          <path d="M10 20a2.2 2.2 0 004 0" />
        </svg>
      );
    case '/admin/audit':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.707.293v12a2 2 0 01-2 2z" />
        </svg>
      );
    case '/admin/users':
      return (
        <svg {...ICON_PROPS}>
          <path d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
        </svg>
      );
    case '/admin/statistics':
      return (
        <svg {...ICON_PROPS}>
          <path d="M5 20v-7M12 20V5M19 20v-10" />
          <path d="M3 20h18" />
        </svg>
      );
    case '/doctor/queue':
      return (
        <svg {...ICON_PROPS}>
          <path d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
        </svg>
      );
    case '/reception/walk-in':
      return (
        <svg {...ICON_PROPS}>
          <path d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
        </svg>
      );
    case '/reception/audit':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.707.293V19a2 2 0 01-2 2z" />
        </svg>
      );
    case '/doctor/schedules':
      return (
        <svg {...ICON_PROPS}>
          <path d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      );
    case '/doctor/encounters':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.707.293V19a2 2 0 01-2 2z" />
        </svg>
      );
    case '/doctor/diagnostics':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 3h6M10 3v6.5L4.8 19a2 2 0 001.8 3h10.8a2 2 0 001.8-3L14 9.5V3M7.5 15h9" />
        </svg>
      );
    case '/doctor/prescriptions':
      return (
        <svg {...ICON_PROPS}>
          <path d="M10.5 20.5a4.95 4.95 0 01-7-7 4.95 4.95 0 017-7l7 7a4.95 4.95 0 01-7 7zM14 10l7-7M7 17l7-7" transform="rotate(45 12 12)" />
        </svg>
      );
    case '/doctor/publish':
      return (
        <svg {...ICON_PROPS}>
          <path d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.133-2.052" />
        </svg>
      );
    default:
      return (
        <svg {...ICON_PROPS}>
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
  }
}

export function StaffShell({
  brandName = 'MediBook',
  roleLabel,
  contextLabel,
  pageTitle,
  branchLabel,
  navItems,
  user,
  onLogout,
  topbarRight,
  banner,
  children,
}: StaffShellProps) {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const identityRef = useRef<HTMLDivElement>(null);

  // Only receptionists see the branch chip in the header, resolved from real
  // data (their assigned branch name); other roles never show a branch label.
  const isReceptionist = Boolean(user?.roles.includes('RECEPTIONIST'));
  const [fetchedBranchName, setFetchedBranchName] = useState<string | null>(null);
  useEffect(() => {
    if (branchLabel || !isReceptionist || !user?.branchId) return;
    let cancelled = false;
    catalogApi
      .listBranches({ page: 1, pageSize: 100 })
      .then((res) => {
        if (!cancelled) {
          setFetchedBranchName(
            res.items.find((b) => b.id === user.branchId)?.name ?? null,
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [branchLabel, isReceptionist, user?.branchId]);
  const resolvedBranchLabel =
    branchLabel ??
    (isReceptionist
      ? (fetchedBranchName ?? (user?.branchId ? 'Đang tải cơ sở…' : 'Chưa gán cơ sở'))
      : undefined);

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

  const closeMobile = () => setMobileOpen(false);
  const title = pageTitle ?? contextLabel ?? roleLabel;
  const brandHref = navItems.find((item) => !item.disabled)?.href ?? '/';

  return (
    <div className="shell-staff">
      {mobileOpen && (
        <button
          type="button"
          className="shell-staff__backdrop"
          aria-label="Đóng menu điều hướng"
          onClick={closeMobile}
        />
      )}
      <aside
        id="staff-mobile-nav"
        className={`shell-staff__sidebar ${mobileOpen ? 'shell-staff__sidebar--open' : ''}`.trim()}
        aria-label="Thanh điều hướng nhân viên"
      >
        <Link to={brandHref} className="shell-staff__brand" onClick={closeMobile}>
          <span className="shell-staff__brand-mark" aria-hidden="true">
            M
          </span>
          <span className="shell-staff__brand-text">
            <span className="shell-staff__brand-title">{brandName}</span>
            <span className="shell-staff__brand-role">{roleLabel}</span>
          </span>
        </Link>

        <div className="shell-staff__nav-scroll">
          <div className="shell-staff__nav-label">Menu chính</div>
          <nav aria-label="Menu chính">
            <ul className="shell-staff__nav-list">
              {navItems.map((item) => (
                <li key={item.href}>
                  {item.disabled ? (
                    <span
                      className="shell-staff__nav-link shell-staff__nav-link--disabled"
                      aria-disabled="true"
                    >
                      {iconFor(item.href)}
                      <span>{item.label}</span>
                      <span className="shell-staff__soon">Sắp có</span>
                    </span>
                  ) : (
                    <Link
                      to={item.href}
                      aria-current={item.active ? 'page' : undefined}
                      className={`shell-staff__nav-link ${item.active ? 'shell-staff__nav-link--active' : ''}`.trim()}
                      onClick={closeMobile}
                    >
                      {iconFor(item.href)}
                      <span>{item.label}</span>
                      {item.active && (
                        <span className="shell-staff__nav-marker" aria-hidden="true" />
                      )}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          <div className="shell-staff__help">
            <div className="shell-staff__help-label">Hỗ trợ</div>
            <span className="shell-staff__help-link" aria-disabled="true">
              Hướng dẫn sử dụng
            </span>
          </div>
        </div>
      </aside>

      <div className="shell-staff__content">
        <header className="shell-staff__topbar">
          <button
            type="button"
            className="shell-staff__menu-toggle"
            aria-label="Mở menu điều hướng"
            aria-expanded={mobileOpen}
            aria-controls="staff-mobile-nav"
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
          <div className="shell-staff__page-title">{title}</div>
          <div className="shell-staff__topbar-right">
            {resolvedBranchLabel && (
              <span className="shell-staff__branch">
                Cơ sở: <strong>{resolvedBranchLabel}</strong>
              </span>
            )}
            {topbarRight}
            {user && (
              <div className="shell-staff__identity" ref={identityRef}>
                <button
                  type="button"
                  className="shell-staff__avatar"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="Tài khoản nhân viên"
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  {getInitials(user.fullName)}
                </button>

                {menuOpen && (
                  <div className="shell-staff__menu" role="menu" aria-label="Tài khoản nhân viên">
                    <Link
                      to="/account/password"
                      role="menuitem"
                      className="shell-staff__menu-item"
                      onClick={() => setMenuOpen(false)}
                    >
                      Đổi mật khẩu
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      className="shell-staff__menu-item shell-staff__menu-item--danger"
                      onClick={() => {
                        setMenuOpen(false);
                        void onLogout?.();
                      }}
                    >
                      Đăng xuất
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        {banner}

        <main className="shell-staff__main">{children}</main>

        <footer className="shell-staff__footer">
          Hệ thống MediBook • {roleLabel}
          {resolvedBranchLabel ? ` • ${resolvedBranchLabel}` : ''}
        </footer>
      </div>
    </div>
  );
}
