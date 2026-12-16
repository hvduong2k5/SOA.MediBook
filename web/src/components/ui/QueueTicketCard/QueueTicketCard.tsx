import { StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge/StatusBadge';
import './QueueTicketCard.css';

export interface QueueTicketCardProps {
  ticketNumber: string;
  statusLabel: string;
  statusTone?: BadgeTone;
  position?: number | null;
  estimatedWaitMinutes?: number | null;
  roomName?: string;
  doctorName?: string;
  priorityLabel?: string;
  patientName?: string;
  patientCode?: string;
  /** Giờ check-in đã định dạng sẵn bởi caller. */
  checkedInAtLabel?: string;
}

export function QueueTicketCard({
  ticketNumber,
  statusLabel,
  statusTone = 'info',
  position,
  estimatedWaitMinutes,
  roomName,
  doctorName,
  priorityLabel,
  patientName,
  patientCode,
  checkedInAtLabel,
}: QueueTicketCardProps) {
  return (
    <article className="ui-ticket-card" aria-label={`Số thứ tự ${ticketNumber}`}>
      <div className="ui-ticket-card__top">
        <div>
          <div className="ui-ticket-card__label">Số thứ tự</div>
          <div className="ui-ticket-card__number">{ticketNumber}</div>
        </div>
        <div className="ui-ticket-card__badges">
          {priorityLabel && <StatusBadge label={priorityLabel} tone="neutral" />}
          <StatusBadge label={statusLabel} tone={statusTone} />
        </div>
      </div>

      <dl className="ui-ticket-card__meta">
        <div>
          <dt>Vị trí chờ</dt>
          <dd>{position !== null && position !== undefined ? `#${position}` : 'Đang cập nhật'}</dd>
        </div>
        <div>
          <dt>Thời gian dự kiến</dt>
          <dd>
            {estimatedWaitMinutes !== null && estimatedWaitMinutes !== undefined
              ? `${estimatedWaitMinutes} phút`
              : 'Đang cập nhật'}
          </dd>
        </div>
        {roomName && (
          <div>
            <dt>Phòng khám</dt>
            <dd>{roomName}</dd>
          </div>
        )}
        {doctorName && (
          <div>
            <dt>Bác sĩ</dt>
            <dd>{doctorName}</dd>
          </div>
        )}
        {patientName && (
          <div>
            <dt>Bệnh nhân</dt>
            <dd>{patientName}</dd>
          </div>
        )}
        {patientCode && (
          <div>
            <dt>Mã bệnh nhân</dt>
            <dd>{patientCode}</dd>
          </div>
        )}
        {checkedInAtLabel && (
          <div>
            <dt>Check-in</dt>
            <dd>{checkedInAtLabel}</dd>
          </div>
        )}
      </dl>
    </article>
  );
}
