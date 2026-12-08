export const APPOINTMENT_COLUMNS = `appointment_id, appointment_code, patient_id, doctor_id, branch_id, room_id,
  specialty_id, slot_id, source, status, scheduled_at, started_at, completed_at, cancelled_at, cancellation_reason,
  queue_ticket_id, created_by_user_id, created_at, updated_at`;

export interface AppointmentRow {
  appointment_id: string;
  appointment_code: string;
  patient_id: string;
  doctor_id: string;
  branch_id: string;
  room_id: string | null;
  specialty_id: string | null;
  slot_id: string;
  source: 'ONLINE' | 'RECEPTION';
  status: string;
  scheduled_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  queue_ticket_id: string | null;
  created_by_user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** Appointment (contract). */
export function toAppointment(r: AppointmentRow) {
  return {
    appointmentId: r.appointment_id,
    appointmentCode: r.appointment_code,
    patientId: r.patient_id,
    doctorId: r.doctor_id,
    branchId: r.branch_id,
    roomId: r.room_id,
    specialtyId: r.specialty_id,
    slotId: r.slot_id,
    source: r.source,
    status: r.status,
    scheduledAt: r.scheduled_at.toISOString(),
    startedAt: iso(r.started_at),
    completedAt: iso(r.completed_at),
    cancelledAt: iso(r.cancelled_at),
    cancellationReason: r.cancellation_reason,
    queueTicketId: r.queue_ticket_id,
    createdByUserId: r.created_by_user_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}
