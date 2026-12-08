import { HttpStatus } from '@nestjs/common';
import { PoolClient } from 'pg';
import { ProblemException } from '../common/problem-details';

export interface BookingRules {
  minAdvanceBookingDays: number;
  maxAdvanceBookingDays: number;
  cancellationWindowMinutes: number;
  allowOnlineCancellation: boolean;
  allowOnlineReschedule: boolean;
}

/** The DEFAULT booking policy (seeded, edited through PUT /admin/booking-policy). */
export async function loadBookingPolicy(client: PoolClient): Promise<BookingRules> {
  const r = await client.query<{
    min_advance_booking_days: number;
    max_advance_booking_days: number;
    cancellation_window_minutes: number;
    allow_online_cancellation: boolean;
    allow_online_reschedule: boolean;
  }>(
    `SELECT min_advance_booking_days, max_advance_booking_days, cancellation_window_minutes,
            allow_online_cancellation, allow_online_reschedule
     FROM booking_policies WHERE policy_name = 'DEFAULT'`,
  );
  if (r.rows.length === 0) {
    throw new Error('Booking policy "DEFAULT" is missing: run seeds/scheduling_seed.sql.');
  }
  const p = r.rows[0];
  return {
    minAdvanceBookingDays: p.min_advance_booking_days,
    maxAdvanceBookingDays: p.max_advance_booking_days,
    cancellationWindowMinutes: p.cancellation_window_minutes,
    allowOnlineCancellation: p.allow_online_cancellation,
    allowOnlineReschedule: p.allow_online_reschedule,
  };
}

/** Days from today to the visit, both as local dates in `timezone`, must lie in [min, max] advance days. */
export async function assertAdvanceWindow(
  client: PoolClient,
  rules: BookingRules,
  startsAt: Date,
  timezone: string,
  field: string,
): Promise<void> {
  const r = await client.query<{ days: number }>(
    `SELECT ($1::timestamptz AT TIME ZONE $2)::date - (now() AT TIME ZONE $2)::date AS days`,
    [startsAt, timezone],
  );
  const days = r.rows[0].days;
  if (days < rules.minAdvanceBookingDays || days > rules.maxAdvanceBookingDays) {
    throw new ProblemException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'VALIDATION_ERROR',
      `Chỉ được đặt lịch trước từ ${rules.minAdvanceBookingDays} đến ${rules.maxAdvanceBookingDays} ngày.`,
      [{ field, reason: `slot is ${days} day(s) ahead; allowed ${rules.minAdvanceBookingDays}..${rules.maxAdvanceBookingDays}` }],
    );
  }
}

/** Patient self-service only: online cancel/reschedule must be allowed and outside the cancellation window. */
export async function assertSelfChangeAllowed(
  client: PoolClient,
  rules: BookingRules,
  scheduledAt: Date,
  kind: 'cancel' | 'reschedule',
): Promise<void> {
  const allowed = kind === 'cancel' ? rules.allowOnlineCancellation : rules.allowOnlineReschedule;
  if (!allowed) {
    throw new ProblemException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'VALIDATION_ERROR',
      kind === 'cancel' ? 'Chính sách không cho huỷ lịch online; liên hệ quầy lễ tân.' : 'Chính sách không cho đổi lịch online; liên hệ quầy lễ tân.',
    );
  }
  const r = await client.query<{ too_late: boolean }>(
    `SELECT now() > $1::timestamptz - make_interval(mins => $2) AS too_late`,
    [scheduledAt, rules.cancellationWindowMinutes],
  );
  if (r.rows[0].too_late) {
    throw new ProblemException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'VALIDATION_ERROR',
      `Chỉ được ${kind === 'cancel' ? 'huỷ' : 'đổi'} lịch trước giờ khám ít nhất ${rules.cancellationWindowMinutes} phút.`,
    );
  }
}
