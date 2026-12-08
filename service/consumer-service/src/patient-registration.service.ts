import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { CONSUMER_DB } from './tokens';
import type { RegisterPatientProfileRequest } from './patient-registration.dto';

@Injectable()
export class PatientRegistrationService {
  constructor(@Inject(CONSUMER_DB) private readonly db: Pool) {}

  async createOnce(body: RegisterPatientProfileRequest, idempotencyKey: string, correlationId?: string) {
    const client = await this.db.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query<{ patient_id: string; created_at: Date; profile_status: string }>(
        `INSERT INTO patients(patient_id,patient_code,user_id,first_name,middle_name,last_name,date_of_birth,gender,profile_status)
         VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,'ACTIVE')
         ON CONFLICT (user_id) DO NOTHING
         RETURNING patient_id,created_at,profile_status`,
        [body.patientCode, body.userId, body.firstName.trim(), body.middleName?.trim() ?? null,
          body.lastName.trim(), body.dateOfBirth ?? null, body.gender ?? 'UNKNOWN'],
      );
      let patientId = inserted.rows[0]?.patient_id;
      if (inserted.rows[0]) {
        const occurredAt = inserted.rows[0].created_at.toISOString();
        const eventId = randomUUID();
        const safeCorrelationId = isSafeCorrelationId(correlationId) ? correlationId : eventId;
        const eventType = 'consumer.patient.profile.created.v1';
        const payload = {
          eventId,
          eventType,
          eventVersion: 1,
          occurredAt,
          producer: 'CONSUMER_SERVICE',
          correlationId: safeCorrelationId,
          aggregateId: patientId,
          aggregateVersion: 1,
          data: {
            patientId,
            userId: body.userId,
            profileCreatedAt: occurredAt,
            profileStatus: inserted.rows[0].profile_status,
          },
        };
        await client.query(
          `INSERT INTO outbox_events(event_id,aggregate_type,aggregate_id,aggregate_version,event_type,routing_key,payload,headers,occurred_at)
           VALUES($1,'PATIENT_PROFILE',$2,1,$3,$3,$4::jsonb,$5::jsonb,$6)`,
          [eventId, patientId, eventType, JSON.stringify(payload), JSON.stringify({ 'x-event-id': eventId, 'x-correlation-id': safeCorrelationId }), occurredAt],
        );
      }
      if (!patientId) {
        const existing = await client.query<{ patient_id: string; patient_code: string; first_name: string; middle_name: string | null; last_name: string; date_of_birth: string | null; gender: string }>(
          'SELECT patient_id,patient_code,first_name,middle_name,last_name,date_of_birth::text,gender::text FROM patients WHERE user_id=$1 FOR UPDATE', [body.userId],
        );
        const row = existing.rows[0];
        if (!row || row.patient_code !== body.patientCode || row.first_name !== body.firstName.trim()
          || row.middle_name !== (body.middleName?.trim() ?? null) || row.last_name !== body.lastName.trim()
          || row.date_of_birth !== (body.dateOfBirth ?? null) || row.gender !== (body.gender ?? 'UNKNOWN')) {
          throw new ConflictException({ code: 'PATIENT_PROFILE_CONFLICT', message: 'A different patient profile already exists for this account.' });
        }
        patientId = row.patient_id;
      }
      await client.query('COMMIT');
      return {
        data: { patientId, userId: body.userId, patientCode: body.patientCode, status: 'ACTIVE' },
        idempotencyKey,
        correlationId: correlationId ?? null,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'PATIENT_PROFILE_CONFLICT', message: 'Patient profile already exists.' });
      throw error;
    } finally {
      client.release();
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === '23505';
}

function isSafeCorrelationId(value: string | undefined): value is string {
  return Boolean(value && value.trim().length > 0 && value.length <= 128 && !/[\r\n]/.test(value));
}
