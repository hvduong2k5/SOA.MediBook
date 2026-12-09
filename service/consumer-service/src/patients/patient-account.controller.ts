import { Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { DatabaseService } from '../db/database.service';

@Controller('api/v1/internal/patients')
export class PatientAccountController {
  constructor(private readonly db: DatabaseService) {}

  @Get(':patientId/account')
  async getAccount(
    @Param('patientId', new ParseUUIDPipe({ version: '4' })) patientId: string,
    @Headers('authorization') authorization: string | undefined,
  ) {
    const expected = process.env.CONSUMER_REMINDER_SERVICE_TOKEN;
    if (!expected || expected.length < 32 || !constantTimeBearerMatch(authorization, expected)) {
      throw new UnauthorizedException({ error: { code: 'SERVICE_AUTH_REQUIRED', message: 'A valid service credential is required.' } });
    }

    const result = await this.db.query<{ patient_id: string; user_id: string | null }>(
      'SELECT patient_id, user_id FROM patients WHERE patient_id = $1', [patientId],
    );
    const patient = result.rows[0];
    if (!patient) throw new NotFoundException({ error: { code: 'PATIENT_NOT_FOUND', message: 'Patient profile was not found.' } });
    return { data: { patientId: patient.patient_id, userId: patient.user_id } };
  }
}

function constantTimeBearerMatch(header: string | undefined, expected: string): boolean {
  const actual = header?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}
