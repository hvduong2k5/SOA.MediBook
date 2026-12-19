import { forwardRef, type InputHTMLAttributes } from 'react';
import './DatePicker.css';

export interface DatePickerProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  hasError?: boolean;
}

export const DatePicker = forwardRef<HTMLInputElement, DatePickerProps>(
  ({ hasError = false, className = '', ...rest }, ref) => {
    return (
      <input
        ref={ref}
        type="date"
        aria-invalid={hasError || undefined}
        className={`ui-datepicker ${hasError ? 'ui-datepicker--error' : ''} ${className}`.trim()}
        {...rest}
      />
    );
  },
);

DatePicker.displayName = 'DatePicker';
