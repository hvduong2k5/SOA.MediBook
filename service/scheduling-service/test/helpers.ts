/*
 * Shared e2e helpers. Tests run ONLY against an empty, disposable database
 * (SCHEDULING_DB_URL, JWT_SIGNING_KEY, IDEMPOTENCY_ENCRYPTION_KEY in the environment).
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import * as jwt from 'jsonwebtoken';
import { join } from 'path';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_CONFIG, AppConfig, loadConfigOrExit } from '../src/config';
import { DatabaseService } from '../src/db/database.service';

export interface TestContext {
  app: INestApplication;
  db: DatabaseService;
  config: AppConfig;
}

/**
 * Boots the app on the real config. The outbox publisher loop and the schedule consumer stay off so tests drive
 * them explicitly (processBatch, handle, start); `adjust` may change the config further before the app starts.
 */
export async function startApp(adjust?: (config: AppConfig) => void): Promise<TestContext> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG)
    .useFactory({
      factory: () => {
        const config = loadConfigOrExit();
        config.events.outbox.enabled = false;
        config.events.scheduleConsumer.enabled = false;
        adjust?.(config);
        return config;
      },
    })
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  const db = app.get(DatabaseService);
  await db.query(readFileSync(join(__dirname, '..', 'scheduling_queue.sql'), 'utf8'));
  return { app, db, config: app.get<AppConfig>(APP_CONFIG) };
}

export interface Claims {
  sub?: string;
  permissions: string[];
  grants?: Array<{ permission: string; scope: 'SELF' | 'ASSIGNED' | 'BRANCH' | 'GLOBAL'; branchIds?: string[]; doctorIds?: string[] }>;
  patientId?: string;
  doctorId?: string;
  doctorIds?: string[];
  branchIds?: string[];
  roles?: string[];
}

/** The HS256 secret tests sign with; the suite runs with jwt.verification "hs256" (jwks-auth.e2e-spec covers "jwks"). */
export function signingKey(config: AppConfig): string {
  if (config.jwt.verification !== 'hs256') throw new Error('Tests need jwt.verification = "hs256" (JWT_VERIFICATION).');
  return config.jwt.signingKey;
}

export function bearer(config: AppConfig, claims: Claims): string {
  const { sub = randomUUID(), ...rest } = claims;
  const doctorIds = claims.doctorIds ?? (claims.doctorId ? [claims.doctorId] : []);
  const grants = claims.grants ?? claims.permissions.flatMap((permission) => {
    let scope: 'SELF' | 'ASSIGNED' | 'BRANCH' | 'GLOBAL' | undefined;
    if (permission.endsWith('.self')) scope = 'SELF';
    else if (permission.endsWith('.assigned') || permission === 'doctor.status.manage.self') scope = 'ASSIGNED';
    else if (claims.roles?.includes('ADMIN')) scope = 'GLOBAL';
    else if (claims.branchIds?.length) scope = 'BRANCH';
    if (!scope) return [];
    return [{
      permission,
      scope,
      ...(scope === 'BRANCH' ? { branchIds: claims.branchIds } : {}),
      ...(scope === 'ASSIGNED' ? { doctorIds } : {}),
    }];
  });
  const token = jwt.sign({ sub, ...rest, grants }, signingKey(config), {
    algorithm: 'HS256',
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
    expiresIn: '5m',
  });
  return `Bearer ${token}`;
}

export interface SlotFixture {
  branchId: string;
  doctorId?: string | null;
  specialtyId?: string | null;
  roomId?: string | null;
  startsAt: string;
  endsAt?: string;
  capacity?: number;
  bookedCount?: number;
  reservedCount?: number;
  status?: 'OPEN' | 'CLOSED' | 'CANCELLED';
}

/** Inserts a slot (15 minutes unless endsAt is given) and returns its id. */
export async function insertSlot(db: DatabaseService, s: SlotFixture): Promise<string> {
  const endsAt = s.endsAt ?? new Date(Date.parse(s.startsAt) + 15 * 60_000).toISOString();
  const r = await db.query<{ slot_id: string }>(
    `INSERT INTO slots (branch_id, doctor_id, specialty_id, room_id, starts_at, ends_at, capacity, booked_count,
       reserved_count, slot_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING slot_id`,
    [
      s.branchId,
      s.doctorId === undefined ? randomUUID() : s.doctorId,
      s.specialtyId ?? null,
      s.roomId ?? null,
      s.startsAt,
      endsAt,
      s.capacity ?? 1,
      s.bookedCount ?? 0,
      s.reservedCount ?? 0,
      s.status ?? 'OPEN',
    ],
  );
  return r.rows[0].slot_id;
}

export async function slotCounts(db: DatabaseService, slotId: string) {
  const r = await db.query<{ booked_count: number; reserved_count: number; slot_status: string }>(
    `SELECT booked_count, reserved_count, slot_status FROM slots WHERE slot_id = $1`,
    [slotId],
  );
  return r.rows[0];
}

export const idemKey = (): string => `test-${randomUUID()}`;

/**
 * ISO time `days` days from today at 08:00 plus `minutes`, both in the app's timezone (TIMEZONE or config.json).
 * The booking window counts local dates; a UTC calendar date is a day behind it from 17:00 UTC in Asia/Ho_Chi_Minh.
 */
