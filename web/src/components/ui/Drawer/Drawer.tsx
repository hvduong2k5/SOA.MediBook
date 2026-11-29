import { useId, useRef, type ReactNode } from 'react';
import { useDialogFocusTrap } from '@/components/ui/useDialogFocusTrap';
import { Button } from '@/components/ui/Button/Button';
import './Drawer.css';

export interface DrawerProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

export function Drawer({ open, title, onClose, children, footer }: DrawerProps) {
  const titleId = useId();
  const drawerRef = useRef<HTMLDivElement>(null);

  useDialogFocusTrap(open, drawerRef, onClose);

  if (!open) return null;

  return (
    <div
      className="ui-drawer-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="ui-drawer"
      >
        <div className="ui-drawer__header">
          <h2 id={titleId} className="ui-drawer__title">
            {title}
          </h2>
          <Button variant="ghost" size="sm" aria-label="Đóng ngăn kéo" onClick={onClose}>
            ✕
          </Button>
        </div>
        <div>{children}</div>
        {footer && <div className="ui-drawer__footer">{footer}</div>}
      </div>
    </div>
  );
}
