import type { ReactNode } from 'react';
import type { NavItem } from '@/components/shell/PageHeader/PageHeader';
import './PublicShell.css';

export interface PublicShellProps {
  brandName?: string;
  navItems?: NavItem[];
  headerActions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function PublicShell({
  brandName = 'MediBook',
  navItems = [],
  headerActions,
  footer,
  children,
}: PublicShellProps) {
  return (
    <div className="shell-public">
      <header className="shell-public__header">
        <div className="shell-public__header-inner">
          <a href="/" className="shell-public__brand">
            {brandName}
          </a>
          {navItems.length > 0 && (
            <nav aria-label="Điều hướng chính" className="shell-public__nav">
              {navItems.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  aria-current={item.active ? 'page' : undefined}
                  className={`shell-public__nav-link ${item.active ? 'shell-public__nav-link--active' : ''}`.trim()}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          )}
          {headerActions && <div className="shell-public__actions">{headerActions}</div>}
        </div>
      </header>
      <main className="shell-public__main">{children}</main>
      <footer className="shell-public__footer">
        <div className="shell-public__footer-inner">
          {footer ?? `© ${new Date().getFullYear()} ${brandName}`}
        </div>
      </footer>
    </div>
  );
}
