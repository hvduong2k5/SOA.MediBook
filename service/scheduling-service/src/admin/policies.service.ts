import { HttpStatus, Injectable } from '@nestjs/common';
import { Principal } from '../common/auth.guard';
import { ProblemException } from '../common/problem-details';
import { DatabaseService } from '../db/database.service';
import { UpdateBookingPolicyDto, UpdateQueuePolicyDto } from './admin.dto';
import { AuditLogsService } from './audit-logs.service';

/** The single GLOBAL policy row of each table, created by seeds/scheduling_seed.sql. */
const POLICY_NAME = 'DEFAULT';

const BOOKING_COLUMNS = `policy_id, policy_name, policy_type, max_advance_booking_days, max_advance_checkin_days,
  min_advance_booking_days, cancellation_window_minutes, no_show_threshold_minutes, allow_online_cancellation,
  allow_online_reschedule, default_slot_duration_minutes, default_slot_capacity, created_at, updated_at`;

const QUEUE_COLUMNS = `policy_id, on_time_priority_score, late_priority_score, walk_in_priority_score,
  grace_period_minutes, average_consultation_minutes, updated_at`;

interface BookingRow {
  policy_id: string;
  policy_name: string;
  policy_type: string;
  max_advance_booking_days: number;
  max_advance_checkin_days: number;
  min_advance_booking_days: number;
  cancellation_window_minutes: number;
  no_show_threshold_minutes: number;
  allow_online_cancellation: boolean;
  allow_online_reschedule: boolean;
  default_slot_duration_minutes: number;
  default_slot_capacity: number;
  created_at: Date;
  updated_at: Date;
}

interface QueueRow {
  policy_id: string;
  on_time_priority_score: number;
  late_priority_score: number;
  walk_in_priority_score: number;
  grace_period_minutes: number;
  average_consultation_minutes: number;
  updated_at: Date;
}

function bookingValues(r: BookingRow): UpdateBookingPolicyDto {
  return {
    maxAdvanceBookingDays: r.max_advance_booking_days,
    maxAdvanceCheckinDays: r.max_advance_checkin_days,
    minAdvanceBookingDays: r.min_advance_booking_days,
    cancellationWindowMinutes: r.cancellation_window_minutes,
    noShowThresholdMinutes: r.no_show_threshold_minutes,
    allowOnlineCancellation: r.allow_online_cancellation,
    allowOnlineReschedule: r.allow_online_reschedule,
    defaultSlotDurationMinutes: r.default_slot_duration_minutes,
    defaultSlotCapacity: r.default_slot_capacity,
  };
}

/** BookingPolicy (contract). */
function toBookingPolicy(r: BookingRow) {
  return {
    policyId: r.policy_id,
    policyName: r.policy_name,
    policyType: r.policy_type,
    ...bookingValues(r),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

function queueValues(r: QueueRow): UpdateQueuePolicyDto {
  return {
    onTimePriorityScore: r.on_time_priority_score,
    latePriorityScore: r.late_priority_score,
    walkInPriorityScore: r.walk_in_priority_score,
    gracePeriodMinutes: r.grace_period_minutes,
    averageConsultationMinutes: r.average_consultation_minutes,
  };
}

/** QueuePolicy (contract). */
function toQueuePolicy(r: QueueRow) {
  return { policyId: r.policy_id, ...queueValues(r), updatedAt: r.updated_at.toISOString() };
}

function policyNotFound(kind: string): ProblemException {
  return new ProblemException(HttpStatus.NOT_FOUND, 'RESOURCE_NOT_FOUND', `Chưa cấu hình ${kind} policy DEFAULT.`);
}

/**
 * Booking and queue policy (GLOBAL). An update only changes the policy row: appointments and queue tickets
 * keep the values captured when they were created, so a change applies to new transactions only.
 */
@Injectable()
export class PoliciesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditLogsService,
  ) {}

  async getBookingPolicy() {
    const r = await this.db.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} FROM booking_policies WHERE policy_name = $1`, [
      POLICY_NAME,
    ]);
    if (r.rows.length === 0) throw policyNotFound('booking');
    return toBookingPolicy(r.rows[0]);
  }

  async updateBookingPolicy(actor: Principal, dto: UpdateBookingPolicyDto) {
    return this.db.withTransaction(async (client) => {
      const current = await client.query<BookingRow>(
        `SELECT ${BOOKING_COLUMNS} FROM booking_policies WHERE policy_name = $1 FOR UPDATE`,
        [POLICY_NAME],
      );
      if (current.rows.length === 0) throw policyNotFound('booking');

      const updated = await client.query<BookingRow>(
        `UPDATE booking_policies SET
           max_advance_booking_days = $2, max_advance_checkin_days = $3, min_advance_booking_days = $4,
           cancellation_window_minutes = $5, no_show_threshold_minutes = $6, allow_online_cancellation = $7,
           allow_online_reschedule = $8, default_slot_duration_minutes = $9, default_slot_capacity = $10,
           updated_at = now()
         WHERE policy_id = $1
         RETURNING ${BOOKING_COLUMNS}`,
        [
          current.rows[0].policy_id,
          dto.maxAdvanceBookingDays,
          dto.maxAdvanceCheckinDays,
          dto.minAdvanceBookingDays,
          dto.cancellationWindowMinutes,
          dto.noShowThresholdMinutes,
          dto.allowOnlineCancellation,
          dto.allowOnlineReschedule,
          dto.defaultSlotDurationMinutes,
          dto.defaultSlotCapacity,
        ],
      );

      await this.audit.record(client, {
        actorUserId: actor.userId,
        action: 'BOOKING_POLICY_UPDATED',
        resourceType: 'BOOKING_POLICY',
        resourceId: updated.rows[0].policy_id,
        detail: { before: bookingValues(current.rows[0]), after: bookingValues(updated.rows[0]) },
      });
      return toBookingPolicy(updated.rows[0]);
    });
  }

  async getQueuePolicy() {
    const r = await this.db.query<QueueRow>(`SELECT ${QUEUE_COLUMNS} FROM queue_policies WHERE policy_name = $1`, [
      POLICY_NAME,
    ]);
    if (r.rows.length === 0) throw policyNotFound('queue');
    return toQueuePolicy(r.rows[0]);
  }

  async updateQueuePolicy(actor: Principal, dto: UpdateQueuePolicyDto) {
    return this.db.withTransaction(async (client) => {
      const current = await client.query<QueueRow>(
        `SELECT ${QUEUE_COLUMNS} FROM queue_policies WHERE policy_name = $1 FOR UPDATE`,
        [POLICY_NAME],
      );
      if (current.rows.length === 0) throw policyNotFound('queue');

      const updated = await client.query<QueueRow>(
        `UPDATE queue_policies SET
           on_time_priority_score = $2, late_priority_score = $3, walk_in_priority_score = $4,
           grace_period_minutes = $5, average_consultation_minutes = $6, updated_at = now()
         WHERE policy_id = $1
         RETURNING ${QUEUE_COLUMNS}`,
        [
          current.rows[0].policy_id,
          dto.onTimePriorityScore,
          dto.latePriorityScore,
          dto.walkInPriorityScore,
          dto.gracePeriodMinutes,
          dto.averageConsultationMinutes,
        ],
      );

      await this.audit.record(client, {
        actorUserId: actor.userId,
        action: 'QUEUE_POLICY_UPDATED',
        resourceType: 'QUEUE_POLICY',
        resourceId: updated.rows[0].policy_id,
        detail: { before: queueValues(current.rows[0]), after: queueValues(updated.rows[0]) },
      });
      return toQueuePolicy(updated.rows[0]);
    });
  }
}
