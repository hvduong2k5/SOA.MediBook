import type { ReactNode } from 'react';
import type { BadgeTone } from '@/components/ui/StatusBadge/StatusBadge';
import './Feedback.css';

export interface AlertProps {
  tone?: BadgeTone;
  title?: string;
  children: ReactNode;
}

export function Alert({ tone = 'info', title, children }: AlertProps) {
  return (
    <div role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'} className={`ui-alert ui-badge--${tone}`}>
      {title && <div className="ui-alert__title">{title}</div>}
      <div>{children}</div>
    </div>
  );
}

export function InlineError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="ui-inline-error">
      {message}
    </p>
  );
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone?: BadgeTone;
}

export function ToastRegion({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss?: (id: string) => void;
}) {
  return (
    <div aria-live="polite" aria-atomic="false" className="ui-toast-region">
      {toasts.map((toast) => (
        <div key={toast.id} className={`ui-toast ui-badge--${toast.tone ?? 'info'}`}>
          <div>
            <div className="ui-toast__title">{toast.title}</div>
            {toast.description && <div className="ui-toast__desc">{toast.description}</div>}
          </div>
          {onDismiss && (
            <button type="button" aria-label="Đóng thông báo" onClick={() => onDismiss(toast.id)} className="ui-toast__close">
              ✕
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
