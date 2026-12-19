import type { ReactNode } from 'react';
import { Alert, type AlertProps } from '@/components/ui/Feedback/Feedback';
import { Modal } from '@/components/ui/Modal/Modal';

export interface DetailTabItem {
  id: string;
  label: string;
}

export interface TabbedDetailModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  tabs: DetailTabItem[];
  activeTabId: string;
  onTabChange: (tabId: string) => void;
  tabListLabel?: string;
  feedback?: { tone: NonNullable<AlertProps['tone']>; text: string } | null;
  children: ReactNode;
}

/**
 * Wide detail popup with a tab bar (Catalog/Users "Chi tiết" pattern).
 * The active tab body is rendered by the caller as `children`.
 */
export function TabbedDetailModal({
  open,
  onClose,
  title,
  tabs,
  activeTabId,
  onTabChange,
  tabListLabel = 'Chi tiết',
  feedback,
  children,
}: TabbedDetailModalProps) {
  return (
    <Modal open={open} onClose={onClose} className="ui-modal--wide" title={title}>
      {feedback ? <Alert tone={feedback.tone}>{feedback.text}</Alert> : null}
      <div className="patient-tabs catalog-detail-tabs" role="tablist" aria-label={tabListLabel}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTabId === tab.id}
            className={`patient-tab${activeTabId === tab.id ? ' patient-tab--active' : ''}`}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {children}
    </Modal>
  );
}
