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
import { APP_CONFIG, AppConfig } from '../src/config';
import { DatabaseService } from '../src/db/database.service';

export interface TestContext {
  app: INestApplication;
  db: DatabaseService;
  config: AppConfig;
}

export async function startApp(): Promise<TestContext> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
  patientId?: string;
  doctorId?: string;
  branchIds?: string[];
  roles?: string[];
}

export function bearer(config: AppConfig, claims: Claims): string {
  const { sub = randomUUID(), ...rest } = claims;
  const token = jwt.sign({ sub, ...rest }, config.jwt.signingKey, {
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

/** ISO time `days` days from today (UTC) at 01:00 UTC plus `minutes`. */
export function daysFromNow(days: number, minutes = 0): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days, 1, minutes)).toISOString();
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
