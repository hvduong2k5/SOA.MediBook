import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button/Button';
import { Alert } from '@/components/ui/Feedback/Feedback';
import { Modal } from '@/components/ui/Modal/Modal';

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'secondary' | 'danger';
  confirmLoading?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  /** Error rendered inside the popup; the popup stays open until the action succeeds. */
  error?: string | null;
  /** Optional reason field shown below the description. */
  reasonLabel?: string;
  reasonId?: string;
  reasonValue?: string;
  onReasonChange?: (value: string) => void;
  reasonReadOnly?: boolean;
  reasonPlaceholder?: string;
  children?: ReactNode;
}

/**
 * Standard confirmation popup: optional description, an editable or read-only
 * reason field, an in-popup error alert, and Cancel/Confirm footer actions.
 * The caller keeps the popup open on failure (close only after success).
 */
export function ConfirmModal({
  open,
  onClose,
  title,
  confirmLabel,
  cancelLabel = 'Hủy',
  confirmVariant = 'primary',
  confirmLoading = false,
  confirmDisabled = false,
  onConfirm,
  error,
  reasonLabel,
  reasonId,
  reasonValue,
  onReasonChange,
  reasonReadOnly = false,
  reasonPlaceholder,
  children,
}: ConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="patient-actions-row">
          <Button variant="secondary" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmVariant}
            loading={confirmLoading}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="patient-stack">
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {children}
        {reasonLabel ? (
          <div className="ui-field">
            {reasonReadOnly ? (
              <>
                <span className="ui-field__label">{reasonLabel}</span>
                <p>{reasonValue}</p>
              </>
            ) : (
              <>
                <label className="ui-field__label" htmlFor={reasonId}>
                  {reasonLabel}
                </label>
                <input
                  id={reasonId}
                  className="ui-input"
                  placeholder={reasonPlaceholder}
                  value={reasonValue ?? ''}
                  onChange={(e) => onReasonChange?.(e.target.value)}
                />
              </>
            )}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
