import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Principal } from '../common/auth.guard';
import { IdempotencyService } from '../common/idempotency.service';
import { ProblemException } from '../common/problem-details';
import { pageMeta, resolvePage, validationProblem, WhereBuilder } from '../common/query';
import { Access, accessTo, coversBranch, listScope, ScopeRule, SCOPES } from '../common/scope';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { OutboxService, ROUTING } from '../events/outbox.service';
import { ReservationsService } from '../reservations/reservations.service';
import { SLOT_COLUMNS, SlotRow } from '../slots/slot.mapper';
import { APPOINTMENT_COLUMNS, AppointmentRow, toAppointment } from './appointment.mapper';
import { assertBookable, bookSlot } from './booking';
import { assertAdvanceWindow, assertSelfChangeAllowed, loadBookingPolicy } from './booking-policy';
import { CreateAppointmentDto, HistoryQueryDto, ListAppointmentsQueryDto, RescheduleAppointmentDto } from './appointments.dto';

const ACTIVE = ['PENDING', 'CONFIRMED'];

const notFound = () => new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy lịch hẹn.');
const forbidden = (detail: string) => new ProblemException(HttpStatus.FORBIDDEN, 'INSUFFICIENT_PERMISSION', detail);
const target = (a: AppointmentRow) => ({ patientId: a.patient_id, doctorId: a.doctor_id, branchId: a.branch_id });

interface HistoryRow {
  history_id: string;
  appointment_id: string;
  action_code: string;
  from_status: string | null;
  to_status: string;
  reason: string | null;
  actor_user_id: string | null;
  occurred_at: Date;
}

