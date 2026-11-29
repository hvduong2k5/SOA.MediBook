import type { ReactNode } from 'react';
import type { NavItem } from '@/components/shell/PageHeader/PageHeader';
import './StaffShell.css';

export interface StaffShellProps {
  brandName?: string;
  roleLabel: string;
  contextLabel?: string;
  navItems: NavItem[];
  topbarRight?: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}

export function StaffShell({
  brandName = 'MediBook Staff',
  roleLabel,
  contextLabel,
  navItems,
  topbarRight,
  banner,
  children,
}: StaffShellProps) {
  return (
    <div className="shell-staff">
      <aside className="shell-staff__sidebar" aria-label="Thanh điều hướng nhân viên">
        <div className="shell-staff__brand-wrap">
          <div className="shell-staff__brand">{brandName}</div>
          <div className="shell-staff__role">{roleLabel}</div>
        </div>
        <nav aria-label="Menu chức năng">
          <ul className="shell-staff__nav-list">
            {navItems.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  aria-current={item.active ? 'page' : undefined}
                  className={`shell-staff__nav-link ${item.active ? 'shell-staff__nav-link--active' : ''}`.trim()}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <div className="shell-staff__content">
        <header className="shell-staff__topbar">
          <div className="shell-staff__context">{contextLabel ?? roleLabel}</div>
          {topbarRight && <div className="shell-staff__topbar-right">{topbarRight}</div>}
        </header>
        {banner}
        <main className="shell-staff__main">{children}</main>
      </div>
    </div>
  );
}
