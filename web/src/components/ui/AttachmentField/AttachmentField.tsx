import { Button } from '@/components/ui/Button/Button';
import { Input } from '@/components/ui/Input/Input';
import './AttachmentField.css';

export interface AttachmentFieldItem {
  id: string;
  label: string;
  meta?: string;
}

export interface AttachmentFieldProps {
  title?: string;
  items: AttachmentFieldItem[];
  emptyText?: string;
  isLoading?: boolean;
  fileName: string;
  onFileNameChange: (value: string) => void;
  onAttach: () => void;
  attachLabel?: string;
  fileNameLabel?: string;
  fileNamePlaceholder?: string;
  disabled?: boolean;
  attachDisabled?: boolean;
  hint?: string;
  showAttachControls?: boolean;
}

/**
 * Attachment block used by forms that collect a file name and keep the
 * attached files returned by the owning service. The caller owns the
 * upload/attach mutation; this component only renders the list and controls.
 */
export function AttachmentField({
  title = 'Tệp đính kèm',
  items,
  emptyText = 'Chưa có tệp đính kèm.',
  isLoading = false,
  fileName,
  onFileNameChange,
  onAttach,
  attachLabel = 'Tải lên',
  fileNameLabel = 'Tên tệp đính kèm',
  fileNamePlaceholder = 'Nhập tên tệp đính kèm',
  disabled = false,
  attachDisabled = false,
  hint,
  showAttachControls = true,
}: AttachmentFieldProps) {
  return (
    <section className="ui-attachment-field" aria-label={title} aria-busy={isLoading || undefined}>
      <h3 className="ui-attachment-field__title">{title}</h3>
      {hint && <p className="ui-attachment-field__hint">{hint}</p>}

      {isLoading ? (
        <div className="ui-attachment-field__skeleton" aria-hidden="true" />
      ) : items.length === 0 ? (
        <p className="ui-attachment-field__empty">{emptyText}</p>
      ) : (
        <ul className="ui-attachment-field__list">
          {items.map((item) => (
            <li key={item.id} className="ui-attachment-field__item">
              <span>{item.label}</span>
              {item.meta && <span className="ui-attachment-field__meta">{item.meta}</span>}
            </li>
          ))}
        </ul>
      )}

      {showAttachControls && (
        <div className="ui-attachment-field__controls">
          <div className="ui-attachment-field__input">
            <Input
              aria-label={fileNameLabel}
              placeholder={fileNamePlaceholder}
              value={fileName}
              disabled={disabled}
              onChange={(e) => onFileNameChange(e.target.value)}
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || attachDisabled}
            onClick={onAttach}
          >
            {attachLabel}
          </Button>
        </div>
      )}
    </section>
  );
}
