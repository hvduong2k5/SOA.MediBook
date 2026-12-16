import type { ReactNode } from 'react';
import './StatCard.css';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  detail?: string;
  /** Chỉ truyền khi có đích thật (anchor trong trang hoặc route); không truyền thì không render link. */
  href?: string;
  linkLabel?: string;
  testId?: string;
}

export function StatCard({ label, value, detail, href, linkLabel, testId }: StatCardProps) {
  return (
    <article className="ui-stat-card" data-testid={testId}>
      <span className="ui-stat-card__label">{label}</span>
      <span className="ui-stat-card__value">{value}</span>
      {detail && <span className="ui-stat-card__detail">{detail}</span>}
      {href && (
        <a className="ui-stat-card__link" href={href}>
          {linkLabel ?? 'Xem chi tiết →'}
        </a>
      )}
    </article>
  );
}
