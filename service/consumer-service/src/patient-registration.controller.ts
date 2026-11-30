import { BadRequestException, Body, Controller, Headers, HttpCode, HttpStatus, Post, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { PatientRegistrationService } from './patient-registration.service';
import { RegisterPatientProfileRequest } from './patient-registration.dto';

@Controller('patients')
export class PatientRegistrationController {
  constructor(private readonly patients: PatientRegistrationService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() body: RegisterPatientProfileRequest,
    @Headers('authorization') authorization: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
  ) {
    const expected = process.env.IDENTITY_CONSUMER_SERVICE_TOKEN;
    if (!expected || expected.length < 32 || !constantTimeBearerMatch(authorization, expected)) {
      throw new UnauthorizedException({ code: 'SERVICE_AUTH_REQUIRED', message: 'A valid service credential is required.' });
    }
    if (!idempotencyKey || idempotencyKey.length > 120) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key is required.' });
    }
    return this.patients.createOnce(body, idempotencyKey, correlationId);
  }
}

function constantTimeBearerMatch(header: string | undefined, expected: string): boolean {
  const actual = header?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}
