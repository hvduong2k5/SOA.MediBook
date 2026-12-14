import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = exception instanceof HttpException ? exception.getResponse() : undefined;
    const rawMessage = typeof body === 'object' && body !== null && 'message' in body
      ? (body as { message: string | string[] }).message : 'The request could not be processed.';
    // ErrorEnvelope.detail is a string; validation pipes may produce string[].
    const message = Array.isArray(rawMessage) ? rawMessage[0] ?? 'The request could not be processed.' : rawMessage;
    const code = typeof body === 'object' && body !== null && 'code' in body
      ? String((body as { code: unknown }).code) : statusCode(status);
    const errors = typeof body === 'object' && body !== null && 'errors' in body
      ? (body as { errors: unknown }).errors : undefined;
    if (status === 429) {
      // Mirrors the login throttle in AuthService (5 failures per minute).
      response.setHeader('Retry-After', '60');
      response.setHeader('X-RateLimit-Limit', '5');
      response.setHeader('X-RateLimit-Remaining', '0');
      response.setHeader('X-RateLimit-Reset', String(Math.floor(Date.now() / 1000) + 60));
    }
    response.status(status).type('application/problem+json').json({
      type: `https://medibook.invalid/problems/${code.toLowerCase()}`,
      title: statusTitle(status),
      status,
      detail: message,
      code,
      traceId: request.header('x-correlation-id') ?? request.header('x-request-id') ?? 'unavailable',
      ...(Array.isArray(errors) ? { errors } : {}),
    });
  }
}

function statusCode(status: number): string {
  return ({ 400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 422: 'UNPROCESSABLE_ENTITY', 429: 'RATE_LIMITED', 503: 'SERVICE_UNAVAILABLE' } as Record<number, string>)[status] ?? 'INTERNAL_ERROR';
}

function statusTitle(status: number): string {
  return ({ 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 422: 'Unprocessable Entity', 429: 'Too Many Requests', 503: 'Service Unavailable' } as Record<number, string>)[status] ?? 'Internal Server Error';
}
