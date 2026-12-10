import { ConfigService } from '@nestjs/config';
import type { EntityManager } from 'typeorm';
import { UUID_PATTERN } from './domain-event';

/**
 * Resolves IAM account IDs for event recipients.
 *
 * Patient links are maintained locally from `consumer.patient.profile.created.v1`.
 * Doctor links are maintained locally from `provider.doctor.account-linked.v1`;
 * on a projection miss the Provider internal account endpoint is consulted as a
 * fallback so doctors seeded before the event existed still resolve.
 */
export class RecipientAccountResolver {
  constructor(private readonly config: ConfigService) {}

  async patientAccountId(manager: EntityManager, patientId: string): Promise<string | undefined> {
    const rows = await manager.query(
      'SELECT user_id FROM patient_account_links WHERE patient_id = $1',
      [patientId],
    ) as Array<{ user_id: string }>;
    return rows[0]?.user_id;
  }

  async doctorAccountId(manager: EntityManager, doctorId: string): Promise<string | undefined> {
    const rows = await manager.query(
      'SELECT user_id FROM doctor_account_links WHERE doctor_id = $1',
      [doctorId],
    ) as Array<{ user_id: string }>;
    if (rows[0]) return rows[0].user_id;
    return this.resolveProviderDoctorAccount(doctorId);
  }

  private async resolveProviderDoctorAccount(doctorId: string): Promise<string | undefined> {
    const baseUrl = this.config.get<string>('REMINDER_PROVIDER_API_URL');
    const token = this.config.get<string>('REMINDER_PROVIDER_API_TOKEN');
    if (!baseUrl || !token) throw new Error('provider_recipient_lookup_not_configured');

    const endpoint = new URL(
      `api/v1/internal/doctors/${encodeURIComponent(doctorId)}/account`,
      `${baseUrl.replace(/\/+$/, '')}/`,
    );
    const response = await fetch(endpoint, {
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2_000),
    });
    if (response.status === 404) throw new Error('provider_recipient_profile_not_found');
    if (!response.ok) throw new Error(`provider_recipient_lookup_failed_${response.status}`);

    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || !('data' in body) || typeof body.data !== 'object' || body.data === null) {
      throw new Error('provider_recipient_lookup_invalid_response');
    }
    const userId = (body.data as Record<string, unknown>).userId;
    if (userId === null) return undefined;
    if (typeof userId !== 'string' || !UUID_PATTERN.test(userId)) {
      throw new Error('provider_recipient_lookup_invalid_account_id');
    }
    return userId;
  }
}
