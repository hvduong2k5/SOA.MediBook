import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { RealtimeStreamRegistry } from '../src/realtime/realtime-stream.registry';
import type { Principal } from '../src/auth/auth.types';

const userId = '11111111-1111-4111-8111-111111111111';
const otherUserId = '22222222-2222-4222-8222-222222222222';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    userId,
    permissions: ['realtime.patient.subscribe', 'notification.read.self'],
    dataScopes: ['SELF'],
    branchIds: [],
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

class FakeResponse {
  readonly headers = new Map<string, string>();
  statusCode = 0;
  writableEnded = false;
  private readonly listeners = new Map<string, Array<() => void>>();

  setHeader(name: string, value: string): this {
    this.headers.set(name.toLowerCase(), value);
    return this;
  }
  status(code: number): this {
    this.statusCode = code;
    return this;
  }
  set(values: Record<string, string>): this {
    for (const [name, value] of Object.entries(values)) this.setHeader(name, value);
    return this;
  }
  flushHeaders(): void {}
  write(): boolean {
    return true;
  }
  end(): void {
    this.writableEnded = true;
  }
  once(event: string, listener: () => void): this {
    const listeners = this.listeners.get(event) ?? [];
    listeners.push(listener);
    this.listeners.set(event, listeners);
    return this;
  }
  emit(event: string): void {
    for (const listener of this.listeners.get(event) ?? []) listener();
    this.listeners.delete(event);
  }
}

function fakeRequest(ip = '10.0.0.1'): Request {
  return { ip, socket: { remoteAddress: ip }, once: () => undefined } as unknown as Request;
}

function asResponse(response: FakeResponse): Response {
  return response as unknown as Response;
}

function registryWith(settings: Record<string, string> = {}): RealtimeStreamRegistry {
  const config = { get: (name: string) => settings[name] } as unknown as ConfigService;
  return new RealtimeStreamRegistry(config);
}

function isRateLimited(error: unknown): boolean {
  return error instanceof HttpException && error.getStatus() === 429;
}

test('rejected SSE opens do not extend the per-user rate-limit window', () => {
  const registry = registryWith({
    REMINDER_SSE_MAX_PER_USER: '100',
    REMINDER_SSE_RATE_LIMIT_PER_MINUTE: '2',
  });
  try {
    const first = new FakeResponse();
    registry.open(fakeRequest(), asResponse(first), principal());
    assert.equal(first.statusCode, 200);
    assert.equal(first.headers.get('x-ratelimit-limit'), '2');
    assert.equal(first.headers.get('x-ratelimit-remaining'), '1');

    const second = new FakeResponse();
    registry.open(fakeRequest(), asResponse(second), principal());
    assert.equal(second.headers.get('x-ratelimit-remaining'), '0');

    const rejected = new FakeResponse();
    assert.throws(() => registry.open(fakeRequest(), asResponse(rejected), principal()), isRateLimited);
    const resetAt = rejected.headers.get('x-ratelimit-reset');
    assert.ok(resetAt, 'the 429 response must publish X-RateLimit-Reset');
    const retryAfter = Number(rejected.headers.get('retry-after'));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, `Retry-After must be the remaining window, got ${retryAfter}`);

    // Retrying while limited must not push the window forward (old bug: each
    // rejected retry was recorded, so the client could never leave the window).
    for (let retry = 0; retry < 5; retry += 1) {
      const hammered = new FakeResponse();
      assert.throws(() => registry.open(fakeRequest(), asResponse(hammered), principal()), isRateLimited);
      assert.equal(hammered.headers.get('x-ratelimit-reset'), resetAt);
    }

    // Another principal has its own bucket.
    const otherUser = new FakeResponse();
    registry.open(fakeRequest(), asResponse(otherUser), principal({ userId: otherUserId }));
    assert.equal(otherUser.statusCode, 200);
  } finally {
    registry.onModuleDestroy();
  }
});

test('allows reconnecting after the previous stream closed', () => {
  const registry = registryWith({
    REMINDER_SSE_MAX_PER_USER: '1',
    REMINDER_SSE_RATE_LIMIT_PER_MINUTE: '10',
  });
  try {
    const first = new FakeResponse();
    registry.open(fakeRequest(), asResponse(first), principal());
    assert.equal(first.statusCode, 200);

    const concurrent = new FakeResponse();
    assert.throws(() => registry.open(fakeRequest(), asResponse(concurrent), principal()), isRateLimited);
    assert.equal(concurrent.headers.get('retry-after'), '60');

    first.emit('close');

    const reconnect = new FakeResponse();
    registry.open(fakeRequest(), asResponse(reconnect), principal());
    assert.equal(reconnect.statusCode, 200);
  } finally {
    registry.onModuleDestroy();
  }
});

test('sequential reconnects never exhaust the per-user window', () => {
  const registry = registryWith({
    REMINDER_SSE_MAX_PER_USER: '10',
    REMINDER_SSE_RATE_LIMIT_PER_MINUTE: '3',
  });
  try {
    // Session switching / tab reloads / network drops close the previous stream
    // before opening the next one: each open is a fresh connection, not churn.
    for (let round = 0; round < 10; round += 1) {
      const response = new FakeResponse();
      registry.open(fakeRequest(), asResponse(response), principal());
      assert.equal(response.statusCode, 200, `sequential open #${round + 1} must be accepted`);
      response.emit('close');
    }

    // While streams stay open, the window still bounds churn per principal.
    const live = [new FakeResponse(), new FakeResponse(), new FakeResponse()];
    for (const response of live) {
      registry.open(fakeRequest(), asResponse(response), principal());
      assert.equal(response.statusCode, 200);
    }
    const churn = new FakeResponse();
    assert.throws(() => registry.open(fakeRequest(), asResponse(churn), principal()), isRateLimited);
    const retryAfter = Number(churn.headers.get('retry-after'));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, `Retry-After must be the remaining window, got ${retryAfter}`);
    assert.ok(churn.headers.get('x-ratelimit-reset'), 'the 429 response must publish X-RateLimit-Reset');

    // Closing every stream clears the principal window again.
    for (const response of live) response.emit('close');
    const afterAllClosed = new FakeResponse();
    registry.open(fakeRequest(), asResponse(afterAllClosed), principal());
    assert.equal(afterAllClosed.statusCode, 200);
  } finally {
    registry.onModuleDestroy();
  }
});
