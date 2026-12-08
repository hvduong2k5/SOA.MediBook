import { ConfigService } from '@nestjs/config';

type RecipientService = 'consumer' | 'provider';

export class RecipientAccountResolver {
  constructor(private readonly config: ConfigService) {}

  patientAccountId(patientId: string): Promise<string | undefined> {
    return this.resolve('consumer', patientId, 'REMINDER_CONSUMER_API_URL', 'REMINDER_CONSUMER_API_TOKEN', 'api/v1/internal/patients');
  }

  doctorAccountId(doctorId: string): Promise<string | undefined> {
    return this.resolve('provider', doctorId, 'REMINDER_PROVIDER_API_URL', 'REMINDER_PROVIDER_API_TOKEN', 'api/v1/internal/doctors');
  }

  private async resolve(
    service: RecipientService,
    resourceId: string,
    baseUrlKey: string,
    tokenKey: string,
    path: string,
  ): Promise<string | undefined> {
    const baseUrl = this.config.get<string>(baseUrlKey);
    const token = this.config.get<string>(tokenKey);
    if (!baseUrl || !token) throw new Error(`${service}_recipient_lookup_not_configured`);

    const endpoint = new URL(`${path}/${encodeURIComponent(resourceId)}/account`, `${baseUrl.replace(/\/+$/, '')}/`);
    const response = await fetch(endpoint, {
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2_000),
    });
    if (response.status === 404) throw new Error(`${service}_recipient_profile_not_found`);
    if (!response.ok) throw new Error(`${service}_recipient_lookup_failed_${response.status}`);

    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || !('data' in body) || typeof body.data !== 'object' || body.data === null) {
      throw new Error(`${service}_recipient_lookup_invalid_response`);
    }
    const userId = (body.data as Record<string, unknown>).userId;
    if (userId === null) return undefined;
    if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
      throw new Error(`${service}_recipient_lookup_invalid_account_id`);
    }
    return userId;
  }
}
