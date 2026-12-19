import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PoolClient } from 'pg';
import { AuditLogsService } from '../admin/audit-logs.service';
import { Principal } from '../common/auth.guard';
import { validationProblem } from '../common/query';
import { runWithCorrelation } from '../common/request-context';
import { APP_CONFIG, AppConfig } from '../config';
import { DatabaseService } from '../db/database.service';
import { ChangeType, ScheduleChangedEvent } from './schedule-event';

export const SCHEDULE_CONSUMER_NAME = 'scheduling.doctor-schedule-changed';

export interface SyncCounts {
  generated: number;
  cancelled: number;
  releasedReservations: number;
  affectedAppointments: number;
}

export interface SyncResult extends SyncCounts {
  outcome: 'PROCESSED' | 'DUPLICATE' | 'STALE';
}

export interface SyncSlotsInput {
  fromDate: string;
  toDate: string;
  branchId?: string;
  doctorId?: string;
  doctorScheduleId?: string;
}

interface ScheduleRow {
  schedule_id: string;
  doctor_id: string;
  branch_id: string;
  specialty_id: string | null;
  room_id: string | null;
  shift_id: string | null;
  starts_at: Date;
  ends_at: Date;
  status: 'PUBLISHED' | 'CANCELLED';
}

const NONE: SyncCounts = { generated: 0, cancelled: 0, releasedReservations: 0, affectedAppointments: 0 };

const add = (a: SyncCounts, b: SyncCounts): SyncCounts => ({
  generated: a.generated + b.generated,
  cancelled: a.cancelled + b.cancelled,
  releasedReservations: a.releasedReservations + b.releasedReservations,
  affectedAppointments: a.affectedAppointments + b.affectedAppointments,
});

/**
 * Keeps slots in line with Provider schedules (demo-scope rule 5, event-matrix §9.2). A published schedule gets
 * future slots of the BookingPolicy default duration and capacity. Closing a schedule (or the part outside an updated
 * window) cancels its future OPEN slots and releases HELD reservations; PENDING/CONFIRMED appointments on those slots
 * are NOT cancelled but listed in schedule_affected_appointments for the branch desk.
 */
