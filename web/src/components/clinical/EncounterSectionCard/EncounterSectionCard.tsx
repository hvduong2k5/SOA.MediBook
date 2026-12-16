import type { ReactNode } from 'react';
import { Skeleton } from '@/components/states/States/States';
import { Button } from '@/components/ui/Button/Button';
import { Alert } from '@/components/ui/Feedback/Feedback';
import './EncounterSectionCard.css';

export interface EncounterSectionCardProps {
  /** Anchor id used for chip/scroll navigation to this section. */
  id?: string;
  /** Section heading; omit for a heading-less subsection inside a grouped section. */
  title?: string;
  /** Optional header action, e.g. an "+ Thêm ..." button. */
  action?: ReactNode;
  /** Main content rendered above the list (usually the entry form). */
  children?: ReactNode;
  /** Accessible label for the list container rendered when items exist. */
  listLabel?: string;
  isListLoading?: boolean;
  hasListError?: boolean;
  listErrorText?: string;
  onListRetry?: () => void;
  /** Shown as muted text when the list is empty. */
  emptyText?: string;
  isListEmpty?: boolean;
  /** List items rendered when not loading, errored or empty. */
  listChildren?: ReactNode;
  className?: string;
}

/**
 * Generic section shell for encounter-style workspaces: optional heading +
 * header action, free-form content (form), and a list area with uniform
 * loading / error / empty states. Contains no field or API knowledge, so
 * pages keep owning their forms, queries and mutations.
 */
export function EncounterSectionCard({
  id,
  title,
  action,
  children,
  listLabel,
  isListLoading = false,
  hasListError = false,
  listErrorText = 'Không thể tải danh sách.',
  onListRetry,
  emptyText,
  isListEmpty = false,
  listChildren,
  className = '',
}: EncounterSectionCardProps) {
  return (
    <section
      id={id}
      aria-label={title}
      className={`encounter-section-card ${className}`.trim()}
    >
      {(title || action) && (
        <div className="encounter-section-card__head">
          {title && <h4 className="encounter-section-card__title">{title}</h4>}
          {action}
        </div>
      )}

      {children}

      {isListLoading && <Skeleton height="64px" />}

      {!isListLoading && hasListError && (
        <Alert tone="danger">
          <span className="encounter-section-card__list-error">
            {listErrorText}
            {onListRetry && (
              <Button type="button" size="sm" variant="outline" onClick={onListRetry}>
                Thử lại
              </Button>
            )}
          </span>
        </Alert>
      )}

      {!isListLoading && !hasListError && isListEmpty && emptyText && (
        <p className="encounter-section-card__list-empty">{emptyText}</p>
      )}

      {!isListLoading && !hasListError && !isListEmpty && listChildren && (
        <div className="encounter-section-card__list" aria-label={listLabel}>
          {listChildren}
        </div>
      )}
    </section>
  );
}
