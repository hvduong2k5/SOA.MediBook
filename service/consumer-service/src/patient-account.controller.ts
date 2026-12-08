import { Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { Inject } from '@nestjs/common';
import { CONSUMER_DB } from './tokens';

@Controller('internal/patients')
export class PatientAccountController {
  constructor(@Inject(CONSUMER_DB) private readonly db: Pool) {}

  @Get('by-user/:userId/account')
  async getAccountByUserId(
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
    @Headers('authorization') authorization: string | undefined,
  ) {
    const expected = process.env.IDENTITY_CONSUMER_SERVICE_TOKEN;
    if (!expected || expected.length < 32 || !constantTimeBearerMatch(authorization, expected)) {
      throw new UnauthorizedException({ code: 'SERVICE_AUTH_REQUIRED', message: 'A valid service credential is required.' });
    }
    const result = await this.db.query<{ patient_id: string }>(
      'SELECT patient_id FROM patients WHERE user_id = $1', [userId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient profile was not found.' });
    return { data: { patientId: row.patient_id, userId } };
  }

  @Get(':patientId/account')
  async getAccount(
    @Param('patientId', new ParseUUIDPipe({ version: '4' })) patientId: string,
    @Headers('authorization') authorization: string | undefined,
  ) {
    const expected = process.env.REMINDER_CONSUMER_SERVICE_TOKEN;
    if (!expected || expected.length < 32 || !constantTimeBearerMatch(authorization, expected)) {
      throw new UnauthorizedException({ code: 'SERVICE_AUTH_REQUIRED', message: 'A valid service credential is required.' });
    }
    const result = await this.db.query<{ user_id: string | null }>(
      'SELECT user_id FROM patients WHERE patient_id = $1', [patientId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ code: 'PATIENT_NOT_FOUND', message: 'Patient profile was not found.' });
    return { data: { patientId, userId: row.user_id } };
  }
}

function constantTimeBearerMatch(header: string | undefined, expected: string): boolean {
  const actual = header?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}
