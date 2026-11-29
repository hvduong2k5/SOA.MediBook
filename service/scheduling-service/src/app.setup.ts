import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { ProblemDetailsFilter, ProblemException } from './common/problem-details';

/**
 * Global pipes and filters, shared by main.ts and the e2e tests so both run the same app.
 */
export function configureApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (validationErrors) => {
        const errors = validationErrors.map((e) => ({
          field: e.property,
          reason: Object.values(e.constraints ?? { invalid: 'Invalid value' }).join('; '),
        }));
        return new ProblemException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'VALIDATION_ERROR',
          'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.',
          errors,
        );
      },
    }),
  );
  app.useGlobalFilters(new ProblemDetailsFilter());
}
