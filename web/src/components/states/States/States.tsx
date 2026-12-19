import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button/Button';
import './States.css';

export function Skeleton({
  width = '100%',
  height = 16,
}: {
  width?: string | number;
  height?: string | number;
}) {
  return <div className="ui-skeleton" style={{ width, height }} aria-hidden="true" />;
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <section className="ui-state-card">
      <h3 className="ui-state-card__title">{title}</h3>
      {description && <p className="ui-state-card__desc">{description}</p>}
      {actionLabel && onAction && (
        <div className="ui-state-card__action">
          <Button onClick={onAction}>{actionLabel}</Button>
        </div>
      )}
    </section>
  );
}

export function ErrorState({
  title = 'Đã xảy ra lỗi',
  description = 'Không thể tải dữ liệu. Vui lòng thử lại.',
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <section role="alert" className="ui-state-card ui-state-card--error">
      <h3 className="ui-state-card__title ui-state-card__title--error">{title}</h3>
      <p className="ui-state-card__desc">{description}</p>
      {onRetry && (
        <div className="ui-state-card__action">
          <Button variant="outline" onClick={onRetry}>
            Thử lại
          </Button>
        </div>
      )}
    </section>
  );
}

export function ForbiddenState({
  title = 'Không có quyền truy cập',
  description = 'Bạn không có quyền xem hoặc thao tác trên tài nguyên này.',
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <section role="alert" className="ui-state-card ui-state-card--forbidden">
      <h3 className="ui-state-card__title ui-state-card__title--forbidden">{title}</h3>
      <p className="ui-state-card__desc">{description}</p>
      {action && <div className="ui-state-card__action">{action}</div>}
    </section>
  );
}

export function OfflineBanner({
  message = 'Mất kết nối mạng hoặc realtime. Dữ liệu có thể chưa cập nhật.',
  onReconnect,
}: {
  message?: string;
  onReconnect?: () => void;
}) {
  return (
    <div role="status" className="ui-offline-banner">
      <span>{message}</span>
      {onReconnect && (
        <Button variant="outline" size="sm" onClick={onReconnect}>
          Đồng bộ lại
        </Button>
      )}
    </div>
  );
}
