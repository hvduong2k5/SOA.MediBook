import type { ReactNode } from 'react';
import './DetailInfoGrid.css';

export interface DetailInfoItem {
  key: string;
  label: string;
  /** Cell value; render '—' when omitted/empty. */
  value?: ReactNode;
  /** Optional muted note under the value (e.g. why a field is not recorded). */
  hint?: string;
}

export interface DetailInfoGridProps {
  items: DetailInfoItem[];
  /** Accessible name for the definition list. */
  ariaLabel?: string;
  className?: string;
}

/**
 * Read-only label/value cells for detail popups (identity, insurance,
 * address, emergency contact, ...). Presentational only: the caller
 * supplies real values derived from API data; missing values render '—'
 * instead of invented sample data.
 */
export function DetailInfoGrid({ items, ariaLabel, className = '' }: DetailInfoGridProps) {
  return (
    <dl className={`detail-info-grid ${className}`.trim()} aria-label={ariaLabel}>
      {items.map((item) => (
        <div key={item.key} className="detail-info-grid__item">
          <dt className="detail-info-grid__label">{item.label}</dt>
          <dd className="detail-info-grid__value">
            {item.value == null || item.value === '' ? '—' : item.value}
            {item.hint && <span className="detail-info-grid__hint">{item.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
