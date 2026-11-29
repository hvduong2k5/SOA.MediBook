import { HttpStatus } from '@nestjs/common';
import { PoolClient } from 'pg';
import { ProblemException } from '../common/problem-details';
import { OutboxService, ROUTING } from '../events/outbox.service';
import { SlotRow } from '../slots/slot.mapper';
import { APPOINTMENT_COLUMNS, AppointmentRow } from './appointment.mapper';

export interface BookSlotInput {
  slot: SlotRow; // Locked FOR UPDATE by the caller, already checked OPEN with a doctor.
  patientId: string;
  source: 'ONLINE' | 'RECEPTION';
  actorUserId: string;
  note: string | null;
  fromReservation: boolean; // Seat already counted in reserved_count.
  timezone: string;
  outbox: OutboxService;
}

/**
 * The single path that creates an appointment: moves the seat to booked_count, inserts a CONFIRMED
 * appointment (F039 confirm is out of scope), its CREATED history row and the AppointmentCreated event.
 */
export async function bookSlot(client: PoolClient, input: BookSlotInput): Promise<AppointmentRow> {
  const { slot } = input;
  await client.query(
    `UPDATE slots SET booked_count = booked_count + 1,
       reserved_count = reserved_count - CASE WHEN $2 THEN 1 ELSE 0 END, updated_at = now()
     WHERE slot_id = $1`,
    [slot.slot_id, input.fromReservation],
  );
  let appointment: AppointmentRow;
  try {
    const a = await client.query<AppointmentRow>(
      `INSERT INTO appointments (patient_id, doctor_id, branch_id, room_id, specialty_id, slot_id, appointment_code,
         source, status, scheduled_at, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6,
         'APT-' || to_char($7::timestamptz AT TIME ZONE $10, 'YYYYMMDD') || '-'
           || lpad((nextval('appointment_code_seq') % 1000000)::text, 6, '0'),
         $8, 'CONFIRMED', $7, $9)
       RETURNING ${APPOINTMENT_COLUMNS}`,
      [
        input.patientId,
        slot.doctor_id,
        slot.branch_id,
        slot.room_id,
        slot.specialty_id,
        slot.slot_id,
        slot.starts_at,
        input.source,
        input.actorUserId,
        input.timezone,
      ],
    );
    appointment = a.rows[0];
  } catch (err) {
    if ((err as { constraint?: string }).constraint === 'ux_appointments_active_patient_slot') {
      throw new ProblemException(HttpStatus.CONFLICT, 'SLOT_NOT_AVAILABLE', 'Bệnh nhân đã có lịch hẹn hiệu lực trên slot này.');
    }
    throw err;
  }
  await client.query(
    `INSERT INTO appointment_status_history (appointment_id, action_code, from_status, to_status, reason, actor_user_id)
     VALUES ($1, 'CREATED', NULL, 'CONFIRMED', $2, $3)`,
    [appointment.appointment_id, input.note, input.actorUserId],
  );
  await input.outbox.enqueue(client, {
    aggregateType: 'APPOINTMENT',
    aggregateId: appointment.appointment_id,
    routingKey: ROUTING.appointmentCreated,
    data: {
      appointmentId: appointment.appointment_id,
      patientId: appointment.patient_id,
      doctorId: appointment.doctor_id,
      specialtyId: appointment.specialty_id,
      branchId: appointment.branch_id,
      startsAt: slot.starts_at.toISOString(),
      endsAt: slot.ends_at.toISOString(),
      timezone: input.timezone,
      bookingSource: appointment.source,
      appointmentStatus: appointment.status,
    },
  });
  return appointment;
}

/** OPEN, not started, has a doctor, has a free seat — or the matching 409. */
export function assertBookable(slot: SlotRow & { started: boolean }, seatAlreadyHeld = false): void {
  if (slot.slot_status !== 'OPEN' || slot.started || slot.doctor_id === null) {
    throw new ProblemException(HttpStatus.CONFLICT, 'SLOT_NOT_AVAILABLE', 'Slot không mở để đặt.');
  }
  if (!seatAlreadyHeld && slot.booked_count + slot.reserved_count >= slot.capacity) {
    throw new ProblemException(HttpStatus.CONFLICT, 'SLOT_ALREADY_BOOKED', 'Slot đã hết chỗ.');
  }
}
