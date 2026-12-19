/**
 * Queue ticket reads. Position and estimated wait are computed when read (agent.md §12):
 * the queue is the doctor's WAITING/LATE tickets of the same queue_date, ordered by
 * priority_score DESC, checked_in_at ASC, ticket_number ASC.
 */
export const QUEUE_STATUSES_WAITING = `('WAITING', 'LATE')`;
export const QUEUE_ORDER = 'priority_score DESC, checked_in_at ASC, ticket_number ASC, queue_ticket_id ASC';

export const TICKET_COLUMNS = `t.queue_ticket_id, t.appointment_id, t.patient_id, t.doctor_id, t.branch_id, t.room_id, t.source,
  t.status, t.ticket_number, t.ticket_code, t.priority_score, t.checked_in_at, t.called_at, t.started_at,
  t.completed_at, t.cancelled_at, t.cancellation_reason, t.created_at, t.updated_at`;

/**
 * SELECT list and FROM clause for tickets aliased `t`, with `position` and `estimated_wait_minutes`.
 * `averageMinutes` (queue policy, an integer column) is inlined so count queries can share the WHERE parameters;
 * `extra` adds columns of joined tables.
 */
export function ticketSelect(averageMinutes: number, extra = ''): string {
  if (!Number.isInteger(averageMinutes)) throw new Error(`averageConsultationMinutes must be an integer: ${averageMinutes}`);
  return `SELECT ${TICKET_COLUMNS}${extra ? `, ${extra}` : ''}, pos.position,
      CASE WHEN pos.position IS NULL THEN NULL
           ELSE (pos.position - 1 + CASE WHEN EXISTS (
             SELECT 1 FROM queue_tickets b WHERE b.doctor_id = t.doctor_id AND b.queue_date = t.queue_date
               AND b.status IN ('CALLED', 'IN_PROGRESS')) THEN 1 ELSE 0 END) * ${averageMinutes}
      END AS estimated_wait_minutes
    FROM queue_tickets t
    LEFT JOIN LATERAL (
      SELECT CASE WHEN t.status IN ${QUEUE_STATUSES_WAITING} THEN 1 + count(*)::int END AS position
      FROM queue_tickets o
      WHERE o.doctor_id = t.doctor_id AND o.queue_date = t.queue_date AND o.status IN ${QUEUE_STATUSES_WAITING}
        AND (-o.priority_score, o.checked_in_at, o.ticket_number, o.queue_ticket_id)
          < (-t.priority_score, t.checked_in_at, t.ticket_number, t.queue_ticket_id)
    ) pos ON true`;
}

export interface TicketRow {
  queue_ticket_id: string;
  appointment_id: string | null;
  patient_id: string;
  doctor_id: string;
  branch_id: string;
  room_id: string | null;
  source: 'APPOINTMENT' | 'WALK_IN';
  status: string;
  ticket_number: number;
  ticket_code: string;
  priority_score: number;
  checked_in_at: Date;
  called_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export type PositionedTicketRow = TicketRow & {
  position: number | null;
  estimated_wait_minutes: number | null;
};

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** QueueTicket (contract). */
export function toQueueTicket(r: PositionedTicketRow) {
  return {
    queueTicketId: r.queue_ticket_id,
    appointmentId: r.appointment_id,
    patientId: r.patient_id,
    doctorId: r.doctor_id,
    branchId: r.branch_id,
    roomId: r.room_id,
    source: r.source,
    status: r.status,
    ticketNumber: r.ticket_number,
    ticketCode: r.ticket_code,
    priorityScore: r.priority_score,
    checkedInAt: r.checked_in_at.toISOString(),
    calledAt: iso(r.called_at),
    startedAt: iso(r.started_at),
    completedAt: iso(r.completed_at),
    cancelledAt: iso(r.cancelled_at),
    cancellationReason: r.cancellation_reason,
    position: r.position,
    estimatedWaitMinutes: r.estimated_wait_minutes,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}
