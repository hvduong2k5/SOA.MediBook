import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { IDENTITY_DB } from '../auth/auth.types';
import { PatientProfileCreatedEvent, PermanentEventError } from './patient-profile-created.event';

export type LinkOutcome = 'APPLIED' | 'UNCHANGED' | 'DUPLICATE';

@Injectable()
export class PatientLinkRepository {
  constructor(@Inject(IDENTITY_DB) private readonly db: Pool) {}

  async link(event: PatientProfileCreatedEvent): Promise<LinkOutcome> {
    const client = await this.db.connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;

      const claimed = await client.query(
        `INSERT INTO processed_events(consumer_name, event_id, event_type, status)
         VALUES ('identity-service', $1, $2, 'PROCESSING')
         ON CONFLICT DO NOTHING
         RETURNING event_id`,
        [event.eventId, event.eventType],
      );
      if (!claimed.rowCount) {
        await client.query('COMMIT');
        transactionOpen = false;
        return 'DUPLICATE';
      }

      // Serialize updates for this account. A missing account is transient: registration
      // may still be committing on the Identity side when the event arrives.
      const user = await client.query(
        'SELECT user_id FROM users WHERE user_id=$1 FOR UPDATE', [event.data.userId],
      );
      if (!user.rowCount) throw new Error('patient_profile_user_not_available');

      const linked = await client.query<{ patient_id: string }>(
        'SELECT patient_id FROM user_patient_profiles WHERE user_id=$1 FOR UPDATE', [event.data.userId],
      );
      const currentPatientId = linked.rows[0]?.patient_id;

      if (currentPatientId === event.data.patientId) {
        await this.recordSuccess(client, event);
        await this.markProcessed(client, event.eventId);
        await client.query('COMMIT');
        transactionOpen = false;
        return 'UNCHANGED';
      }

      const patientOwner = await client.query<{ user_id: string }>(
        'SELECT user_id FROM user_patient_profiles WHERE patient_id=$1 FOR UPDATE', [event.data.patientId],
      );
      if (patientOwner.rows[0] && patientOwner.rows[0].user_id !== event.data.userId) {
        throw new PermanentEventError('patient_id_linked_to_other_user');
      }

      if (currentPatientId) {
        await client.query(
          `UPDATE user_patient_profiles SET patient_id=$2, linked_at=now()
           WHERE user_id=$1`, [event.data.userId, event.data.patientId],
        );
      } else {
        await client.query(
          'INSERT INTO user_patient_profiles(user_id, patient_id) VALUES ($1, $2)',
          [event.data.userId, event.data.patientId],
        );
      }

      await this.recordSuccess(client, event);
      await this.markProcessed(client, event.eventId);
      await client.query('COMMIT');
      transactionOpen = false;
      return 'APPLIED';
    } catch (error) {
      if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
      const permanent = error instanceof PermanentEventError
        ? error
        : postgresCode(error) === '23505'
          ? new PermanentEventError('patient_id_linked_to_other_user')
          : undefined;
      if (postgresCode(error) === '23503') throw new Error('patient_profile_user_not_available');
      if (permanent) {
        await this.recordFailure(client, event, permanent.reason);
        throw permanent;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async markProcessed(client: PoolClient, eventId: string): Promise<void> {
    await client.query(
      `UPDATE processed_events SET status='PROCESSED', processed_at=now()
       WHERE consumer_name='identity-service' AND event_id=$1`, [eventId],
    );
  }

  private async recordFailure(client: PoolClient, event: PatientProfileCreatedEvent, reason: string): Promise<void> {
    await client.query('BEGIN');
    try {
      const claimed = await client.query(
        `INSERT INTO processed_events(consumer_name, event_id, event_type, status, error_message)
         VALUES ('identity-service', $1, $2, 'FAILED', $3)
         ON CONFLICT DO NOTHING
         RETURNING event_id`,
        [event.eventId, event.eventType, reason],
      );
      if (claimed.rowCount) {
        await client.query(
          `INSERT INTO identity_audit_logs(actor_user_id, target_user_id, action_code, outcome, metadata)
           VALUES (NULL, NULL, 'PATIENT_LINK_UPDATED', 'FAILURE', $1::jsonb)`,
          [JSON.stringify({ eventId: event.eventId, correlationId: event.correlationId, eventType: event.eventType })],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  private async recordSuccess(client: PoolClient, event: PatientProfileCreatedEvent): Promise<void> {
    await client.query(
      `INSERT INTO identity_audit_logs(actor_user_id, target_user_id, action_code, outcome, metadata)
       VALUES (NULL, NULL, 'PATIENT_LINK_UPDATED', 'SUCCESS', $1::jsonb)`,
      [JSON.stringify({ eventId: event.eventId, correlationId: event.correlationId, eventType: event.eventType })],
    );
  }
}

function postgresCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;
}
