import { Alert, Modal } from '@/components';
import { AffectedAppointmentsSection } from '@/components/schedule/AffectedAppointmentsSection';

export interface AffectedAppointmentsModalProps {
  open: boolean;
  onClose: () => void;
  branchId?: string;
  doctorId?: string;
  canManage: boolean;
}

/**
 * Centered wide popup listing appointments affected by a schedule change.
 * Warns that confirmed appointments are never auto-cancelled, then renders
 * {@link AffectedAppointmentsSection} in embedded (compact) mode.
 */
export function AffectedAppointmentsModal({
  open,
  onClose,
  branchId,
  doctorId,
  canManage,
}: AffectedAppointmentsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Danh sách lịch hẹn bị ảnh hưởng"
      className="ui-modal--wide"
    >
      <div className="patient-stack">
        <Alert tone="warning" title="Slot / lịch hẹn cần rà soát">
          Khi Publish hoặc Hủy lịch, sự kiện <code>DoctorScheduleChanged</code> sẽ được phát tới
          Scheduling Service để đánh dấu xung đột — tuyệt đối không tự động hủy các confirmed
          appointment.
        </Alert>
        <AffectedAppointmentsSection
          branchId={branchId}
          doctorId={doctorId}
          canManage={canManage}
          title="Danh sách lịch hẹn bị ảnh hưởng"
          embedded
        />
      </div>
    </Modal>
  );
}