type LockableSlot = SlotRow & { started: boolean };

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly reservations: ReservationsService,
    private readonly outbox: OutboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Book directly on a slot, or convert the HELD reservation given in reservationId. */
  async create(principal: Principal, key: string | undefined, dto: CreateAppointmentDto) {
    return this.idempotency.run(
      {
        principal,
        operation: 'createAppointment',
        key,
        payload: { body: dto },
        successStatus: HttpStatus.CREATED,
        resourceType: 'APPOINTMENT',
      },
      async (client) => {
        const appointment = dto.reservationId
          ? await this.reservations.convertInTransaction(client, principal, dto.reservationId, {
              expect: { slotId: dto.slotId, patientId: dto.patientId },
              note: dto.note ?? null,
              requestedSource: dto.source,
            })
          : await this.bookDirect(client, principal, dto);
        return { data: toAppointment(appointment), resourceId: appointment.appointment_id };
      },
    );
  }

  async list(principal: Principal, q: ListAppointmentsQueryDto) {
    const scope = listScope(principal, SCOPES.read, { patient: 'patient_id', doctor: 'doctor_id', branch: 'branch_id' });
    if (!scope.global && scope.parts.length === 0) {
      throw forbidden('Token thiếu claim phạm vi dữ liệu (patientId, doctorId hoặc branchIds).');
    }
    if (scope.patientId && q.patientId && q.patientId !== scope.patientId) {
      throw forbidden('Bệnh nhân chỉ được xem lịch hẹn của chính mình.');
    }
    if (scope.branchIds && q.branchId && !scope.branchIds.includes(q.branchId)) {
      throw forbidden('branchId nằm ngoài phạm vi được cấp.');
    }
    if (q.from && q.to && Date.parse(q.from) > Date.parse(q.to)) {
      throw validationProblem([{ field: 'from', reason: 'from must not be after to' }]);
    }
    const { page, size } = resolvePage(q, this.config.pagination);
    const where = new WhereBuilder();
    if (!scope.global) where.any(scope.parts);
    where
      .add('patient_id = ?', q.patientId)
      .add('doctor_id = ?', q.doctorId)
      .add('branch_id = ?', q.branchId)
      .add('status = ?', q.status)
      .add('scheduled_at >= ?', q.from)
      .add('scheduled_at <= ?', q.to);
    const total = await this.db.query<{ total: string }>(`SELECT count(*) AS total FROM appointments ${where.clause}`, where.params);
    const direction = q.sort === 'scheduledAt,desc' ? 'DESC' : 'ASC';
    const rows = await this.db.query<AppointmentRow>(
      `SELECT ${APPOINTMENT_COLUMNS} FROM appointments ${where.clause}
       ORDER BY scheduled_at ${direction}, appointment_id ${direction}
       LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    return { data: rows.rows.map(toAppointment), meta: pageMeta(page, size, Number(total.rows[0].total)) };
  }

  async get(principal: Principal, appointmentId: string) {
    return toAppointment(await this.findInScope(principal, appointmentId, SCOPES.read));
  }

  /** Move to another slot: book the new seat and free the old one in one transaction; history RESCHEDULED. */
  async reschedule(principal: Principal, appointmentId: string, dto: RescheduleAppointmentDto) {
    return this.db.withTransaction(async (client) => {
      const { row, access } = await this.lockActive(client, principal, appointmentId, SCOPES.update, 'đổi');
      if (dto.newSlotId === row.slot_id) {
        throw validationProblem([{ field: 'newSlotId', reason: 'newSlotId must differ from the current slot' }]);
      }
      const rules = await loadBookingPolicy(client);
      if (access === 'SELF') await assertSelfChangeAllowed(client, rules, row.scheduled_at, 'reschedule');

      // Both slots locked in slot_id order so concurrent reschedules cannot deadlock.
      const slots = await client.query<LockableSlot>(
        `SELECT ${SLOT_COLUMNS}, starts_at <= now() AS started FROM slots WHERE slot_id = ANY($1::uuid[])
         ORDER BY slot_id FOR UPDATE`,
        [[row.slot_id, dto.newSlotId]],
      );
      const next = slots.rows.find((s) => s.slot_id === dto.newSlotId);
      const previous = slots.rows.find((s) => s.slot_id === row.slot_id)!;
      if (!next) throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy slot mới.');
      if (access !== 'SELF' && !coversBranch(principal, SCOPES.update, next.branch_id)) {
        throw forbidden('Slot mới thuộc chi nhánh ngoài phạm vi được cấp.');
      }
      assertBookable(next);
      await assertAdvanceWindow(client, rules, next.starts_at, this.config.timezone, 'newSlotId');

      await client.query(`UPDATE slots SET booked_count = booked_count - 1, updated_at = now() WHERE slot_id = $1`, [row.slot_id]);
      await client.query(`UPDATE slots SET booked_count = booked_count + 1, updated_at = now() WHERE slot_id = $1`, [next.slot_id]);
      let updated: AppointmentRow;
      try {
        const u = await client.query<AppointmentRow>(
          `UPDATE appointments SET slot_id = $2, doctor_id = $3, branch_id = $4, room_id = $5, specialty_id = $6,
             scheduled_at = $7, updated_at = now()
           WHERE appointment_id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
          [appointmentId, next.slot_id, next.doctor_id, next.branch_id, next.room_id, next.specialty_id, next.starts_at],
        );
        updated = u.rows[0];
      } catch (err) {
        if ((err as { constraint?: string }).constraint === 'ux_appointments_active_patient_slot') {
          throw new ProblemException(HttpStatus.CONFLICT, 'SLOT_NOT_AVAILABLE', 'Bệnh nhân đã có lịch hẹn hiệu lực trên slot mới.');
        }
        throw err;
      }
      await this.writeHistory(client, appointmentId, 'RESCHEDULED', row.status, row.status, dto.reason, principal.userId);
      await this.resolveAffected(client, appointmentId);
      await this.outbox.enqueue(client, {
        aggregateType: 'APPOINTMENT',
        aggregateId: appointmentId,
        routingKey: ROUTING.appointmentRescheduled,
        data: {
          appointmentId,
          patientId: updated.patient_id,
          doctorId: updated.doctor_id,
          oldStartsAt: previous.starts_at.toISOString(),
          oldEndsAt: previous.ends_at.toISOString(),
          newStartsAt: next.starts_at.toISOString(),
          newEndsAt: next.ends_at.toISOString(),
          branchId: updated.branch_id,
          changedByUserId: principal.userId,
        },
      });
      return toAppointment(updated);
    });
  }

  /** PENDING/CONFIRMED → CANCELLED, frees the seat; patients must respect the booking policy window. */
  async cancel(principal: Principal, appointmentId: string, reason: string | undefined) {
    return this.db.withTransaction(async (client) => {
      const { row, access } = await this.lockActive(client, principal, appointmentId, SCOPES.cancel, 'huỷ');
      if (access === 'SELF') await assertSelfChangeAllowed(client, await loadBookingPolicy(client), row.scheduled_at, 'cancel');

      await client.query(`SELECT slot_id FROM slots WHERE slot_id = $1 FOR UPDATE`, [row.slot_id]);
      await client.query(`UPDATE slots SET booked_count = booked_count - 1, updated_at = now() WHERE slot_id = $1`, [row.slot_id]);
      const u = await client.query<AppointmentRow>(
        `UPDATE appointments SET status = 'CANCELLED', cancelled_at = now(), cancellation_reason = $2, updated_at = now()
         WHERE appointment_id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
        [appointmentId, reason ?? null],
      );
      await this.writeHistory(client, appointmentId, 'CANCELLED', row.status, 'CANCELLED', reason, principal.userId);
      await this.resolveAffected(client, appointmentId);
      await client.query(
        `INSERT INTO appointment_cancellation_logs (appointment_id, cancelled_by_user_id, cancellation_reason)
         VALUES ($1, $2, $3)`,
        [appointmentId, principal.userId, reason ?? null],
      );
      const cancelled = u.rows[0];
      await this.outbox.enqueue(client, {
        aggregateType: 'APPOINTMENT',
        aggregateId: appointmentId,
        routingKey: ROUTING.appointmentCancelled,
        data: {
          appointmentId,
          patientId: cancelled.patient_id,
          doctorId: cancelled.doctor_id,
          branchId: cancelled.branch_id,
          startsAt: cancelled.scheduled_at.toISOString(),
          cancelledAt: cancelled.cancelled_at!.toISOString(),
          cancelledByUserId: principal.userId,
        },
      });
      return toAppointment(cancelled);
    });
  }

  /** PENDING → CONFIRMED (F039): only a still-pending, not-yet-checked-in appointment can be confirmed. */
  async confirm(principal: Principal, appointmentId: string) {
    return this.db.withTransaction(async (client) => {
      const { row, access } = await this.lockActive(client, principal, appointmentId, SCOPES.confirm, 'xác nhận');
      // Contract scope for confirmAppointment is ASSIGNED/GLOBAL; a BRANCH-only broad
      // grant does not confirm (hidden as not found, like other out-of-scope reads).
      if (access === 'BRANCH') throw notFound();
      if (row.status !== 'PENDING') {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'INVALID_STATE_TRANSITION',
          `Chỉ xác nhận được lịch hẹn đang chờ xác nhận (PENDING), hiện tại: ${row.status}.`,
        );
      }
      const u = await client.query<AppointmentRow>(
        `UPDATE appointments SET status = 'CONFIRMED', updated_at = now() WHERE appointment_id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
        [appointmentId],
      );
      const confirmed = u.rows[0];
      await this.writeHistory(client, appointmentId, 'CONFIRMED', row.status, 'CONFIRMED', undefined, principal.userId);
      await this.outbox.enqueue(client, {
        aggregateType: 'APPOINTMENT',
        aggregateId: appointmentId,
        routingKey: ROUTING.appointmentConfirmed,
        data: {
          appointmentId,
          patientId: confirmed.patient_id,
          doctorId: confirmed.doctor_id,
          confirmedAt: new Date().toISOString(),
        },
      });
      return toAppointment(confirmed);
    });
  }

  async history(principal: Principal, appointmentId: string, q: HistoryQueryDto) {
    await this.findInScope(principal, appointmentId, SCOPES.history);
    const { page, size } = resolvePage(q, this.config.pagination);
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*) AS total FROM appointment_status_history WHERE appointment_id = $1`,
      [appointmentId],
    );
    const direction = q.sort === 'occurredAt,desc' ? 'DESC' : 'ASC';
    const rows = await this.db.query<HistoryRow>(
      `SELECT history_id, appointment_id, action_code, from_status, to_status, reason, actor_user_id, occurred_at
       FROM appointment_status_history WHERE appointment_id = $1
       ORDER BY occurred_at ${direction}, history_id ${direction} LIMIT $2 OFFSET $3`,
      [appointmentId, size, page * size],
    );
    return {
      data: rows.rows.map((h) => ({
        historyId: h.history_id,
        appointmentId: h.appointment_id,
        actionCode: h.action_code,
        fromStatus: h.from_status,
        toStatus: h.to_status,
        reason: h.reason,
        actorUserId: h.actor_user_id,
        occurredAt: h.occurred_at.toISOString(),
      })),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  private async bookDirect(client: PoolClient, principal: Principal, dto: CreateAppointmentDto): Promise<AppointmentRow> {
    const s = await client.query<LockableSlot>(
      `SELECT ${SLOT_COLUMNS}, starts_at <= now() AS started FROM slots WHERE slot_id = $1 FOR UPDATE`,
      [dto.slotId],
    );
    if (s.rows.length === 0) throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy slot.');
    const slot = s.rows[0];
    const access = accessTo(principal, SCOPES.create, { patientId: dto.patientId, doctorId: slot.doctor_id, branchId: slot.branch_id });
    if (!access) throw forbidden('Không được đặt lịch cho bệnh nhân hoặc chi nhánh ngoài phạm vi dữ liệu.');
    const source = access === 'SELF' ? 'ONLINE' : 'RECEPTION';
    if (dto.source !== undefined && dto.source !== source) {
      throw validationProblem([{ field: 'source', reason: `source must be ${source} for this caller` }]);
    }
    assertBookable(slot);
    await assertAdvanceWindow(client, await loadBookingPolicy(client), slot.starts_at, this.config.timezone, 'slotId');
    return bookSlot(client, {
      slot,
      patientId: dto.patientId,
      source,
      actorUserId: principal.userId,
      note: dto.note ?? null,
      fromReservation: false,
      timezone: this.config.timezone,
      outbox: this.outbox,
    });
  }

  /** Reads an appointment the principal may see under `rule`; otherwise 404 (no existence leak). */
  private async findInScope(principal: Principal, appointmentId: string, rule: ScopeRule): Promise<AppointmentRow> {
    const r = await this.db.query<AppointmentRow>(`SELECT ${APPOINTMENT_COLUMNS} FROM appointments WHERE appointment_id = $1`, [
      appointmentId,
    ]);
    const row = r.rows[0];
    if (!row || !accessTo(principal, rule, target(row))) throw notFound();
    return row;
  }

  /** Locks an appointment in scope that can still change (PENDING/CONFIRMED, not checked in). */
  private async lockActive(
    client: PoolClient,
    principal: Principal,
    appointmentId: string,
    rule: ScopeRule,
    verb: string,
  ): Promise<{ row: AppointmentRow; access: Access }> {
    const r = await client.query<AppointmentRow>(
      `SELECT ${APPOINTMENT_COLUMNS} FROM appointments WHERE appointment_id = $1 FOR UPDATE`,
      [appointmentId],
    );
    const row = r.rows[0];
    const access = row ? accessTo(principal, rule, target(row)) : null;
    if (!row || !access) throw notFound();
    if (!ACTIVE.includes(row.status) || row.queue_ticket_id !== null) {
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'INVALID_STATE_TRANSITION',
        `Không thể ${verb} lịch hẹn đang ở trạng thái ${row.status}${row.queue_ticket_id ? ' đã check-in' : ''}.`,
      );
    }
    return { row, access };
  }

  /** The desk acted on the appointment: its open schedule-affected rows (#120) are resolved. */
  private async resolveAffected(client: PoolClient, appointmentId: string): Promise<void> {
    await client.query(
      `UPDATE schedule_affected_appointments SET resolved_at = now() WHERE appointment_id = $1 AND resolved_at IS NULL`,
      [appointmentId],
    );
  }

  private async writeHistory(
    client: PoolClient,
    appointmentId: string,
    action: 'RESCHEDULED' | 'CANCELLED' | 'CONFIRMED',
    from: string,
    to: string,
    reason: string | undefined,
    actorUserId: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO appointment_status_history (appointment_id, action_code, from_status, to_status, reason, actor_user_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [appointmentId, action, from, to, reason ?? null, actorUserId],
    );
  }
}
