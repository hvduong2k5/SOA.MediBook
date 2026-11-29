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
  branchIds?: string[];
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
