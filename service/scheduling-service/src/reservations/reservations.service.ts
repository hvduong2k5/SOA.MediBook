import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { AppointmentRow, toAppointment } from '../appointments/appointment.mapper';
import { assertBookable, bookSlot } from '../appointments/booking';
import { assertAdvanceWindow, loadBookingPolicy } from '../appointments/booking-policy';
import { Principal } from '../common/auth.guard';
import { IdempotencyService } from '../common/idempotency.service';
import { ProblemException } from '../common/problem-details';
import { validationProblem } from '../common/query';
import { accessTo, ScopeRule, SCOPES } from '../common/scope';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { OutboxService } from '../events/outbox.service';
import { SLOT_COLUMNS, SlotRow } from '../slots/slot.mapper';
import { RESERVATION_COLUMNS, ReservationRow, toReservation } from './reservation.mapper';
import { CreateSlotReservationDto } from './reservations.dto';

const notFound = () => new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy reservation.');
const conflict = (code: string, detail: string) => new ProblemException(HttpStatus.CONFLICT, code, detail);

interface ScopedReservation extends ReservationRow {
  branch_id: string;
  doctor_id: string | null;
  expired: boolean;
}

const target = (r: ScopedReservation) => ({ patientId: r.patient_id, doctorId: r.doctor_id, branchId: r.branch_id });

