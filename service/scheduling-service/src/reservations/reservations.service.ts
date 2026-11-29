import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { APPOINTMENT_COLUMNS, AppointmentRow, toAppointment } from '../appointments/appointment.mapper';
import { Principal } from '../common/auth.guard';
import { IdempotencyService } from '../common/idempotency.service';
import { ProblemException } from '../common/problem-details';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { SLOT_COLUMNS, SlotRow } from '../slots/slot.mapper';
import { RESERVATION_COLUMNS, ReservationRow, toReservation } from './reservation.mapper';
import { CreateSlotReservationDto } from './reservations.dto';

/**
 * How the caller reaches a patient/slot:
 * SELF   — `selfPermission` and the patientId claim matches (Patient, booking source ONLINE);
 * BRANCH — `branchPermissions` and the slot's branch is in the branchIds claim (Receptionist, source RECEPTION).
 */
type Access = 'SELF' | 'BRANCH';

function accessOf(
  p: Principal,
  selfPermission: string,
  branchPermissions: string[],
  patientId: string,
  branchId: string,
): Access | null {
  if (p.permissions.includes(selfPermission) && p.patientId !== undefined && p.patientId === patientId) return 'SELF';
  if (branchPermissions.some((perm) => p.permissions.includes(perm)) && p.branchIds.includes(branchId)) return 'BRANCH';
  return null;
}

const notFound = () => new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy reservation.');
const conflict = (code: string, detail: string) => new ProblemException(HttpStatus.CONFLICT, code, detail);

const CREATE = { self: 'appointment.create.self', branch: ['appointment.create.on_behalf'] };
const READ = { self: 'appointment.read.self', branch: ['appointment.read.all', 'appointment.read.assigned'] };
const UPDATE = { self: 'appointment.update.self', branch: ['appointment.manage'] };

interface LockedReservation extends ReservationRow {
  branch_id: string;
  expired: boolean;
}

@Injectable()
export class ReservationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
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
        if (!accessOf(principal, CREATE.self, CREATE.branch, dto.patientId, slot.branch_id)) {
          throw new ProblemException(
            HttpStatus.FORBIDDEN,
            'INSUFFICIENT_PERMISSION',
            'Không được giữ chỗ cho bệnh nhân hoặc chi nhánh ngoài phạm vi dữ liệu.',
          );
        }
        if (slot.slot_status !== 'OPEN' || slot.started || slot.doctor_id === null) {
          throw conflict('SLOT_NOT_AVAILABLE', 'Slot không mở để đặt.');
        }
        if (slot.booked_count + slot.reserved_count >= slot.capacity) {
          throw conflict('SLOT_ALREADY_BOOKED', 'Slot đã hết chỗ.');
        }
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
    const r = await this.db.query<ReservationRow & { branch_id: string }>(
      `SELECT ${RESERVATION_COLUMNS}, s.branch_id FROM reservations r JOIN slots s USING (slot_id)
       WHERE r.reservation_id = $1`,
      [reservationId],
    );
    const row = r.rows[0];
    if (!row || !accessOf(principal, READ.self, READ.branch, row.patient_id, row.branch_id)) throw notFound();
    return toReservation(row);
  }

  /** HELD → RELEASED. Releasing an already RELEASED reservation returns it unchanged. */
  async release(principal: Principal, reservationId: string, reason: string | undefined) {
    return this.db.withTransaction(async (client) => {
      const row = await this.lockInScope(client, principal, reservationId, UPDATE);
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

  /** HELD and not expired → CONVERTED + a CONFIRMED appointment, in one transaction (F039 confirm is out of scope). */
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
        const row = await this.lockInScope(client, principal, reservationId, CREATE);
        if (row.reservation_status !== 'HELD' || row.expired) {
          throw conflict('INVALID_STATE_TRANSITION', 'Reservation không còn hiệu lực (đã hết hạn, đã huỷ hoặc đã chuyển).');
        }
        const s = await client.query<SlotRow>(`SELECT ${SLOT_COLUMNS} FROM slots WHERE slot_id = $1 FOR UPDATE`, [row.slot_id]);
        const slot = s.rows[0];
        if (slot.slot_status !== 'OPEN' || slot.doctor_id === null) {
          throw conflict('SLOT_NOT_AVAILABLE', 'Slot không còn mở để đặt.');
        }
        const access = accessOf(principal, CREATE.self, CREATE.branch, row.patient_id, row.branch_id);

        await client.query(
          `UPDATE slots SET reserved_count = reserved_count - 1, booked_count = booked_count + 1, updated_at = now()
           WHERE slot_id = $1`,
          [slot.slot_id],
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
              row.patient_id,
              slot.doctor_id,
              slot.branch_id,
              slot.room_id,
              slot.specialty_id,
              slot.slot_id,
              slot.starts_at,
              access === 'SELF' ? 'ONLINE' : 'RECEPTION',
              principal.userId,
              this.config.timezone,
            ],
          );
          appointment = a.rows[0];
        } catch (err) {
          if ((err as { constraint?: string }).constraint === 'ux_appointments_active_patient_slot') {
            throw conflict('SLOT_NOT_AVAILABLE', 'Bệnh nhân đã có lịch hẹn hiệu lực trên slot này.');
          }
          throw err;
        }
        await client.query(
          `UPDATE reservations SET reservation_status = 'CONVERTED', appointment_id = $2, converted_at = now(),
             updated_at = now()
           WHERE reservation_id = $1`,
          [reservationId, appointment.appointment_id],
        );
        await client.query(
          `INSERT INTO appointment_status_history (appointment_id, action_code, from_status, to_status, actor_user_id)
           VALUES ($1, 'CREATED', NULL, 'CONFIRMED', $2)`,
          [appointment.appointment_id, principal.userId],
        );
        return { data: toAppointment(appointment), resourceId: appointment.appointment_id };
      },
    );
  }

  /** Locks the reservation (before its slot, the service-wide lock order). Out of scope looks like not found. */
  private async lockInScope(
    client: PoolClient,
    principal: Principal,
    reservationId: string,
    perms: { self: string; branch: string[] },
  ): Promise<LockedReservation> {
    const r = await client.query<LockedReservation>(
      `SELECT ${RESERVATION_COLUMNS}, s.branch_id, r.expires_at <= now() AS expired
       FROM reservations r JOIN slots s USING (slot_id)
       WHERE r.reservation_id = $1 FOR UPDATE OF r`,
      [reservationId],
    );
    const row = r.rows[0];
    if (!row || !accessOf(principal, perms.self, perms.branch, row.patient_id, row.branch_id)) throw notFound();
    return row;
  }
}
