import { forwardRef, type InputHTMLAttributes } from 'react';
import './Input.css';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ hasError = false, className = '', ...rest }, ref) => {
    return (
      <input
        ref={ref}
        aria-invalid={hasError || undefined}
        className={`ui-input ${hasError ? 'ui-input--error' : ''} ${className}`.trim()}
        {...rest}
      />
    );
  },
);

Input.displayName = 'Input';
