import { HttpException, HttpStatus } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

/**
 * Shared ValidationPipe exceptionFactory (main.ts and tests build their own
 * pipe instances): renders DTO failures like the other services — 422 with
 * code VALIDATION_ERROR and per-field errors, instead of Nest's default 400.
 */
export function validationExceptionFactory(validationErrors: ValidationError[]): HttpException {
  const errors = validationErrors.map((e) => ({
    field: e.property,
    reason: Object.values(e.constraints ?? { invalid: 'Invalid value' }).join('; '),
  }));
  return new HttpException(
    { message: 'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.', code: 'VALIDATION_ERROR', errors },
    HttpStatus.UNPROCESSABLE_ENTITY,
  );
}