@Injectable()
export class ReservationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly outbox: OutboxService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Hold one seat on an OPEN future slot for holdTtlSeconds. The slot row lock serialises the last seat. */
  async create(principal: Principal, key: string | undefined, dto: CreateSlotReservationDto) {
    return this.idempotency.run(
      {
        principal,
        operation: 'createSlotReservation',
        key,
        payload: { body: dto },
        successStatus: HttpStatus.CREATED,
        resourceType: 'SLOT_RESERVATION',
      },
      async (client) => {
        const s = await client.query<SlotRow & { started: boolean }>(
          `SELECT ${SLOT_COLUMNS}, starts_at <= now() AS started FROM slots WHERE slot_id = $1 FOR UPDATE`,
          [dto.slotId],
        );
        if (s.rows.length === 0) {
          throw new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy slot.');
        }
        const slot = s.rows[0];
        if (!accessTo(principal, SCOPES.create, { patientId: dto.patientId, doctorId: slot.doctor_id, branchId: slot.branch_id })) {
          throw new ProblemException(
            HttpStatus.FORBIDDEN,
            'INSUFFICIENT_PERMISSION',
            'Không được giữ chỗ cho bệnh nhân hoặc chi nhánh ngoài phạm vi dữ liệu.',
          );
        }
        assertBookable(slot);
        await assertAdvanceWindow(client, await loadBookingPolicy(client), slot.starts_at, this.config.timezone, 'slotId');
        await client.query(`UPDATE slots SET reserved_count = reserved_count + 1, updated_at = now() WHERE slot_id = $1`, [
          dto.slotId,
        ]);
        const r = await client.query<ReservationRow>(
          `INSERT INTO reservations AS r (slot_id, patient_id, reserved_at, expires_at)
           VALUES ($1, $2, now(), now() + make_interval(secs => $3))
           RETURNING ${RESERVATION_COLUMNS}`,
          [dto.slotId, dto.patientId, this.config.reservation.holdTtlSeconds],
        );
        return { data: toReservation(r.rows[0]), resourceId: r.rows[0].reservation_id };
      },
    );
  }

  async get(principal: Principal, reservationId: string) {
    const r = await this.db.query<ScopedReservation>(
      `SELECT ${RESERVATION_COLUMNS}, s.branch_id, s.doctor_id, false AS expired
       FROM reservations r JOIN slots s USING (slot_id) WHERE r.reservation_id = $1`,
      [reservationId],
    );
    const row = r.rows[0];
    if (!row || !accessTo(principal, SCOPES.read, target(row))) throw notFound();
    return toReservation(row);
  }

  /** HELD → RELEASED. Releasing an already RELEASED reservation returns it unchanged. */
  async release(principal: Principal, reservationId: string, reason: string | undefined) {
    return this.db.withTransaction(async (client) => {
      const row = await this.lockInScope(client, principal, reservationId, SCOPES.update);
      if (row.reservation_status === 'RELEASED') return toReservation(row);
      if (row.reservation_status !== 'HELD') {
        throw conflict('INVALID_STATE_TRANSITION', `Không thể huỷ giữ chỗ đang ở trạng thái ${row.reservation_status}.`);
      }
      await client.query(`SELECT slot_id FROM slots WHERE slot_id = $1 FOR UPDATE`, [row.slot_id]);
      await client.query(`UPDATE slots SET reserved_count = reserved_count - 1, updated_at = now() WHERE slot_id = $1`, [
        row.slot_id,
      ]);
      const updated = await client.query<ReservationRow>(
        `UPDATE reservations r SET reservation_status = 'RELEASED', cancelled_at = now(), cancellation_reason = $2,
           updated_at = now()
         WHERE reservation_id = $1 RETURNING ${RESERVATION_COLUMNS}`,
        [reservationId, reason ?? null],
      );
      return toReservation(updated.rows[0]);
    });
  }

  /** HELD and not expired → CONVERTED + a CONFIRMED appointment, in one transaction. */
  async convert(principal: Principal, key: string | undefined, reservationId: string) {
    return this.idempotency.run(
      {
        principal,
        operation: 'convertSlotReservation',
        key,
        payload: { params: { reservationId } },
        successStatus: HttpStatus.CREATED,
        resourceType: 'APPOINTMENT',
      },
      async (client) => {
        const appointment = await this.convertInTransaction(client, principal, reservationId, {});
        return { data: toAppointment(appointment), resourceId: appointment.appointment_id };
      },
    );
  }

  /**
   * Converts a reservation inside the caller's transaction (also used by createAppointment with reservationId).
   * `expect` checks that the reservation belongs to the slot and patient of the request.
   */
  async convertInTransaction(
    client: PoolClient,
    principal: Principal,
    reservationId: string,
    opts: { expect?: { slotId: string; patientId: string }; note?: string | null; requestedSource?: string },
  ): Promise<AppointmentRow> {
    const row = await this.lockInScope(client, principal, reservationId, SCOPES.create);
    if (opts.expect && (row.slot_id !== opts.expect.slotId || row.patient_id !== opts.expect.patientId)) {
      throw validationProblem([{ field: 'reservationId', reason: 'reservation does not belong to this slotId and patientId' }]);
    }
    if (row.reservation_status !== 'HELD' || row.expired) {
      throw conflict('INVALID_STATE_TRANSITION', 'Reservation không còn hiệu lực (đã hết hạn, đã huỷ hoặc đã chuyển).');
    }
    const s = await client.query<SlotRow & { started: boolean }>(
      `SELECT ${SLOT_COLUMNS}, starts_at <= now() AS started FROM slots WHERE slot_id = $1 FOR UPDATE`,
      [row.slot_id],
    );
    const slot = s.rows[0];
    assertBookable(slot, true);
    const source = accessTo(principal, SCOPES.create, target(row)) === 'SELF' ? 'ONLINE' : 'RECEPTION';
    if (opts.requestedSource !== undefined && opts.requestedSource !== source) {
      throw validationProblem([{ field: 'source', reason: `source must be ${source} for this caller` }]);
    }
    const appointment = await bookSlot(client, {
      slot,
      patientId: row.patient_id,
      source,
      actorUserId: principal.userId,
      note: opts.note ?? null,
      fromReservation: true,
      timezone: this.config.timezone,
      outbox: this.outbox,
    });
    await client.query(
      `UPDATE reservations SET reservation_status = 'CONVERTED', appointment_id = $2, converted_at = now(),
         updated_at = now()
       WHERE reservation_id = $1`,
      [reservationId, appointment.appointment_id],
    );
    return appointment;
  }

  /** Locks the reservation (before its slot, the service-wide lock order). Out of scope looks like not found. */
  private async lockInScope(
    client: PoolClient,
    principal: Principal,
    reservationId: string,
    rule: ScopeRule,
  ): Promise<ScopedReservation> {
    const r = await client.query<ScopedReservation>(
      `SELECT ${RESERVATION_COLUMNS}, s.branch_id, s.doctor_id, r.expires_at <= now() AS expired
       FROM reservations r JOIN slots s USING (slot_id)
       WHERE r.reservation_id = $1 FOR UPDATE OF r`,
      [reservationId],
    );
    const row = r.rows[0];
    if (!row || !accessTo(principal, rule, target(row))) throw notFound();
    return row;
  }
}
