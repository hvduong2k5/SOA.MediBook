import { FormField } from '@/components/ui/FormField/FormField';
import './AuditReasonField.css';

export interface AuditReasonFieldProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
}

export function AuditReasonField({
  id = 'audit-reason',
  label = 'Lý do thực hiện (bắt buộc cho audit)',
  value,
  onChange,
  error,
  placeholder = 'Nhập lý do rõ ràng...',
}: AuditReasonFieldProps) {
  return (
    <FormField id={id} label={label} required error={error}>
      <textarea
        id={id}
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={Boolean(error) || undefined}
        className={`ui-textarea ${error ? 'ui-textarea--error' : ''}`.trim()}
      />
    </FormField>
  );
}
