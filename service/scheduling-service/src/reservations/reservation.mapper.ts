export const RESERVATION_COLUMNS = `r.reservation_id, r.slot_id, r.patient_id, r.appointment_id, r.reservation_status,
  r.reserved_at, r.expires_at, r.converted_at, r.cancelled_at, r.cancellation_reason, r.created_at, r.updated_at`;

export interface ReservationRow {
  reservation_id: string;
  slot_id: string;
  patient_id: string;
  appointment_id: string | null;
  reservation_status: 'HELD' | 'CONVERTED' | 'EXPIRED' | 'RELEASED';
  reserved_at: Date;
  expires_at: Date;
  converted_at: Date | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** SlotReservation (contract). */
export function toReservation(r: ReservationRow) {
  return {
    reservationId: r.reservation_id,
    slotId: r.slot_id,
    patientId: r.patient_id,
    appointmentId: r.appointment_id,
    status: r.reservation_status,
    reservedAt: r.reserved_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
    convertedAt: iso(r.converted_at),
    cancelledAt: iso(r.cancelled_at),
    cancellationReason: r.cancellation_reason,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}
