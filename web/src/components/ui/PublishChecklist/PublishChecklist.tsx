import { StatusBadge } from '@/components/ui/StatusBadge/StatusBadge';
import './PublishChecklist.css';

export interface PublishChecklistItem {
  key: string;
  label: string;
  description?: string;
  passed: boolean;
}

export interface PublishChecklistProps {
  items: PublishChecklistItem[];
  title: string;
  subtitle?: string;
  className?: string;
}

/**
 * Pre-confirmation checklist panel: title, passed/total progress and one
 * row per real item. Presentational only — the caller supplies `items`
 * derived from actual data; this component never invents conditions.
 */
export function PublishChecklist({ items, title, subtitle, className = '' }: PublishChecklistProps) {
  const passedCount = items.filter((item) => item.passed).length;
  const totalCount = items.length;
  const percent = totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;

  return (
    <section className={`pc-panel ${className}`.trim()} aria-label={title}>
      <div className="pc-panel__head">
        <div>
          <h2 className="pc-panel__title">{title}</h2>
          {subtitle && <p className="pc-panel__meta">{subtitle}</p>}
        </div>
        <StatusBadge
          label={`${passedCount}/${totalCount} ĐẠT (${percent}%)`}
          tone={percent === 100 ? 'success' : 'warning'}
        />
      </div>

      <div className="pc-progress" aria-hidden="true">
        <div className="pc-progress__bar" style={{ width: `${percent}%` }} />
      </div>

      <ul className="pc-list" aria-label="Danh sách tiêu chí checklist">
        {items.map((item) => (
          <li key={item.key} className="pc-item">
            <div className="pc-item__top">
              <strong>{item.label}</strong>
              <StatusBadge
                label={item.passed ? 'ĐẠT' : 'CHƯA ĐẠT'}
                tone={item.passed ? 'success' : 'danger'}
              />
            </div>
            {item.description && <p className="pc-panel__meta">{item.description}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
