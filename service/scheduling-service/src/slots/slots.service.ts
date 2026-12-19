import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuditLogsService } from '../admin/audit-logs.service';
import { Principal } from '../common/auth.guard';
import { ProblemException } from '../common/problem-details';
import { pageMeta, resolvePage, validationProblem, WhereBuilder } from '../common/query';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { SLOT_COLUMNS, SlotRow, toSlot } from './slot.mapper';
import { AvailabilityQueryDto, ChangeSlotStatusDto, ListSlotsQueryDto, SlotStatus } from './slots.dto';

/** Allowed manual transitions. CANCELLED is final. */
const TRANSITIONS: Record<SlotStatus, SlotStatus[]> = {
  OPEN: ['CLOSED', 'CANCELLED'],
  CLOSED: ['OPEN', 'CANCELLED'],
  CANCELLED: [],
};

interface AvailabilityRow {
  date: string;
  branch_id: string;
  doctor_id: string;
  specialty_id: string | null;
  slots: { slotId: string; roomId: string | null; startsAt: string; endsAt: string; remainingCapacity: number }[];
}

function slotNotFound(): ProblemException {
  return new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', 'Không tìm thấy slot.');
}

@Injectable()
export class SlotsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditLogsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** OPEN future slots with free capacity, grouped by local date (config.timezone), branch, doctor, specialty. */
  async availability(q: AvailabilityQueryDto) {
    if (q.toDate < q.fromDate) throw validationProblem([{ field: 'toDate', reason: 'toDate must not be before fromDate' }]);
    const { page, size } = resolvePage(q, this.config.pagination);

    const where = new WhereBuilder([this.config.timezone, q.fromDate, q.toDate])
      .raw(`slot_status = 'OPEN'`)
      .raw('doctor_id IS NOT NULL')
      .raw('starts_at > now()')
      .raw('capacity - booked_count - reserved_count > 0')
      .raw('(starts_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date')
      .add('branch_id = ?', q.branchId)
      .add('doctor_id = ?', q.doctorId)
      .add('specialty_id = ?', q.specialtyId);
    const groups = `
      WITH s AS (
        SELECT slot_id, branch_id, doctor_id, specialty_id, room_id, starts_at, ends_at,
               capacity - booked_count - reserved_count AS remaining,
               (starts_at AT TIME ZONE $1)::date AS local_date
        FROM slots ${where.clause}
      )
      SELECT local_date, branch_id, doctor_id, specialty_id,
             json_agg(json_build_object('slotId', slot_id, 'roomId', room_id, 'startsAt', starts_at,
                                        'endsAt', ends_at, 'remainingCapacity', remaining)
                      ORDER BY starts_at, slot_id) AS slots
      FROM s GROUP BY local_date, branch_id, doctor_id, specialty_id`;

    const total = await this.db.query<{ total: string }>(`SELECT count(*) AS total FROM (${groups}) g`, where.params);
    const direction = q.sort === 'date,desc' ? 'DESC' : 'ASC';
    const countParams = where.params.length;
    const rows = await this.db.query<AvailabilityRow>(
      `SELECT to_char(local_date, 'YYYY-MM-DD') AS date, branch_id, doctor_id, specialty_id, slots
       FROM (${groups}) g
       ORDER BY local_date ${direction}, doctor_id, branch_id, specialty_id NULLS FIRST
       LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    where.params.length = countParams;

    return {
      data: rows.rows.map((g) => ({
        date: g.date,
        branchId: g.branch_id,
        doctorId: g.doctor_id,
        specialtyId: g.specialty_id,
        slots: g.slots.map((s) => ({
          slotId: s.slotId,
          roomId: s.roomId,
          startsAt: new Date(s.startsAt).toISOString(),
          endsAt: new Date(s.endsAt).toISOString(),
          remainingCapacity: s.remainingCapacity,
        })),
      })),
      meta: pageMeta(page, size, Number(total.rows[0].total)),
    };
  }

  async list(q: ListSlotsQueryDto) {
    if (q.from && q.to && Date.parse(q.from) > Date.parse(q.to)) {
      throw validationProblem([{ field: 'from', reason: 'from must not be after to' }]);
    }
    const { page, size } = resolvePage(q, this.config.pagination);
    const where = new WhereBuilder()
      .add('branch_id = ?', q.branchId)
      .add('doctor_id = ?', q.doctorId)
      .add('specialty_id = ?', q.specialtyId)
      .add('room_id = ?', q.roomId)
      .add('slot_status = ?', q.status)
      .add('starts_at >= ?', q.from)
      .add('starts_at <= ?', q.to);
    const total = await this.db.query<{ total: string }>(`SELECT count(*) AS total FROM slots ${where.clause}`, where.params);
    const direction = q.sort === 'startsAt,desc' ? 'DESC' : 'ASC';
    const rows = await this.db.query<SlotRow>(
      `SELECT ${SLOT_COLUMNS} FROM slots ${where.clause}
       ORDER BY starts_at ${direction}, slot_id ${direction}
       LIMIT ${where.next(size)} OFFSET ${where.next(page * size)}`,
      where.params,
    );
    return { data: rows.rows.map(toSlot), meta: pageMeta(page, size, Number(total.rows[0].total)) };
  }

  async get(slotId: string) {
    const r = await this.db.query<SlotRow>(`SELECT ${SLOT_COLUMNS} FROM slots WHERE slot_id = $1`, [slotId]);
    if (r.rows.length === 0) throw slotNotFound();
    return toSlot(r.rows[0]);
  }

  /**
   * Close, reopen or cancel a slot. Slots with active appointments cannot be closed or cancelled.
   * Cancelling releases HELD reservations. Lock order: reservations, then the slot.
   */
  async changeStatus(actor: Principal, slotId: string, dto: ChangeSlotStatusDto) {
    return this.db.withTransaction(async (client) => {
      if (dto.status === 'CANCELLED') {
        await client.query(`SELECT reservation_id FROM reservations WHERE slot_id = $1 AND reservation_status = 'HELD' FOR UPDATE`, [
          slotId,
        ]);
      }
      const current = await client.query<SlotRow>(`SELECT ${SLOT_COLUMNS} FROM slots WHERE slot_id = $1 FOR UPDATE`, [slotId]);
      if (current.rows.length === 0) throw slotNotFound();
      const slot = current.rows[0];

      if (!TRANSITIONS[slot.slot_status].includes(dto.status)) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'INVALID_STATE_TRANSITION',
          `Không thể chuyển slot từ ${slot.slot_status} sang ${dto.status}.`,
        );
      }
      if (dto.status !== 'OPEN' && slot.booked_count > 0) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'INVALID_STATE_TRANSITION',
          'Slot còn lịch hẹn đang hiệu lực; xử lý lịch hẹn trước khi đóng hoặc huỷ slot.',
        );
      }

      let released = 0;
      if (dto.status === 'CANCELLED') {
        const r = await client.query(
          `UPDATE reservations SET reservation_status = 'RELEASED', cancelled_at = now(),
             cancellation_reason = 'SLOT_CANCELLED', updated_at = now()
           WHERE slot_id = $1 AND reservation_status = 'HELD'`,
          [slotId],
        );
        released = r.rowCount ?? 0;
      }
      const updated = await client.query<SlotRow>(
        `UPDATE slots SET slot_status = $2::slot_status,
           reserved_count = CASE WHEN $2::slot_status = 'CANCELLED' THEN 0 ELSE reserved_count END,
           updated_at = now()
         WHERE slot_id = $1 RETURNING ${SLOT_COLUMNS}`,
        [slotId, dto.status],
      );

      await this.audit.record(client, {
        actorUserId: actor.userId,
        action: 'SLOT_STATUS_CHANGED',
        resourceType: 'SLOT',
        resourceId: slotId,
        branchId: slot.branch_id,
        detail: { from: slot.slot_status, to: dto.status, reason: dto.reason ?? null, releasedReservations: released },
      });
      return toSlot(updated.rows[0]);
    });
  }
}
