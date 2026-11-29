import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { APPOINTMENT_COLUMNS, AppointmentRow } from '../appointments/appointment.mapper';
import { Principal } from '../common/auth.guard';
import { IdempotencyService } from '../common/idempotency.service';
import { ProblemException } from '../common/problem-details';
import { validationProblem } from '../common/query';
import { coversBranch, SCOPES } from '../common/scope';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { OutboxService, ROUTING } from '../events/outbox.service';
import { CheckInDto, CreateWalkInDto } from './queue.dto';
import {
  doctorRoom,
  doctorSpecialtyToday,
  emitAppointmentExpired,
  emitTicketEvent,
  forbidden,
  graceExceeded,
  invalidTransition,
  isDoctorActive,
  issueTicket,
  loadQueuePolicy,
  pickDoctor,
  readTicket,
  writeAppointmentHistory,
} from './queue-support';
import { PositionedTicketRow, toQueueTicket } from './ticket.mapper';

const ACTIVE = ['PENDING', 'CONFIRMED'];

/** Thrown inside the check-in transaction so it rolls back; the caller then expires the appointment. */
class GracePeriodExceeded extends Error {}

interface CheckInRow {
  check_in_id: string;
  appointment_id: string;
  patient_id: string;
  checked_in_at: Date;
  check_in_method: string;
  arrival_type: string;
  created_at: Date;
}

interface WalkInRow {
  walk_in_ticket_id: string;
  patient_id: string;
  branch_id: string;
  specialty_id: string | null;
  requested_doctor_id: string | null;
  reason: string | null;
  created_by_user_id: string | null;
  created_at: Date;
}

/** CheckIn (contract). */
export function toCheckIn(c: CheckInRow, ticket: PositionedTicketRow) {
  return {
    checkInId: c.check_in_id,
    appointmentId: c.appointment_id,
    patientId: c.patient_id,
    checkedInAt: c.checked_in_at.toISOString(),
    checkInMethod: c.check_in_method,
    arrivalType: c.arrival_type,
    queueTicket: toQueueTicket(ticket),
    createdAt: c.created_at.toISOString(),
  };
}

/** WalkInTicket (contract). */
function toWalkIn(w: WalkInRow, ticket: PositionedTicketRow) {
  return {
    walkInTicketId: w.walk_in_ticket_id,
    patientId: w.patient_id,
    branchId: w.branch_id,
    specialtyId: w.specialty_id,
    requestedDoctorId: w.requested_doctor_id,
    reason: w.reason,
    createdByUserId: w.created_by_user_id,
    createdAt: w.created_at.toISOString(),
    queueTicket: toQueueTicket(ticket),
  };
}

