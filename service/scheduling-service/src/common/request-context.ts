import { AsyncLocalStorage } from 'async_hooks';

/** Per-request (or per-consumed-event) values that must reach code far from the controller, such as the outbox. */
interface RequestContext {
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Runs `fn` with this correlation id; outbox events written inside carry it. */
export function runWithCorrelation<T>(correlationId: string, fn: () => T): T {
  return storage.run({ correlationId }, fn);
}

export function currentCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}