@Injectable()
export class ScheduleSyncService {
  private readonly logger = new Logger(ScheduleSyncService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditLogsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * One DoctorScheduleChanged event in one transaction: inbox row first (a redelivery is DUPLICATE), then the
   * version check against the local copy (an older or equal scheduleVersion is STALE), then the slot changes.
   */
  async handle(e: ScheduleChangedEvent): Promise<SyncResult> {
    return runWithCorrelation(e.correlationId ?? e.eventId, () =>
      this.db.withTransaction(async (client) => {
        const inbox = await client.query(
          `INSERT INTO inbox_messages (event_id, consumer_name, event_type) VALUES ($1, $2, $3)
           ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
          [e.eventId, SCHEDULE_CONSUMER_NAME, e.eventType],
        );
        if (inbox.rowCount === 0) return { outcome: 'DUPLICATE', ...NONE };

        const d = e.data;
        await lockDoctor(client, d.doctorId);
        const stored = await client.query<{ schedule_version: string }>(
          `SELECT schedule_version FROM provider_schedules WHERE schedule_id = $1`,
          [d.scheduleId],
        );
        const storedVersion = stored.rows[0] ? Number(stored.rows[0].schedule_version) : 0;
        if (d.scheduleVersion <= storedVersion) {
          const note = `scheduleVersion ${d.scheduleVersion} is not newer than stored version ${storedVersion}`;
          await client.query(`UPDATE inbox_messages SET processing_status = 'STALE', error_message = $2 WHERE event_id = $1`, [
            e.eventId,
            note,
          ]);
          this.logger.warn(`skipped stale schedule event ${e.eventId}: ${note}`);
          return { outcome: 'STALE', ...NONE };
        }

        const published = d.changeType === 'PUBLISHED' || d.changeType === 'UPDATED';
        const r = await client.query<ScheduleRow>(
          `INSERT INTO provider_schedules (schedule_id, doctor_id, branch_id, specialty_id, room_id, shift_id, starts_at, ends_at,
             status, schedule_version, last_event_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (schedule_id) DO UPDATE SET doctor_id = EXCLUDED.doctor_id, branch_id = EXCLUDED.branch_id,
             specialty_id = EXCLUDED.specialty_id, room_id = EXCLUDED.room_id, shift_id = EXCLUDED.shift_id,
             starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, status = EXCLUDED.status,
             schedule_version = EXCLUDED.schedule_version, last_event_id = EXCLUDED.last_event_id, updated_at = now()
           RETURNING schedule_id, doctor_id, branch_id, specialty_id, room_id, shift_id, starts_at, ends_at, status`,
          [
            d.scheduleId,
            d.doctorId,
            d.branchId,
            d.specialtyId,
            d.roomId,
            d.shiftId,
            d.startsAt,
            d.endsAt,
            published ? 'PUBLISHED' : 'CANCELLED',
            d.scheduleVersion,
            e.eventId,
          ],
        );
        const counts = await this.apply(client, r.rows[0], d.changeType, null);
        return { outcome: 'PROCESSED', ...counts };
      }),
    );
  }

  /**
   * syncSlotsFromProviderSchedule: re-applies every stored schedule overlapping the local date range (filters
   * optional). Provider has no schedule read API, so the source is the copy built from schedule events.
   */
  async syncRange(principal: Principal, input: SyncSlotsInput) {
    if (input.toDate < input.fromDate) {
      throw validationProblem([{ field: 'toDate', reason: 'toDate must not be before fromDate' }]);
    }
    const syncRequestId = randomUUID();
    const acceptedAt = new Date();
    const tz = this.config.timezone;
    const ids = await this.db.query<{ schedule_id: string }>(
      `SELECT schedule_id FROM provider_schedules
       WHERE (starts_at AT TIME ZONE $1)::date <= $3::date AND (ends_at AT TIME ZONE $1)::date >= $2::date
         AND ($4::uuid IS NULL OR branch_id = $4::uuid) AND ($5::uuid IS NULL OR doctor_id = $5::uuid)
         AND ($6::uuid IS NULL OR schedule_id = $6::uuid)
       ORDER BY schedule_id`,
      [tz, input.fromDate, input.toDate, input.branchId ?? null, input.doctorId ?? null, input.doctorScheduleId ?? null],
    );
    let total = NONE;
    for (const { schedule_id } of ids.rows) {
      const counts = await this.db.withTransaction(async (client) => {
        await lockSchedule(client, schedule_id);
        const s = await client.query<ScheduleRow>(
          `SELECT schedule_id, doctor_id, branch_id, specialty_id, room_id, shift_id, starts_at, ends_at, status
           FROM provider_schedules WHERE schedule_id = $1`,
          [schedule_id],
        );
        const row = s.rows[0];
        return this.apply(client, row, row.status === 'PUBLISHED' ? 'PUBLISHED' : 'CANCELLED', principal.userId);
      });
      total = add(total, counts);
    }
    await this.db.withTransaction((client) =>
      this.audit.record(client, {
        actorUserId: principal.userId,
        action: 'SLOTS_SYNCED_FROM_PROVIDER_SCHEDULE',
        resourceType: 'SLOT_SYNC',
        resourceId: syncRequestId,
        branchId: input.branchId ?? null,
        detail: { ...input, schedules: ids.rows.length, ...total },
      }),
    );
    return { syncRequestId, fromDate: input.fromDate, toDate: input.toDate, acceptedAt: acceptedAt.toISOString() };
  }

  /** PUBLISHED/UPDATED: close slots outside the window, then fill it. CANCELLED/LEAVE_APPROVED: close everything. */
  private async apply(
    client: PoolClient,
    s: ScheduleRow,
    changeType: ChangeType,
    actorUserId: string | null,
  ): Promise<SyncCounts> {
    if (s.status === 'CANCELLED') return this.closeSlots(client, s, changeType, false, actorUserId);
    const closed = await this.closeSlots(client, s, changeType, true, actorUserId);
    await client.query(
      `UPDATE slots SET room_id = $2, specialty_id = $3, updated_at = now()
       WHERE provider_schedule_id = $1 AND slot_status = 'OPEN' AND starts_at > now()
         AND (room_id IS DISTINCT FROM $2 OR specialty_id IS DISTINCT FROM $3)`,
      [s.schedule_id, s.room_id, s.specialty_id],
    );
    return { ...closed, generated: await this.generateSlots(client, s) };
  }

  /**
   * Future slots on the policy grid inside the window. A free slot at the same doctor and start that an earlier
   * schedule cancelled is reopened for this one (partial leave replacement); any other existing slot is left as is.
   * Slots that exist only because they were seeded or created outside Provider (provider_schedule_id NULL) are
   * adopted by this schedule so a later leave/cancel closes them too: ownership only, never time, status or bookings.
   */
  private async generateSlots(client: PoolClient, s: ScheduleRow): Promise<number> {
    const p = await client.query<{ default_slot_duration_minutes: number; default_slot_capacity: number }>(
      `SELECT default_slot_duration_minutes, default_slot_capacity FROM booking_policies WHERE policy_name = 'DEFAULT'`,
    );
    if (p.rows.length === 0) throw new Error('Booking policy "DEFAULT" is missing: run seeds/scheduling_seed.sql.');
    const { default_slot_duration_minutes: minutes, default_slot_capacity: capacity } = p.rows[0];
    const r = await client.query(
      `INSERT INTO slots (branch_id, doctor_id, specialty_id, room_id, shift_id, provider_schedule_id, starts_at, ends_at, capacity)
       SELECT $1, $2, $3, $4, $5, $6, g, g + make_interval(mins => $9), $10
       FROM generate_series($7::timestamptz, $8::timestamptz - make_interval(mins => $9), make_interval(mins => $9)) g
       WHERE g > now()
       ON CONFLICT (doctor_id, starts_at) DO UPDATE SET slot_status = 'OPEN', branch_id = EXCLUDED.branch_id,
         specialty_id = EXCLUDED.specialty_id, room_id = EXCLUDED.room_id, shift_id = EXCLUDED.shift_id,
         provider_schedule_id = EXCLUDED.provider_schedule_id, ends_at = EXCLUDED.ends_at, capacity = EXCLUDED.capacity,
         updated_at = now()
       WHERE slots.slot_status = 'CANCELLED' AND slots.provider_schedule_id IS NOT NULL
         AND slots.booked_count = 0 AND slots.reserved_count = 0
       RETURNING slot_id`,
      [s.branch_id, s.doctor_id, s.specialty_id, s.room_id, s.shift_id, s.schedule_id, s.starts_at, s.ends_at, minutes, capacity],
    );
    await client.query(
      `UPDATE slots SET provider_schedule_id = $1, updated_at = now()
       WHERE provider_schedule_id IS NULL AND doctor_id = $2 AND starts_at >= $3 AND starts_at < $4`,
      [s.schedule_id, s.doctor_id, s.starts_at, s.ends_at],
    );
    return r.rowCount ?? 0;
  }

  /**
   * Cancels the schedule's future OPEN slots (only those outside its window when `outsideWindowOnly`). A full
   * close also cancels unclaimed slots of the same doctor inside the window (seeded or created outside Provider,
   * provider_schedule_id NULL), unless a replacement PUBLISHED schedule covers them. Lock order as in
   * SlotsService.changeStatus: HELD reservations, then slots.
   */
  private async closeSlots(
    client: PoolClient,
    s: ScheduleRow,
    changeType: ChangeType,
    outsideWindowOnly: boolean,
    actorUserId: string | null,
  ): Promise<SyncCounts> {
    if (!outsideWindowOnly) {
      // Outbox rows of one decision share created_at, so a replacement schedule can be delivered before the
      // cancellation of the schedule it replaces. Its slots stay open, owned by the replacement, instead of
      // being closed by the old schedule.
      await client.query(
        `UPDATE slots sl SET provider_schedule_id = ps.schedule_id, room_id = ps.room_id,
           specialty_id = ps.specialty_id, updated_at = now()
         FROM provider_schedules ps
         WHERE sl.provider_schedule_id = $1 AND sl.slot_status = 'OPEN' AND sl.starts_at > now()
           AND ps.status = 'PUBLISHED' AND ps.schedule_id <> $1 AND ps.doctor_id = sl.doctor_id
           AND ps.starts_at <= sl.starts_at AND ps.ends_at >= sl.ends_at`,
        [s.schedule_id],
      );
    }
    const target = `sl.slot_status = 'OPEN' AND sl.starts_at > now()
      AND ((sl.provider_schedule_id = $1
            AND (NOT $2::boolean OR sl.starts_at < $3::timestamptz OR sl.ends_at > $4::timestamptz))
        OR (NOT $2::boolean AND sl.provider_schedule_id IS NULL
            AND sl.doctor_id = $5::uuid AND sl.starts_at < $4::timestamptz AND sl.ends_at > $3::timestamptz
            AND NOT EXISTS (SELECT 1 FROM provider_schedules ps
                            WHERE ps.status = 'PUBLISHED' AND ps.schedule_id <> $1 AND ps.doctor_id = sl.doctor_id
                              AND ps.starts_at <= sl.starts_at AND ps.ends_at >= sl.ends_at)))`;
    const params = [s.schedule_id, outsideWindowOnly, s.starts_at, s.ends_at, s.doctor_id];
    await client.query(
      `SELECT r.reservation_id FROM reservations r JOIN slots sl ON sl.slot_id = r.slot_id
       WHERE r.reservation_status = 'HELD' AND ${target} ORDER BY r.reservation_id FOR UPDATE OF r`,
      params,
    );
    const locked = await client.query<{ slot_id: string }>(
      `SELECT sl.slot_id FROM slots sl WHERE ${target} ORDER BY sl.slot_id FOR UPDATE`,
      params,
    );
    const slotIds = locked.rows.map((r) => r.slot_id);
    if (slotIds.length === 0) return NONE;

    const released = await client.query(
      `UPDATE reservations SET reservation_status = 'RELEASED', cancelled_at = now(), cancellation_reason = 'SCHEDULE_CANCELLED',
         updated_at = now()
       WHERE slot_id = ANY($1::uuid[]) AND reservation_status = 'HELD'`,
      [slotIds],
    );
    await client.query(
      `UPDATE slots SET slot_status = 'CANCELLED', reserved_count = 0,
         provider_schedule_id = COALESCE(provider_schedule_id, $2), updated_at = now()
       WHERE slot_id = ANY($1::uuid[])`,
      [slotIds, s.schedule_id],
    );
    // A row resolved earlier is reopened: the appointment was moved to another slot of this schedule, now closed too.
    const affected = await client.query(
      `INSERT INTO schedule_affected_appointments (appointment_id, schedule_id, branch_id, doctor_id, change_type)
       SELECT appointment_id, $2, branch_id, doctor_id, $3 FROM appointments
       WHERE slot_id = ANY($1::uuid[]) AND status IN ('PENDING', 'CONFIRMED') AND queue_ticket_id IS NULL
       ON CONFLICT (appointment_id, schedule_id) DO UPDATE
         SET resolved_at = NULL, detected_at = now(), change_type = EXCLUDED.change_type
         WHERE schedule_affected_appointments.resolved_at IS NOT NULL`,
      [slotIds, s.schedule_id, changeType],
    );
    const counts: SyncCounts = {
      generated: 0,
      cancelled: slotIds.length,
      releasedReservations: released.rowCount ?? 0,
      affectedAppointments: affected.rowCount ?? 0,
    };
    await this.audit.record(client, {
      actorUserId,
      action: 'SLOTS_CANCELLED_BY_SCHEDULE',
      resourceType: 'PROVIDER_SCHEDULE',
      resourceId: s.schedule_id,
      branchId: s.branch_id,
      detail: { changeType, doctorId: s.doctor_id, ...counts },
    });
    return counts;
  }
}

/** Serialises work on one Provider schedule (consumer and REST sync); the copy row may not exist yet. */
async function lockSchedule(client: PoolClient, scheduleId: string): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('provider-schedule:' || $1::text))`, [scheduleId]);
}

/**
 * Serialises every schedule event of one doctor: a leave approval and the replacement schedules it creates form
 * one chain whose events may arrive in any order and are handled concurrently (consumer prefetch > 1).
 */
async function lockDoctor(client: PoolClient, doctorId: string): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('provider-doctor:' || $1::text))`, [doctorId]);
}