export function daysFromNow(days: number, minutes = 0): string {
  const timeZone = loadConfigOrExit().timezone;
  const wallClock = (t: number): number => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      })
        .formatToParts(new Date(t))
        .map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  };
  const today = new Date(wallClock(Date.now()));
  const target = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, 8, minutes);
  return new Date(target - (wallClock(target) - target)).toISOString();
}

export interface BookingPolicyFixture {
  maxAdvanceBookingDays?: number;
  minAdvanceBookingDays?: number;
  cancellationWindowMinutes?: number;
  allowOnlineCancellation?: boolean;
  allowOnlineReschedule?: boolean;
}

/** Sets the DEFAULT booking policy (values of seeds/scheduling_seed.sql unless overridden). */
export async function upsertBookingPolicy(db: DatabaseService, o: BookingPolicyFixture = {}): Promise<void> {
  await db.query(
    `INSERT INTO booking_policies (policy_name, policy_type, max_advance_booking_days, max_advance_checkin_days,
       min_advance_booking_days, cancellation_window_minutes, no_show_threshold_minutes, allow_online_cancellation,
       allow_online_reschedule, default_slot_duration_minutes, default_slot_capacity)
     VALUES ('DEFAULT', 'BOOKING', $1, 7, $2, $3, 15, $4, $5, 15, 1)
     ON CONFLICT (policy_name) DO UPDATE SET max_advance_booking_days = $1, min_advance_booking_days = $2,
       cancellation_window_minutes = $3, allow_online_cancellation = $4, allow_online_reschedule = $5`,
    [
      o.maxAdvanceBookingDays ?? 30,
      o.minAdvanceBookingDays ?? 0,
      o.cancellationWindowMinutes ?? 15,
      o.allowOnlineCancellation ?? true,
      o.allowOnlineReschedule ?? true,
    ],
  );
}

/** Inserts a booked slot and a CONFIRMED (or given status) appointment on it; returns both ids. */
export async function insertAppointment(
  db: DatabaseService,
  s: Omit<SlotFixture, 'status'> & { patientId: string; appointmentStatus?: string },
): Promise<{ appointmentId: string; slotId: string }> {
  const slotId = await insertSlot(db, { ...s, bookedCount: s.appointmentStatus === 'CANCELLED' ? 0 : 1 });
  const r = await db.query<{ appointment_id: string }>(
    `INSERT INTO appointments (patient_id, doctor_id, branch_id, slot_id, appointment_code, source, status, scheduled_at)
     SELECT $1, doctor_id, branch_id, slot_id, 'APT-T-' || nextval('appointment_code_seq'), 'ONLINE', $3, starts_at
     FROM slots WHERE slot_id = $2 RETURNING appointment_id`,
    [s.patientId, slotId, s.appointmentStatus ?? 'CONFIRMED'],
  );
  return { appointmentId: r.rows[0].appointment_id, slotId };
}

/**
 * An `Etc/GMT±N` zone where local time is near noon right now, so "today" checks do not
 * flip around midnight while a test runs. (Etc/GMT signs are inverted: Etc/GMT-7 is UTC+7.)
 */
export function noonTimezone(): string {
  const offset = Math.max(-12, Math.min(14, 12 - new Date().getUTCHours()));
  if (offset === 0) return 'Etc/GMT';
  return offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

export interface QueuePolicyFixture {
  onTime?: number;
  late?: number;
  walkIn?: number;
  graceMinutes?: number;
  averageMinutes?: number;
}

/** Sets the DEFAULT queue policy (values of seeds/scheduling_seed.sql unless overridden). */
export async function upsertQueuePolicy(db: DatabaseService, o: QueuePolicyFixture = {}): Promise<void> {
  await db.query(
    `INSERT INTO queue_policies (policy_name, on_time_priority_score, late_priority_score, walk_in_priority_score,
       grace_period_minutes, average_consultation_minutes)
     VALUES ('DEFAULT', $1, $2, $3, $4, $5)
     ON CONFLICT (policy_name) DO UPDATE SET on_time_priority_score = $1, late_priority_score = $2,
       walk_in_priority_score = $3, grace_period_minutes = $4, average_consultation_minutes = $5`,
    [o.onTime ?? 300, o.late ?? 200, o.walkIn ?? 100, o.graceMinutes ?? 15, o.averageMinutes ?? 10],
  );
}

/** ISO time `minutes` from now (negative = in the past). */
export const minutesFromNow = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

export interface OutboxRow {
  event_id: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: string;
  event_type: string;
  routing_key: string;
  payload: { eventId: string; correlationId: string; aggregateVersion: number; data: Record<string, unknown> } & Record<
    string,
    unknown
  >;
  headers: Record<string, string>;
  publish_attempts: number;
  available_at: Date;
  published_at: Date | null;
  last_error: string | null;
}

/** Outbox rows of one aggregate (or of several), oldest version first. */
export async function outboxFor(db: DatabaseService, ...aggregateIds: string[]): Promise<OutboxRow[]> {
  const r = await db.query<OutboxRow>(
    `SELECT * FROM outbox_events WHERE aggregate_id = ANY($1::uuid[]) ORDER BY created_at, aggregate_version`,
    [aggregateIds],
  );
  return r.rows;
}
