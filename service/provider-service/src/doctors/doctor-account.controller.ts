import { Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { DatabaseService } from '../database/database.service.js';

@Controller('api/v1/internal/doctors')
export class DoctorAccountController {
  constructor(private readonly db: DatabaseService) {}

  @Get(':doctorId/account')
  async getAccount(
    @Param('doctorId', new ParseUUIDPipe({ version: '4' })) doctorId: string,
    @Headers('authorization') authorization: string | undefined,
  ) {
    const expected = process.env.PROVIDER_REMINDER_SERVICE_TOKEN;
    if (!expected || expected.length < 32 || !constantTimeBearerMatch(authorization, expected)) {
      throw new UnauthorizedException({ error: { code: 'SERVICE_AUTH_REQUIRED', message: 'A valid service credential is required.' } });
    }
    const result = await this.db.query<{ user_id: string | null }>(
      'SELECT user_id FROM doctors WHERE doctor_id = $1', [doctorId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundException({ error: { code: 'DOCTOR_NOT_FOUND', message: 'Doctor profile was not found.' } });
    return { data: { doctorId, userId: row.user_id } };
  }
}

function constantTimeBearerMatch(header: string | undefined, expected: string): boolean {
  const actual = header?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}
