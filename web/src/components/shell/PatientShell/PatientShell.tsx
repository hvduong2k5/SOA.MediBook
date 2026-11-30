import type { ReactNode } from 'react';
import type { NavItem } from '@/components/shell/PageHeader/PageHeader';
import './PatientShell.css';

export interface PatientShellProps {
  brandName?: string;
  brandSubtitle?: string;
  navItems: NavItem[];
  headerRight?: ReactNode;
  banner?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function PatientShell({
  brandName = 'MediBook',
  brandSubtitle = 'Hệ thống Y tế Thông minh',
  navItems,
  headerRight,
  banner,
  footer,
  children,
}: PatientShellProps) {
  return (
    <div className="shell-patient">
      <header className="shell-patient__header">
        <div className="shell-patient__header-inner">
          <a href="/" className="shell-patient__brand">
            <span className="shell-patient__brand-mark" aria-hidden="true">
              +
            </span>
            <span className="shell-patient__brand-text">
              <span className="shell-patient__brand-title">{brandName}</span>
              <span className="shell-patient__brand-sub">{brandSubtitle}</span>
            </span>
          </a>
          <nav aria-label="Cổng bệnh nhân" className="shell-patient__nav">
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                aria-current={item.active ? 'page' : undefined}
                className={`shell-patient__nav-link ${item.active ? 'shell-patient__nav-link--active' : ''}`.trim()}
              >
                {item.label}
              </a>
            ))}
          </nav>
          {headerRight && <div className="shell-patient__right">{headerRight}</div>}
        </div>
      </header>

      {banner}

      <main className="shell-patient__main">{children}</main>

      <footer className="shell-patient__footer">
        <div className="shell-patient__footer-inner">
          {footer ?? `© ${new Date().getFullYear()} ${brandName} — Cổng bệnh nhân trực tuyến`}
        </div>
      </footer>

      <nav aria-label="Điều hướng di động" className="shell-patient__mobile-nav">
        {navItems.slice(0, 4).map((item) => (
          <a
            key={item.href}
            href={item.href}
            aria-current={item.active ? 'page' : undefined}
            className={`shell-patient__mobile-link ${item.active ? 'shell-patient__mobile-link--active' : ''}`.trim()}
          >
            {item.icon}
            <span>{item.label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