@Injectable()
export class CheckInsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly outbox: OutboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * APPOINTMENT ticket for a visit of today: on time → on-time score, late within grace → late score.
   * Past the grace period nothing is created; the appointment becomes EXPIRED (history NO_SHOW) and 422 is returned.
   */
  async checkIn(principal: Principal, key: string | undefined, dto: CheckInDto) {
    try {
      return await this.idempotency.run(
        {
          principal,
          operation: 'checkInPatient',
          key,
          payload: { body: dto },
          successStatus: HttpStatus.CREATED,
          resourceType: 'CHECK_IN',
        },
        async (client) => {
          const checkIn = await this.checkInInTransaction(client, principal, dto);
          return { data: checkIn, resourceId: checkIn.checkInId };
        },
      );
    } catch (err) {
      if (!(err instanceof GracePeriodExceeded)) throw err;
      await this.expireNoShow(principal, dto.appointmentId);
      throw graceExceeded();
    }
  }

  async createWalkIn(principal: Principal, key: string | undefined, dto: CreateWalkInDto) {
    return this.idempotency.run(
      {
        principal,
        operation: 'createWalkInTicket',
        key,
        payload: { body: dto },
        successStatus: HttpStatus.CREATED,
        resourceType: 'WALK_IN_TICKET',
      },
      async (client) => {
        if (!coversBranch(principal, SCOPES.walkin, dto.branchId)) {
          throw forbidden('branchId nằm ngoài phạm vi được cấp.');
        }
        const tz = this.config.timezone;
        let doctorId: string | undefined;
        if (dto.requestedDoctorId) {
          if (!(await isDoctorActive(client, dto.requestedDoctorId, dto.branchId, tz))) {
            throw validationProblem([
              {
                field: 'requestedDoctorId',
                reason: 'doctor has no slot at this branch today or is OFFLINE/ON_BREAK',
              },
            ]);
          }
          doctorId = dto.requestedDoctorId;
        } else {
          doctorId = await pickDoctor(client, dto.branchId, dto.specialtyId ?? null, tz);
          if (!doctorId) {
            throw validationProblem([
              {
                field: dto.specialtyId ? 'specialtyId' : 'branchId',
                reason: 'no active doctor at this branch today',
              },
            ]);
          }
        }
        const specialtyId = dto.specialtyId ?? (await doctorSpecialtyToday(client, doctorId, dto.branchId, tz));
        const rules = await loadQueuePolicy(client);
        const ticketId = await issueTicket(client, {
          appointmentId: null,
          patientId: dto.patientId,
          doctorId,
          branchId: dto.branchId,
          roomId: await doctorRoom(client, doctorId),
          source: 'WALK_IN',
          priorityScore: rules.walkInScore,
          actorUserId: principal.userId,
          eventType: 'WALK_IN_REGISTERED',
          timezone: tz,
        });
        const w = await client.query<WalkInRow>(
          `INSERT INTO walk_in_tickets (queue_ticket_id, patient_id, branch_id, specialty_id, requested_doctor_id, reason,
             created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING walk_in_ticket_id, patient_id, branch_id, specialty_id, requested_doctor_id, reason,
             created_by_user_id, created_at`,
          [
            ticketId,
            dto.patientId,
            dto.branchId,
            specialtyId,
            dto.requestedDoctorId ?? null,
            dto.reason ?? null,
            principal.userId,
          ],
        );
        const ticket = (await readTicket(client, rules, ticketId))!;
        const day = await client.query<{ queue_date: string }>(
          `SELECT to_char(queue_date, 'YYYY-MM-DD') AS queue_date FROM queue_tickets WHERE queue_ticket_id = $1`,
          [ticketId],
        );
        await emitTicketEvent(this.outbox, client, ticketId, ROUTING.walkInRegistered, {
          queueTicketId: ticketId,
          patientId: ticket.patient_id,
          doctorId: ticket.doctor_id,
          specialtyId,
          branchId: ticket.branch_id,
          ticketNumber: ticket.ticket_code,
          queueDate: day.rows[0].queue_date,
          registeredAt: ticket.checked_in_at.toISOString(),
        });
        return {
          data: toWalkIn(w.rows[0], ticket),
          resourceId: w.rows[0].walk_in_ticket_id,
        };
      },
    );
  }

  private async checkInInTransaction(client: PoolClient, principal: Principal, dto: CheckInDto) {
    const rules = await loadQueuePolicy(client);
    const r = await client.query<AppointmentRow & { is_today: boolean; late: boolean; past_grace: boolean }>(
      `SELECT ${APPOINTMENT_COLUMNS},
         (scheduled_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date AS is_today,
         now() > scheduled_at AS late,
         now() > scheduled_at + make_interval(mins => $3) AS past_grace
       FROM appointments WHERE appointment_id = $1 FOR UPDATE`,
      [dto.appointmentId, this.config.timezone, rules.graceMinutes],
    );
    const a = r.rows[0];
    if (!a || !coversBranch(principal, SCOPES.checkin, a.branch_id)) {
      throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch hẹn.');
    }
    if (a.queue_ticket_id !== null) throw invalidTransition('Lịch hẹn đã được check-in.');
    if (!ACTIVE.includes(a.status)) throw invalidTransition(`Không thể check-in lịch hẹn đang ở trạng thái ${a.status}.`);
    if (!a.is_today) {
      throw validationProblem([
        {
          field: 'appointmentId',
          reason: 'check-in is only allowed on the day of the appointment',
        },
      ]);
    }
    if (a.past_grace) throw new GracePeriodExceeded();

    const ticketId = await issueTicket(client, {
      appointmentId: a.appointment_id,
      patientId: a.patient_id,
      doctorId: a.doctor_id,
      branchId: a.branch_id,
      roomId: a.room_id,
      source: 'APPOINTMENT',
      priorityScore: a.late ? rules.lateScore : rules.onTimeScore,
      actorUserId: principal.userId,
      eventType: 'CHECKED_IN',
      timezone: this.config.timezone,
    });
    const c = await client.query<CheckInRow>(
      `INSERT INTO check_ins (appointment_id, patient_id, checked_in_at, check_in_method, arrival_type, queue_ticket_id)
       SELECT $1, $2, checked_in_at, $3, $4, queue_ticket_id FROM queue_tickets WHERE queue_ticket_id = $5
       RETURNING check_in_id, appointment_id, patient_id, checked_in_at, check_in_method, arrival_type, created_at`,
      [a.appointment_id, a.patient_id, dto.checkInMethod ?? 'RECEPTION', a.late ? 'LATE_WITHIN_GRACE' : 'ON_TIME', ticketId],
    );
    await client.query(`UPDATE appointments SET queue_ticket_id = $2, updated_at = now() WHERE appointment_id = $1`, [
      a.appointment_id,
      ticketId,
    ]);
    await writeAppointmentHistory(client, a.appointment_id, 'CHECKED_IN', a.status, a.status, null, principal.userId);
    const ticket = (await readTicket(client, rules, ticketId))!;
    await emitTicketEvent(this.outbox, client, ticketId, ROUTING.patientCheckedIn, {
      queueTicketId: ticketId,
      patientId: ticket.patient_id,
      doctorId: ticket.doctor_id,
      branchId: ticket.branch_id,
      checkedInAt: ticket.checked_in_at.toISOString(),
      source: ticket.source,
      ticketNumber: ticket.ticket_code,
    });
    return toCheckIn(c.rows[0], ticket);
  }

  /** Committed on its own: the appointment stays EXPIRED even though the check-in request fails with 422. */
  private async expireNoShow(principal: Principal, appointmentId: string): Promise<void> {
    await this.db.withTransaction(async (client) => {
      const r = await client.query<{ status: string }>(
        `SELECT status FROM appointments WHERE appointment_id = $1 AND queue_ticket_id IS NULL FOR UPDATE`,
        [appointmentId],
      );
      const status = r.rows[0]?.status;
      if (!status || !ACTIVE.includes(status)) return;
      const expired = await client.query<{ appointment_id: string; patient_id: string; updated_at: Date }>(
        `UPDATE appointments SET status = 'EXPIRED', updated_at = now() WHERE appointment_id = $1
         RETURNING appointment_id, patient_id, updated_at`,
        [appointmentId],
      );
      await writeAppointmentHistory(client, appointmentId, 'NO_SHOW', status, 'EXPIRED', null, principal.userId);
      await emitAppointmentExpired(this.outbox, client, expired.rows[0], 'GRACE_PERIOD_EXCEEDED');
    });
  }
}
