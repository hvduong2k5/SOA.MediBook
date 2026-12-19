import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ProblemDetailsFilter } from '../src/common/problem-details.filter';

interface Captured {
  statusCode?: number;
  payload?: Record<string, unknown>;
  headers: Map<string, string>;
}

function run(exception: unknown): Captured {
  const captured: Captured = { headers: new Map() };
  const response = {
    status(code: number) { captured.statusCode = code; return this; },
    type() { return this; },
    setHeader(name: string, value: string) { captured.headers.set(name.toLowerCase(), value); return this; },
    json(payload: Record<string, unknown>) { captured.payload = payload; return this; },
  };
  const request = { header: () => 'corr-1' };
  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  };
  new ProblemDetailsFilter().catch(exception, host as never);
  return captured;
}

test('429 responses carry Retry-After and X-RateLimit headers', () => {
  const before = Math.floor(Date.now() / 1000);
  const result = run(new HttpException({ code: 'RATE_LIMITED', message: 'Too many login attempts.' }, HttpStatus.TOO_MANY_REQUESTS));
  assert.equal(result.statusCode, 429);
  assert.equal(result.headers.get('retry-after'), '60');
  assert.equal(result.headers.get('x-ratelimit-limit'), '5');
  assert.equal(result.headers.get('x-ratelimit-remaining'), '0');
  const reset = Number(result.headers.get('x-ratelimit-reset'));
  assert.ok(reset >= before + 55 && reset <= before + 65, `reset=${reset}`);
  assert.equal(result.payload?.code, 'RATE_LIMITED');
  assert.equal(result.payload?.detail, 'Too many login attempts.');
});

test('array validation messages become a single string detail', () => {
  const result = run(new HttpException(
    { message: ['email must be an email', 'password is required'], code: 'VALIDATION_ERROR' },
    HttpStatus.BAD_REQUEST,
  ));
  assert.equal(result.statusCode, 400);
  assert.equal(result.payload?.detail, 'email must be an email');
  assert.equal(typeof result.payload?.detail, 'string');
});

test('plain string messages are preserved', () => {
  const result = run(new HttpException({ code: 'UNAUTHORIZED', message: 'Invalid credentials.' }, HttpStatus.UNAUTHORIZED));
  assert.equal(result.payload?.detail, 'Invalid credentials.');
});

test('field errors are passed through for VALIDATION_ERROR responses', () => {
  const errors = [{ field: 'password', reason: 'password must be longer than or equal to 10 characters' }];
  const result = run(new HttpException(
    { message: 'Dữ liệu đầu vào vi phạm quy tắc kiểm tra.', code: 'VALIDATION_ERROR', errors },
    HttpStatus.UNPROCESSABLE_ENTITY,
  ));
  assert.equal(result.statusCode, 422);
  assert.equal(result.payload?.code, 'VALIDATION_ERROR');
  assert.deepEqual(result.payload?.errors, errors);
});
