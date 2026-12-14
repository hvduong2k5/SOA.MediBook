import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { HttpException, HttpStatus, ValidationPipe, RequestMethod } from '@nestjs/common';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/problem-details.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: '.well-known/jwks.json', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    // Render DTO failures like the other services: 422 + VALIDATION_ERROR + field errors,
    // instead of Nest's default 400 with joined class-validator messages.
    exceptionFactory: (validationErrors) => {
      const errors = validationErrors.map((e) => ({
        field: e.property,
        reason: Object.values(e.constraints ?? { invalid: 'Invalid value' }).join('; '),
      }));
      return new HttpException(
        { message: 'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.', code: 'VALIDATION_ERROR', errors },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    },
  }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 8081));
}

void bootstrap();
